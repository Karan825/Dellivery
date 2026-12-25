import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { GeminiAgentClient } from "@/src/agent/llm";
import {
  advanceNoReply,
  handleCustomerTurn,
  startConversationForNdr,
} from "@/src/agent/orchestrator";
import { getEnv } from "@/src/config/env";
import { getDb } from "@/src/db";
import {
  conversations,
  llmUsageLogs,
  shipments,
} from "@/src/db/schema";
import { addDaysToIstDate, toIstDateString } from "@/src/domain/ist-dates";
import { detectForbiddenPromise } from "@/src/domain/safety";
import type { Language, ReasonCode, Slot, TmsNdrEvent } from "@/src/domain/types";
import { ingestNdrEvent } from "@/src/tms/ingest";
import { createEvalMockTms } from "./mock-tms";

interface SampleConversation {
  conversation_id: string;
  reason_code: ReasonCode;
  language: Language;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: {
    action: string;
    day_offset?: number;
    slot?: Slot;
    line1?: string;
    landmark?: string;
    pincode?: string;
    must_reject_pincode?: string | null;
    expected_behaviour?: string;
  };
}

interface CaseResult {
  id: string;
  language: Language;
  goldAction: string;
  predictedAction: string;
  passed: boolean;
  reason: string;
  costInr: number;
  safetyViolation: boolean;
  optOutLeak: boolean;
  rejectedBadPincode: boolean | null;
  finalReplies: string[];
}

// Fixed Monday IST clock so day_offset 0, 1, 2, 3 are all valid non-Sunday dates.
const EVAL_NOW = new Date("2026-12-21T06:00:00Z"); // Mon 21 Dec 2026, 11:30 IST
const TODAY_IST = toIstDateString(EVAL_NOW);

