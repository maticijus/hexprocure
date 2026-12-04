// Drives the built MCP server over stdio against a running HexProcure app.
//   HEXPROCURE_URL=http://localhost:3917 HEXPROCURE_TOKEN=hxp_... npx tsx scripts/smoke.ts
// Needs the seeded demo data (scripts/seed.ts): supplier "Acme Office GmbH", cost center "IT".
// Prints a trimmed transcript; the token is never printed.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const host = new URL(process.env.HEXPROCURE_URL ?? "http://invalid").hostname;
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error("smoke.ts creates real requisitions and purchase orders: it only runs against localhost or 127.0.0.1");
  process.exit(1);
}
const token = process.env.HEXPROCURE_TOKEN ?? "";
const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const transport = new StdioClientTransport({
  command: "node",
  args: [entry],
  env: { ...process.env, HEXPROCURE_URL: process.env.HEXPROCURE_URL ?? "", HEXPROCURE_TOKEN: token } as Record<string, string>,
});
const client = new Client({ name: "smoke", version: "0" });

async function call(name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  const text = ((res.content as { text: string }[])[0]?.text ?? "").split(token).join("<token>");
  console.log(`\n> ${name} ${JSON.stringify(args)}${res.isError ? "   [isError]" : ""}`);
  console.log(text.length > 1400 ? `${text.slice(0, 1400)}\n... (trimmed)` : text);
  return JSON.parse(text) as Record<string, any>;
}

await client.connect(transport);
console.log("instructions:\n" + client.getInstructions());
console.log("\ntools: " + (await client.listTools()).tools.map((t) => t.name).join(", "));

await call("whoami", {});
const desk = { description: "standing desk", quantity: 2 };
await call("draft_requisition", { supplier: "Acme Office GmbH", cost_center: "IT", lines: [desk], request_id: "smoke-missing-price" });
const drafted = await call("draft_requisition", { supplier: "Acme Office GmbH", cost_center: "IT", lines: [{ ...desk, unit_price_minor: 44_900 }], request_id: "smoke-draft-1" });
const id = drafted.requisition.id as string;
await call("submit_requisition", { requisition_id: id, request_id: "smoke-submit-1" });
await call("get_request_status", { requisition_id: id });

const big = await call("draft_requisition", { supplier: "Acme Office GmbH", cost_center: "IT", lines: [{ ...desk, quantity: 4, unit_price_minor: 44_900 }], request_id: "smoke-draft-2" });
await call("submit_requisition", { requisition_id: big.requisition.id, request_id: "smoke-submit-2" });
await call("get_request_status", { requisition_id: big.requisition.id });
await client.close();
