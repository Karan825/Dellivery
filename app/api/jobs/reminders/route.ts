import { and, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { advanceNoReply } from "@/src/agent/orchestrator";
import { getDb } from "@/src/db";
import { conversations } from "@/src/db/schema";

const BodySchema = z
  .object({
    staleMinutes: z.number().min(0).max(10_080).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .optional();

export async function POST(req: Request) {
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

  const staleMinutes = parsed.data?.staleMinutes ?? 30;
  const limit = parsed.data?.limit ?? 50;
  const cutoff = new Date(Date.now() - staleMinutes * 60_000);

  try {
    const db = getDb();
    const candidates = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          inArray(conversations.state, ["OUTREACH_SENT", "REMINDER_SENT"]),
          lte(conversations.lastOutboundAt, cutoff)
        )
      )
      .limit(limit);

    let remindersSent = 0;
    let escalatedOps = 0;

    for (const row of candidates) {
      const res = await advanceNoReply({ db, conversationId: row.id });
      if (res.action === "reminder_sent") remindersSent += 1;
      if (res.action === "escalated_ops") escalatedOps += 1;
    }

    return Response.json({
      ok: true,
      checked: candidates.length,
      remindersSent,
      escalatedOps,
    });
  } catch (err) {
    console.error("[jobs/reminders] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Reminder job failed" }, { status: 500 });
  }
}
