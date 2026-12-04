import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ApiError, type ApiClient, cleanText } from "../api.js";
import { findLastPrice, firstOptions, type Named, type PastOrder, resolveNamed, type Resolution } from "../lookup.js";
import { currencyCode, idempotencyKey, MAX_PG_INT, ok, registerWrite, requestId } from "./shared.js";

const MAX_HISTORY = 10;

const line = z.object({
  description: z.string().trim().min(1).max(500),
  quantity: z.number().int().min(1).max(1_000_000),
  unit_price_minor: z.number().int().min(0).max(MAX_PG_INT).optional().describe("Price of ONE unit in minor units (cents). Leave out when unknown: the tool will ask, and may suggest the last price paid."),
  kind: z.enum(["GOODS", "SERVICE"]).optional(),
});
type Line = z.infer<typeof line>;

const lines = z
  .array(line)
  .min(1)
  .max(50)
  .refine((all) => all.every((l) => l.quantity * (l.unit_price_minor ?? 0) <= MAX_PG_INT) && all.reduce((s, l) => s + l.quantity * (l.unit_price_minor ?? 0), 0) <= MAX_PG_INT, "A line or the total exceeds 2147483647 minor units");

interface MissingField {
  field: string;
  reason: string;
  candidates?: Named[];
  suggestion?: unknown;
}

function missingParty(field: string, label: string, input: string | undefined, found: Resolution, options: Named[]): MissingField | null {
  if (found.status === "resolved") return null;
  if (found.status === "missing") {
    return { field, reason: `No ${label} given.`, candidates: firstOptions(options) };
  }
  const ambiguous = found.candidates.length > 1 && found.candidates.every((c) => c.name.toLowerCase() === input?.trim().toLowerCase());
  const why = ambiguous ? " (more than one name matches ignoring case)" : "";
  return { field, reason: `No exact match for "${cleanText(input ?? "", 80)}"${why}. Use one of the candidates (by id) and confirm it with the human.`, candidates: found.candidates };
}

async function purchaseHistory(client: ApiClient, supplierId: string): Promise<PastOrder[]> {
  const list = (await client.get("/purchase-orders", { supplierId, limit: MAX_HISTORY })) as { purchaseOrders: { id: string }[] };
  const details = await Promise.all(list.purchaseOrders.map((po) => client.get(`/purchase-orders/${po.id}`)));
  return details as PastOrder[];
}

async function suggestions(client: ApiClient, supplierId: string, currency: string, wanted: Line[], notes: string[]) {
  const found = new Map<number, unknown>();
  let history: PastOrder[];
  try {
    history = await purchaseHistory(client, supplierId);
  } catch (error) {
    const why = error instanceof ApiError && error.status === 403 ? `the token lacks ${/scope (\S+)/.exec(error.message)?.[1] ?? "purchase-orders:read"}` : "the lookup failed";
    notes.push(`No price suggestions: ${why}.`);
    return found;
  }
  wanted.forEach((l, i) => {
    if (l.unit_price_minor !== undefined) return;
    const last = findLastPrice(l.description, currency, history);
    if (last) found.set(i, { ...last, isSuggestion: true, note: "Last price paid to this supplier for the same description. A suggestion only: confirm it with the human, then pass it as unit_price_minor." });
  });
  return found;
}

async function findMissing(client: ApiClient, a: { supplier?: string; cost_center?: string; currency: string; lines: Line[] }) {
  const options = (await client.get("/meta/options")) as { suppliers: Named[]; costCenters: Named[] };
  const supplier = resolveNamed(a.supplier, options.suppliers);
  const costCenter = resolveNamed(a.cost_center, options.costCenters);
  const missing = [missingParty("supplier", "supplier", a.supplier, supplier, options.suppliers), missingParty("cost_center", "cost center", a.cost_center, costCenter, options.costCenters)].filter((m): m is MissingField => m !== null);
  const notes: string[] = [];
  if (missing.some((m) => m.candidates)) notes.push("Archived suppliers and cost centers are never matched or offered as candidates.");
  const unpriced = a.lines.some((l) => l.unit_price_minor === undefined);
  const hints = unpriced && supplier.status === "resolved" ? await suggestions(client, supplier.item.id, a.currency, a.lines, notes) : new Map<number, unknown>();
  a.lines.forEach((l, i) => {
    if (l.unit_price_minor !== undefined) return;
    missing.push({ field: `lines[${i}].unit_price_minor`, reason: `No unit price given for "${l.description}".`, suggestion: hints.get(i) });
  });
  return { missing, notes, supplier, costCenter };
}

export function registerDraftTool(server: McpServer, client: ApiClient) {
  registerWrite(
    server,
    "draft_requisition",
    "Create a DRAFT purchase requisition for one supplier and one cost center from a list of items. " +
      "Supplier and cost center are matched by exact id, then by exact name ignoring case; nothing is guessed. A price you leave out is never invented: at most the last price paid is offered as a labelled suggestion. " +
      "If anything required is missing or ambiguous, NOTHING is created and the result lists missing_fields with candidates: ask your human, then call again. " +
      "When everything resolves a DRAFT is created. This tool never submits it, never approves anything and never orders; call submit_requisition after the human agrees. Needs requisitions:write and requisitions:read; price suggestions also use purchase-orders:read.",
    {
      supplier: z.string().trim().min(1).max(200).optional().describe("Supplier id or exact name"),
      cost_center: z.string().trim().min(1).max(200).optional().describe("Cost center id or exact name"),
      currency: currencyCode.optional().describe("Default EUR"),
      lines,
      request_id: requestId,
    },
    async (a) => {
      const currency = a.currency ?? "EUR";
      const { missing, notes, supplier, costCenter } = await findMissing(client, { ...a, currency });
      if (missing.length > 0 || supplier.status !== "resolved" || costCenter.status !== "resolved") {
        return ok({ created: false, missing_fields: missing, notes, message: "Nothing was created. Ask the human for the missing values, then call draft_requisition again with the same items." });
      }
      const key = idempotencyKey(a.request_id);
      const res = await client.post(
        "/requisitions",
        {
          clientReference: key,
          supplierId: supplier.item.id,
          costCenterId: costCenter.item.id,
          currency,
          lines: a.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPriceMinor: l.unit_price_minor, kind: l.kind ?? "GOODS" })),
        },
        { idempotencyKey: key },
      );
      const created = res.body as { id: string; status: string };
      return ok({
        created: true,
        replayed: res.replayed,
        requisition: {
          id: created.id,
          status: created.status,
          supplier: supplier.item,
          costCenter: costCenter.item,
          currency,
          totalMinor: a.lines.reduce((sum, l) => sum + l.quantity * (l.unit_price_minor ?? 0), 0),
          lines: a.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPriceMinor: l.unit_price_minor, kind: l.kind ?? "GOODS" })),
        },
        notes,
        next: "This is a draft only. Show it to the human; if they agree, call submit_requisition with this id.",
      });
    },
  );
}
