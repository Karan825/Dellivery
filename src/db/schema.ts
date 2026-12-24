import {
    boolean,
    doublePrecision,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from "drizzle-orm/pg-core";
import type {
    ConversationState,
    Language,
    PendingAction,
    ReasonCode,
} from "@/src/domain/types";

// ── 1. Brand configs (G2) ──────────────────────────────────────────────
export const brandConfigs = pgTable("brand_configs", {
    id: uuid("id").defaultRandom().primaryKey(),
    brandName: text("brand_name").notNull().unique(),
    tone: text("tone").notNull().default("friendly_concise"),
    allowedActions: jsonb("allowed_actions")
        .$type<string[]>()
        .notNull()
        .default(["reattempt", "address_update", "prepaid", "rto"]),
    allowedLanguages: jsonb("allowed_languages")
        .$type<Language[]>()
        .notNull()
        .default(["en", "hinglish", "hi", "ta"]),
    supportContact: text("support_contact").notNull().default("support@dellivery.example"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// ── 2. Shipments (unique per tenant + AWB) ─────────────────────────────
export const shipments = pgTable(
    "shipments",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        tenantHash: text("tenant_hash").notNull(),
        awb: text("awb").notNull(),
        brandName: text("brand_name").notNull(),
        paymentMode: text("payment_mode").notNull().default("COD"),
        codAmount: doublePrecision("cod_amount").notNull().default(0),
        status: text("status").notNull().default("ndr_open"),
        currentPincode: text("current_pincode"),
        optedOut: boolean("opted_out").notNull().default(false),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex("shipments_tenant_awb_uidx").on(table.tenantHash, table.awb),
        index("shipments_brand_idx").on(table.brandName),
    ]
);

// ── 3. NDR Events (deduped across webhook + poller) ────────────────────
export const ndrEvents = pgTable(
    "ndr_events",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        tenantHash: text("tenant_hash").notNull(),
        ndrId: text("ndr_id").notNull(),
        shipmentId: uuid("shipment_id")
            .notNull()
            .references(() => shipments.id, { onDelete: "cascade" }),
        reasonCode: text("reason_code").$type<ReasonCode>().notNull(),
        courierRemark: text("courier_remark").notNull().default(""),
        attemptNo: integer("attempt_no").notNull(),
        attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull(),
        customerName: text("customer_name").notNull(),
        // Never passed to LLM prompts or logs — used only for local UI / TMS ops.
        customerPhone: text("customer_phone").notNull(),
        preferredLanguage: text("preferred_language").$type<Language | null>(),
        addressLine1: text("address_line1").notNull(),
        addressCity: text("address_city").notNull(),
        addressPincode: text("address_pincode").notNull(),
        items: jsonb("items")
            .$type<Array<{ sku: string; name: string; qty: number }>>()
            .notNull()
            .default([]),
        ingestedVia: text("ingested_via").notNull().default("poll"), // poll | webhook | eval
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex("ndr_events_tenant_ndr_uidx").on(table.tenantHash, table.ndrId),
    ]
);

// ── 4. Conversations (FSM state) ───────────────────────────────────────
export const conversations = pgTable(
    "conversations",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        ndrEventId: uuid("ndr_event_id")
            .notNull()
            .unique()
            .references(() => ndrEvents.id, { onDelete: "cascade" }),
        shipmentId: uuid("shipment_id")
            .notNull()
            .references(() => shipments.id, { onDelete: "cascade" }),
        tenantHash: text("tenant_hash").notNull(),
        // Encrypted per-conversation TMS API key (for multi-tenant eval hooks).
        tenantKeyEncrypted: text("tenant_key_encrypted"),
        state: text("state").$type<ConversationState>().notNull().default("OPEN"),
        language: text("language").$type<Language>().notNull().default("en"),
        channel: text("channel").notNull().default("web_chat"), // web_chat | eval | voice
        outcomeAction: text("outcome_action"),
        pendingAction: jsonb("pending_action").$type<PendingAction | null>(),
        reminderCount: integer("reminder_count").notNull().default(0),
        lastCustomerAt: timestamp("last_customer_at", { withTimezone: true }),
        lastOutboundAt: timestamp("last_outbound_at", { withTimezone: true }),
        resolvedAt: timestamp("resolved_at", { withTimezone: true }),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        index("conversations_state_idx").on(table.state),
        index("conversations_tenant_idx").on(table.tenantHash),
    ]
);

// ── 5. Messages ────────────────────────────────────────────────────────
export const messages = pgTable(
    "messages",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        conversationId: uuid("conversation_id")
            .notNull()
            .references(() => conversations.id, { onDelete: "cascade" }),
        role: text("role").notNull(), // customer | assistant | human_ops | system
        text: text("text").notNull(),
        textMasked: text("text_masked").notNull(),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [index("messages_conversation_idx").on(table.conversationId)]
);

// ── 6. TMS Write Intents (Transactional Outbox / Receipt Book) ─────────
export const tmsWriteIntents = pgTable(
    "tms_write_intents",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        conversationId: uuid("conversation_id")
            .notNull()
            .references(() => conversations.id, { onDelete: "cascade" }),
        shipmentId: uuid("shipment_id")
            .notNull()
            .references(() => shipments.id, { onDelete: "cascade" }),
        idempotencyKey: text("idempotency_key").notNull().unique(),
        action: text("action").notNull(), // reattempt | address_update | prepaid | rto | opt_out
        endpoint: text("endpoint").notNull(),
        payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
        status: text("status").notNull().default("PENDING"), // PENDING | SUCCEEDED | FAILED
        attempts: integer("attempts").notNull().default(0),
        lastError: text("last_error"),
        completedAt: timestamp("completed_at", { withTimezone: true }),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [index("write_intents_status_idx").on(table.status)]
);

// ── 7. Per-shipment append-only timeline (M4) ──────────────────────────
export const timelineEvents = pgTable(
    "timeline_events",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        shipmentId: uuid("shipment_id")
            .notNull()
            .references(() => shipments.id, { onDelete: "cascade" }),
        conversationId: uuid("conversation_id").references(() => conversations.id, {
            onDelete: "set null",
        }),
        eventType: text("event_type").notNull(),
        actor: text("actor").notNull(), // system | agent | customer | human_ops | tms
        metadataMasked: jsonb("metadata_masked")
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [index("timeline_shipment_idx").on(table.shipmentId)]
);

// ── 8. LLM Usage & ₹ Cost Logs (Ritu's < ₹10/rescue metric) ────────────
export const llmUsageLogs = pgTable(
    "llm_usage_logs",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        conversationId: uuid("conversation_id").references(() => conversations.id, {
            onDelete: "set null",
        }),
        promptVersion: text("prompt_version").notNull(),
        model: text("model").notNull(),
        inputTokens: integer("input_tokens").notNull().default(0),
        outputTokens: integer("output_tokens").notNull().default(0),
        costInr: doublePrecision("cost_inr").notNull().default(0),
        latencyMs: integer("latency_ms").notNull().default(0),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [index("llm_usage_conversation_idx").on(table.conversationId)]
);

