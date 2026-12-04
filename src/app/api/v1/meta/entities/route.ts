import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { requisitions, purchaseOrders, invoices, contracts } from "@/lib/db/schema";
import { errorToResponse, getActor } from "@/lib/api/helpers";

/** Lightweight id lists with raw fields for the attachment picker; the browser builds the labels. */
export async function GET(request: Request) {
  try {
    await getActor(request);
    const type = new URL(request.url).searchParams.get("type");
    if (type === "requisition") {
      const rows = await db.select().from(requisitions).orderBy(desc(requisitions.createdAt)).limit(50);
      return NextResponse.json({
        entities: rows.map((r) => ({ id: r.id, status: r.status })),
      });
    }
    if (type === "purchase_order") {
      const rows = await db.select().from(purchaseOrders).orderBy(desc(purchaseOrders.createdAt)).limit(50);
      return NextResponse.json({
        entities: rows.map((r) => ({ id: r.id, status: r.status })),
      });
    }
    if (type === "invoice") {
      const rows = await db.select().from(invoices).orderBy(desc(invoices.createdAt)).limit(50);
      return NextResponse.json({
        entities: rows.map((r) => ({ id: r.id, number: r.number })),
      });
    }
    if (type === "contract") {
      const rows = await db.select().from(contracts).orderBy(desc(contracts.createdAt)).limit(50);
      return NextResponse.json({
        entities: rows.map((r) => ({ id: r.id, number: r.number, title: r.title })),
      });
    }
    return NextResponse.json({ error: { code: "VALIDATION", message: "?type= required" } }, { status: 400 });
  } catch (error) {
    return errorToResponse(error);
  }
}
