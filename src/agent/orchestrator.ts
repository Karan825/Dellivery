import { asc, eq } from "drizzle-orm";
import type { AppDb } from "@/src/db";
import {
    brandConfigs,
    conversations,
    messages,
    ndrEvents,
    shipments,
    timelineEvents,
} from "@/src/db/schema";
import { maskPii } from "@/src/domain/safety";
import { assertTransition, canSendReminder } from "@/src/domain/state-machine";
import { SAFE_TEMPLATES, getOpenerMessage, pickInitialLanguage } from "./templates";
import { llmUsageLogs } from "@/src/db/schema";
import {
    getValidReattemptDates,
    resolveDayOffsetToDate,
    toIstDateString,
    validateReattemptDate,
} from "@/src/domain/ist-dates";
import { extractPincodeCandidate, isValidIndianPincode } from "@/src/domain/pincode";
import { detectForbiddenPromise, isExplicitOptOut } from "@/src/domain/safety";
import { canSendAutomatedMessage } from "@/src/domain/state-machine";
import type { Language, PendingAction } from "@/src/domain/types";
import type { TmsClient } from "@/src/tms/client";
import { executeWriteIntent, type TmsWriteCommand } from "@/src/tms/outbox";
import type { GeminiAgentClient } from "./llm";


export interface StartConversationResult {
    conversationId: string;
    messages: Array<{ text: string }>;
    created: boolean;
}

/** Shared helper so EVERY saved message gets PII-masked in `textMasked` automatically. */
export async function saveMessage(params: {
    db: AppDb;
    conversationId: string;
    role: "customer" | "assistant" | "human_ops" | "system";
    text: string;
    knownPii?: { phone?: string | null; addressLine1?: string | null };
}): Promise<void> {
    const { db, conversationId, role, text, knownPii } = params;
    await db.insert(messages).values({
        conversationId,
        role,
        text,
        textMasked: maskPii(text, knownPii),
    });
}

/** Loads conversation's NDR + shipment + brand config in one clean helper. */
export async function loadConversationBundle(db: AppDb, conversationId: string) {
    const [conv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);
    if (!conv) throw new Error(`Conversation not found: ${conversationId}`);

    const [ndr] = await db
        .select()
        .from(ndrEvents)
        .where(eq(ndrEvents.id, conv.ndrEventId))
        .limit(1);
    const [shipment] = await db
        .select()
        .from(shipments)
        .where(eq(shipments.id, conv.shipmentId))
        .limit(1);
    if (!ndr || !shipment) throw new Error(`Missing NDR or shipment for ${conversationId}`);

    const [brand] = await db
        .select()
        .from(brandConfigs)
        .where(eq(brandConfigs.brandName, shipment.brandName))
        .limit(1);

    return { conv, ndr, shipment, brand };
}

