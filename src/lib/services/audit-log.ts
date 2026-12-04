import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditEvents, quotes, suppliers, users } from "@/lib/db/schema";
import { isUuid } from "@/lib/ids";
import { formatMoney } from "@/lib/format";
import { enumLabel } from "@/lib/i18n";
import { DomainError } from "./p2p/shared";

export const AUDIT_DEFAULT_LIMIT = 50;
export const AUDIT_MAX_LIMIT = 100;

export interface AuditLogQuery {
  actorUserId?: string;
  agentLabel?: string;
  tokenId?: string;
  action?: string;
  entityType?: string;
  /** YYYY-MM-DD, inclusive, UTC. */
  from?: string;
  to?: string;
  cursor?: string;
  limit: number;
}

const bad = (message: string): never => {
  throw new DomainError("VALIDATION", message);
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v: string) => DATE_RE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export function parseAuditLogQuery(params: URLSearchParams): AuditLogQuery {
  const text = (name: string, max = 100) => {
    const v = params.get(name);
    if (v === null || v === "") return undefined;
    return v.length > max ? bad(`${name} must be at most ${max} characters`) : v;
  };
  const date = (name: string) => {
    const v = text(name);
    return v !== undefined && !isDate(v) ? bad(`${name} must look like 2026-01-31`) : v;
  };
  const uuid = (name: string) => {
    const v = text(name);
    return v !== undefined && !isUuid(v) ? bad(`${name} must be a UUID`) : v;
  };
  const rawLimit = params.get("limit");
  const limit = rawLimit === null ? AUDIT_DEFAULT_LIMIT : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > AUDIT_MAX_LIMIT) bad(`limit must be an integer between 1 and ${AUDIT_MAX_LIMIT}`);
  const query: AuditLogQuery = {
    actorUserId: uuid("actorUserId"),
    agentLabel: text("agentLabel"),
    tokenId: uuid("tokenId"),
    action: text("action"),
    entityType: text("entityType"),
    from: date("from"),
    to: date("to"),
    cursor: text("cursor", 200),
    limit,
  };
  decodeCursor(query.cursor);
  return query;
}

/** The cursor carries the row's timestamp as Postgres text, so microseconds survive. */
const encodeCursor = (createdAt: string, id: string) => Buffer.from(JSON.stringify([createdAt, id])).toString("base64url");

function decodeCursor(cursor: string | undefined): [string, string] | null {
  if (!cursor) return null;
  try {
    const [ts, id] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as [string, string];
    if (typeof ts === "string" && typeof id === "string" && isUuid(id) && !Number.isNaN(Date.parse(ts))) return [ts, id];
  } catch {
    // falls through to the error below
  }
  return bad("cursor is not valid");
}

const SECRET_KEY = /secret|token|password|hash|key/i;
const MAX_DETAIL_KEYS = 8;

const MAX_DETAIL_CHARS = 120;
const idKey = (key: string, value: unknown): value is string => key.endsWith("Id") && typeof value === "string" && isUuid(value);

const isEmpty = (v: unknown) => v === null || v === undefined || v === false;
const MINOR = /Minor$/;
const keyName = (key: string) => enumLabel("auditKey", key.replace(MINOR, "").replace(/Id$/, ""));
const currencyOf = (o: Record<string, unknown>): string | undefined => {
  if (typeof o.currency === "string") return o.currency;
  return Object.values(o).map((v) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>).currency : undefined)).find((c): c is string => typeof c === "string");
};

/** Plain text for a payload value. Objects and lists read as "name: value" pairs; ids, empty and false values are left out. */
function plain(value: unknown, currency?: string): string {
  if (Array.isArray(value)) return value.map((v) => plain(v, currency)).filter(Boolean).join(", ");
  if (value !== null && typeof value === "object") {
    const o = value as Record<string, unknown>;
    const cur = typeof o.currency === "string" ? o.currency : currency;
    const hasMoney = Object.keys(o).some((k) => MINOR.test(k) && typeof o[k] === "number");
    return Object.entries(o)
      .filter(([k, v]) => !idKey(k, v) && !isEmpty(v) && !(hasMoney && k === "currency"))
      .map(([k, v]) => `${keyName(k)}: ${MINOR.test(k) && typeof v === "number" && Number.isInteger(v) && cur ? formatMoney(v, cur) : plain(v, cur)}`)
      .join(", ");
  }
  return String(value);
}

