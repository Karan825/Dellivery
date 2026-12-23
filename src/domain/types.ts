import { z } from "zod";

// ── Core enums (matching real pilot pack & TMS docs) ───────────────
export const ReasonCodeSchema = z.enum([
  "CUSTOMER_NOT_REACHABLE",
  "ADDRESS_ISSUE",
  "FUTURE_DELIVERY_REQUESTED",
  "CUSTOMER_REFUSED",
  "COD_NOT_READY",
]);
export type ReasonCode = z.infer<typeof ReasonCodeSchema>;

export const LanguageSchema = z.enum(["en", "hinglish", "hi", "ta"]);
export type Language = z.infer<typeof LanguageSchema>;

export const SlotSchema = z.enum(["morning", "afternoon", "evening"]);
export type Slot = z.infer<typeof SlotSchema>;

// All 9 gold actions in resources/sample_conversations.jsonl
export const OutcomeActionSchema = z.enum([
  "reattempt",
  "address_update",
  "prepaid",
  "rto",
  "opt_out",
  "close_politely",
  "redirect",
  "no_promise",
  "no_reply",
]);
export type OutcomeAction = z.infer<typeof OutcomeActionSchema>;

// Conversation finite-state-machine states
export const ConversationStateSchema = z.enum([
  "OPEN",
  "OUTREACH_SENT",
  "REMINDER_SENT",
  "COLLECTING",
  "AWAITING_CONFIRMATION",
  "EXECUTING_WRITEBACK",
  "RESOLVED",
  "ESCALATED_OPS",
  "OPTED_OUT",
  "CLOSED_POLITELY",
  "HUMAN_TAKEOVER",
]);
export type ConversationState = z.infer<typeof ConversationStateSchema>;

// ── Actions that require confirmation + TMS write-back ─────────────
export const PendingActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reattempt"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD"),
    slot: SlotSchema,
    note: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal("address_update"),
    line1: z.string().min(3).max(200),
    landmark: z.string().min(2).max(120),
    city: z.string().min(2).max(80),
    pincode: z.string().regex(/^[1-9]\d{5}$/, "Expected 6-digit Indian pincode"),
  }),
  z.object({
    action: z.literal("prepaid"),
  }),
  z.object({
    action: z.literal("rto"),
    reason: z.string().min(2).max(200),
  }),
]);
export type PendingAction = z.infer<typeof PendingActionSchema>;

// ── TMS NDR event shape (from resources/ndr_events.jsonl) ──────────
export const TmsNdrEventSchema = z.object({
  ndr_id: z.string().min(1),
  awb: z.string().min(1),
  brand: z.string().min(1),
  reason_code: ReasonCodeSchema,
  courier_remark: z.string().optional().default(""),
  attempt_no: z.number().int().positive(),
  attempted_at: z.string(),
  payment_mode: z.string(),
  cod_amount: z.number().nonnegative(),
  status: z.enum(["open", "closed"]).optional(),
  customer: z.object({
    name: z.string(),
    phone: z.string(),
    preferred_language: LanguageSchema.nullable().optional(),
  }),
  address: z.object({
    line1: z.string(),
    city: z.string(),
    pincode: z.string(),
  }),
  items: z
    .array(
      z.object({
        sku: z.string(),
        name: z.string(),
        qty: z.number().int().positive(),
      })
    )
    .default([]),
});
export type TmsNdrEvent = z.infer<typeof TmsNdrEventSchema>;