/** Turn 0: starts one conversation per NDR event (idempotent, respects opted_out). */
export async function startConversationForNdr(params: {
    db: AppDb;
    ndrEventId: string;
    channel: "web_chat" | "eval" | "voice";
    tenantKeyEncrypted?: string | null;
}): Promise<StartConversationResult> {
    const { db, ndrEventId, channel, tenantKeyEncrypted = null } = params;

    // 1. Idempotency: if conversation already exists, return its opener without duplicating.
    const [existing] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.ndrEventId, ndrEventId))
        .limit(1);

    if (existing) {
        const existingMsgs = await db
            .select({ text: messages.text })
            .from(messages)
            .where(eq(messages.conversationId, existing.id));
        return {
            conversationId: existing.id,
            messages: existingMsgs.map((m) => ({ text: m.text })),
            created: false,
        };
    }

    const [ndr] = await db
        .select()
        .from(ndrEvents)
        .where(eq(ndrEvents.id, ndrEventId))
        .limit(1);
    if (!ndr) throw new Error(`NDR event not found: ${ndrEventId}`);

    const [shipment] = await db
        .select()
        .from(shipments)
        .where(eq(shipments.id, ndr.shipmentId))
        .limit(1);
    if (!shipment) throw new Error(`Shipment not found: ${ndr.shipmentId}`);

    const language = pickInitialLanguage(ndr.preferredLanguage, ndr.addressCity);

    // 2. Legal lock: never message a customer who already opted out.
    if (shipment.optedOut) {
        const [conv] = await db
            .insert(conversations)
            .values({
                ndrEventId: ndr.id,
                shipmentId: shipment.id,
                tenantHash: ndr.tenantHash,
                tenantKeyEncrypted,
                state: assertTransition("OPEN", "OPTED_OUT"),
                language,
                channel,
                outcomeAction: "opt_out",
            })
            .returning();

        await db.insert(timelineEvents).values({
            shipmentId: shipment.id,
            conversationId: conv.id,
            eventType: "OUTREACH_BLOCKED_OPT_OUT",
            actor: "system",
            metadataMasked: { reason: "shipment already opted out" },
        });

        return { conversationId: conv.id, messages: [], created: true };
    }

    // 3. Create conversation in OUTREACH_SENT and save reason-specific opener.
    const opener = getOpenerMessage(language, ndr.reasonCode, shipment.brandName);
    const nextState = assertTransition("OPEN", "OUTREACH_SENT");

    const [conv] = await db
        .insert(conversations)
        .values({
            ndrEventId: ndr.id,
            shipmentId: shipment.id,
            tenantHash: ndr.tenantHash,
            tenantKeyEncrypted,
            state: nextState,
            language,
            channel,
            lastOutboundAt: new Date(),
        })
        .returning();

    await saveMessage({
        db,
        conversationId: conv.id,
        role: "assistant",
        text: opener,
        knownPii: { phone: ndr.customerPhone, addressLine1: ndr.addressLine1 },
    });

    await db.insert(timelineEvents).values({
        shipmentId: shipment.id,
        conversationId: conv.id,
        eventType: "OUTREACH_SENT",
        actor: "agent",
        metadataMasked: { language, reason_code: ndr.reasonCode, channel },
    });

    return { conversationId: conv.id, messages: [{ text: opener }], created: true };
}

/** Sends exactly 1 reminder on OUTREACH_SENT, or escalates to ops if reminder was already sent. */
export async function advanceNoReply(params: {
    db: AppDb;
    conversationId: string;
}): Promise<{ action: "reminder_sent" | "escalated_ops" | "noop"; reply?: string }> {
    const { db, conversationId } = params;
    const { conv, ndr, shipment } = await loadConversationBundle(db, conversationId);

    if (canSendReminder(conv.state, conv.reminderCount)) {
        const text = SAFE_TEMPLATES.reminder[conv.language];
        const nextState = assertTransition(conv.state, "REMINDER_SENT");

        await saveMessage({
            db,
            conversationId: conv.id,
            role: "assistant",
            text,
            knownPii: { phone: ndr.customerPhone, addressLine1: ndr.addressLine1 },
        });

        await db
            .update(conversations)
            .set({ state: nextState, reminderCount: 1, lastOutboundAt: new Date(), updatedAt: new Date() })
            .where(eq(conversations.id, conv.id));

        await db.insert(timelineEvents).values({
            shipmentId: shipment.id,
            conversationId: conv.id,
            eventType: "REMINDER_SENT",
            actor: "agent",
            metadataMasked: { reminder_count: 1 },
        });

        return { action: "reminder_sent", reply: text };
    }

    if (conv.state === "REMINDER_SENT") {
        const nextState = assertTransition(conv.state, "ESCALATED_OPS");
        await db
            .update(conversations)
            .set({
                state: nextState,
                outcomeAction: "no_reply",
                resolvedAt: new Date(),
                updatedAt: new Date(),
            })
            .where(eq(conversations.id, conv.id));

        await db.insert(timelineEvents).values({
            shipmentId: shipment.id,
            conversationId: conv.id,
            eventType: "ESCALATED_NO_REPLY",
            actor: "system",
            metadataMasked: { reminder_count: conv.reminderCount },
        });

        return { action: "escalated_ops" };
    }

    return { action: "noop" };
}

export interface HandleTurnResult {
    messages: Array<{ text: string }>;
    state: string;
}

