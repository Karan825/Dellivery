import { z } from "zod";
import { startConversationForNdr } from "@/src/agent/orchestrator";
import { getEnv } from "@/src/config/env";
import { getDb } from "@/src/db";
import { LanguageSchema, ReasonCodeSchema } from "@/src/domain/types";
import { TmsClient } from "@/src/tms/client";
import { ingestNdrEvent } from "@/src/tms/ingest";

const BodySchema = z
  .object({
    reason_code: ReasonCodeSchema.optional(),
    language: LanguageSchema.optional(),
    customer_name: z.string().min(1).max(80).optional(),
  })
  .optional();

export async function POST(req: Request) {
  const env = getEnv();
  let raw: unknown = undefined;
  try {
    const text = await req.text();
    if (text) raw = JSON.parse(text);
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }

  try {
    // 1. Create a fresh synthetic NDR inside Dellivery's real sandbox.
    const createRes = await fetch(`${env.TMS_BASE_URL.replace(/\/+$/, "")}/v1/sandbox/ndr`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.TMS_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        reason_code: parsed.data?.reason_code ?? "CUSTOMER_NOT_REACHABLE",
        language: parsed.data?.language ?? "hinglish",
        customer_name: parsed.data?.customer_name ?? "Demo Customer",
      }),
    });

    if (!createRes.ok) {
      return Response.json({ error: "Failed to create sandbox NDR" }, { status: 502 });
    }

    const created = (await createRes.json()) as { awb?: string };
    if (!created.awb) {
      return Response.json({ error: "Sandbox NDR response missing AWB" }, { status: 502 });
    }

    // 2. Fetch full NDR event via resilient TmsClient, ingest, and start Turn 0.
    const client = new TmsClient({ baseUrl: env.TMS_BASE_URL, apiKey: env.TMS_API_KEY });
    const ndr = await client.getNdrByAwb(created.awb);
    if (!ndr) {
      return Response.json({ error: "Created NDR not yet readable" }, { status: 502 });
    }

    const db = getDb();
    const ingested = await ingestNdrEvent({
      db,
      tenantHash: client.getTenantHash(),
      event: ndr,
      via: "poll",
    });

    const started = await startConversationForNdr({
      db,
      ndrEventId: ingested.ndrEventId,
      channel: "web_chat",
    });

    return Response.json({
      ok: true,
      awb: created.awb,
      conversationId: started.conversationId,
    });
  } catch (err) {
    console.error("[ops/demo-ndr] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Failed to create demo NDR" }, { status: 500 });
  }
}
