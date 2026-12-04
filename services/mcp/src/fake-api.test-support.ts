import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ApiError, type ApiClient, type WriteResult } from "./api.js";
import { createServer } from "./server.js";

export interface Call {
  method: "GET" | "POST";
  path: string;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  idempotencyKey?: string;
}

type Reply = unknown | ApiError | ((call: Call) => unknown);

/** Routes are keyed "GET /path" or "POST /path". An unrouted call fails the test loudly. */
export function fakeApi(routes: Record<string, Reply>) {
  const calls: Call[] = [];
  const answer = (call: Call): unknown => {
    const route = routes[`${call.method} ${call.path}`];
    if (route === undefined) throw new Error(`unexpected API call: ${call.method} ${call.path}`);
    const value = typeof route === "function" ? (route as (c: Call) => unknown)(call) : route;
    if (value instanceof ApiError) throw value;
    return value;
  };
  const api: ApiClient = {
    async get(path, query) {
      const call: Call = { method: "GET", path, query };
      calls.push(call);
      return answer(call);
    },
    async post(path, body, { idempotencyKey }) {
      const call: Call = { method: "POST", path, body, idempotencyKey };
      calls.push(call);
      const value = answer(call);
      const result = value as Partial<WriteResult> & { __write?: true };
      return result.__write ? { status: result.status ?? 201, body: result.body, replayed: result.replayed ?? false } : { status: 201, body: value, replayed: false };
    },
  };
  return { api, calls };
}

export const created = (body: unknown, replayed = false) => ({ __write: true, status: 201, body, replayed });

export async function connectTo(routes: Record<string, Reply>) {
  const fake = fakeApi(routes);
  const server = createServer(fake.api);
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, ...fake };
}

export const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;
export const parsed = (r: unknown) => JSON.parse(text(r)) as Record<string, any>;
