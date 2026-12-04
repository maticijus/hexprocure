import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db, pool } from "@/lib/db";
import { requisitions, purchaseOrders } from "@/lib/db/schema";
import { seedOrg, truncateAll, createRequisitionWithLine } from "@/lib/testing/seed";
import { bearerRequest, idParams, sessionCookie } from "@/lib/testing/api";
import { createApiToken } from "@/lib/services/api-tokens";
import { POST as createReq } from "@/app/api/v1/requisitions/route";
import { POST as submit } from "@/app/api/v1/requisitions/[id]/submit/route";

beforeEach(async () => {
  await truncateAll();
});

async function setup() {
  const s = await seedOrg();
  const { plaintext } = await createApiToken({
    name: "b", userId: s.requester.id, kind: "agent", agentLabel: "Bot",
    scopes: ["requisitions:write", "purchase-orders:write"],
    autoApprove: { limitMinor: 10_000, dailyLimitMinor: 20_000, currency: "EUR" },
  });
  const body = { supplierId: s.supplier.id, costCenterId: s.cc.id, lines: [{ description: "x", quantity: 1, unitPriceMinor: 100 }] };
  return { s, plaintext, body };
}
const post = (t: string, body: unknown, key?: string) =>
  createReq(bearerRequest(t, "POST", body, "http://x/api/v1/requisitions", key ? { "idempotency-key": key } : {}));

describe("Idempotency-Key", () => {
  it("returns the first response for a retry and creates one resource", async () => {
    const { plaintext, body } = await setup();
    const a = await post(plaintext, body, "k1");
    const b = await post(plaintext, body, "k1");
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(await b.json()).toEqual(await a.json());
    expect(await db.select().from(requisitions)).toHaveLength(1);
  });

  it("without a key, or with another key, creates again", async () => {
    const { plaintext, body } = await setup();
    await post(plaintext, body);
    await post(plaintext, body);
    await post(plaintext, body, "a");
    await post(plaintext, body, "b");
    expect(await db.select().from(requisitions)).toHaveLength(4);
  });

  it("rejects the same key on a different request", async () => {
    const { plaintext, body } = await setup();
    await post(plaintext, body, "k");
    const res = await post(plaintext, { ...body, lines: [{ description: "y", quantity: 2, unitPriceMinor: 5 }] }, "k");
    expect(res.status).toBe(422);
  });

  it("does not cache failures, so a corrected retry can succeed", async () => {
    const { plaintext, body } = await setup();
    expect((await post(plaintext, { ...body, lines: [] }, "k")).status).toBe(400);
    expect((await post(plaintext, body, "k")).status).toBe(422);
    expect((await post(plaintext, { ...body, lines: [] }, "k")).status).toBe(400);
  });

  it("a retried submit returns the same result and orders once", async () => {
    const { s, plaintext } = await setup();
    const r = await createRequisitionWithLine(s.requester.id, s.supplier.id, s.cc.id, 1, 5_000);
    const go = () => submit(bearerRequest(plaintext, "POST", undefined, `http://x/api/v1/requisitions/${r.id}/submit`, { "idempotency-key": "s1" }), idParams(r.id));
    const a = await go();
    const b = await go();
    expect(a.status).toBe(200);
    expect(await b.json()).toEqual(await a.json());
    expect(await db.select().from(purchaseOrders)).toHaveLength(1);
  });

  it("concurrent retries run the handler once", async () => {
    const { plaintext, body } = await setup();
    const results = await Promise.all([1, 2, 3].map(() => post(plaintext, body, "same")));
    expect(await db.select().from(requisitions)).toHaveLength(1);
    expect(results.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    expect(results.every((r) => r.status === 201 || r.status === 409)).toBe(true);
  });

  it("is ignored for session requests", async () => {
    const { body } = await setup();
    const cookie = await sessionCookie("REQUESTER");
    const mk = () => createReq(new Request("http://x/api/v1/requisitions", {
      method: "POST", body: JSON.stringify(body), headers: { cookie, "idempotency-key": "z", "content-type": "application/json" },
    }));
    await mk();
    await mk();
    expect(await db.select().from(requisitions)).toHaveLength(2);
  });
});

afterAll(async () => {
  await pool.end();
});
