import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "@/lib/db";
import { auditEvents, attachments, integrationEvents, suppliers } from "@/lib/db/schema";
import { seedOrg, truncateAll } from "@/lib/testing/seed";
import { uploadAttachment } from "./attachments";
import {
  activateContract,
  alertExpiringContracts,
  createContract,
  deleteContract,
  expiringContracts,
  getContract,
  listContracts,
  renewContract,
  terminateContract,
  updateContract,
  type ContractInput,
} from "./contracts";

const TODAY = "2026-06-15";

let org: Awaited<ReturnType<typeof seedOrg>>;
beforeEach(async () => {
  await truncateAll();
  await db.execute(sql`ALTER SEQUENCE contract_number_seq RESTART`);
  org = await seedOrg();
});
afterAll(async () => {
  await pool.end();
});

const input = (patch: Partial<ContractInput> = {}): ContractInput => ({
  supplierId: org.supplier.id,
  title: "Office cleaning",
  type: "SERVICE",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  noticePeriodDays: 30,
  autoRenew: false,
  renewalTermMonths: null,
  totalValueMinor: 1_200_000,
  currency: "EUR",
  ownerUserId: org.finance.id,
  costCenterId: org.cc.id,
  notes: null,
  ...patch,
});

const active = async (patch: Partial<ContractInput> = {}) => {
  const c = await createContract(input(patch), org.finance.id);
  await activateContract(c.id, org.finance.id);
  return c;
};

