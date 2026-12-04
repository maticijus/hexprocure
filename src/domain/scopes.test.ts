import { describe, it, expect } from "vitest";
import { SCOPES, LEGACY_FULL_SCOPE, isKnownScope, requiredScope, tokenAllows } from "./scopes";

describe("scope list", () => {
  it("is the fixed list", () => {
    expect(SCOPES).toEqual([
      "requisitions:read", "requisitions:write", "purchase-orders:read", "purchase-orders:write",
      "receipts:write", "invoices:read", "invoices:write", "suppliers:read", "analytics:read",
      "sourcing:read", "sourcing:write", "contracts:read", "contracts:write", "master-data:write",
    ]);
  });
  it("rejects unknown strings and the legacy marker", () => {
    expect(isKnownScope("requisitions:read")).toBe(true);
    expect(isKnownScope("requisitions:admin")).toBe(false);
    expect(isKnownScope(LEGACY_FULL_SCOPE)).toBe(false);
    expect(isKnownScope(42)).toBe(false);
  });
});

describe("requiredScope", () => {
  it.each([
    ["GET", "/requisitions", "requisitions:read"],
    ["POST", "/requisitions", "requisitions:write"],
    ["POST", "/requisitions/abc/submit", "requisitions:write"],
    ["POST", "/requisitions/abc/order", "purchase-orders:write"],
    ["GET", "/purchase-orders/abc/pdf", "purchase-orders:read"],
    ["POST", "/purchase-orders/abc/send", "purchase-orders:write"],
    ["POST", "/purchase-orders/abc/receipts", "receipts:write"],
    ["GET", "/purchase-orders/abc/receipts", "purchase-orders:read"],
    ["GET", "/invoices/abc", "invoices:read"],
    ["POST", "/invoices/abc/approve", "invoices:write"],
    ["GET", "/suppliers", "suppliers:read"],
    ["POST", "/suppliers", "master-data:write"],
    ["POST", "/suppliers/import", "master-data:write"],
    ["PATCH", "/cost-centers/abc", "master-data:write"],
    ["GET", "/cost-centers", "requisitions:read"],
    ["GET", "/meta/options", "requisitions:read"],
    ["GET", "/analytics/spend", "analytics:read"],
    ["GET", "/sourcing/rfqs", "sourcing:read"],
    ["POST", "/contracts", "contracts:write"],
  ])("%s %s -> %s", (method, path, scope) => {
    expect(requiredScope(method, path)).toBe(scope);
  });

  it.each([
    ["POST", "/approvals/abc/decide"],
    ["PATCH", "/approval-rules/abc"],
    ["POST", "/budgets"],
    ["GET", "/budgets"],
    ["POST", "/auth/tokens"],
    ["GET", "/auth/tokens"],
    ["POST", "/users/abc/sessions/revoke"],
    ["GET", "/license"],
    ["POST", "/integrations/dispatch"],
    ["POST", "/attachments"],
    ["POST", "/order-templates/run"],
    ["GET", "/nothing-here"],
    ["GET", ""],
  ])("%s %s has no scope (denied for scoped tokens)", (method, path) => {
    expect(requiredScope(method, path)).toBeNull();
  });
});

describe("tokenAllows", () => {
  it("legacy:full allows everything, including unmapped paths", () => {
    expect(tokenAllows([LEGACY_FULL_SCOPE], "POST", "/approvals/x/decide")).toBe(true);
  });
  it("needs the exact scope", () => {
    expect(tokenAllows(["requisitions:read"], "GET", "/requisitions")).toBe(true);
    expect(tokenAllows(["requisitions:read"], "POST", "/requisitions")).toBe(false);
    expect(tokenAllows([], "GET", "/requisitions")).toBe(false);
  });
  it("write does not imply read", () => {
    expect(tokenAllows(["invoices:write"], "GET", "/invoices")).toBe(false);
  });
  it("denies unmapped paths for scoped tokens", () => {
    expect(tokenAllows([...SCOPES], "POST", "/approvals/x/decide")).toBe(false);
  });
});
