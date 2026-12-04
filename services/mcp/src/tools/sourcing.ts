import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ApiError, type ApiClient, describeError } from "../api.js";
import type { Named } from "../lookup.js";
import { loadOptions, type MissingField, notCreated, resolveField } from "./resolve.js";
import { currencyCode, fail, idempotencyKey, MAX_PG_INT, ok, registerRead, registerWrite, requestId, uuid } from "./shared.js";

const text = (max: number) => z.string().trim().min(1).max(max);
const rfqLine = z.object({ description: text(500), quantity: z.number().int().min(1).max(1_000_000), unit: text(40).optional() });

interface Rfq {
  lines: { id: string; position: number; description: string }[];
  suppliers: { supplierId: string; name: string }[];
}

export function registerSourcingTools(server: McpServer, client: ApiClient) {
  registerWrite(
    server,
    "create_rfq",
    "Create a DRAFT request for quotation (RFQ) from lines and a list of suppliers to invite, each matched by exact id or exact name ignoring case. Nothing is guessed: if a supplier or cost center does not match, nothing is created and missing_fields lists candidates. " +
      "It creates a draft only: nobody is contacted until send_rfq. Needs sourcing:write; also reads the supplier list (requisitions:read).",
    {
      title: text(200),
      description: text(2000).optional(),
      currency: currencyCode.optional().describe("Default EUR"),
      due_date: z.iso.date().optional().describe("YYYY-MM-DD, when quotes are due"),
      cost_center: text(200).optional().describe("Cost center id or exact name; may be left out and given at award time"),
      lines: z.array(rfqLine).min(1).max(30),
      suppliers: z.array(text(200)).min(1).max(20).describe("Suppliers to invite: ids or exact names"),
      request_id: requestId,
    },
    async (a) => {
      const options = await loadOptions(client);
      const missing: MissingField[] = [];
      const supplierIds: string[] = [];
      a.suppliers.forEach((s, i) => {
        const r = resolveField(`suppliers[${i}]`, "supplier", s, options.suppliers);
        if (r.item) supplierIds.push(r.item.id);
        else missing.push(r.missing!);
      });
      const cc = a.cost_center === undefined ? undefined : resolveField("cost_center", "cost center", a.cost_center, options.costCenters);
      if (cc?.missing) missing.push(cc.missing);
      if (missing.length > 0) return ok(notCreated(missing, [], "create_rfq"));
      const res = await client.post(
        "/rfqs",
        { title: a.title, description: a.description, currency: a.currency, dueDate: a.due_date, costCenterId: cc?.item?.id, lines: a.lines, supplierIds },
        { idempotencyKey: idempotencyKey(a.request_id) },
      );
      return ok({ created: true, replayed: res.replayed, rfq: res.body, next: "This RFQ is a DRAFT; nobody has been contacted. If the human agrees, call send_rfq." });
    },
  );

  registerWrite(
    server,
    "send_rfq",
    "Send a DRAFT RFQ: it emails real suppliers (every invited supplier with an address, when the app has mail configured) and from then on quotes can be recorded. This cannot be undone. Only call it after the human approved the supplier list and the lines. Needs sourcing:write.",
    { rfq_id: uuid, request_id: requestId },
    async (a) => {
      const res = await client.post(`/rfqs/${a.rfq_id}/send`, undefined, { idempotencyKey: idempotencyKey(a.request_id) });
      const body = res.body as { emailed?: string[]; notEmailed?: unknown[] };
      return ok({ sent: true, replayed: res.replayed, emailed: body.emailed ?? [], not_emailed: body.notEmailed ?? [], next: "Quotes arrive from the suppliers outside this system; record each with record_quote, then use compare_quotes." });
    },
  );

  registerWrite(
    server,
    "record_quote",
    "Record one supplier's quote on a SENT RFQ: the supplier (exact id or exact name among the invited ones) and a unit price per RFQ line, given by line position (1, 2, ...). Records again to replace that supplier's quote. " +
      "It never confirms an expired quote and cannot move a quote's valid_until later: the app refuses that to an agent, ask a human. Needs sourcing:write and sourcing:read.",
    {
      rfq_id: uuid,
      supplier: text(200),
      valid_until: z.iso.date().optional().describe("YYYY-MM-DD"),
      lead_time_days: z.number().int().min(0).max(3650).optional(),
      notes: text(2000).optional(),
      prices: z
        .array(z.object({ line: z.number().int().min(1).max(30), unit_price_minor: z.number().int().min(0).max(MAX_PG_INT).describe("Price of one unit in minor units (cents)") }))
        .min(1)
        .max(30)
        .refine((all) => new Set(all.map((p) => p.line)).size === all.length, "each line may be priced once"),
      request_id: requestId,
    },
    async (a) => {
      const rfq = (await client.get(`/rfqs/${a.rfq_id}`)) as Rfq;
      const invited: Named[] = rfq.suppliers.map((s) => ({ id: s.supplierId, name: s.name }));
      const supplier = resolveField("supplier", "invited supplier", a.supplier, invited);
      // The API numbers lines from 0; the tool numbers them from 1, in the order the RFQ lists them.
      const ordered = [...rfq.lines].sort((x, y) => x.position - y.position);
      const byPosition = new Map(ordered.map((l, i) => [i + 1, l.id]));
      const missing: MissingField[] = supplier.missing ? [supplier.missing] : [];
      a.prices.forEach((p, i) => {
        if (!byPosition.has(p.line)) missing.push({ field: `prices[${i}].line`, reason: `This RFQ has no line ${p.line}; valid positions: ${[...byPosition.keys()].join(", ")}.` });
      });
      if (missing.length > 0 || !supplier.item) return ok({ ...notCreated(missing, [], "record_quote"), recorded: false });
      const res = await client.post(
        `/rfqs/${a.rfq_id}/quotes`,
        {
          supplierId: supplier.item.id,
          validUntil: a.valid_until,
          leadTimeDays: a.lead_time_days,
          notes: a.notes,
          prices: a.prices.map((p) => ({ rfqLineId: byPosition.get(p.line), unitPriceMinor: p.unit_price_minor })),
        },
        { idempotencyKey: idempotencyKey(a.request_id) },
      );
      return ok({ recorded: true, replayed: res.replayed, quote: res.body, next: "Use compare_quotes once every invited supplier has quoted." });
    },
  );

  registerRead(
    server,
    "compare_quotes",
    "Show an RFQ with its lines, invited suppliers, every quote (status, valid_until, lead time, notes, prices per line) and the comparison: totals per quote, which are complete or expired, and the lowest. Incomplete, withdrawn and expired quotes are never flagged lowest. Needs sourcing:read.",
    { rfq_id: uuid },
    async (a) => ok(await client.get(`/rfqs/${a.rfq_id}`)),
  );

  registerWrite(
    server,
    "award_rfq",
    "Award an RFQ to one quote. The app creates a DRAFT requisition for the winning supplier with the quoted prices and marks the RFQ awarded; it does not submit or order anything, so call submit_requisition after the human agrees. " +
      "It never confirms an expired quote: if the quote has expired the app refuses and your human must confirm it themselves. Give cost_center (exact name or id) only when the RFQ has none. Needs sourcing:write.",
    { rfq_id: uuid, quote_id: uuid, cost_center: text(200).optional(), request_id: requestId },
    async (a) => {
      const cc = a.cost_center === undefined ? undefined : resolveField("cost_center", "cost center", a.cost_center, (await loadOptions(client)).costCenters);
      if (cc?.missing) return ok({ ...notCreated([cc.missing], [], "award_rfq"), awarded: false });
      try {
        const res = await client.post(`/rfqs/${a.rfq_id}/award`, { quoteId: a.quote_id, costCenterId: cc?.item?.id }, { idempotencyKey: idempotencyKey(a.request_id) });
        const body = res.body as { requisitionId?: string; totalMinor?: number };
        return ok({ awarded: true, replayed: res.replayed, requisition_id: body.requisitionId, total_minor: body.totalMinor, next: "A DRAFT requisition now exists. Show it to the human; if they agree, call submit_requisition with this id." });
      } catch (error) {
        const expired = error instanceof ApiError && (error.status === 403 || error.status === 409) && /expired|confirm/i.test(error.message);
        if (!expired) throw error;
        return fail(`${describeError(error, { write: true })} An agent cannot confirm an expired quote: ask your human to confirm it themselves, or to get a fresh quote. Do not retry.`);
      }
    },
  );
}
