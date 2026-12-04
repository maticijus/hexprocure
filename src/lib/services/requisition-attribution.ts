import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditEvents } from "@/lib/db/schema";

/** Requisition id to the label of the agent that entered the prices it was awarded on. Absent when a person did. */
export async function agentPriceLabels(requisitionIds: string[]): Promise<Map<string, string>> {
  if (requisitionIds.length === 0) return new Map();
  const rows = await db
    .select({ id: auditEvents.entityId, label: sql<string | null>`${auditEvents.payload}->>'quoteEnteredByAgent'` })
    .from(auditEvents)
    .where(and(eq(auditEvents.entityType, "requisition"), eq(auditEvents.action, "CREATED"), inArray(auditEvents.entityId, requisitionIds)));
  return new Map(rows.flatMap((r) => (r.label ? [[r.id, r.label] as const] : [])));
}
