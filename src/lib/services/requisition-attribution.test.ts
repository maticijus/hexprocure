import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db, pool } from "@/lib/db";
import { auditEvents, requisitionLines, requisitions } from "@/lib/db/schema";
import { seedOrg, truncateAll } from "@/lib/testing/seed";
import { agentSubmitters, requisitionSummaries } from "./requisition-attribution";

beforeEach(truncateAll);
afterAll(() => pool.end());

const TOKEN = { id: "11111111-2222-3333-4444-555555555555", kind: "agent", label: "Procurement agent" };

async function req(org: Awaited<ReturnType<typeof seedOrg>>, lines: [string, number][]) {
  const [r] = await db.insert(requisitions).values({ requesterId: org.requester.id, supplierId: org.supplier.id, costCenterId: org.cc.id, status: "SUBMITTED" }).returning();
  await db.insert(requisitionLines).values(lines.map(([description, quantity]) => ({ requisitionId: r.id, description, quantity, unitPriceMinor: 1000 })));
  return r.id;
}

describe("agentSubmitters", () => {
  it("names the agent that submitted a requisition, and only that one", async () => {
    const org = await seedOrg();
    const byAgent = await req(org, [["Standing desk", 1]]);
    const byPerson = await req(org, [["Chair", 1]]);
    const byUserToken = await req(org, [["Lamp", 1]]);
    await db.insert(auditEvents).values([
      { entityType: "requisition", entityId: byAgent, action: "SUBMITTED", actorUserId: org.requester.id, payload: { total: 1000, token: TOKEN } },
      { entityType: "requisition", entityId: byPerson, action: "SUBMITTED", actorUserId: org.requester.id, payload: { total: 1000 } },
      { entityType: "requisition", entityId: byUserToken, action: "SUBMITTED", actorUserId: org.requester.id, payload: { token: { ...TOKEN, kind: "user", label: null } } },
    ]);
    const map = await agentSubmitters([byAgent, byPerson, byUserToken]);
    expect(map.get(byAgent)).toBe("Procurement agent");
    expect(map.has(byPerson)).toBe(false);
    expect(map.has(byUserToken)).toBe(false);
  });

  it("also names an agent that only drafted it, and shows an auto-approved order's agent", async () => {
    const org = await seedOrg();
    const drafted = await req(org, [["Desk", 1]]);
    const auto = await req(org, [["Desk", 1]]);
    await db.insert(auditEvents).values([
      { entityType: "requisition", entityId: drafted, action: "CREATED", actorUserId: org.requester.id, payload: { token: TOKEN } },
      { entityType: "requisition", entityId: auto, action: "SUBMITTED", actorUserId: org.requester.id, payload: { token: TOKEN } },
      { entityType: "requisition", entityId: auto, action: "REQUISITION_AUTO_APPROVED", actorUserId: org.requester.id, payload: { token: TOKEN } },
    ]);
    const map = await agentSubmitters([drafted, auto]);
    expect(map.get(drafted)).toBe("Procurement agent");
    expect(map.get(auto)).toBe("Procurement agent");
  });

  it("is empty for no ids", async () => {
    expect((await agentSubmitters([])).size).toBe(0);
  });
});

describe("requisitionSummaries", () => {
  it("gives the first line and how many more", async () => {
    const org = await seedOrg();
    const many = await req(org, [["Standing desk", 4], ["Desk lamp", 2], ["Cable tray", 1]]);
    const one = await req(org, [["Chair", 1]]);
    const map = await requisitionSummaries([many, one]);
    expect(map.get(many)).toEqual({ first: "Cable tray", more: 2 });
    expect(map.get(one)).toEqual({ first: "Chair", more: 0 });
  });
});
