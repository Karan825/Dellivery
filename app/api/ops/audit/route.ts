import { desc, eq } from "drizzle-orm";
import { getDb } from "@/src/db";
import { shipments, timelineEvents, tmsWriteIntents } from "@/src/db/schema";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const typeFilter = url.searchParams.get("eventType")?.trim().toLowerCase() || "";
  const actorFilter = url.searchParams.get("actor")?.trim() || "";
  const statusFilter = url.searchParams.get("status")?.trim() || "";
  const q = url.searchParams.get("q")?.trim().toLowerCase() || "";

  try {
    const db = getDb();

    const [auditRows, outboxRows] = await Promise.all([
      db
        .select({
          id: timelineEvents.id,
          shipmentId: timelineEvents.shipmentId,
          conversationId: timelineEvents.conversationId,
          eventType: timelineEvents.eventType,
          actor: timelineEvents.actor,
          metadataMasked: timelineEvents.metadataMasked,
          createdAt: timelineEvents.createdAt,
          awb: shipments.awb,
          brandName: shipments.brandName,
        })
        .from(timelineEvents)
        .innerJoin(shipments, eq(timelineEvents.shipmentId, shipments.id))
        .orderBy(desc(timelineEvents.createdAt))
        .limit(150),
      db
        .select({
          id: tmsWriteIntents.id,
          conversationId: tmsWriteIntents.conversationId,
          idempotencyKey: tmsWriteIntents.idempotencyKey,
          action: tmsWriteIntents.action,
          endpoint: tmsWriteIntents.endpoint,
          status: tmsWriteIntents.status,
          attempts: tmsWriteIntents.attempts,
          lastError: tmsWriteIntents.lastError,
          completedAt: tmsWriteIntents.completedAt,
          createdAt: tmsWriteIntents.createdAt,
          awb: shipments.awb,
          brandName: shipments.brandName,
        })
        .from(tmsWriteIntents)
        .innerJoin(shipments, eq(tmsWriteIntents.shipmentId, shipments.id))
        .orderBy(desc(tmsWriteIntents.createdAt))
        .limit(100),
    ]);

    const events = auditRows
      .filter((r) => !typeFilter || r.eventType.toLowerCase().includes(typeFilter))
      .filter((r) => !actorFilter || r.actor === actorFilter)
      .filter(
        (r) =>
          !q ||
          r.awb.toLowerCase().includes(q) ||
          r.brandName.toLowerCase().includes(q) ||
          r.eventType.toLowerCase().includes(q)
      );

    const writeIntents = outboxRows
      .filter((w) => !statusFilter || w.status === statusFilter)
      .filter(
        (w) =>
          !q ||
          w.awb.toLowerCase().includes(q) ||
          w.brandName.toLowerCase().includes(q) ||
          w.action.toLowerCase().includes(q) ||
          w.idempotencyKey.toLowerCase().includes(q)
      );

    return Response.json({ events, writeIntents });
  } catch (err) {
    console.error("[ops/audit] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Failed to load audit log" }, { status: 500 });
  }
}
