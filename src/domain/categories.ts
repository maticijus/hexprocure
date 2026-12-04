export const UNCATEGORISED_KEY = "Uncategorised";

export interface CategoryNode {
  id: string;
  name: string;
  parentId: string | null;
  archived: boolean;
}

/** Two levels at most: a parent must be a live top-level node, and a node that
 *  already has children cannot move below another one. `nodeId` is null for a
 *  node that does not exist yet. */
export function assertValidParent(nodes: CategoryNode[], nodeId: string | null, parentId: string | null): void {
  if (parentId === null) return;
  if (parentId === nodeId) throw new Error("A category cannot be its own parent");
  const parent = nodes.find((n) => n.id === parentId);
  if (!parent) throw new Error("Parent category not found");
  if (parent.archived) throw new Error("Parent category is archived");
  if (parent.parentId !== null) throw new Error("Categories nest at most two levels");
  if (nodeId !== null && nodes.some((n) => n.parentId === nodeId)) {
    throw new Error("A category that has children cannot become a child");
  }
}

export function assertArchivable(nodes: CategoryNode[], nodeId: string): void {
  if (nodes.some((n) => n.parentId === nodeId && !n.archived)) {
    throw new Error("Archive the active subcategories first");
  }
}

export interface SpendLeaf {
  categoryId: string | null;
  currency: string;
  totalMinor: number;
  invoiceIds: string[];
}

export interface CategorySpendRow {
  categoryId: string | null;
  parentId: string | null;
  key: string;
  currency: string;
  totalMinor: number;
  documentCount: number;
}

type Level = "top" | "leaf";

function target(categoryId: string | null, byId: Map<string, CategoryNode>, level: Level) {
  const node = categoryId === null ? undefined : byId.get(categoryId);
  if (!node) return { categoryId: null, parentId: null, key: UNCATEGORISED_KEY };
  const parent = node.parentId === null ? undefined : byId.get(node.parentId);
  if (level === "top") {
    const root = parent ?? node;
    return { categoryId: root.id, parentId: null, key: root.name };
  }
  return { categoryId: node.id, parentId: parent?.id ?? null, key: parent ? `${parent.name} / ${node.name}` : node.name };
}

/** Folds per-category spend into rows per currency. Invoices are kept as sets so
 *  one invoice that spans sibling categories counts once in their parent. */
export function rollupSpend(leaves: SpendLeaf[], nodes: CategoryNode[], level: Level): CategorySpendRow[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = new Map<string, CategorySpendRow & { invoices: Set<string> }>();
  for (const leaf of leaves) {
    const t = target(leaf.categoryId, byId, level);
    const id = `${t.categoryId}|${leaf.currency}`;
    const row = groups.get(id) ?? { ...t, currency: leaf.currency, totalMinor: 0, documentCount: 0, invoices: new Set<string>() };
    row.totalMinor += leaf.totalMinor;
    for (const i of leaf.invoiceIds) row.invoices.add(i);
    groups.set(id, row);
  }
  return [...groups.values()]
    .map(({ invoices, ...row }) => ({ ...row, documentCount: invoices.size }))
    .sort((a, b) => b.totalMinor - a.totalMinor || a.key.localeCompare(b.key));
}
