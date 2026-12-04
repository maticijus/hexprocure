import type { db } from "@/lib/db";
import { auditEvents } from "@/lib/db/schema";
import { currentTokenAttribution } from "@/lib/services/actor-context";

export class DomainError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "INVALID_STATE"
      | "BUDGET_EXCEEDED"
      | "FORBIDDEN"
      | "LLM_UNAVAILABLE"
      | "LICENSE_REQUIRED"
      | "VALIDATION"
      | "UNAUTHENTICATED",
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** Roles allowed to turn an approved requisition into a purchase order. */
export const ORDER_ROLES: ReadonlySet<string> = new Set(["MANAGER", "FINANCE", "ADMIN"]);

export type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

function withToken(payload: Record<string, unknown> | undefined) {
  const token = currentTokenAttribution();
  if (!token || (payload && "token" in payload)) return payload;
  return { ...payload, token };
}

export async function audit(
  tx: DbOrTx,
  entityType: string,
  entityId: string,
  action: string,
  actorUserId?: string | null,
  payload?: Record<string, unknown>,
) {
  await tx.insert(auditEvents).values({
    entityType,
    entityId,
    action,
    actorUserId: actorUserId ?? null,
    payload: withToken(payload),
  });
}

type PgError = { code?: string; constraint?: string };

export function pgError(error: unknown): PgError {
  return (error as { cause?: PgError }).cause ?? (error as PgError);
}

export function pgErrorCode(error: unknown): string | undefined {
  return (error as PgError).code ?? pgError(error).code;
}

type TxCallback = Parameters<typeof db.transaction>[0];
export type Tx = Parameters<TxCallback>[0];
