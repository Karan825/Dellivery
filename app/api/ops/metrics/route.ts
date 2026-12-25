import { getDb } from "@/src/db";
import { conversations, llmUsageLogs } from "@/src/db/schema";

const RESCUED_OUTCOMES = new Set(["reattempt", "address_update", "prepaid", "human_resolved"]);
const ESTIMATED_WHATSAPP_UTILITY_INR = 0.12; // Approx India Meta utility conversation rate

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export async function GET() {
  try {
    const db = getDb();
    const allConvs = await db
      .select({
        state: conversations.state,
        outcomeAction: conversations.outcomeAction,
        language: conversations.language,
        createdAt: conversations.createdAt,
        resolvedAt: conversations.resolvedAt,
      })
      .from(conversations);

    const allUsage = await db
      .select({
        costInr: llmUsageLogs.costInr,
        inputTokens: llmUsageLogs.inputTokens,
        outputTokens: llmUsageLogs.outputTokens,
      })
      .from(llmUsageLogs);

    const contacted = allConvs.filter((c) => c.state !== "OPEN").length;
    const resolved = allConvs.filter((c) => c.state === "RESOLVED").length;
    const rescued = allConvs.filter(
      (c) => c.state === "RESOLVED" && c.outcomeAction && RESCUED_OUTCOMES.has(c.outcomeAction)
    ).length;
    const rtoConfirmed = allConvs.filter((c) => c.outcomeAction === "rto").length;
    const optedOut = allConvs.filter((c) => c.state === "OPTED_OUT").length;
    const closedPolitely = allConvs.filter((c) => c.state === "CLOSED_POLITELY").length;
    const escalatedOps = allConvs.filter((c) => c.state === "ESCALATED_OPS").length;
    const humanTakeover = allConvs.filter((c) => c.state === "HUMAN_TAKEOVER").length;

    const resolveMinutes = allConvs
      .filter((c) => c.resolvedAt && c.state === "RESOLVED")
      .map((c) => (c.resolvedAt!.getTime() - c.createdAt.getTime()) / 60_000)
      .filter((m) => m >= 0);

    const medianTtrMinutes = computeMedian(resolveMinutes);
    const totalLlmCostInr = allUsage.reduce((sum, u) => sum + Number(u.costInr), 0);
    const llmCostPerRescueInr = rescued > 0 ? totalLlmCostInr / rescued : 0;
    const totalEstCostPerRescueInr =
      rescued > 0
        ? (totalLlmCostInr + contacted * ESTIMATED_WHATSAPP_UTILITY_INR) / rescued
        : 0;

    return Response.json({
      totalConversations: allConvs.length,
      contacted,
      resolved,
      rescued,
      rescuedPct: contacted > 0 ? Number(((rescued / contacted) * 100).toFixed(1)) : 0,
      rtoConfirmed,
      optedOut,
      closedPolitely,
      escalatedOps,
      humanTakeover,
      medianTtrMinutes: medianTtrMinutes !== null ? Number(medianTtrMinutes.toFixed(1)) : null,
      totalLlmCostInr: Number(totalLlmCostInr.toFixed(4)),
      llmCostPerRescueInr: Number(llmCostPerRescueInr.toFixed(4)),
      estTotalCostPerRescueInr: Number(totalEstCostPerRescueInr.toFixed(4)),
    });
  } catch (err) {
    console.error("[ops/metrics] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Failed to load metrics" }, { status: 500 });
  }
}