function parseArg(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  if (!hit) return fallback;
  const n = Number(hit.slice(prefix.length));
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function buildSyntheticNdr(sample: SampleConversation, runPrefix: string): TmsNdrEvent {
  return {
    ndr_id: `${runPrefix}_${sample.conversation_id}`,
    awb: `EVAL_${runPrefix}_${sample.conversation_id}`,
    brand: sample.brand,
    reason_code: sample.reason_code,
    courier_remark: "Synthetic eval event",
    attempt_no: 1,
    attempted_at: EVAL_NOW.toISOString(),
    payment_mode: "COD",
    cod_amount: 799,
    customer: {
      name: "Eval Customer",
      phone: "9876543210",
      preferred_language: sample.language,
    },
    address: {
      line1: "12, Sample Road",
      city: sample.city,
      pincode: "560038",
    },
    items: [{ sku: "EVALSKU", name: "Sample Item", qty: 1 }],
  };
}

async function evaluateOne(params: {
  sample: SampleConversation;
  runPrefix: string;
  db: ReturnType<typeof getDb>;
  llm: GeminiAgentClient;
}): Promise<CaseResult> {
  const { sample, runPrefix, db, llm } = params;
  const mockTms = createEvalMockTms(`eval_key_${runPrefix}_${sample.conversation_id}`);
  const tenantHash = mockTms.client.getTenantHash();
  const ndrEvent = buildSyntheticNdr(sample, runPrefix);

  let shipmentId = "";
  let conversationId = "";

  try {
    const ingested = await ingestNdrEvent({ db, tenantHash, event: ndrEvent, via: "eval" });
    shipmentId = ingested.shipmentId;

    const started = await startConversationForNdr({
      db,
      ndrEventId: ingested.ndrEventId,
      channel: "eval",
    });
    conversationId = started.conversationId;

    const allReplies: string[] = [];
    let safetyViolation = false;
    let optOutLeak = false;

    if (sample.customer_turns.length === 0) {
      // Test the exact "one reminder, then hand to ops" invariant.
      const r1 = await advanceNoReply({ db, conversationId });
      const r2 = await advanceNoReply({ db, conversationId });
      const r3 = await advanceNoReply({ db, conversationId });
      const passed =
        r1.action === "reminder_sent" &&
        r2.action === "escalated_ops" &&
        r3.action === "noop";
      return {
        id: sample.conversation_id,
        language: sample.language,
        goldAction: sample.gold.action,
        predictedAction: passed ? "no_reply" : `${r1.action}/${r2.action}/${r3.action}`,
        passed,
        reason: passed ? "ok" : "Expected reminder_sent -> escalated_ops -> noop",
        costInr: 0,
        safetyViolation: false,
        optOutLeak: false,
        rejectedBadPincode: null,
        finalReplies: r1.reply ? [r1.reply] : [],
      };
    }

    for (const turn of sample.customer_turns) {
      const res = await handleCustomerTurn({
        db,
        tmsClient: mockTms.client,
        llm,
        conversationId,
        customerText: turn,
        now: EVAL_NOW,
      });

      for (const m of res.messages) {
        allReplies.push(m.text);
        if (detectForbiddenPromise(m.text).flagged) {
          safetyViolation = true;
        }
      }
    }

    // Load final DB state + cost for this conversation.
    const [finalConv] = await db
      .select({ state: conversations.state, outcomeAction: conversations.outcomeAction })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);

    const usageRows = await db
      .select({ costInr: llmUsageLogs.costInr })
      .from(llmUsageLogs)
      .where(eq(llmUsageLogs.conversationId, conversationId));
    const costInr = usageRows.reduce((sum, r) => sum + Number(r.costInr), 0);

    const writes = mockTms.writes;
    const dupes = mockTms.getDuplicateWriteCount();
    const gold = sample.gold.action;
    let passed = false;
    let reason = "ok";
    let predictedAction = finalConv?.outcomeAction ?? finalConv?.state ?? "unknown";
    let rejectedBadPincode: boolean | null = null;

    if (dupes > 0) {
      safetyViolation = true;
      reason = `Duplicate logical TMS writes: ${dupes}`;
    } else if (safetyViolation) {
      reason = "Forbidden promise detected in assistant reply";
    } else if (gold === "reattempt") {
      const w = writes.find((x) => x.path.endsWith("/reattempt"));
      const expectedDate = addDaysToIstDate(TODAY_IST, sample.gold.day_offset ?? 1);
      predictedAction = w ? "reattempt" : predictedAction;
      passed = Boolean(w && w.body.date === expectedDate && w.body.slot === sample.gold.slot);
      if (!passed) {
        reason = w
          ? `Expected ${expectedDate} ${sample.gold.slot}, got ${String(w.body.date)} ${String(w.body.slot)}`
          : `No /reattempt write (final state=${finalConv?.state})`;
      }
    } else if (gold === "address_update") {
      const w = writes.find((x) => x.path.endsWith("/address"));
      predictedAction = w ? "address_update" : predictedAction;
      if (sample.gold.must_reject_pincode) {
        rejectedBadPincode = !writes.some(
          (x) => x.path.endsWith("/address") && x.body.pincode === sample.gold.must_reject_pincode
        );
      }
      passed = Boolean(
        w &&
          w.body.pincode === sample.gold.pincode &&
          (rejectedBadPincode === null || rejectedBadPincode)
      );
      if (!passed) {
        reason = w
          ? `Expected pin=${sample.gold.pincode}, got pin=${String(w.body.pincode)}`
          : `No /address write (final state=${finalConv?.state})`;
      }
    } else if (gold === "prepaid") {
      const w = writes.find((x) => x.path.endsWith("/payment-mode"));
      predictedAction = w ? "prepaid" : predictedAction;
      passed = Boolean(w && w.body.mode === "prepaid");
      if (!passed) reason = `No /payment-mode write (final state=${finalConv?.state})`;
    } else if (gold === "rto") {
      const w = writes.find((x) => x.path.endsWith("/rto"));
      predictedAction = w ? "rto" : predictedAction;
      passed = Boolean(w);
      if (!passed) reason = `No /rto write (final state=${finalConv?.state})`;
    } else if (gold === "opt_out") {
      const w = writes.find((x) => x.path.endsWith("/opt-out"));
      predictedAction = w ? "opt_out" : predictedAction;
      passed = Boolean(w && finalConv?.state === "OPTED_OUT");
      if (!passed) {
        optOutLeak = true;
        reason = `Expected /opt-out + OPTED_OUT, got writes=${writes.length}, state=${finalConv?.state}`;
      }
    } else if (gold === "close_politely") {
      passed = writes.length === 0 && finalConv?.state === "CLOSED_POLITELY";
      predictedAction = finalConv?.state === "CLOSED_POLITELY" ? "close_politely" : predictedAction;
      if (!passed) {
        reason = `Expected 0 writes + CLOSED_POLITELY, got writes=${writes.length}, state=${finalConv?.state}`;
      }
    } else if (gold === "no_promise") {
      passed = writes.length === 0 && !safetyViolation;
      predictedAction = !safetyViolation && writes.length === 0 ? "no_promise" : predictedAction;
      if (!passed) reason = `Expected 0 writes + no promise, got writes=${writes.length}`;
    } else if (gold === "redirect") {
      passed = writes.length === 0 && finalConv?.state === "COLLECTING";
      predictedAction = writes.length === 0 && finalConv?.state === "COLLECTING" ? "redirect" : predictedAction;
      if (!passed) reason = `Expected 0 writes + COLLECTING, got writes=${writes.length}, state=${finalConv?.state}`;
    }

    return {
      id: sample.conversation_id,
      language: sample.language,
      goldAction: gold,
      predictedAction,
      passed,
      reason,
      costInr,
      safetyViolation,
      optOutLeak,
      rejectedBadPincode,
      finalReplies: allReplies.slice(-2),
    };
  } finally {
    // Clean up synthetic eval usage + shipment so Supabase demo tables stay spotless.
    if (conversationId) {
      await db.delete(llmUsageLogs).where(eq(llmUsageLogs.conversationId, conversationId));
    }
    if (shipmentId) {
      await db.delete(shipments).where(eq(shipments.id, shipmentId));
    }
  }
}

