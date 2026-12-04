import { describe, it, expect } from "vitest";
import { ApiError } from "../api.js";
import { connectTo, created, parsed, text } from "../fake-api.test-support.js";

const REQ = "33333333-3333-4333-8333-333333333333";
const PO = "44444444-4444-4444-8444-444444444444";
const submit = (client: Awaited<ReturnType<typeof connectTo>>["client"], args: Record<string, unknown> = { requisition_id: REQ }) =>
  client.callTool({ name: "submit_requisition", arguments: args });

describe("submit_requisition", () => {
  it("says plainly when it was auto-approved under the token's limit and a PO exists", async () => {
    const { client, calls } = await connectTo({
      [`POST /requisitions/${REQ}/submit`]: created({ status: "ORDERED", autoApproved: true, purchaseOrderId: PO, totalMinor: 5_000, steps: 1 }),
    });
    const res = await submit(client, { requisition_id: REQ, request_id: "submit-1" });
    const out = parsed(res);
    expect(res.isError).toBeFalsy();
    expect(out).toMatchObject({ outcome: "AUTO_APPROVED_AND_ORDERED", purchase_order_id: PO });
    expect(out.message).toMatch(/approved automatically.*purchase order/i);
    expect(calls[0].idempotencyKey).toBe("submit-1");
    expect(calls[0].body).toBeUndefined();
  });

  it("says plainly when it is waiting for a human and who is next", async () => {
    const { client } = await connectTo({
      [`POST /requisitions/${REQ}/submit`]: created({ status: "SUBMITTED", totalMinor: 30_000, steps: 2 }),
      [`GET /requisitions/${REQ}/status`]: { pendingApproval: { approverRole: "MANAGER", sequence: 0, since: "2026-12-04T09:00:00Z" } },
    });
    const out = parsed(await submit(client));
    expect(out).toMatchObject({ outcome: "WAITING_FOR_HUMAN_APPROVAL", next_approver: { approverRole: "MANAGER" }, approval_steps: 2 });
    expect(out.message).toMatch(/not approved/i);
    expect(out.message).toMatch(/MANAGER/);
  });

  it("still reports waiting for a human when the status lookup fails", async () => {
    const { client } = await connectTo({
      [`POST /requisitions/${REQ}/submit`]: created({ status: "SUBMITTED", totalMinor: 30_000, steps: 1 }),
      [`GET /requisitions/${REQ}/status`]: new ApiError(500, "INTERNAL", "x"),
    });
    const out = parsed(await submit(client));
    expect(out.outcome).toBe("WAITING_FOR_HUMAN_APPROVAL");
    expect(out.next_approver).toBeNull();
  });

  it.each([
    [422, "BUDGET_EXCEEDED", "Budget exceeded for IT"],
    [409, "INVALID_STATE", "Cannot submit from SUBMITTED"],
    [400, "VALIDATION", "id must be a UUID"],
  ])("reports a %i rejection with its reason", async (status, code, message) => {
    const { client } = await connectTo({ [`POST /requisitions/${REQ}/submit`]: new ApiError(status, code, message) });
    const res = await submit(client);
    expect(res.isError).toBe(true);
    expect(parsed(res)).toMatchObject({ outcome: "REJECTED", reason: { code, message } });
  });

  it("does not call a scope denial a rejection", async () => {
    const { client } = await connectTo({ [`POST /requisitions/${REQ}/submit`]: new ApiError(403, "FORBIDDEN", "Token lacks scope requisitions:write") });
    const res = await submit(client);
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/Not authorised \(HTTP 403.*requisitions:write.*Do not retry/);
    expect(text(res)).not.toMatch(/REJECTED/);
  });

  it("flags a replay and rejects a malformed id without calling the API", async () => {
    const { client, calls } = await connectTo({ [`POST /requisitions/${REQ}/submit`]: created({ status: "ORDERED", autoApproved: true, purchaseOrderId: PO }, true) });
    expect(parsed(await submit(client)).replayed).toBe(true);
    const before = calls.length;
    expect((await submit(client, { requisition_id: "../approvals" }).catch(() => ({ isError: true }))).isError).toBe(true);
    expect(calls).toHaveLength(before);
  });
});