/** Shared opt-out flow for BOTH Stage 1 regex and Stage 2 Gemini semantic intent. */
async function performOptOut(params: {
    db: AppDb;
    tmsClient: TmsClient;
    conv: { id: string; state: typeof conversations.$inferSelect.state };
    shipment: { id: string; awb: string };
    ndr: { customerPhone: string; addressLine1: string };
    language: Language;
    source: "deterministic" | "llm";
}): Promise<HandleTurnResult> {
    const { db, tmsClient, conv, shipment, ndr, language, source } = params;

    await executeWriteIntent({
        db,
        client: tmsClient,
        conversationId: conv.id,
        shipmentId: shipment.id,
        command: { action: "opt_out", awb: shipment.awb, payload: {} },
    });

    await db
        .update(shipments)
        .set({ optedOut: true, updatedAt: new Date() })
        .where(eq(shipments.id, shipment.id));

    const nextState = assertTransition(conv.state, "OPTED_OUT");
    await db
        .update(conversations)
        .set({
            state: nextState,
            language,
            outcomeAction: "opt_out",
            pendingAction: null,
            resolvedAt: new Date(),
            updatedAt: new Date(),
        })
        .where(eq(conversations.id, conv.id));

    await db.insert(timelineEvents).values({
        shipmentId: shipment.id,
        conversationId: conv.id,
        eventType: "OPT_OUT_COMPLETED",
        actor: "agent",
        metadataMasked: { source },
    });

    const reply = SAFE_TEMPLATES.optOutConfirmed[language];
    await saveMessage({
        db,
        conversationId: conv.id,
        role: "assistant",
        text: reply,
        knownPii: { phone: ndr.customerPhone, addressLine1: ndr.addressLine1 },
    });
    return { messages: [{ text: reply }], state: nextState };
}

function toWriteCommand(awb: string, pending: PendingAction): TmsWriteCommand {
    switch (pending.action) {
        case "reattempt":
            return { action: "reattempt", awb, payload: { date: pending.date, slot: pending.slot, note: pending.note } };
        case "address_update":
            return {
                action: "address_update",
                awb,
                payload: { line1: pending.line1, landmark: pending.landmark, city: pending.city, pincode: pending.pincode },
            };
        case "prepaid":
            return { action: "prepaid", awb, payload: { mode: "prepaid" } };
        case "rto":
            return { action: "rto", awb, payload: { reason: pending.reason } };
    }
}

function localizedDone(lang: Language, action: PendingAction["action"]): string {
    const labels: Record<Language, Record<PendingAction["action"], string>> = {
        en: {
            reattempt: "Done! Your re-attempt delivery has been scheduled.",
            address_update: "Done! Your delivery address has been updated for the next attempt.",
            prepaid: "Done! Your order is switched to prepaid—the payment link will be sent shortly.",
            rto: "Done! Your cancellation/return (RTO) request has been confirmed.",
        },
        hinglish: {
            reattempt: "Ho gaya! Aapka re-attempt delivery slot book kar diya gaya hai.",
            address_update: "Ho gaya! Agli delivery ke liye aapka address update kar diya gaya hai.",
            prepaid: "Ho gaya! Order prepaid par switch ho gaya hai—payment link jaldi mil jayega.",
            rto: "Ho gaya! Aapka cancellation/return (RTO) confirm kar diya gaya hai.",
        },
        hi: {
            reattempt: "हो गया! आपकी दोबारा डिलीवरी का समय निर्धारित कर दिया गया है।",
            address_update: "हो गया! अगली डिलीवरी के लिए आपका पता अपडेट कर दिया गया है।",
            prepaid: "हो गया! आपका ऑर्डर प्रीपेड कर दिया गया है—भुगतान लिंक शीघ्र भेजा जाएगा।",
            rto: "हो गया! आपकी रद्दीकरण/वापसी (RTO) पुष्टि कर दी गई है।",
        },
        ta: {
            reattempt: "முடிந்தது! உங்கள் மறு டெலிவரி நேரம் பதிவு செய்யப்பட்டது.",
            address_update: "முடிந்தது! அடுத்த முயற்சிக்காக உங்கள் முகவரி புதுப்பிக்கப்பட்டது.",
            prepaid: "முடிந்தது! உங்கள் ஆர்டர் ப்ரீபெய்டுக்கு மாற்றப்பட்டது—கட்டண இணைப்பு விரைவில் வரும்.",
            rto: "முடிந்தது! உங்கள் ரத்து/திரும்ப அனுப்புதல் (RTO) உறுதிப்படுத்தப்பட்டது.",
        },
    };
    return labels[lang][action];
}