describe("createContract", () => {
  it("creates a DRAFT with sequential human numbers and an audit event", async () => {
    const a = await createContract(input(), org.finance.id);
    const b = await createContract(input({ title: "Second" }), org.finance.id);
    expect(a).toMatchObject({ number: "CTR-0001", status: "DRAFT", effectiveStatus: "DRAFT", supplierName: org.supplier.name });
    expect(b.number).toBe("CTR-0002");
    const events = await db.select().from(auditEvents).where(eq(auditEvents.entityId, a.id));
    expect(events.map((e) => e.action)).toEqual(["CREATED"]);
  });

  it("stores large values above the 32-bit range", async () => {
    const c = await createContract(input({ totalValueMinor: 5_000_000_000, currency: "CZK" }), org.finance.id);
    expect((await getContract(c.id, TODAY)).totalValueMinor).toBe(5_000_000_000);
  });

  it("rejects inconsistent terms, unknown or archived suppliers and unknown owners", async () => {
    await expect(createContract(input({ endDate: "2025-01-01" }), org.finance.id)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(createContract(input({ autoRenew: true }), org.finance.id)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(createContract(input({ supplierId: crypto.randomUUID() }), org.finance.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createContract(input({ ownerUserId: crypto.randomUUID() }), org.finance.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createContract(input({ costCenterId: crypto.randomUUID() }), org.finance.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await db.update(suppliers).set({ archivedAt: new Date() }).where(eq(suppliers.id, org.supplier.id));
    await expect(createContract(input(), org.finance.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});

describe("lifecycle", () => {
  it("activates a draft once and audits it", async () => {
    const c = await createContract(input(), org.finance.id);
    expect((await activateContract(c.id, org.finance.id)).status).toBe("ACTIVE");
    await expect(activateContract(c.id, org.finance.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    const events = await db.select().from(auditEvents).where(eq(auditEvents.entityId, c.id));
    expect(events.map((e) => e.action)).toEqual(["CREATED", "ACTIVATED"]);
  });

  it("terminates only active contracts and requires a reason", async () => {
    const draft = await createContract(input(), org.finance.id);
    await expect(terminateContract(draft.id, "no longer needed", org.finance.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    const c = await active();
    await expect(terminateContract(c.id, "  ", org.finance.id)).rejects.toMatchObject({ code: "VALIDATION" });
    const done = await terminateContract(c.id, "Supplier closed", org.finance.id);
    expect(done).toMatchObject({ status: "TERMINATED", terminationReason: "Supplier closed", effectiveStatus: "TERMINATED" });
    expect(done.terminatedAt).toBeInstanceOf(Date);
    await expect(terminateContract(c.id, "again", org.finance.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("deletes drafts only, and not while attachments exist", async () => {
    const c = await createContract(input(), org.finance.id);
    await uploadAttachment({
      content: Buffer.from("%PDF-1.4"), filename: "signed.pdf", mimeType: "application/pdf",
      entityType: "contract", entityId: c.id, actorUserId: org.finance.id,
    });
    await expect(deleteContract(c.id, org.finance.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    await db.delete(attachments).where(eq(attachments.entityId, c.id));
    await deleteContract(c.id, org.finance.id);
    await expect(getContract(c.id, TODAY)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const live = await active();
    await expect(deleteContract(live.id, org.finance.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});

describe("updateContract", () => {
  it("edits every field while DRAFT and revalidates the merged terms", async () => {
    const c = await createContract(input(), org.finance.id);
    const next = await updateContract(c.id, { title: "Cleaning 2027", endDate: "2027-12-31" }, org.finance.id);
    expect(next).toMatchObject({ title: "Cleaning 2027", endDate: "2027-12-31" });
    await expect(updateContract(c.id, { startDate: "2028-01-01" }, org.finance.id)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("limits ACTIVE contracts to notes and owner, and locks terminated ones", async () => {
    const c = await active();
    const edited = await updateContract(c.id, { notes: "Renegotiate", ownerUserId: org.manager.id }, org.finance.id);
    expect(edited).toMatchObject({ notes: "Renegotiate", ownerUserId: org.manager.id });
    await expect(updateContract(c.id, { title: "x" }, org.finance.id)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(updateContract(c.id, { endDate: "2030-01-01" }, org.finance.id)).rejects.toMatchObject({ code: "VALIDATION" });
    await terminateContract(c.id, "done", org.finance.id);
    await expect(updateContract(c.id, { notes: "late" }, org.finance.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});

describe("renewContract", () => {
  it("extends the end date of an active contract and audits both dates", async () => {
    const c = await active();
    const renewed = await renewContract(c.id, "2027-12-31", org.finance.id, TODAY);
    expect(renewed.endDate).toBe("2027-12-31");
    const [event] = (await db.select().from(auditEvents).where(eq(auditEvents.entityId, c.id))).filter((e) => e.action === "RENEWED");
    expect(event.payload).toEqual({ from: "2026-12-31", to: "2027-12-31" });
  });

  it("rejects non-extensions, past dates, drafts and open-ended contracts", async () => {
    const c = await active();
    await expect(renewContract(c.id, "2026-12-31", org.finance.id, TODAY)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(renewContract(c.id, "2026-13-40", org.finance.id, TODAY)).rejects.toMatchObject({ code: "VALIDATION" });
    const draft = await createContract(input(), org.finance.id);
    await expect(renewContract(draft.id, "2027-12-31", org.finance.id, TODAY)).rejects.toMatchObject({ code: "INVALID_STATE" });
    const open = await active({ endDate: null, noticePeriodDays: null });
    await expect(renewContract(open.id, "2027-12-31", org.finance.id, TODAY)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("lets an expired contract be renewed to a future date only", async () => {
    const c = await active({ startDate: "2025-01-01", endDate: "2025-12-31" });
    expect((await getContract(c.id, TODAY)).effectiveStatus).toBe("EXPIRED");
    await expect(renewContract(c.id, "2026-03-01", org.finance.id, TODAY)).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await renewContract(c.id, "2027-06-30", org.finance.id, TODAY)).effectiveStatus).toBe("ACTIVE");
  });
});

describe("listContracts and expiringContracts", () => {
  it("filters by computed status, supplier, owner and limit", async () => {
    await active({ title: "Far", endDate: "2027-12-31" });
    await active({ title: "Soon", endDate: "2026-07-20" });
    await active({ title: "Past", startDate: "2025-01-01", endDate: "2026-01-31" });
    await createContract(input({ title: "Draft", ownerUserId: org.manager.id }), org.finance.id);

    const titles = async (f: Parameters<typeof listContracts>[0]) => (await listContracts(f, TODAY)).map((c) => c.title).sort();
    expect(await titles({})).toEqual(["Draft", "Far", "Past", "Soon"]);
    expect(await titles({ status: "ACTIVE" })).toEqual(["Far"]);
    expect(await titles({ status: "EXPIRING" })).toEqual(["Soon"]);
    expect(await titles({ status: "EXPIRED" })).toEqual(["Past"]);
    expect(await titles({ status: "DRAFT" })).toEqual(["Draft"]);
    expect(await titles({ ownerId: org.manager.id })).toEqual(["Draft"]);
    expect(await titles({ supplierId: crypto.randomUUID() })).toEqual([]);
    expect(await titles({ limit: 2 })).toHaveLength(2);
  });

  it("returns contracts with a deadline in the window sorted by deadline, including those past notice", async () => {
    await active({ title: "B", endDate: "2026-08-31", noticePeriodDays: 30 });
    await active({ title: "A", endDate: "2026-06-20", noticePeriodDays: 10 });
    await active({ title: "Later", endDate: "2027-06-20" });
    await active({ title: "Open", endDate: null, noticePeriodDays: null });
    await createContract(input({ title: "DraftSoon", endDate: "2026-06-25" }), org.finance.id);
    const rows = await expiringContracts(90, TODAY);
    expect(rows.map((c) => c.title)).toEqual(["A", "B"]);
    expect(rows.map((c) => c.noticeDeadline)).toEqual(["2026-06-10", "2026-08-01"]);
    expect((await listContracts({ expiringWithinDays: 90 }, TODAY)).map((c) => c.title)).toEqual(["A", "B"]);
  });
});

describe("alertExpiringContracts", () => {
  const events = () => db.select().from(integrationEvents).where(eq(integrationEvents.eventType, "CONTRACT_EXPIRING"));

  it("queues one mail event to the owner when a contract enters EXPIRING, once per deadline", async () => {
    const c = await active({ endDate: "2026-07-20", noticePeriodDays: 10 });
    await active({ title: "Far", endDate: "2027-12-31" });
    expect(await alertExpiringContracts(TODAY, 60)).toBe(1);
    expect(await alertExpiringContracts(TODAY, 60)).toBe(0);
    const [event] = await events();
    expect(event.payload).toMatchObject({
      to: [org.finance.email], contractId: c.id, number: c.number, noticeDeadline: "2026-07-10", endDate: "2026-07-20",
    });
  });

  it("re-arms after the deadline moves", async () => {
    const c = await active({ endDate: "2026-07-20", noticePeriodDays: 10 });
    await alertExpiringContracts(TODAY, 60);
    await renewContract(c.id, "2026-08-20", org.finance.id, TODAY);
    expect(await alertExpiringContracts(TODAY, 60)).toBe(1);
    expect(await events()).toHaveLength(2);
  });

  it("ignores drafts, terminated and expired contracts", async () => {
    await createContract(input({ endDate: "2026-07-01" }), org.finance.id);
    const t = await active({ endDate: "2026-07-01" });
    await terminateContract(t.id, "x", org.finance.id);
    await active({ startDate: "2025-01-01", endDate: "2026-01-01" });
    expect(await alertExpiringContracts(TODAY, 60)).toBe(0);
  });
});