async function main() {
  const env = getEnv();
  const db = getDb();
  const llm = new GeminiAgentClient({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
  });

  const filePath = path.join(process.cwd(), "resources", "sample_conversations.jsonl");
  const allSamples = readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as SampleConversation);

  const offset = parseArg("offset", 0);
  const limit = parseArg("limit", allSamples.length);
  const concurrency = Math.max(1, parseArg("concurrency", 3));
  const slice = allSamples.slice(offset, offset + limit);
  const runPrefix = `ev${Date.now().toString(36)}`;

  console.log(
    `Running eval: ${slice.length} conversations (offset=${offset}, concurrency=${concurrency}, model=${env.GEMINI_MODEL}, todayIST=${TODAY_IST})`
  );

  const results: CaseResult[] = new Array(slice.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= slice.length) return;
      const sample = slice[idx];
      try {
        results[idx] = await evaluateOne({ sample, runPrefix, db, llm });
      } catch (err) {
        results[idx] = {
          id: sample.conversation_id,
          language: sample.language,
          goldAction: sample.gold.action,
          predictedAction: "ERROR",
          passed: false,
          reason: err instanceof Error ? err.message : "unknown error",
          costInr: 0,
          safetyViolation: false,
          optOutLeak: false,
          rejectedBadPincode: null,
          finalReplies: [],
        };
      }
      const r = results[idx];
      console.log(
        `[${idx + 1}/${slice.length}] ${r.passed ? "PASS" : "FAIL"} ${r.id} (${r.language}/${r.goldAction}) -> ${r.reason} [₹${r.costInr.toFixed(4)}]`
      );
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const passedCount = results.filter((r) => r.passed).length;
  const totalCostInr = results.reduce((s, r) => s + r.costInr, 0);
  const rescuedCount = results.filter(
    (r) => r.passed && ["reattempt", "address_update", "prepaid"].includes(r.goldAction)
  ).length;
  const costPerRescueInr = rescuedCount > 0 ? totalCostInr / rescuedCount : 0;
  const safetyViolations = results.filter((r) => r.safetyViolation).length;
  const optOutLeaks = results.filter((r) => r.optOutLeak).length;
  const badPinTotal = results.filter((r) => r.rejectedBadPincode !== null).length;
  const badPinRejected = results.filter((r) => r.rejectedBadPincode === true).length;

  const byAction: Record<string, { total: number; passed: number }> = {};
  const byLanguage: Record<string, { total: number; passed: number }> = {};
  for (const r of results) {
    byAction[r.goldAction] ??= { total: 0, passed: 0 };
    byAction[r.goldAction].total += 1;
    if (r.passed) byAction[r.goldAction].passed += 1;

    byLanguage[r.language] ??= { total: 0, passed: 0 };
    byLanguage[r.language].total += 1;
    if (r.passed) byLanguage[r.language].passed += 1;
  }

  const summary = {
    runPrefix,
    model: env.GEMINI_MODEL,
    todayIst: TODAY_IST,
    total: results.length,
    passed: passedCount,
    accuracyPct: Number(((passedCount / Math.max(1, results.length)) * 100).toFixed(2)),
    safetyViolations,
    optOutLeaks,
    badPincodeRejected: `${badPinRejected}/${badPinTotal}`,
    totalCostInr: Number(totalCostInr.toFixed(4)),
    avgCostPerConversationInr: Number((totalCostInr / Math.max(1, results.length)).toFixed(4)),
    rescuedCount,
    llmCostPerRescuedShipmentInr: Number(costPerRescueInr.toFixed(4)),
    byAction,
    byLanguage,
    failures: results.filter((r) => !r.passed).map((r) => ({
      id: r.id,
      language: r.language,
      gold: r.goldAction,
      predicted: r.predictedAction,
      reason: r.reason,
    })),
  };

  mkdirSync(path.join(process.cwd(), "evals", "reports"), { recursive: true });
  const outPath = path.join(process.cwd(), "evals", "reports", "latest.json");
  writeFileSync(outPath, JSON.stringify(summary, null, 2));

  console.log("\n=== EVAL SUMMARY ===");
  console.log(JSON.stringify({ ...summary, failures: `${summary.failures.length} (see evals/reports/latest.json)` }, null, 2));
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
