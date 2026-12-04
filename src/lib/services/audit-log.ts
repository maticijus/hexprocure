import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditEvents, users } from "@/lib/db/schema";
import { isUuid } from "@/lib/ids";
import { t } from "@/lib/i18n";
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

/** Drops the token attribution and anything secret-looking; keeps the rest as plain values. */
const USER_KEYS = ["ownerUserId", "userId"];
const userRef = (key: string, value: unknown): value is string => USER_KEYS.includes(key) && typeof value === "string" && isUuid(value);

export function publicDetail(payload: Record<string, unknown> | null, userNames: Map<string, string> = new Map()): Record<string, string> {
  if (!payload) return {};
  return Object.fromEntries(
    Object.entries(payload)
      .filter(([key]) => !SECRET_KEY.test(key))
      .slice(0, MAX_DETAIL_KEYS)
      .map(([key, value]) => {
        if (userRef(key, value)) return [key, userNames.get(value) ?? t("audit_log.unknown_user")];
        const text =
          typeof value === "string" ? value
          : Array.isArray(value) && value.every((v) => typeof v === "string" || typeof v === "number") ? value.join(", ")
          : JSON.stringify(value);
        return [key, text.length > 120 ? `${text.slice(0, 117)}...` : text];
      }),
  );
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
  const refs = [...new Set(page.flatMap((r) => Object.entries(r.payload ?? {}).flatMap(([k, v]) => (userRef(k, v) ? [v] : []))))];
  const userNames = new Map(
    refs.length ? (await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, refs))).map((u) => [u.id, u.name]) : [],
  );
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
