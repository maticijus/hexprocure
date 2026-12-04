import { describe, it, expect } from "vitest";
import {
  assertArchivable,
  assertValidParent,
  rollupSpend,
  UNCATEGORISED_KEY,
  type CategoryNode,
} from "./categories";

const top: CategoryNode = { id: "it", name: "IT", parentId: null, archived: false };
const child: CategoryNode = { id: "hw", name: "Hardware", parentId: "it", archived: false };
const other: CategoryNode = { id: "fac", name: "Facilities", parentId: null, archived: false };
const tree = [top, child, other];

describe("assertValidParent", () => {
  it("accepts a top-level node and a child of a top-level parent", () => {
    expect(() => assertValidParent(tree, null, null)).not.toThrow();
    expect(() => assertValidParent(tree, null, "it")).not.toThrow();
    expect(() => assertValidParent(tree, "fac", "it")).not.toThrow();
  });

  it("rejects a third level", () => {
    expect(() => assertValidParent(tree, null, "hw")).toThrow(/at most two levels/);
  });

  it("rejects moving a node that has children below another parent", () => {
    expect(() => assertValidParent(tree, "it", "fac")).toThrow(/has children/);
  });

  it("rejects self as parent and a child as the parent of its own parent", () => {
    expect(() => assertValidParent(tree, "it", "it")).toThrow(/own parent/);
    expect(() => assertValidParent(tree, "it", "hw")).toThrow(/at most two levels|has children/);
  });

  it("rejects unknown and archived parents", () => {
    expect(() => assertValidParent(tree, null, "nope")).toThrow(/Parent category not found/);
    const archived = [{ ...top, archived: true }, child];
    expect(() => assertValidParent(archived, null, "it")).toThrow(/archived/);
  });
});

describe("assertArchivable", () => {
  it("blocks archiving a node with active children only", () => {
    expect(() => assertArchivable(tree, "it")).toThrow(/active subcategories/);
    expect(() => assertArchivable([top, { ...child, archived: true }], "it")).not.toThrow();
    expect(() => assertArchivable(tree, "hw")).not.toThrow();
  });
});

describe("rollupSpend", () => {
  const leaves = [
    { categoryId: "hw", currency: "EUR", totalMinor: 700, invoiceIds: ["i1", "i2"] },
    { categoryId: "it", currency: "EUR", totalMinor: 100, invoiceIds: ["i2"] },
    { categoryId: "fac", currency: "EUR", totalMinor: 50, invoiceIds: ["i3"] },
    { categoryId: null, currency: "EUR", totalMinor: 25, invoiceIds: ["i4"] },
    { categoryId: "hw", currency: "USD", totalMinor: 9, invoiceIds: ["i5"] },
  ];

  it("rolls children into their parent and counts a shared invoice once", () => {
    const rows = rollupSpend(leaves, tree, "top");
    expect(rows).toContainEqual({ categoryId: "it", parentId: null, key: "IT", currency: "EUR", totalMinor: 800, documentCount: 2 });
    expect(rows).toContainEqual({ categoryId: "it", parentId: null, key: "IT", currency: "USD", totalMinor: 9, documentCount: 1 });
  });

  it("keeps leaves apart with a path key at leaf level", () => {
    const rows = rollupSpend(leaves, tree, "leaf").filter((r) => r.currency === "EUR");
    expect(rows.map((r) => r.key)).toEqual(["IT / Hardware", "IT", "Facilities", UNCATEGORISED_KEY]);
  });

  it("puts spend without a category in the Uncategorised bucket and conserves the total", () => {
    const rows = rollupSpend(leaves, tree, "top");
    const bucket = rows.find((r) => r.categoryId === null);
    expect(bucket).toMatchObject({ key: UNCATEGORISED_KEY, parentId: null, totalMinor: 25, documentCount: 1 });
    const eur = rows.filter((r) => r.currency === "EUR").reduce((s, r) => s + r.totalMinor, 0);
    expect(eur).toBe(975);
  });

  it("treats a category missing from the tree as uncategorised", () => {
    const rows = rollupSpend([{ categoryId: "gone", currency: "EUR", totalMinor: 5, invoiceIds: ["i9"] }], tree, "top");
    expect(rows).toEqual([{ categoryId: null, parentId: null, key: UNCATEGORISED_KEY, currency: "EUR", totalMinor: 5, documentCount: 1 }]);
  });
});
