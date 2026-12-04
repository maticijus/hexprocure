import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requisitionLines, requisitions } from "@/lib/db/schema";
import { SUPPORTED_CURRENCIES } from "@/lib/format";
import { withIdempotency } from "@/lib/api/idempotency";
import { errorToResponse, getActor, readJson } from "@/lib/api/helpers";
import { listRequisitions, parseListQuery } from "@/lib/services/reads";
import { audit } from "@/lib/services/p2p/shared";
import { isUuid } from "@/lib/ids";
import { assertTotalWithinLimit } from "@/lib/services/p2p/shared";
import { assertPickable } from "@/lib/services/master-data/pickable";

interface CreateRequisitionBody {
  supplierId?: string;
  costCenterId?: string;
  currency?: unknown;
  lines?: { description?: string; quantity?: number; unitPriceMinor?: number; kind?: string }[];
}

export async function POST(request: Request) {
  try {
    const actor = await getActor(request);
    return await withIdempotency(request, actor, async () => {
      const body = await readJson<CreateRequisitionBody>(request);

      const errors: string[] = [];
      if (!body.supplierId || !isUuid(body.supplierId)) errors.push("supplierId is required");
      if (!body.costCenterId || !isUuid(body.costCenterId)) errors.push("costCenterId is required");
      const currency = body.currency ?? "EUR";
      if (!(SUPPORTED_CURRENCIES as readonly unknown[]).includes(currency))
        errors.push(`currency must be one of ${SUPPORTED_CURRENCIES.join(", ")}`);
      const lines = body.lines ?? [];
      if (lines.length === 0) errors.push("at least one line is required");
      for (const [i, line] of lines.entries()) {
        if (!line.description?.trim()) errors.push(`line ${i}: description required`);
        if (!Number.isInteger(line.quantity) || line.quantity! <= 0)
          errors.push(`line ${i}: quantity must be a positive integer`);
        if (!Number.isInteger(line.unitPriceMinor) || line.unitPriceMinor! < 0)
          errors.push(`line ${i}: unitPriceMinor must be a non-negative integer`);
      }
      if (errors.length > 0) {
        return NextResponse.json(
          { error: { code: "VALIDATION", message: errors.join("; ") } },
          { status: 400 },
        );
      }

      assertTotalWithinLimit(lines.map((l) => ({ quantity: l.quantity!, unitPriceMinor: l.unitPriceMinor! })));
    await assertPickable(body.supplierId!, body.costCenterId!);

      const result = await db.transaction(async (tx) => {
        const [req] = await tx
          .insert(requisitions)
          .values({
            requesterId: actor.id,
            supplierId: body.supplierId!,
            costCenterId: body.costCenterId!,
            currency: currency as string,
          })
          .returning();
        await tx.insert(requisitionLines).values(
          lines.map((l) => ({
            requisitionId: req.id,
            description: l.description!.trim(),
            quantity: l.quantity!,
            unitPriceMinor: l.unitPriceMinor!,
            kind: l.kind === "SERVICE" ? ("SERVICE" as const) : ("GOODS" as const),
          })),
        );
        await audit(tx, "requisition", req.id, "CREATED", actor.id, {
          lineCount: lines.length,
        });
        return req;
      });

      return NextResponse.json({ id: result.id, status: result.status }, { status: 201 });
    });
  } catch (error) {
    return errorToResponse(error);
  }
}

export async function GET(request: Request) {
  try {
    await getActor(request);
    const query = parseListQuery(request.url, "requisition");
    const items = await listRequisitions(query);
    return NextResponse.json({ requisitions: items, limit: query.limit, offset: query.offset });
  } catch (error) {
    return errorToResponse(error);
  }
}
