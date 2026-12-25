import { z } from "zod";
import { startConversationForNdr } from "@/src/agent/orchestrator";
import { getEnv } from "@/src/config/env";
import { getDb } from "@/src/db";
import { TmsNdrEventSchema } from "@/src/domain/types";
import { ingestNdrEvent } from "@/src/tms/ingest";
import { hashTenantKey } from "@/src/tms/rate-limiter";

const WebhookEnvelopeSchema = z.object({
  event: z.string().optional(),
  data: TmsNdrEventSchema.optional(),
});

export async function POST(req: Request) {
  const env = getEnv();

  // Verify webhook secret only when configured (keeps local sandbox testing smooth).
  if (env.TMS_WEBHOOK_SECRET) {
    const provided = req.headers.get("x-webhook-secret");
    if (provided !== env.TMS_WEBHOOK_SECRET) {
      return Response.json({ error: "Invalid webhook secret" }, { status: 401 });
    }
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Support both raw NDR payload and { event: "ndr.created", data: {...} } envelopes.
  const direct = TmsNdrEventSchema.safeParse(body);
  const envelope = WebhookEnvelopeSchema.safeParse(body);
  const event = direct.success
    ? direct.data
    : envelope.success && envelope.data.data
      ? envelope.data.data
      : null;

  if (!event) {
    return Response.json({ error: "Unrecognized NDR webhook payload" }, { status: 400 });
  }

  try {
    const db = getDb();
    const tenantHash = hashTenantKey(env.TMS_API_KEY);
    const ingested = await ingestNdrEvent({
      db,
      tenantHash,
      event,
      via: "webhook",
    });

    const started = await startConversationForNdr({
      db,
      ndrEventId: ingested.ndrEventId,
      channel: "web_chat",
    });

    return Response.json({
      ok: true,
      inserted: ingested.inserted,
      conversation_id: started.conversationId,
    });
  } catch (err) {
    console.error("[webhooks/tms] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
