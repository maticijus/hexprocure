import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ApiClient } from "../api.js";
import type { Named } from "../lookup.js";
import type { MissingField } from "./resolve.js";
import { resolveField } from "./resolve.js";
import { ok, registerRead } from "./shared.js";

export function registerCategoryTools(server: McpServer, client: ApiClient) {
  registerRead(
    server,
    "list_categories",
    "List the spend categories (a two-level tree: name, short code, parentId). Use the exact name or id as `category` on a draft_requisition line. Needs categories:read.",
    {},
    async () => ok(await client.get("/categories")),
  );
}

/** Resolves each line's optional `category` by exact id or exact name; fetches the tree only when a line asks. */
export async function resolveLineCategories(client: ApiClient, lines: { category?: string }[]) {
  const ids = new Map<number, string>();
  const missing: MissingField[] = [];
  if (!lines.some((l) => l.category !== undefined)) return { ids, missing };
  const tree = ((await client.get("/categories")) as { categories: Named[] }).categories;
  lines.forEach((l, i) => {
    if (l.category === undefined) return;
    const r = resolveField(`lines[${i}].category`, "category", l.category, tree);
    if (r.item) ids.set(i, r.item.id);
    else missing.push(r.missing!);
  });
  return { ids, missing };
}
