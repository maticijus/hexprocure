import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { idempotencyKeys } from "@/lib/db/schema";
import type { Actor } from "./helpers";

const MAX_KEY_LENGTH = 200;

const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status });

/** Replay protection for agent retries. Applies only to token requests that send
 *  an Idempotency-Key. The key is claimed with an insert before the handler runs,
 *  so concurrent retries cannot both execute. Only successful responses are kept;
 *  a failed attempt releases the key so a corrected retry can proceed. */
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

  const claimed = await db
    .insert(idempotencyKeys)
    .values({ tokenId, key, requestHash })
    .onConflictDoNothing()
    .returning();
  if (claimed.length === 0) return replay(tokenId, key, requestHash);

  const release = () => db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.tokenId, tokenId), eq(idempotencyKeys.key, key)));
  try {
    const response = await handler();
    if (response.status >= 400) {
      await release();
      return response;
    }
    await db
      .update(idempotencyKeys)
      .set({ statusCode: response.status, response: await response.clone().json() })
      .where(and(eq(idempotencyKeys.tokenId, tokenId), eq(idempotencyKeys.key, key)));
    return response;
  } catch (error) {
    await release();
    throw error;
  }
}

async function replay(tokenId: string, key: string, requestHash: string) {
  const [row] = await db
    .select()
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.tokenId, tokenId), eq(idempotencyKeys.key, key)));
  if (!row) return fail(409, "INVALID_STATE", "Idempotency key was just released, retry");
  if (row.requestHash !== requestHash) {
    return fail(422, "VALIDATION", "Idempotency-Key was already used for a different request");
  }
  if (row.statusCode === null) return fail(409, "INVALID_STATE", "A request with this Idempotency-Key is still running");
  return NextResponse.json(row.response, { status: row.statusCode, headers: { "idempotent-replay": "true" } });
}
