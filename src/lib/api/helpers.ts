import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { getAuthSecret } from "@/lib/auth-secret";
import { verifySessionToken, SESSION_COOKIE } from "@/lib/auth";
import { verifyApiToken, type TokenContext } from "@/lib/services/api-tokens";
import { beginActorContext } from "@/lib/services/actor-context";
import { requiredScope, tokenAllows } from "@/domain/scopes";
import { isSessionLive } from "@/lib/services/sessions";
import { DomainError } from "@/lib/services/p2p";

const STATUS_BY_CODE: Record<DomainError["code"], number> = {
  VALIDATION: 400,
  NOT_FOUND: 404,
  INVALID_STATE: 409,
  BUDGET_EXCEEDED: 422,
  FORBIDDEN: 403,
  LLM_UNAVAILABLE: 503,
  LICENSE_REQUIRED: 402,
};

export function errorToResponse(error: unknown) {
  if (error instanceof DomainError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message, details: error.details } },
      { status: STATUS_BY_CODE[error.code] },
    );
  }
  console.error("Unhandled API error", error);
  return NextResponse.json(
    { error: { code: "INTERNAL", message: "Internal server error" } },
    { status: 500 },
  );
}

export function readSessionCookie(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=");
  }
  return null;
}

const API_PREFIX = "/api/v1";

function apiPath(request: Request): string {
  const { pathname } = new URL(request.url);
  return pathname.startsWith(`${API_PREFIX}/`) ? pathname.slice(API_PREFIX.length) : "";
}

/** The one place a token's scopes are enforced: every route resolves its caller
 *  here, and a token request needs the scope for its resource and method. The
 *  owner's role checks in the routes and services still apply on top, so the
 *  effective permission is role AND scope. A request that presents a token never
 *  falls back to a session cookie. */
async function actorFromToken(request: Request, plaintext: string) {
  const resolved = await verifyApiToken(plaintext);
  if (!resolved) {
    throw new DomainError("FORBIDDEN", "Invalid or revoked API token");
  }
  const path = apiPath(request);
  if (!tokenAllows(resolved.token.scopes, request.method, path)) {
    const needed = requiredScope(request.method, path);
    throw new DomainError("FORBIDDEN", needed ? `Token lacks scope ${needed}` : "Token cannot call this endpoint");
  }
  const [user] = await db.select().from(users).where(eq(users.id, resolved.id));
  if (!user) throw new DomainError("NOT_FOUND", "Unknown user");
  return { user, token: resolved.token };
}

export type Actor = typeof users.$inferSelect & { token: TokenContext | null };

export function getActor(request: Request): Promise<Actor> {
  const holder = beginActorContext();
  return resolveActor(request).then((actor) => {
    if (actor.token) {
      holder.token = { id: actor.token.id, kind: actor.token.kind, label: actor.token.agentLabel };
    }
    return actor;
  });
}

async function resolveActor(request: Request): Promise<Actor> {
  // machine path first: Authorization: Bearer hxp_...
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer hxp_")) {
    const { user, token } = await actorFromToken(request, authHeader.slice("Bearer ".length));
    return { ...user, token };
  }

  const token = readSessionCookie(request);
  if (!token) {
    throw new DomainError("FORBIDDEN", "Authentication required");
  }
  const payload = verifySessionToken(token, getAuthSecret());
  if (!payload || !(await isSessionLive(token))) {
    throw new DomainError("FORBIDDEN", "Invalid or expired session");
  }
  const [user] = await db.select().from(users).where(eq(users.id, payload.userId));
  if (!user) {
    throw new DomainError("NOT_FOUND", "Unknown user");
  }
  return { ...user, token: null };
}

export async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new DomainError("INVALID_STATE", "Invalid JSON body");
  }
}
