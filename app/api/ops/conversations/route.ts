import { desc, eq } from "drizzle-orm";
import { getDb } from "@/src/db";
import {
  conversations,
  ndrEvents,
  shipments,
} from "@/src/db/schema";

function maskPhoneLast4(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? `******${digits.slice(-4)}` : "******";
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const stateFilter = url.searchParams.get("state")?.trim() || "";
  const reasonFilter = url.searchParams.get("reason")?.trim() || "";
  const brandFilter = url.searchParams.get("brand")?.trim() || "";
  const langFilter = url.searchParams.get("language")?.trim() || "";
  const search = url.searchParams.get("q")?.trim().toLowerCase() || "";

  try {
    const db = getDb();
    const rows = await db
      .select({
        id: conversations.id,
        state: conversations.state,
        language: conversations.language,
        channel: conversations.channel,
        outcomeAction: conversations.outcomeAction,
        reminderCount: conversations.reminderCount,
        updatedAt: conversations.updatedAt,
        createdAt: conversations.createdAt,
        resolvedAt: conversations.resolvedAt,
        awb: shipments.awb,
        brand: shipments.brandName,
        codAmount: shipments.codAmount,
        optedOut: shipments.optedOut,
        reasonCode: ndrEvents.reasonCode,
        attemptNo: ndrEvents.attemptNo,
        city: ndrEvents.addressCity,
        customerName: ndrEvents.customerName,
        customerPhone: ndrEvents.customerPhone,
      })
      .from(conversations)
      .innerJoin(shipments, eq(conversations.shipmentId, shipments.id))
      .innerJoin(ndrEvents, eq(conversations.ndrEventId, ndrEvents.id))
      .orderBy(desc(conversations.updatedAt))
      .limit(200);

    const filtered = rows
      .filter((r) => !stateFilter || r.state === stateFilter)
      .filter((r) => !reasonFilter || r.reasonCode === reasonFilter)
      .filter((r) => !brandFilter || r.brand === brandFilter)
      .filter((r) => !langFilter || r.language === langFilter)
      .filter(
        (r) =>
          !search ||
          r.awb.toLowerCase().includes(search) ||
          r.brand.toLowerCase().includes(search) ||
          r.customerName.toLowerCase().includes(search) ||
          r.city.toLowerCase().includes(search)
      )
      .map((r) => ({
        id: r.id,
        awb: r.awb,
        brand: r.brand,
        state: r.state,
        language: r.language,
        channel: r.channel,
        outcomeAction: r.outcomeAction,
        reminderCount: r.reminderCount,
        reasonCode: r.reasonCode,
        attemptNo: r.attemptNo,
        city: r.city,
        codAmount: r.codAmount,
        optedOut: r.optedOut,
        customerName: r.customerName,
        customerPhoneMasked: maskPhoneLast4(r.customerPhone),
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        resolvedAt: r.resolvedAt,
      }));

    return Response.json({ conversations: filtered, total: filtered.length });
  } catch (err) {
    console.error("[ops/conversations] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Failed to load conversations" }, { status: 500 });
  }
}
