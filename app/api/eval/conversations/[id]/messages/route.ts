import { eq } from "drizzle-orm";
import { z } from "zod";
import { GeminiAgentClient } from "@/src/agent/llm";
import { handleCustomerTurn } from "@/src/agent/orchestrator";
import { getEnv } from "@/src/config/env";
import { getDb } from "@/src/db";
import { conversations } from "@/src/db/schema";
import { decryptSecret } from "@/src/lib/crypto";
import { TmsClient } from "@/src/tms/client";

const IdSchema = z.uuid();
const BodySchema = z.object({
    text: z.string().min(1),
});

export async function POST(
    req: Request,
    ctx: RouteContext<"/api/eval/conversations/[id]/messages">
) {
    const env = getEnv();
    if (!env.ENABLE_EVAL_HOOKS) {
        return Response.json({ error: "Eval hooks disabled" }, { status: 403 });
    }

    const { id } = await ctx.params;
    if (!IdSchema.safeParse(id).success) {
        return Response.json({ error: "Invalid conversation_id" }, { status: 400 });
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

    const db = getDb();
    const [conv] = await db
        .select({
            id: conversations.id,
            tenantKeyEncrypted: conversations.tenantKeyEncrypted,
        })
        .from(conversations)
        .where(eq(conversations.id, id))
        .limit(1);

    if (!conv) {
        return Response.json({ error: "Conversation not found" }, { status: 404 });
    }

    const apiKey = conv.tenantKeyEncrypted
        ? decryptSecret(conv.tenantKeyEncrypted, env.ENCRYPTION_KEY)
        : env.TMS_API_KEY;

    const tmsClient = new TmsClient({ baseUrl: env.TMS_BASE_URL, apiKey });
    const llm = new GeminiAgentClient({
        apiKey: env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL,
    });

    try {
        const result = await handleCustomerTurn({
            db,
            tmsClient,
            llm,
            conversationId: conv.id,
            customerText: parsed.data.text,
        });
        return Response.json({ messages: result.messages });
    } catch (err) {
        console.error("[eval/messages] failed:", err instanceof Error ? err.message : "unknown");
        return Response.json({ error: "Failed to process message" }, { status: 500 });
    }
}