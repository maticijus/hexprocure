import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool } from "@/lib/db";
import { poLines } from "@/lib/db/schema";
import { seedOrg, truncateAll, createRequisitionWithLine } from "@/lib/testing/seed";
import { bearerRequest, idParams } from "@/lib/testing/api";
import { createApiToken, verifyApiToken } from "@/lib/services/api-tokens";
import { addReceipt, createInvoice, matchInvoiceById, submitRequisition } from "@/lib/services/p2p";
import { GET } from "./route";

beforeEach(async () => {
  await truncateAll();
});
afterAll(async () => {
  await pool.end();
});

type Org = Awaited<ReturnType<typeof seedOrg>>;

async function agent(s: Org, scopes = ["requisitions:read", "requisitions:write", "purchase-orders:write"]) {
  const { plaintext } = await createApiToken({
    name: "bot", userId: s.manager.id, kind: "agent", agentLabel: "Buyer Bot", scopes,
    autoApprove: { limitMinor: 10_000, dailyLimitMinor: 15_000, currency: "EUR" },
  });
  return { plaintext, ctx: (await verifyApiToken(plaintext))!.token };
}

const status = (plaintext: string, id: string) =>
  GET(bearerRequest(plaintext, "GET", undefined, `http://x/api/v1/requisitions/${id}/status`), idParams(id));

describe("GET /requisitions/:id/status", () => {
  it("a draft says SUBMIT and shows whether it fits the budget", async () => {
    const s = await seedOrg();
    const { plaintext } = await agent(s);
    const r = await createRequisitionWithLine(s.manager.id, s.supplier.id, s.cc.id, 2, 4_000);
    const body = await (await status(plaintext, r.id)).json();
    expect(body).toMatchObject({
      requisitionId: r.id,
      status: "DRAFT",
      nextAction: "SUBMIT",
      totalMinor: 8_000,
      currency: "EUR",
      pendingApproval: null,
      purchaseOrder: null,
      receipts: [],
      invoices: [],
      budget: { yearMonth: s.yearMonth, budgetedMinor: 1_000_000, reservedMinor: 0, remainingMinor: 1_000_000, fitsRequisition: true },
    });
  });

  it("a submitted requisition names the approver role blocking it and since when", async () => {
    const s = await seedOrg();
    const { plaintext, ctx } = await agent(s);
    const r = await createRequisitionWithLine(s.manager.id, s.supplier.id, s.cc.id, 1, 30_000);
    await submitRequisition(r.id, s.manager.id, ctx);
    const body = await (await status(plaintext, r.id)).json();
    expect(body).toMatchObject({ status: "SUBMITTED", nextAction: "WAIT_FOR_APPROVAL", pendingApproval: { approverRole: "MANAGER", sequence: 0 } });
    expect(new Date(body.pendingApproval.since).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(body.budget.fitsRequisition).toBe(true);
  });

  it("follows an auto-approved order through receipt and an invoice exception", async () => {
    const s = await seedOrg();
    const { plaintext, ctx } = await agent(s);
    const r = await createRequisitionWithLine(s.manager.id, s.supplier.id, s.cc.id, 2, 2_000);
    await submitRequisition(r.id, s.manager.id, ctx);

    let body = await (await status(plaintext, r.id)).json();
    expect(body).toMatchObject({ status: "ORDERED", nextAction: "RECEIVE_GOODS", pendingApproval: null, budget: { reservedMinor: 4_000, remainingMinor: 996_000 } });
    expect(body.purchaseOrder).toMatchObject({ status: "OPEN" });
    const poId = body.purchaseOrder.id as string;
    const [line] = await db.select().from(poLines).where(eq(poLines.purchaseOrderId, poId));

    await addReceipt(poId, [{ poLineId: line.id, quantityReceived: 2 }], s.manager.id);
    body = await (await status(plaintext, r.id)).json();
    expect(body).toMatchObject({ nextAction: "WAIT_FOR_INVOICE", purchaseOrder: { status: "CLOSED" } });
    expect(body.receipts).toHaveLength(1);
    expect(body.receipts[0]).toMatchObject({ quantityReceived: 2 });

    const inv = await createInvoice(
      { supplierId: s.supplier.id, purchaseOrderId: poId, number: "INV-1", lines: [{ poLineId: line.id, quantity: 2, unitPriceMinor: 9_999 }] },
      s.manager.id,
    );
    await matchInvoiceById(inv.id, s.manager.id);
    body = await (await status(plaintext, r.id)).json();
    expect(body.nextAction).toBe("RESOLVE_INVOICE_EXCEPTION");
    expect(body.invoices).toMatchObject([{ id: inv.id, number: "INV-1", status: "EXCEPTION", exceptionCount: expect.any(Number) }]);
    expect(body.invoices[0].exceptionCount).toBeGreaterThan(0);
  });

  it("answers 400 for a malformed id, 404 for an unknown one and 403 without requisitions:read", async () => {
    const s = await seedOrg();
    const { plaintext } = await agent(s);
    expect((await status(plaintext, "nope")).status).toBe(400);
    expect((await status(plaintext, crypto.randomUUID())).status).toBe(404);
    const writeOnly = await agent(s, ["requisitions:write"]);
    const r = await createRequisitionWithLine(s.manager.id, s.supplier.id, s.cc.id, 1, 100);
    const res = await status(writeOnly.plaintext, r.id);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toContain("requisitions:read");
  });
});