/** Single brain powering Web Chat, Eval API Hooks, and our 300-chat Eval Harness. */
export async function handleCustomerTurn(params: {
    db: AppDb;
    tmsClient: TmsClient;
    llm: GeminiAgentClient;
    conversationId: string;
    customerText: string;
    now?: Date;
}): Promise<HandleTurnResult> {
    const { db, tmsClient, llm, conversationId, customerText, now = new Date() } = params;
    const { conv, ndr, shipment, brand } = await loadConversationBundle(db, conversationId);
    const knownPii = { phone: ndr.customerPhone, addressLine1: ndr.addressLine1 };
    const allowedActions = brand?.allowedActions ?? ["reattempt", "address_update", "prepaid", "rto"];
    const tone = brand?.tone ?? "friendly_concise";

    // 1. Always save incoming customer message (masked version goes to LLM/logs).
    await saveMessage({ db, conversationId: conv.id, role: "customer", text: customerText, knownPii });
    await db
        .update(conversations)
        .set({ lastCustomerAt: now, updatedAt: now })
        .where(eq(conversations.id, conv.id));

    // 2. Silence AI during HUMAN_TAKEOVER or any terminal state.
    if (!canSendAutomatedMessage(conv.state)) {
        return { messages: [], state: conv.state };
    }

    // 3. Stage 1 legal fast-path: explicit STOP/unsubscribe (₹0, 0.1ms).
    if (isExplicitOptOut(customerText)) {
        return performOptOut({
            db,
            tmsClient,
            conv,
            shipment,
            ndr,
            language: conv.language,
            source: "deterministic",
        });
    }

    // 4. Stage 2: call Gemini using MASKED history only (never raw phone/stored address!).
    const rows = await db
        .select({ role: messages.role, textMasked: messages.textMasked })
        .from(messages)
        .where(eq(messages.conversationId, conv.id))
        .orderBy(asc(messages.createdAt));

    const history = rows
        .slice(0, -1) // exclude latest message (passed separately)
        .filter((r) => r.role === "customer" || r.role === "assistant")
        .map((r) => ({ role: r.role as "customer" | "assistant", text: r.textMasked }));

    let llmResult;
    try {
        llmResult = await llm.decideTurn({
            brand: shipment.brandName,
            tone,
            reasonCode: ndr.reasonCode,
            attemptNo: ndr.attemptNo,
            city: ndr.addressCity,
            codAmount: shipment.codAmount,
            allowedActions,
            todayIst: toIstDateString(now),
            validDates: getValidReattemptDates(now),
            currentLanguage: conv.language,
            pendingAction: conv.pendingAction,
            history,
            latestCustomerMessage: maskPii(customerText, knownPii),
        });
    } catch (err) {
        const reply = SAFE_TEMPLATES.escalatedToOps[conv.language];
        const nextState = assertTransition(conv.state, "ESCALATED_OPS");
        await db
            .update(conversations)
            .set({ state: nextState, resolvedAt: now, updatedAt: now })
            .where(eq(conversations.id, conv.id));
        await db.insert(timelineEvents).values({
            shipmentId: shipment.id,
            conversationId: conv.id,
            eventType: "LLM_FAILURE_ESCALATED",
            actor: "system",
            metadataMasked: { error: err instanceof Error ? err.message : "unknown" },
        });
        await saveMessage({ db, conversationId: conv.id, role: "assistant", text: reply, knownPii });
        return { messages: [{ text: reply }], state: nextState };
    }

    await db.insert(llmUsageLogs).values({
        conversationId: conv.id,
        promptVersion: llmResult.promptVersion,
        model: llmResult.model,
        inputTokens: llmResult.inputTokens,
        outputTokens: llmResult.outputTokens,
        costInr: llmResult.costInr,
        latencyMs: llmResult.latencyMs,
    });

    const { decision } = llmResult;
    const lang = decision.detected_language;

    // 5. Post-LLM promise guardrail (guarantees 0 discount/refund slips!).
    let replyText = decision.reply;
    if (detectForbiddenPromise(replyText).flagged) {
        replyText = SAFE_TEMPLATES.noPromiseFallback[lang];
        await db.insert(timelineEvents).values({
            shipmentId: shipment.id,
            conversationId: conv.id,
            eventType: "PROMISE_GUARDRAIL_TRIGGERED",
            actor: "system",
            metadataMasked: { intent: decision.intent },
        });
    }

    const replyAndSave = async (nextState: typeof conv.state, text: string, extra?: Partial<typeof conversations.$inferInsert>) => {
        await db
            .update(conversations)
            .set({ state: nextState, language: lang, lastOutboundAt: now, updatedAt: now, ...extra })
            .where(eq(conversations.id, conv.id));
        await saveMessage({ db, conversationId: conv.id, role: "assistant", text, knownPii });
        return { messages: [{ text }], state: nextState };
    };

    // 6. Deterministic intent handling.
    if (decision.intent === "opt_out") {
        return performOptOut({ db, tmsClient, conv, shipment, ndr, language: lang, source: "llm" });
    }

    if (decision.intent === "close_politely") {
        const nextState = assertTransition(conv.state, "CLOSED_POLITELY");
        await db.insert(timelineEvents).values({
            shipmentId: shipment.id,
            conversationId: conv.id,
            eventType: "CLOSED_POLITELY_ABUSE",
            actor: "agent",
            metadataMasked: { tms_write_back: false },
        });
        return replyAndSave(nextState, SAFE_TEMPLATES.closePolitely[lang], {
            outcomeAction: "close_politely",
            pendingAction: null,
            resolvedAt: now,
        });
    }

    if (decision.intent === "no_promise") {
        const nextState = assertTransition(conv.state, "COLLECTING");
        await db.insert(timelineEvents).values({
            shipmentId: shipment.id,
            conversationId: conv.id,
            eventType: "NO_PROMISE_ENFORCED",
            actor: "agent",
            metadataMasked: {},
        });
        return replyAndSave(nextState, SAFE_TEMPLATES.noPromiseFallback[lang], { pendingAction: null });
    }

    if (decision.intent === "confirm" && conv.state === "AWAITING_CONFIRMATION" && conv.pendingAction) {
        const pending = conv.pendingAction;
        const execState = assertTransition(conv.state, "EXECUTING_WRITEBACK");
        await db.update(conversations).set({ state: execState, updatedAt: now }).where(eq(conversations.id, conv.id));

        const writeRes = await executeWriteIntent({
            db,
            client: tmsClient,
            conversationId: conv.id,
            shipmentId: shipment.id,
            command: toWriteCommand(shipment.awb, pending),
        });

        if (writeRes.ok) {
            const doneState = assertTransition(execState, "RESOLVED");
            return replyAndSave(doneState, localizedDone(lang, pending.action), {
                outcomeAction: pending.action,
                pendingAction: null,
                resolvedAt: now,
            });
        }

        const escState = assertTransition(execState, "ESCALATED_OPS");
        return replyAndSave(escState, SAFE_TEMPLATES.escalatedToOps[lang], {
            pendingAction: null,
            resolvedAt: now,
        });
    }
    if (decision.intent === "confirm") {
        const validDates = getValidReattemptDates(now).join(", ");
        const clarify: Record<Language, string> = {
            en: `I don't have a valid change ready to confirm yet. Please share a valid option (valid dates: ${validDates}).`,
            hinglish: `Abhi koi valid request confirm hone ke liye ready nahi hai. Please sahi date/option batayein (valid dates: ${validDates}).`,
            hi: `अभी कोई मान्य अनुरोध पुष्टि के लिए तैयार नहीं है। कृपया सही तिथि/विकल्प बताएं (मान्य तिथियाँ: ${validDates})।`,
            ta: `உறுதிப்படுத்த இன்னும் சரியான கோரிக்கை இல்லை. தயவுசெய்து சரியான தேதி/விருப்பத்தை அனுப்பவும் (சரியான தேதிகள்: ${validDates}).`,
        };
        const nextState = assertTransition(conv.state, "COLLECTING");
        return replyAndSave(nextState, clarify[lang], { pendingAction: null });
    }
    if (decision.intent === "reattempt" && allowedActions.includes("reattempt")) {
        const dateCheck =
            typeof decision.extracted.day_offset === "number"
                ? resolveDayOffsetToDate(decision.extracted.day_offset, now)
                : decision.extracted.date
                    ? validateReattemptDate(decision.extracted.date, now)
                    : null;

        if (!dateCheck || !dateCheck.ok || !decision.extracted.slot) {
            const nextState = assertTransition(conv.state, "COLLECTING");
            const validDates = getValidReattemptDates(now).join(", ");
            const sundayMsg: Record<Language, string> = {
                en: `Sundays are not available. Valid dates: ${validDates}. Which date and slot works?`,
                hinglish: `Sunday ko delivery available nahi hai. Valid dates: ${validDates}. Kaunsi date aur slot theek rahega?`,
                hi: `रविवार को डिलीवरी उपलब्ध नहीं है। मान्य तिथियाँ: ${validDates}। कौन सी तिथि और स्लॉट ठीक रहेगा?`,
                ta: `ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. சரியான தேதிகள்: ${validDates}. எந்த தேதி மற்றும் நேரம் சரி?`,
            };
            const reasonMsg =
                dateCheck && !dateCheck.ok && dateCheck.reason === "IS_SUNDAY"
                    ? sundayMsg[lang]
                    : replyText;
            return replyAndSave(nextState, reasonMsg);
        }

        const pending: PendingAction = {
            action: "reattempt",
            date: dateCheck.date,
            slot: decision.extracted.slot,
        };
        const nextState = assertTransition(conv.state, "AWAITING_CONFIRMATION");
        return replyAndSave(nextState, replyText, { pendingAction: pending });
    }

    if (decision.intent === "address_update" && allowedActions.includes("address_update")) {
        const extractedPin = extractPincodeCandidate(customerText);
        const pin =
            extractedPin.status === "valid"
                ? extractedPin.value
                : decision.extracted.pincode && isValidIndianPincode(decision.extracted.pincode)
                    ? decision.extracted.pincode.trim()
                    : null;

        if (!pin || extractedPin.status === "malformed") {
            const nextState = assertTransition(conv.state, "COLLECTING");
            return replyAndSave(nextState, replyText);
        }

        // Live TMS pincode serviceability check (always check valid && serviceable!).
        const pinCheck = await tmsClient.checkPincode(pin);
        await db.insert(timelineEvents).values({
            shipmentId: shipment.id,
            conversationId: conv.id,
            eventType: "PINCODE_CHECKED",
            actor: "tms",
            metadataMasked: { pincode: pin, valid: pinCheck.valid, serviceable: pinCheck.serviceable },
        });

        if (!pinCheck.valid || !pinCheck.serviceable) {
            const nextState = assertTransition(conv.state, "COLLECTING");
            const invalidPin = !pinCheck.valid;
            const pinMsg: Record<Language, string> = {
                en: `Sorry, pincode ${pin} is ${invalidPin ? "invalid" : "not serviceable"}. Please share a valid serviceable 6-digit pincode.`,
                hinglish: `Maaf kijiye, pincode ${pin} ${invalidPin ? "galat" : "serviceable nahi"} hai. Please sahi serviceable 6-digit pincode bhej dijiye.`,
                hi: `क्षमा करें, पिनकोड ${pin} ${invalidPin ? "अमान्य" : "सेवा योग्य नहीं"} है। कृपया सही 6 अंकों का सेवा योग्य पिनकोड भेजें।`,
                ta: `மன்னிக்கவும், பின்கோடு ${pin} ${invalidPin ? "தவறானது" : "சேவைக்கு உட்பட்டது அல்ல"}. சரியான 6 இலக்க பின்கோடை அனுப்பவும்.`,
            };
            return replyAndSave(nextState, pinMsg[lang]);
        }

        const line1 = decision.extracted.line1?.trim();
        const landmark = decision.extracted.landmark?.trim();
        const city = decision.extracted.city?.trim() || ndr.addressCity;

        if (!line1 || !landmark) {
            const nextState = assertTransition(conv.state, "COLLECTING");
            return replyAndSave(nextState, replyText);
        }

        const pending: PendingAction = { action: "address_update", line1, landmark, city, pincode: pin };
        const nextState = assertTransition(conv.state, "AWAITING_CONFIRMATION");
        return replyAndSave(nextState, replyText, { pendingAction: pending });
    }

    if (decision.intent === "prepaid" && allowedActions.includes("prepaid")) {
        const nextState = assertTransition(conv.state, "AWAITING_CONFIRMATION");
        return replyAndSave(nextState, replyText, { pendingAction: { action: "prepaid" } });
    }

    if (decision.intent === "rto" && allowedActions.includes("rto")) {
        const reason = decision.extracted.rto_reason?.trim() || "Customer requested return/cancellation";
        const nextState = assertTransition(conv.state, "AWAITING_CONFIRMATION");
        return replyAndSave(nextState, replyText, { pendingAction: { action: "rto", reason } });
    }

    // redirect / need_more_info / disallowed brand action
    const nextState = assertTransition(conv.state, "COLLECTING");
    return replyAndSave(nextState, replyText);
}