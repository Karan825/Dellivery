import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { GeminiAgentClient } from "@/src/agent/llm";
import {
  handleCustomerTurn,
  startConversationForNdr,
} from "@/src/agent/orchestrator";
import { getEnv } from "@/src/config/env";
import { getDb } from "@/src/db";
import {
  conversations,
  messages,
  ndrEvents,
  shipments,
} from "@/src/db/schema";
import { decryptSecret } from "@/src/lib/crypto";
import { TmsClient } from "@/src/tms/client";
import { ingestNdrEvent } from "@/src/tms/ingest";

const MessageBodySchema = z.object({
  text: z.string().trim().min(1).max(1000),
});

async function loadOrCreateByAwb(awb: string) {
  const env = getEnv();
  const db = getDb();

  // Prefer existing shipment/conversation in DB for fast reload.
  const [existingShipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.awb, awb))
    .orderBy(desc(shipments.updatedAt))
    .limit(1);

  if (existingShipment) {
    const [existingNdr] = await db
      .select()
      .from(ndrEvents)
      .where(eq(ndrEvents.shipmentId, existingShipment.id))
      .orderBy(desc(ndrEvents.createdAt))
      .limit(1);

    if (existingNdr) {
      const started = await startConversationForNdr({
        db,
        ndrEventId: existingNdr.id,
        channel: "web_chat",
      });
      const [conv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, started.conversationId))
        .limit(1);
      if (conv) return { conv, ndr: existingNdr, shipment: existingShipment };
    }
  }

  // Otherwise pull from live TMS sandbox using server's tenant key.
  const client = new TmsClient({
    baseUrl: env.TMS_BASE_URL,
    apiKey: env.TMS_API_KEY,
  });
  const liveNdr = await client.getNdrByAwb(awb);
  if (!liveNdr) return null;

  const ingested = await ingestNdrEvent({
    db,
    tenantHash: client.getTenantHash(),
    event: liveNdr,
    via: "poll",
  });
  const started = await startConversationForNdr({
    db,
    ndrEventId: ingested.ndrEventId,
    channel: "web_chat",
  });

  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, started.conversationId))
    .limit(1);
  const [ndr] = await db
    .select()
    .from(ndrEvents)
    .where(eq(ndrEvents.id, ingested.ndrEventId))
    .limit(1);
  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, ingested.shipmentId))
    .limit(1);

  if (!conv || !ndr || !shipment) return null;
  return { conv, ndr, shipment };
}

export async function GET(
  _req: Request,
  ctx: RouteContext<"/api/chat/[awb]">
) {
  const { awb } = await ctx.params;
  if (!awb.trim()) {
    return Response.json({ error: "Invalid AWB" }, { status: 400 });
  }

  try {
    const bundle = await loadOrCreateByAwb(awb.trim());
    if (!bundle) {
      return Response.json({ error: `Shipment ${awb} not found` }, { status: 404 });
    }

    const db = getDb();
    const msgs = await db
      .select({
        id: messages.id,
        role: messages.role,
        text: messages.text,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(eq(messages.conversationId, bundle.conv.id))
      .orderBy(asc(messages.createdAt));

    return Response.json({
      conversationId: bundle.conv.id,
      awb: bundle.shipment.awb,
      brand: bundle.shipment.brandName,
      codAmount: bundle.shipment.codAmount,
      reasonCode: bundle.ndr.reasonCode,
      attemptNo: bundle.ndr.attemptNo,
      city: bundle.ndr.addressCity,
      state: bundle.conv.state,
      language: bundle.conv.language,
      outcomeAction: bundle.conv.outcomeAction,
      optedOut: bundle.shipment.optedOut,
      messages: msgs,
    });
  } catch (err) {
    console.error("[chat GET] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Failed to load chat" }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  ctx: RouteContext<"/api/chat/[awb]">
) {
  const { awb } = await ctx.params;
  if (!awb.trim()) {
    return Response.json({ error: "Invalid AWB" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = MessageBodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Message text is required" }, { status: 400 });
  }

  try {
    const env = getEnv();
    const bundle = await loadOrCreateByAwb(awb.trim());
    if (!bundle) {
      return Response.json({ error: `Shipment ${awb} not found` }, { status: 404 });
    }

    const db = getDb();
    const apiKey = bundle.conv.tenantKeyEncrypted
      ? decryptSecret(bundle.conv.tenantKeyEncrypted, env.ENCRYPTION_KEY)
      : env.TMS_API_KEY;

    const tmsClient = new TmsClient({ baseUrl: env.TMS_BASE_URL, apiKey });
    const llm = new GeminiAgentClient({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL,
    });

    await handleCustomerTurn({
      db,
      tmsClient,
      llm,
      conversationId: bundle.conv.id,
      customerText: parsed.data.text,
    });

    const [updatedConv] = await db
      .select({ state: conversations.state, language: conversations.language, outcomeAction: conversations.outcomeAction })
      .from(conversations)
      .where(eq(conversations.id, bundle.conv.id))
      .limit(1);

    const msgs = await db
      .select({
        id: messages.id,
        role: messages.role,
        text: messages.text,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(eq(messages.conversationId, bundle.conv.id))
      .orderBy(asc(messages.createdAt));

    return Response.json({
      conversationId: bundle.conv.id,
      state: updatedConv?.state ?? bundle.conv.state,
      language: updatedConv?.language ?? bundle.conv.language,
      outcomeAction: updatedConv?.outcomeAction ?? null,
      messages: msgs,
    });
  } catch (err) {
    console.error("[chat POST] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Failed to send message" }, { status: 500 });
  }
}
