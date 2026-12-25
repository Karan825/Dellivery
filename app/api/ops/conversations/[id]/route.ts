import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/src/db";
import {
  conversations,
  llmUsageLogs,
  messages,
  ndrEvents,
  shipments,
  timelineEvents,
  tmsWriteIntents,
} from "@/src/db/schema";

const IdSchema = z.uuid();

function maskPhoneLast4(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? `******${digits.slice(-4)}` : "******";
}

export async function GET(
  _req: Request,
  ctx: RouteContext<"/api/ops/conversations/[id]">
) {
  const { id } = await ctx.params;
  if (!IdSchema.safeParse(id).success) {
    return Response.json({ error: "Invalid conversation id" }, { status: 400 });
  }

  try {
    const db = getDb();
    const [conv] = await db
      .select({
        id: conversations.id,
        shipmentId: conversations.shipmentId,
        ndrEventId: conversations.ndrEventId,
        state: conversations.state,
        language: conversations.language,
        channel: conversations.channel,
        outcomeAction: conversations.outcomeAction,
        pendingAction: conversations.pendingAction,
        reminderCount: conversations.reminderCount,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
        resolvedAt: conversations.resolvedAt,
      })
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);

    if (!conv) {
      return Response.json({ error: "Conversation not found" }, { status: 404 });
    }

    const [shipment] = await db
      .select({
        id: shipments.id,
        awb: shipments.awb,
        brandName: shipments.brandName,
        paymentMode: shipments.paymentMode,
        codAmount: shipments.codAmount,
        status: shipments.status,
        currentPincode: shipments.currentPincode,
        optedOut: shipments.optedOut,
      })
      .from(shipments)
      .where(eq(shipments.id, conv.shipmentId))
      .limit(1);

    const [ndr] = await db
      .select({
        ndrId: ndrEvents.ndrId,
        reasonCode: ndrEvents.reasonCode,
        courierRemark: ndrEvents.courierRemark,
        attemptNo: ndrEvents.attemptNo,
        attemptedAt: ndrEvents.attemptedAt,
        customerName: ndrEvents.customerName,
        customerPhone: ndrEvents.customerPhone,
        addressCity: ndrEvents.addressCity,
        addressPincode: ndrEvents.addressPincode,
        items: ndrEvents.items,
        ingestedVia: ndrEvents.ingestedVia,
      })
      .from(ndrEvents)
      .where(eq(ndrEvents.id, conv.ndrEventId))
      .limit(1);

    const msgs = await db
      .select({
        id: messages.id,
        role: messages.role,
        text: messages.textMasked,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(eq(messages.conversationId, conv.id))
      .orderBy(asc(messages.createdAt));

    const timeline = await db
      .select({
        id: timelineEvents.id,
        eventType: timelineEvents.eventType,
        actor: timelineEvents.actor,
        metadataMasked: timelineEvents.metadataMasked,
        createdAt: timelineEvents.createdAt,
      })
      .from(timelineEvents)
      .where(eq(timelineEvents.shipmentId, conv.shipmentId))
      .orderBy(desc(timelineEvents.createdAt));

    const writeIntents = await db
      .select({
        id: tmsWriteIntents.id,
        idempotencyKey: tmsWriteIntents.idempotencyKey,
        action: tmsWriteIntents.action,
        endpoint: tmsWriteIntents.endpoint,
        status: tmsWriteIntents.status,
        attempts: tmsWriteIntents.attempts,
        lastError: tmsWriteIntents.lastError,
        completedAt: tmsWriteIntents.completedAt,
      })
      .from(tmsWriteIntents)
      .where(eq(tmsWriteIntents.conversationId, conv.id))
      .orderBy(desc(tmsWriteIntents.createdAt));

    const usageRows = await db
      .select({
        inputTokens: llmUsageLogs.inputTokens,
        outputTokens: llmUsageLogs.outputTokens,
        costInr: llmUsageLogs.costInr,
        latencyMs: llmUsageLogs.latencyMs,
        model: llmUsageLogs.model,
        promptVersion: llmUsageLogs.promptVersion,
      })
      .from(llmUsageLogs)
      .where(eq(llmUsageLogs.conversationId, conv.id));

    const costSummary = {
      calls: usageRows.length,
      inputTokens: usageRows.reduce((s, r) => s + r.inputTokens, 0),
      outputTokens: usageRows.reduce((s, r) => s + r.outputTokens, 0),
      costInr: Number(usageRows.reduce((s, r) => s + Number(r.costInr), 0).toFixed(4)),
    };

    return Response.json({
      conversation: conv,
      shipment,
      ndr: ndr
        ? {
            ...ndr,
            customerPhoneMasked: maskPhoneLast4(ndr.customerPhone),
            customerPhone: undefined,
          }
        : null,
      messages: msgs,
      timeline,
      writeIntents,
      costSummary,
    });
  } catch (err) {
    console.error("[ops/conversations/id] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Failed to load conversation detail" }, { status: 500 });
  }
}
