import { z } from "zod";
import { startConversationForNdr } from "@/src/agent/orchestrator";
import { getEnv } from "@/src/config/env";
import { getDb } from "@/src/db";
import { encryptSecret } from "@/src/lib/crypto";
import { TmsClient, TmsError } from "@/src/tms/client";
import { ingestNdrEvent } from "@/src/tms/ingest";

const BodySchema = z.object({
    awb: z.string().min(1),
    tms_api_key: z.string().min(1),
});

export async function POST(req: Request) {
    const env = getEnv();
    if (!env.ENABLE_EVAL_HOOKS) {
        return Response.json({ error: "Eval hooks disabled" }, { status: 403 });
    }

    let body: unknown;
    try {
        body = await req.json();
    } catch {
        return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = BodySchema.safeParse(body);
    if (!parsed.success) {
        return Response.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const { awb, tms_api_key } = parsed.data;
    const db = getDb();
    const tmsClient = new TmsClient({
        baseUrl: env.TMS_BASE_URL,
        apiKey: tms_api_key,
    });

    try {
        const ndr = await tmsClient.getNdrByAwb(awb);
        if (!ndr) {
            return Response.json({ error: `NDR not found for AWB ${awb}` }, { status: 404 });
        }

        const ingested = await ingestNdrEvent({
            db,
            tenantHash: tmsClient.getTenantHash(),
            event: ndr,
            via: "eval",
        });

        const tenantKeyEncrypted = encryptSecret(tms_api_key, env.ENCRYPTION_KEY);
        const started = await startConversationForNdr({
            db,
            ndrEventId: ingested.ndrEventId,
            channel: "eval",
            tenantKeyEncrypted,
        });

        return Response.json({
            conversation_id: started.conversationId,
            messages: started.messages,
        });
    } catch (err) {
        if (err instanceof TmsError && err.status === 401) {
            return Response.json({ error: "Invalid tms_api_key" }, { status: 401 });
        }
        console.error("[eval/conversations] failed:", err instanceof Error ? err.message : "unknown");
        return Response.json({ error: "Failed to start conversation" }, { status: 500 });
    }
}