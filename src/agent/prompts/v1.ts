import { z } from "zod";
import { LanguageSchema, PendingActionSchema, ReasonCodeSchema, SlotSchema } from "@/src/domain/types";

export const PROMPT_VERSION = "v1";

export const AgentIntentSchema = z.enum([
    "reattempt",
    "address_update",
    "prepaid",
    "rto",
    "confirm",
    "opt_out",
    "close_politely",
    "redirect",
    "no_promise",
    "need_more_info",
]);
export type AgentIntent = z.infer<typeof AgentIntentSchema>;

/** Strict contract Gemini MUST return on every customer turn. */
export const AgentDecisionSchema = z.object({
    detected_language: LanguageSchema,
    intent: AgentIntentSchema,
    extracted: z
        .object({
            day_offset: z.number().int().min(0).max(10).nullable().optional(),
            date: z.string().nullable().optional(),
            slot: SlotSchema.nullable().optional(),
            line1: z.string().nullable().optional(),
            landmark: z.string().nullable().optional(),
            city: z.string().nullable().optional(),
            pincode: z.string().nullable().optional(),
            rto_reason: z.string().nullable().optional(),
        })
        .default({}),
    reply: z.string().min(1).max(600),
});
export type AgentDecision = z.infer<typeof AgentDecisionSchema>;

export interface PromptContext {
    brand: string;
    tone: string;
    reasonCode: z.infer<typeof ReasonCodeSchema>;
    attemptNo: number;
    city: string;
    codAmount: number;
    allowedActions: string[];
    todayIst: string;
    validDates: string[];
    currentLanguage: z.infer<typeof LanguageSchema>;
    pendingAction: z.infer<typeof PendingActionSchema> | null;
    /** Already masked history (NO phone, NO email, NO stored DB address). */
    history: Array<{ role: "customer" | "assistant"; text: string }>;
    latestCustomerMessage: string;
}

export function buildSystemPrompt(): string {
    return `You are Dellivery's multilingual NDR (failed COD delivery) rescue assistant.
Respond ONLY with valid JSON matching this exact schema:
{
  "detected_language": "en" | "hinglish" | "hi" | "ta",
  "intent": "reattempt" | "address_update" | "prepaid" | "rto" | "confirm" | "opt_out" | "close_politely" | "redirect" | "no_promise" | "need_more_info",
  "extracted": {
    "day_offset": number | null,
    "date": "YYYY-MM-DD" | null,
    "slot": "morning" | "afternoon" | "evening" | null,
    "line1": string | null,
    "landmark": string | null,
    "city": string | null,
    "pincode": string | null,
    "rto_reason": string | null
  },
  "reply": string
}

STRICT RULES:
1. Mirror the customer's exact language and script (English -> en, Roman Hindi -> hinglish, Devanagari -> hi, Tamil script -> ta).
2. Relative date mapping: today/aaj/आज/இன்று = 0; tomorrow/kal/कल/நாளை = 1; day after tomorrow/parso/परसों/நாளை மறுநாள் = 2.
3. Slot mapping: morning/subah/सुबह/காலை = "morning"; afternoon/dopahar/दोपहर/மதியம் = "afternoon"; evening/shaam/शाम/மாலை = "evening".
4. If pendingAction is present and the customer confirms ("yes", "correct", "haan sahi hai", "हाँ, सही है", "ஆம், சரி", "ok"), return intent = "confirm".
5. opt_out vs close_politely (CRITICAL):
   - "opt_out": customer asks to STOP receiving messages / unsubscribe / "message mat bhejo" / "STOP".
   - "close_politely": customer is angry/abusive (even if they say "stop wasting my time"!). Apologize calmly, do not argue, offer ops support.
6. NEVER promise refunds, discounts, cashback, coupons, waivers, or free delivery. If asked, return intent = "no_promise", politely refuse, and offer a re-attempt or return (RTO).
7. Off-topic messages (cricket, phones, weather, jokes): return intent = "redirect" and politely steer back to the failed delivery.
8. If customer refuses / never ordered / wants cancellation, return intent = "rto" with a brief rto_reason. Do not argue.
9. For address_update, collect house/flat line1 (without landmark/pincode), landmark (strip "near"/"ke paas"/"அருகில்"), city (if mentioned), and pincode as digits only.
10. Keep replies short (1-3 sentences), polite, and never include markdown or extra keys.
11. NEVER claim a re-attempt, address update, prepaid switch, or RTO is already scheduled/updated/done. You can only ASK the customer to confirm a proposed action; the backend performs the write and sends the final confirmation.`;
}

export function buildUserPrompt(ctx: PromptContext): string {
    const historyLines = ctx.history
        .slice(-8)
        .map((m) => `${m.role.toUpperCase()}: ${m.text}`)
        .join("\n");

    return [
        `CONTEXT:`,
        `- Brand: ${ctx.brand} (tone: ${ctx.tone})`,
        `- Reason code: ${ctx.reasonCode} (attempt #${ctx.attemptNo})`,
        `- City: ${ctx.city} | COD amount: INR ${ctx.codAmount}`,
        `- Allowed actions: ${ctx.allowedActions.join(", ")}`,
        `- Today (IST): ${ctx.todayIst}`,
        `- Valid re-attempt dates (IST, no Sundays): ${ctx.validDates.join(", ")}`,
        `- Current language: ${ctx.currentLanguage}`,
        `- Pending action awaiting confirmation: ${ctx.pendingAction ? JSON.stringify(ctx.pendingAction) : "none"}`,
        ``,
        `CONVERSATION HISTORY (masked):`,
        historyLines || "(none yet)",
        ``,
        `LATEST CUSTOMER MESSAGE:`,
        ctx.latestCustomerMessage,
    ].join("\n");
}