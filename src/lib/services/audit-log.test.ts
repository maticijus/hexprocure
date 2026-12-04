import { describe, it, expect } from "vitest";
import { publicDetail } from "./audit-log";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("publicDetail", () => {
  it("shows the name behind an id key and drops an id it cannot name", () => {
    const names = new Map([[A, "Harbor Rope Co"]]);
    expect(publicDetail({ supplierId: A, quoteId: B, total: 5 }, names)).toEqual({ supplierId: "Harbor Rope Co", total: "5" });
  });

  it("writes nested objects and lists as key: value pairs, never raw JSON", () => {
    const text = publicDetail({ autoApprove: { currency: "EUR", limitMinor: 50000 }, scopes: ["a:read", "b:write"] });
    expect(text.autoApprove).toBe("currency: EUR, limitMinor: 50000");
    expect(text.scopes).toBe("a:read, b:write");
    expect(Object.values(text).join(" ")).not.toContain("{");
  });

  it("leaves ids out of nested objects too", () => {
    const text = publicDetail({ exceptions: [{ type: "PRICE_MISMATCH", poLineId: A, figures: { actual: 9900, expected: 8900 } }] });
    expect(text.exceptions).toBe("type: PRICE_MISMATCH, figures: actual: 9900, expected: 8900");
  });

  it("cuts long text at a separator and adds an ellipsis, never mid-word", () => {
    const long = Array.from({ length: 40 }, (_, i) => `scope${i}:write`).join(", ");
    const out = publicDetail({ scopes: long }).scopes;
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(121);
    expect(out.slice(0, -1)).toMatch(/scope\d+:write$/);
  });
});

describe("publicDetail money, omitted values and key names", () => {
  it("writes Minor keys as money when the row's currency is known", () => {
    const out = publicDetail({ totalMinor: 82500 }, new Map(), "EUR");
    expect(out).toEqual({ totalMinor: "€825.00" });
  });

  it("uses a currency inside a nested object, and does not show that currency as a field of its own", () => {
    const out = publicDetail({ autoApprove: { currency: "EUR", limitMinor: 50000, dailyLimitMinor: 100000 } });
    expect(out.autoApprove).toBe("limit: €500.00, dailyLimit: €1,000.00");
  });

  it("shows a plain number without the Minor suffix when no currency is known", () => {
    expect(publicDetail({ limitMinor: 50000 }).limitMinor).toBe("50000");
  });

  it("leaves out null and false values, top level and nested", () => {
    const out = publicDetail({ replaced: false, previousValidUntil: null, validUntil: "2027-12-31", nested: { a: null, b: false, c: 1 } });
    expect(Object.keys(out)).toEqual(["validUntil", "nested"]);
    expect(out.nested).toBe("c: 1");
  });

  it("keeps the raw key as the field name; the page maps common ones to labels", () => {
    expect(Object.keys(publicDetail({ somethingNew: "x" }))).toEqual(["somethingNew"]);
  });
});

