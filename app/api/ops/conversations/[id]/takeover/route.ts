import { eq } from "drizzle-orm";
import { z } from "zod";
import { saveMessage } from "@/src/agent/orchestrator";
import { getDb } from "@/src/db";
import { conversations, ndrEvents, timelineEvents } from "@/src/db/schema";
import { canTransition } from "@/src/domain/state-machine";

const IdSchema = z.uuid();

const BodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("takeover") }),
  z.object({ action: z.literal("reply"), text: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal("resolve") }),
]);

export async function POST(
  req: Request,
  ctx: RouteContext<"/api/ops/conversations/[id]/takeover">
) {
  const { id } = await ctx.params;
  if (!IdSchema.safeParse(id).success) {
    return Response.json({ error: "Invalid conversation id" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid takeover action payload" }, { status: 400 });
  }

  try {
    const db = getDb();
    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);

    if (!conv) {
      return Response.json({ error: "Conversation not found" }, { status: 404 });
    }

    const [ndr] = await db
      .select({ customerPhone: ndrEvents.customerPhone, addressLine1: ndrEvents.addressLine1 })
      .from(ndrEvents)
      .where(eq(ndrEvents.id, conv.ndrEventId))
      .limit(1);

    const now = new Date();

    if (parsed.data.action === "takeover") {
      if (conv.state === "HUMAN_TAKEOVER") {
        return Response.json({ ok: true, state: conv.state });
      }
      if (!canTransition(conv.state, "HUMAN_TAKEOVER")) {
        return Response.json(
          { error: `Cannot take over from terminal state ${conv.state}` },
          { status: 409 }
        );
      }

      await db
        .update(conversations)
        .set({ state: "HUMAN_TAKEOVER", updatedAt: now })
        .where(eq(conversations.id, conv.id));

      await db.insert(timelineEvents).values({
        shipmentId: conv.shipmentId,
        conversationId: conv.id,
        eventType: "HUMAN_TAKEOVER_STARTED",
        actor: "human_ops",
        metadataMasked: { previous_state: conv.state },
      });

      return Response.json({ ok: true, state: "HUMAN_TAKEOVER" });
    }

    if (parsed.data.action === "reply") {
      if (conv.state !== "HUMAN_TAKEOVER") {
        return Response.json(
          { error: "Take over the conversation before sending a manual reply" },
          { status: 409 }
        );
      }

      await saveMessage({
        db,
        conversationId: conv.id,
        role: "human_ops",
        text: parsed.data.text,
        knownPii: ndr
          ? { phone: ndr.customerPhone, addressLine1: ndr.addressLine1 }
          : undefined,
      });

      await db
        .update(conversations)
        .set({ lastOutboundAt: now, updatedAt: now })
        .where(eq(conversations.id, conv.id));

      await db.insert(timelineEvents).values({
        shipmentId: conv.shipmentId,
        conversationId: conv.id,
        eventType: "HUMAN_OPS_REPLIED",
        actor: "human_ops",
        metadataMasked: {},
      });

      return Response.json({ ok: true, state: conv.state });
    }

    // resolve
    if (!canTransition(conv.state, "RESOLVED")) {
      return Response.json(
        { error: `Cannot resolve from state ${conv.state}` },
        { status: 409 }
      );
    }

    await db
      .update(conversations)
      .set({
        state: "RESOLVED",
        outcomeAction: conv.outcomeAction ?? "human_resolved",
        pendingAction: null,
        resolvedAt: now,
        updatedAt: now,
      })
      .where(eq(conversations.id, conv.id));

    await db.insert(timelineEvents).values({
      shipmentId: conv.shipmentId,
      conversationId: conv.id,
      eventType: "HUMAN_RESOLVED",
      actor: "human_ops",
      metadataMasked: {},
    });

    return Response.json({ ok: true, state: "RESOLVED" });
  } catch (err) {
    console.error("[ops/takeover] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Takeover action failed" }, { status: 500 });
  }
}
