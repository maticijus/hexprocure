import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiTokens, users } from "@/lib/db/schema";
import { audit, DomainError, ORDER_ROLES } from "./p2p/shared";
import { isKnownScope, LEGACY_FULL_SCOPE } from "@/domain/scopes";
import { SUPPORTED_CURRENCIES } from "@/lib/format";
import { MAX_PG_INT } from "@/lib/api/validate";

const TOKEN_PREFIX = "hxp_";

function hashToken(plaintext: string): string {
  return createHash("sha256").update(plaintext).digest("hex");
}

export interface AutoApproveInput {
  limitMinor?: unknown;
  dailyLimitMinor?: unknown;
  currency?: unknown;
}

export interface CreateApiTokenInput {
  name: string;
  userId: string;
  /** The ADMIN who minted it; defaults to the owner. */
  createdBy?: string;
  kind?: "user" | "agent";
  agentLabel?: string;
  scopes?: unknown;
  autoApprove?: AutoApproveInput;
}

export interface TokenContext {
  id: string;
  kind: "user" | "agent";
  agentLabel: string | null;
  scopes: string[];
  limits: { limitMinor: number; dailyLimitMinor: number; currency: string } | null;
}

const validMinor = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) <= MAX_PG_INT;

function parseAutoApprove(input: AutoApproveInput) {
  const { limitMinor, dailyLimitMinor, currency } = input;
  if (!validMinor(limitMinor) || !validMinor(dailyLimitMinor)) {
    throw new DomainError("VALIDATION", `Auto-approve limits must be positive integers up to ${MAX_PG_INT}`);
  }
  if (dailyLimitMinor < limitMinor) {
    throw new DomainError("VALIDATION", "Daily auto-approve limit must be at least the per-order limit");
  }
  if (!(SUPPORTED_CURRENCIES as readonly unknown[]).includes(currency)) {
    throw new DomainError("VALIDATION", `Auto-approve currency must be one of ${SUPPORTED_CURRENCIES.join(", ")}`);
  }
  return { limitMinor, dailyLimitMinor, currency: currency as string };
}

function parseScopes(input: CreateApiTokenInput): string[] {
  const agent = input.kind === "agent";
  if (input.scopes === undefined && !agent) return [LEGACY_FULL_SCOPE];
  if (!Array.isArray(input.scopes) || (agent && input.scopes.length === 0)) {
    throw new DomainError("VALIDATION", "scopes must be a non-empty array");
  }
  const unknown = input.scopes.filter((x) => !isKnownScope(x));
  if (unknown.length > 0) throw new DomainError("VALIDATION", `Unknown scopes: ${unknown.map(String).join(", ")}`);
  return [...new Set(input.scopes as string[])];
}

export async function createApiToken(input: CreateApiTokenInput) {
  if (!input.name?.trim()) {
    throw new DomainError("VALIDATION", "Token name is required");
  }
  const agent = input.kind === "agent";
  if (input.kind !== undefined && input.kind !== "user" && !agent) {
    throw new DomainError("VALIDATION", "kind must be user or agent");
  }
  if (!agent && (input.autoApprove !== undefined || input.agentLabel !== undefined)) {
    throw new DomainError("VALIDATION", "Agent label and auto-approve limits need kind=agent");
  }
  if (agent && !input.agentLabel?.trim()) {
    throw new DomainError("VALIDATION", "agentLabel is required for agent tokens");
  }
  const scopes = parseScopes(input);
  const limits = input.autoApprove === undefined ? null : parseAutoApprove(input.autoApprove);
  const [user] = await db.select().from(users).where(eq(users.id, input.userId));
  if (!user) throw new DomainError("NOT_FOUND", "User not found");
  if (limits && !ORDER_ROLES.has(user.role)) {
    throw new DomainError("VALIDATION", "Auto-approve limits need an owner who may create purchase orders (MANAGER, FINANCE or ADMIN)");
  }

  const plaintext = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const createdBy = input.createdBy ?? input.userId;
  const row = await db.transaction(async (tx) => {
    const [created] = await tx
    .insert(apiTokens)
    .values({
      name: input.name.trim(),
      tokenHash: hashToken(plaintext),
      userId: input.userId,
      createdBy,
      kind: agent ? "agent" : "user",
      agentLabel: agent ? input.agentLabel!.trim() : null,
      scopes,
      autoApproveLimitMinor: limits?.limitMinor ?? null,
      autoApproveDailyLimitMinor: limits?.dailyLimitMinor ?? null,
      autoApproveCurrency: limits?.currency ?? null,
    })
    .returning();
    await audit(tx, "api_token", created.id, "API_TOKEN_CREATED", createdBy, {
      ownerUserId: input.userId,
      kind: created.kind,
      agentLabel: created.agentLabel,
      scopes,
      autoApprove: limits,
    });
    return created;
  });

  return { id: row.id, name: row.name, plaintext };
}

export function toTokenContext(row: typeof apiTokens.$inferSelect): TokenContext {
  const hasLimits =
    row.autoApproveLimitMinor !== null && row.autoApproveDailyLimitMinor !== null && row.autoApproveCurrency !== null;
  return {
    id: row.id,
    kind: row.kind,
    agentLabel: row.agentLabel,
    scopes: row.scopes,
    limits: hasLimits
      ? { limitMinor: row.autoApproveLimitMinor!, dailyLimitMinor: row.autoApproveDailyLimitMinor!, currency: row.autoApproveCurrency! }
      : null,
  };
}

export async function verifyApiToken(
  plaintext: string,
): Promise<{ id: string; name: string; email: string; role: string; token: TokenContext } | null> {
  if (!plaintext.startsWith(TOKEN_PREFIX)) return null;
  const hash = hashToken(plaintext);

  const [row] = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, hash), isNull(apiTokens.revokedAt)));
  if (!row) return null;

  const [user] = await db.select().from(users).where(eq(users.id, row.userId));
  if (!user) return null;

  await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id));

  return { id: user.id, name: user.name, email: user.email, role: user.role, token: toTokenContext(row) };
}

/** The caller's own tokens plus every agent token, so an ADMIN sees what each agent may do. */
export async function listApiTokens(userId: string) {
  return db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      createdAt: apiTokens.createdAt,
      lastUsedAt: apiTokens.lastUsedAt,
      revokedAt: apiTokens.revokedAt,
      kind: apiTokens.kind,
      agentLabel: apiTokens.agentLabel,
      scopes: apiTokens.scopes,
      userId: apiTokens.userId,
      autoApproveLimitMinor: apiTokens.autoApproveLimitMinor,
      autoApproveDailyLimitMinor: apiTokens.autoApproveDailyLimitMinor,
      autoApproveCurrency: apiTokens.autoApproveCurrency,
    })
    .from(apiTokens)
    .where(or(eq(apiTokens.userId, userId), eq(apiTokens.kind, "agent")))
    .orderBy(desc(apiTokens.createdAt));
}

export async function revokeApiToken(tokenId: string): Promise<void> {
  await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(eq(apiTokens.id, tokenId));
}
