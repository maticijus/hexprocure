import { and, desc, eq, getTableColumns, sql, type SQL } from "drizzle-orm";
import {
  DEFAULT_ALERT_DAYS,
  allowedTransitions,
  analyzeContract,
  canDelete,
  isInAttentionWindow,
  isValidIsoDate,
  validateTerms,
  type ContractTimeline,
  type EffectiveStatus,
} from "@/domain/contracts";
import { db } from "@/lib/db";
import { attachments, contracts, costCenters, integrationEvents, suppliers, users } from "@/lib/db/schema";
import { audit, DomainError, type DbOrTx } from "@/lib/services/p2p/shared";
import type { ContractInput } from "./contracts-input";

export type { ContractInput };
export type ContractRow = typeof contracts.$inferSelect;
export type ContractView = ContractRow & ContractTimeline & { supplierName: string; ownerName: string };

export interface ContractFilters {
  status?: EffectiveStatus;
  supplierId?: string;
  ownerId?: string;
  expiringWithinDays?: number;
  limit?: number;
}

const todayIso = () => new Date().toISOString().slice(0, 10);
const ACTIVE_EDITABLE = new Set(["notes", "ownerUserId"]);
const LIST_LIMIT = 100;

export function contractAlertDays(): number {
  const value = Number(process.env.CONTRACT_ALERT_DAYS);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_ALERT_DAYS;
}

const viewColumns = { ...getTableColumns(contracts), supplierName: suppliers.name, ownerName: users.name };

function selectViews(where?: SQL) {
  return db
    .select(viewColumns)
    .from(contracts)
    .innerJoin(suppliers, eq(suppliers.id, contracts.supplierId))
    .innerJoin(users, eq(users.id, contracts.ownerUserId))
    .where(where);
}

function withTimeline<T extends ContractRow>(row: T, today: string, alertDays = contractAlertDays()) {
  return { ...row, ...analyzeContract(row, today, alertDays) };
}

export async function getContract(id: string, today = todayIso()): Promise<ContractView> {
  const [row] = await selectViews(eq(contracts.id, id));
  if (!row) throw new DomainError("NOT_FOUND", "Contract not found");
  return withTimeline(row, today);
}

export async function listContracts(filters: ContractFilters = {}, today = todayIso()): Promise<ContractView[]> {
  const where = and(
    filters.supplierId ? eq(contracts.supplierId, filters.supplierId) : undefined,
    filters.ownerId ? eq(contracts.ownerUserId, filters.ownerId) : undefined,
  );
  const alertDays = contractAlertDays();
  const rows = (await selectViews(where).orderBy(desc(contracts.number))).map((r) => withTimeline(r, today, alertDays));
  const { status, expiringWithinDays } = filters;
  const matching = rows
    .filter((r) => !status || r.effectiveStatus === status)
    .filter((r) => expiringWithinDays === undefined || isInAttentionWindow(r, today, expiringWithinDays));
  if (expiringWithinDays !== undefined) matching.sort((a, b) => a.noticeDeadline!.localeCompare(b.noticeDeadline!));
  return matching.slice(0, filters.limit ?? LIST_LIMIT);
}

export function expiringContracts(days: number, today = todayIso(), limit?: number) {
  return listContracts({ expiringWithinDays: days, limit }, today);
}

function assertTerms(terms: Omit<ContractInput, "supplierId">) {
  const errors = validateTerms(terms);
  if (errors.length > 0) throw new DomainError("VALIDATION", errors.join("; "), { errors });
}

async function assertReferences(input: Partial<ContractInput>) {
  if (input.supplierId) {
    const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, input.supplierId));
    if (!supplier) throw new DomainError("NOT_FOUND", "Supplier not found");
    if (supplier.archivedAt) throw new DomainError("INVALID_STATE", "Archived suppliers cannot get new contracts");
  }
  if (input.ownerUserId) {
    const [owner] = await db.select().from(users).where(eq(users.id, input.ownerUserId));
    if (!owner) throw new DomainError("NOT_FOUND", "Owner not found");
  }
  if (input.costCenterId) {
    const [cc] = await db.select().from(costCenters).where(eq(costCenters.id, input.costCenterId));
    if (!cc) throw new DomainError("NOT_FOUND", "Cost center not found");
  }
}

async function nextNumber(tx: DbOrTx): Promise<string> {
  const { rows } = await tx.execute(sql`SELECT nextval('contract_number_seq') AS n`);
  return `CTR-${String(rows[0].n).padStart(4, "0")}`;
}

export async function createContract(input: ContractInput, actorUserId: string): Promise<ContractView> {
  assertTerms(input);
  await assertReferences(input);
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(contracts)
      .values({ ...input, number: await nextNumber(tx), createdBy: actorUserId })
      .returning();
    await audit(tx, "contract", row.id, "CREATED", actorUserId, { number: row.number });
    return row.id;
  });
  return getContract(id);
}

async function loadRow(id: string): Promise<ContractRow> {
  const [row] = await db.select().from(contracts).where(eq(contracts.id, id));
  if (!row) throw new DomainError("NOT_FOUND", "Contract not found");
  return row;
}

function assertEditable(current: ContractRow, fields: string[]) {
  if (current.status === "TERMINATED") throw new DomainError("INVALID_STATE", "Terminated contracts cannot be edited");
  const blocked = current.status === "ACTIVE" ? fields.filter((f) => !ACTIVE_EDITABLE.has(f)) : [];
  if (blocked.length > 0) {
    throw new DomainError(
      "VALIDATION",
      `${blocked.join(", ")} cannot be changed while ACTIVE; only notes and owner can, and renew extends the end date`,
    );
  }
}