/** Cut at a separator so no word is split. */
function shorten(text: string): string {
  if (text.length <= MAX_DETAIL_CHARS) return text;
  const head = text.slice(0, MAX_DETAIL_CHARS);
  const cut = Math.max(head.lastIndexOf(", "), head.lastIndexOf(" "));
  return `${(cut > MAX_DETAIL_CHARS / 3 ? head.slice(0, cut) : head).replace(/[,\s]+$/, "")}…`;
}

/** Drops anything secret-looking, empty or false; shows an id key as the name it points to (or leaves it out); writes Minor amounts as money
 *  when a currency is known; names common keys from the catalog; and writes the rest as short plain text. */
export function publicDetail(payload: Record<string, unknown> | null, names: Map<string, string> = new Map(), currency?: string): Record<string, string> {
  if (!payload) return {};
  const cur = currency ?? currencyOf(payload);
  return Object.fromEntries(
    Object.entries(payload)
      .filter(([key, value]) => !SECRET_KEY.test(key) && !isEmpty(value))
      .flatMap(([key, value]): [string, string][] => {
        if (idKey(key, value)) return names.has(value) ? [[keyName(key), names.get(value)!]] : [];
        if (MINOR.test(key) && typeof value === "number" && Number.isInteger(value)) return [[keyName(key), cur ? formatMoney(value, cur) : String(value)]];
        return [[keyName(key), shorten(plain(value, cur))]];
      })
      .slice(0, MAX_DETAIL_KEYS),
  );
}

async function nameIds(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const [people, vendors, offers] = await Promise.all([
    db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)),
    db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(inArray(suppliers.id, ids)),
    db.select({ id: quotes.id, name: suppliers.name }).from(quotes).innerJoin(suppliers, eq(suppliers.id, quotes.supplierId)).where(inArray(quotes.id, ids)),
  ]);
  return new Map([...people, ...vendors, ...offers].map((r) => [r.id, r.name]));
}

function filters(q: AuditLogQuery): SQL[] {
  const cursor = decodeCursor(q.cursor);
  const conds: (SQL | undefined)[] = [
    q.actorUserId ? eq(auditEvents.actorUserId, q.actorUserId) : undefined,
    q.agentLabel ? sql`${auditEvents.payload}->'token'->>'label' = ${q.agentLabel}` : undefined,
    q.tokenId ? sql`${auditEvents.payload}->'token'->>'id' = ${q.tokenId}` : undefined,
    q.action ? eq(auditEvents.action, q.action) : undefined,
    q.entityType ? eq(auditEvents.entityType, q.entityType) : undefined,
    q.from ? sql`${auditEvents.createdAt} >= ${q.from}::date` : undefined,
    q.to ? sql`${auditEvents.createdAt} < (${q.to}::date + 1)` : undefined,
    cursor ? sql`(${auditEvents.createdAt}, ${auditEvents.id}) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)` : undefined,
  ];
  return conds.filter((c): c is SQL => c !== undefined);
}

export async function listAuditLog(q: AuditLogQuery) {
  const rows = await db
    .select({
      id: auditEvents.id,
      createdAt: auditEvents.createdAt,
      cursorTs: sql<string>`${auditEvents.createdAt}::text`,
      entityType: auditEvents.entityType,
      entityId: auditEvents.entityId,
      action: auditEvents.action,
      actorUserId: auditEvents.actorUserId,
      actor: users.name,
      payload: auditEvents.payload,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .where(and(...filters(q)))
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const userNames = await nameIds([...new Set(page.flatMap((r) => Object.entries(r.payload ?? {}).flatMap(([k, v]) => (idKey(k, v) ? [v] : []))))]);
  const last = page[page.length - 1];
  const items = page.map((r) => {
    const token = r.payload?.token as { kind?: string; label?: string | null } | undefined;
    return {
      id: r.id,
      createdAt: r.createdAt,
      entityType: r.entityType,
      entityId: r.entityId,
      action: r.action,
      actorUserId: r.actorUserId,
      actor: r.actor,
      via: token ? { kind: token.kind ?? "user", label: token.label ?? null } : null,
      detail: publicDetail(r.payload, userNames),
    };
  });
  return { items, nextCursor: rows.length > q.limit && last ? encodeCursor(last.cursorTs, last.id) : null };
}
