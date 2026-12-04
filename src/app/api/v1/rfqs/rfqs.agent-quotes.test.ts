import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool } from "@/lib/db";
import { quotes } from "@/lib/db/schema";
import { seedOrg, truncateAll } from "@/lib/testing/seed";
import { apiRequest, bearerRequest, idParams, sessionCookie } from "@/lib/testing/api";
import { createApiToken } from "@/lib/services/api-tokens";
import { POST as create } from "./route";
import { GET as detail } from "./[id]/route";
import { POST as send } from "./[id]/send/route";
import { POST as recordQuote } from "./[id]/quotes/route";
import { POST as withdraw } from "./[id]/quotes/[quoteId]/withdraw/route";

beforeEach(truncateAll);
afterAll(() => pool.end());

async function setup() {
  const org = await seedOrg();
  const { plaintext } = await createApiToken({
    name: "agent", userId: org.manager.id, kind: "agent", agentLabel: "Bot",
    scopes: ["sourcing:write", "sourcing:send", "sourcing:read"],
    autoApprove: { limitMinor: 10_000, dailyLimitMinor: 20_000, currency: "EUR" },
  });
  const cookie = await sessionCookie("MANAGER");
  const made = await (await create(bearerRequest(plaintext, "POST", { title: "T", costCenterId: org.cc.id, lines: [{ description: "Chair", quantity: 1 }], supplierIds: [org.supplier.id] }, "http://x/api/v1/rfqs"))).json();
  await send(bearerRequest(plaintext, "POST", undefined, `http://x/api/v1/rfqs/${made.id}/send`), idParams(made.id));
  const view = await (await detail(bearerRequest(plaintext, "GET", undefined, `http://x/api/v1/rfqs/${made.id}`), idParams(made.id))).json();
  const lineId = view.lines[0].id as string;
  const body = (price: number) => ({ supplierId: org.supplier.id, validUntil: "2099-01-01", prices: [{ rfqLineId: lineId, unitPriceMinor: price }] });
  const byToken = (price: number) => recordQuote(bearerRequest(plaintext, "POST", body(price), `http://x/api/v1/rfqs/${made.id}/quotes`), idParams(made.id));
  const byHuman = (price: number) => recordQuote(apiRequest(cookie, "POST", body(price)), idParams(made.id));
  return { org, plaintext, made, byToken, byHuman, cookie };
}

describe("an agent and quotes it did not enter", () => {
  it("cannot overwrite a quote a person entered", async () => {
    const s = await setup();
    expect((await s.byHuman(500)).status).toBe(201);
    const res = await s.byToken(1);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toMatch(/person/i);
    expect((await db.select().from(quotes))[0].status).toBe("RECEIVED");
  });

  it("cannot bring a withdrawn quote back", async () => {
    const s = await setup();
    const first = await (await s.byToken(500)).json();
    const out = await withdraw(apiRequest(s.cookie, "POST", undefined), { params: Promise.resolve({ id: s.made.id, quoteId: first.quoteId }) });
    expect(out.status).toBe(200);
    const res = await s.byToken(400);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toMatch(/person/i);
    const [row] = await db.select().from(quotes).where(and(eq(quotes.id, first.quoteId)));
    expect(row.status).toBe("WITHDRAWN");
  });

  it("can still re-record its own quote, and a person can replace anything", async () => {
    const s = await setup();
    expect((await s.byToken(500)).status).toBe(201);
    expect((await s.byToken(400)).status).toBe(201);
    expect((await s.byHuman(300)).status).toBe(201);
  });
});