export async function updateContract(
  id: string,
  patch: Partial<ContractInput>,
  actorUserId: string,
): Promise<ContractView> {
  const current = await loadRow(id);
  const fields = Object.keys(patch);
  assertEditable(current, fields);
  if (fields.length === 0) return getContract(id);
  assertTerms({ ...current, ...patch });
  await assertReferences(patch);
  await db.transaction(async (tx) => {
    await tx.update(contracts).set({ ...patch, updatedAt: new Date() }).where(eq(contracts.id, id));
    await audit(tx, "contract", id, "UPDATED", actorUserId, { fields });
  });
  return getContract(id);
}

async function transition(
  id: string,
  to: "ACTIVE" | "TERMINATED",
  action: string,
  actorUserId: string,
  set: Partial<ContractRow> = {},
  payload?: Record<string, unknown>,
): Promise<ContractView> {
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(contracts).where(eq(contracts.id, id)).for("update");
    if (!current) throw new DomainError("NOT_FOUND", "Contract not found");
    if (!allowedTransitions(current.status).includes(to)) {
      throw new DomainError("INVALID_STATE", `A ${current.status} contract cannot become ${to}`);
    }
    await tx.update(contracts).set({ ...set, status: to, updatedAt: new Date() }).where(eq(contracts.id, id));
    await audit(tx, "contract", id, action, actorUserId, payload);
  });
  return getContract(id);
}

export const activateContract = (id: string, actorUserId: string) =>
  transition(id, "ACTIVE", "ACTIVATED", actorUserId);

export async function terminateContract(id: string, reason: string, actorUserId: string): Promise<ContractView> {
  const trimmed = reason?.trim();
  if (!trimmed) throw new DomainError("VALIDATION", "A termination reason is required");
  return transition(id, "TERMINATED", "TERMINATED", actorUserId, { terminatedAt: new Date(), terminationReason: trimmed }, {
    reason: trimmed,
  });
}

export async function renewContract(
  id: string,
  endDate: string,
  actorUserId: string,
  today = todayIso(),
): Promise<ContractView> {
  if (!isValidIsoDate(endDate)) throw new DomainError("VALIDATION", "endDate must be a date like 2026-01-31");
  const current = await loadRow(id);
  if (current.status !== "ACTIVE") throw new DomainError("INVALID_STATE", "Only ACTIVE contracts can be renewed");
  if (!current.endDate) throw new DomainError("VALIDATION", "An open-ended contract has no end date to extend");
  const running = analyzeContract(current, today).currentEnd ?? current.endDate;
  if (endDate <= running || endDate < today) {
    throw new DomainError("VALIDATION", `endDate must be after ${running} and not in the past`);
  }
  await db.transaction(async (tx) => {
    await tx.update(contracts).set({ endDate, updatedAt: new Date() }).where(eq(contracts.id, id));
    await audit(tx, "contract", id, "RENEWED", actorUserId, { from: current.endDate, to: endDate });
  });
  return getContract(id, today);
}

export async function deleteContract(id: string, actorUserId: string): Promise<void> {
  const current = await loadRow(id);
  if (!canDelete(current.status)) throw new DomainError("INVALID_STATE", "Only DRAFT contracts can be deleted");
  await db.transaction(async (tx) => {
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(attachments)
      .where(and(eq(attachments.entityType, "contract"), eq(attachments.entityId, id)));
    if (n > 0) throw new DomainError("INVALID_STATE", "Remove the contract's attachments before deleting it");
    await tx.delete(contracts).where(eq(contracts.id, id));
    await audit(tx, "contract", id, "DELETED", actorUserId, { number: current.number });
  });
}

/** Queues one owner mail per contract and notice deadline; the unique stamp keeps repeat runs and parallel runs quiet. */
export async function alertExpiringContracts(today = todayIso(), alertDays = contractAlertDays()): Promise<number> {
  const rows = await db
    .select({ ...getTableColumns(contracts), supplierName: suppliers.name, ownerEmail: users.email })
    .from(contracts)
    .innerJoin(suppliers, eq(suppliers.id, contracts.supplierId))
    .innerJoin(users, eq(users.id, contracts.ownerUserId))
    .where(eq(contracts.status, "ACTIVE"));
  let queued = 0;
  for (const row of rows) {
    const timeline = analyzeContract(row, today, alertDays);
    const deadline = timeline.noticeDeadline;
    if (timeline.effectiveStatus !== "EXPIRING" || !deadline || row.lastAlertedForDeadline === deadline) continue;
    const stamped = await db.transaction(async (tx) => {
      const claimed = await tx
        .update(contracts)
        .set({ lastAlertedForDeadline: deadline })
        .where(and(eq(contracts.id, row.id), sql`${contracts.lastAlertedForDeadline} IS DISTINCT FROM ${deadline}::date`))
        .returning({ id: contracts.id });
      if (claimed.length === 0) return false;
      await tx.insert(integrationEvents).values({
        eventType: "CONTRACT_EXPIRING",
        payload: {
          to: [row.ownerEmail],
          contractId: row.id,
          number: row.number,
          title: row.title,
          supplier: row.supplierName,
          noticeDeadline: deadline,
          endDate: timeline.currentEnd,
          daysToDeadline: timeline.daysToDeadline,
          hasNoticePeriod: row.noticePeriodDays !== null,
          autoRenew: row.autoRenew,
        },
      });
      return true;
    });
    if (stamped) queued += 1;
  }
  return queued;
}
