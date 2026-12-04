export const SCOPES = [
  "requisitions:read",
  "requisitions:write",
  "purchase-orders:read",
  "purchase-orders:write",
  "receipts:write",
  "invoices:read",
  "invoices:write",
  "suppliers:read",
  "analytics:read",
  "sourcing:read",
  "sourcing:write",
  "contracts:read",
  "contracts:write",
  "master-data:write",
] as const;

export type Scope = (typeof SCOPES)[number];

/** Stored on tokens that existed before scopes. Written only by the migration or
 *  by creating a plain user token; never accepted as input. Grants the owner's
 *  full role, exactly as before. */
export const LEGACY_FULL_SCOPE = "legacy:full";

export function isKnownScope(value: unknown): value is Scope {
  return typeof value === "string" && (SCOPES as readonly string[]).includes(value);
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const SIMPLE: Record<string, [read: Scope, write: Scope]> = {
  requisitions: ["requisitions:read", "requisitions:write"],
  "purchase-orders": ["purchase-orders:read", "purchase-orders:write"],
  invoices: ["invoices:read", "invoices:write"],
  sourcing: ["sourcing:read", "sourcing:write"],
  contracts: ["contracts:read", "contracts:write"],
};

/** Scope a token needs for a request. `path` is relative to /api/v1. Null means
 *  no scope covers it (approvals, budgets, approval rules, auth, attachments...):
 *  scoped tokens are refused, so a new route is closed to agents by default. */
export function requiredScope(method: string, path: string): Scope | null {
  const [resource, , action] = path.split("/").filter(Boolean);
  const read = READ_METHODS.has(method.toUpperCase());
  if (!resource) return null;
  if (resource === "requisitions" && action === "order") return "purchase-orders:write";
  if (resource === "purchase-orders" && action === "receipts" && !read) return "receipts:write";
  const simple = SIMPLE[resource];
  if (simple) return read ? simple[0] : simple[1];
  if (resource === "analytics") return read ? "analytics:read" : null;
  if (resource === "meta") return read ? "requisitions:read" : null;
  if (resource === "suppliers") return read ? "suppliers:read" : "master-data:write";
  if (resource === "cost-centers") return read ? "requisitions:read" : "master-data:write";
  return null;
}

export function tokenAllows(scopes: readonly string[], method: string, path: string): boolean {
  if (scopes.includes(LEGACY_FULL_SCOPE)) return true;
  const needed = requiredScope(method, path);
  return needed !== null && scopes.includes(needed);
}
