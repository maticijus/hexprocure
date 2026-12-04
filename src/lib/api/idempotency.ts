import { createHash } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { idempotencyKeys } from "@/lib/db/schema";
import type { Actor } from "./helpers";

const MAX_KEY_LENGTH = 200;
/** A claim whose handler never finished (crash) can be taken over after this long. */
const IN_FLIGHT_MINUTES = 10;
const COMPLETED_HOURS = 24;

const SUPPORTED: readonly (readonly [string, string])[] = [
  ["POST", "/requisitions"],
  ["POST", "/categories"],
  ["POST", "/requisitions/:id/submit"],
  ["POST", "/requisitions/:id/order"],
  ["POST", "/purchase-orders/:id/receipts"],
  ["POST", "/invoices"],
  ["POST", "/rfqs"],
  ["POST", "/rfqs/:id/quotes"],
  ["POST", "/rfqs/:id/award"],
  ["POST", "/contracts"],
];

export function supportsIdempotency(method: string, path: string): boolean {
  const actual = path.split("/").filter(Boolean);
  return SUPPORTED.some(([m, pattern]) => {
    const parts = pattern.split("/").filter(Boolean);
    return m === method.toUpperCase() && parts.length === actual.length && parts.every((p, i) => p === ":id" || p === actual[i]);
  });
}

const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status });

const claimed = (tokenId: string, key: string) => and(eq(idempotencyKeys.tokenId, tokenId), eq(idempotencyKeys.key, key));

/** Opportunistic cleanup on every claim, no scheduler: finished keys live 24h,
 *  claims that never finished 10 minutes. */
async function purgeExpired() {
  await db.delete(idempotencyKeys).where(
    or(
      lt(idempotencyKeys.createdAt, sql`now() - interval '${sql.raw(String(COMPLETED_HOURS))} hours'`),
      and(isNull(idempotencyKeys.statusCode), lt(idempotencyKeys.createdAt, sql`now() - interval '${sql.raw(String(IN_FLIGHT_MINUTES))} minutes'`)),
    ),
  );
}

/** Replay protection for agent retries. Applies only to token requests that send
 *  an Idempotency-Key. The key is claimed with an insert before the handler runs,
 *  so concurrent retries cannot both execute. Only successful responses are kept.
 *  A failed attempt releases the key so a corrected retry can proceed; once the
 *  handler has succeeded the key is never released, even if storing the response
 *  fails, so a retry cannot repeat a committed write. */
export async function withIdempotency(
  request: Request,
  actor: Actor,
  handler: () => Promise<Response>,
): Promise<Response> {
  const key = request.headers.get("idempotency-key");
  if (!actor.token || key === null) return handler();
  if (!key.trim() || key.length > MAX_KEY_LENGTH) {
    return fail(400, "VALIDATION", `Idempotency-Key must be 1 to ${MAX_KEY_LENGTH} characters`);
  }
  const tokenId = actor.token.id;
  const requestHash = createHash("sha256")
    .update(`${request.method} ${new URL(request.url).pathname}\n${await request.clone().text()}`)
    .digest("hex");

  await purgeExpired();
  const claim = await db.insert(idempotencyKeys).values({ tokenId, key, requestHash }).onConflictDoNothing().returning();
  if (claim.length === 0) return replay(tokenId, key, requestHash);

  const release = () => db.delete(idempotencyKeys).where(claimed(tokenId, key));
  let response: Response;
  try {
    response = await handler();
  } catch (error) {
    await release();
    throw error;
  }
  if (response.status >= 400) {
    await release();
    return response;
  }
  await storeResponse(tokenId, key, response);
  return response;
}

async function storeResponse(tokenId: string, key: string, response: Response) {
  try {
    await db
      .update(idempotencyKeys)
      .set({ statusCode: response.status, response: await response.clone().json() })
      .where(claimed(tokenId, key));
  } catch (error) {
    console.error("Idempotency response not stored; key kept so a retry cannot repeat the write", error);
  }
}

async function replay(tokenId: string, key: string, requestHash: string) {
  const [row] = await db.select().from(idempotencyKeys).where(claimed(tokenId, key));
  if (!row) return fail(409, "INVALID_STATE", "Idempotency key was just released, retry");
  if (row.requestHash !== requestHash) {
    return fail(422, "VALIDATION", "Idempotency-Key was already used for a different request");
  }
  if (row.statusCode === null) return fail(409, "INVALID_STATE", "A request with this Idempotency-Key is still running");
  return NextResponse.json(row.response, { status: row.statusCode, headers: { "idempotent-replay": "true" } });
}
