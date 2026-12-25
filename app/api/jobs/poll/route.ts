import { z } from "zod";
import { startConversationForNdr } from "@/src/agent/orchestrator";
import { getEnv } from "@/src/config/env";
import { getDb } from "@/src/db";
import { TmsClient } from "@/src/tms/client";
import { pollOpenNdrs } from "@/src/tms/poller";

const BodySchema = z
  .object({
    maxPages: z.number().int().min(1).max(40).optional(),
    startConversations: z.boolean().optional(),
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
    return Response.json({ error: "Invalid request payload" }, { status: 400 });
  }

  const maxPages = parsed.data?.maxPages ?? 1;
  const shouldStart = parsed.data?.startConversations ?? true;

  try {
    const db = getDb();
    const client = new TmsClient({
      baseUrl: env.TMS_BASE_URL,
      apiKey: env.TMS_API_KEY,
    });

    const summary = await pollOpenNdrs({ db, client, maxPages });
    let startedCount = 0;

    if (shouldStart) {
      for (const ndrEventId of summary.newNdrEventIds) {
        const res = await startConversationForNdr({
          db,
          ndrEventId,
          channel: "web_chat",
        });
        if (res.created) startedCount += 1;
      }
    }

    return Response.json({
      ok: true,
      fetched: summary.fetched,
      inserted: summary.inserted,
      skipped: summary.skipped,
      startedConversations: startedCount,
    });
  } catch (err) {
    console.error("[jobs/poll] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Polling failed" }, { status: 500 });
  }
}
