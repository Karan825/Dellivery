import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { AppDb } from "@/src/db";
import { timelineEvents, tmsWriteIntents } from "@/src/db/schema";
import type { Slot } from "@/src/domain/types";
import { TmsClient, TmsError } from "./client";

export type TmsWriteCommand =
    | {
        action: "reattempt";
        awb: string;
        payload: { date: string; slot: Slot; note?: string };
    }
    | {
        action: "address_update";
        awb: string;
        payload: { line1: string; landmark: string; city: string; pincode: string };
    }
    | {
        action: "prepaid";
        awb: string;
        payload: { mode: "prepaid" };
    }
    | {
        action: "rto";
        awb: string;
        payload: { reason: string };
    }
    | {
        action: "opt_out";
        awb: string;
        payload: Record<string, never>;
    };

export type OutboxResult =
    | { ok: true; idempotencyKey: string; skippedDuplicate: boolean }
    | { ok: false; idempotencyKey: string; error: string; retryable: boolean };

/** Canonical JSON sort so { date, slot } and { slot, date } hash identically. */
function canonicalJson(value: Record<string, unknown>): string {
    const sortedKeys = Object.keys(value).sort();
    const normalized: Record<string, unknown> = {};
    for (const k of sortedKeys) {
        if (value[k] !== undefined) normalized[k] = value[k];
    }
    return JSON.stringify(normalized);
}

/** Deterministic key derived from shipment + conversation + action + payload. */
export function buildIdempotencyKey(
    conversationId: string,
    command: TmsWriteCommand
): string {
    const payloadHash = createHash("sha256")
        .update(canonicalJson(command.payload as Record<string, unknown>))
        .digest("hex")
        .slice(0, 12);
    return `ndr:${command.awb}:${conversationId}:${command.action}:${payloadHash}`;
}

function endpointFor(command: TmsWriteCommand): string {
    const awb = encodeURIComponent(command.awb);
    switch (command.action) {
        case "reattempt":
            return `/v1/shipments/${awb}/reattempt`;
        case "address_update":
            return `/v1/shipments/${awb}/address`;
        case "prepaid":
            return `/v1/shipments/${awb}/payment-mode`;
        case "rto":
            return `/v1/shipments/${awb}/rto`;
        case "opt_out":
            return `/v1/shipments/${awb}/opt-out`;
    }
}

/** Strips raw address/landmark PII before writing audit metadata to timeline_events. */
function maskMetadata(command: TmsWriteCommand): Record<string, unknown> {
    switch (command.action) {
        case "reattempt":
            return { action: command.action, date: command.payload.date, slot: command.payload.slot };
        case "address_update":
            return { action: command.action, city: command.payload.city, pincode: command.payload.pincode };
        case "prepaid":
            return { action: command.action, mode: "prepaid" };
        case "rto":
            return { action: command.action, reason: command.payload.reason };
        case "opt_out":
            return { action: command.action };
    }
}

async function dispatchToTms(
    client: TmsClient,
    command: TmsWriteCommand,
    idempotencyKey: string
): Promise<void> {
    switch (command.action) {
        case "reattempt":
            await client.scheduleReattempt(command.awb, command.payload, idempotencyKey);
            return;
        case "address_update":
            await client.updateAddress(command.awb, command.payload, idempotencyKey);
            return;
        case "prepaid":
            await client.switchToPrepaid(command.awb, idempotencyKey);
            return;
        case "rto":
            await client.confirmRto(command.awb, command.payload.reason, idempotencyKey);
            return;
        case "opt_out":
            await client.optOut(command.awb, idempotencyKey);
            return;
    }
}

/** Persists write intent FIRST, then dispatches via TmsClient with the exact same Idempotency-Key. */
export async function executeWriteIntent(params: {
    db: AppDb;
    client: TmsClient;
    conversationId: string;
    shipmentId: string;
    command: TmsWriteCommand;
}): Promise<OutboxResult> {
    const { db, client, conversationId, shipmentId, command } = params;
    const idempotencyKey = buildIdempotencyKey(conversationId, command);

    // 1. Persist intent atomically BEFORE any network call leaves our server.
    await db
        .insert(tmsWriteIntents)
        .values({
            conversationId,
            shipmentId,
            idempotencyKey,
            action: command.action,
            endpoint: endpointFor(command),
            payload: command.payload as Record<string, unknown>,
            status: "PENDING",
            attempts: 0,
        })
        .onConflictDoNothing({ target: tmsWriteIntents.idempotencyKey });

    const [intent] = await db
        .select()
        .from(tmsWriteIntents)
        .where(eq(tmsWriteIntents.idempotencyKey, idempotencyKey))
        .limit(1);

    if (!intent) {
        throw new Error(`Failed to load write intent for key ${idempotencyKey}`);
    }

    // 2. Short-circuit if an earlier run already succeeded.
    if (intent.status === "SUCCEEDED") {
        return { ok: true, idempotencyKey, skippedDuplicate: true };
    }

    // 3. Record attempt start before dispatching.
    await db
        .update(tmsWriteIntents)
        .set({
            attempts: sql`${tmsWriteIntents.attempts} + 1`,
            updatedAt: new Date(),
        })
        .where(eq(tmsWriteIntents.id, intent.id));

    await db.insert(timelineEvents).values({
        shipmentId,
        conversationId,
        eventType: "TMS_WRITE_ATTEMPTED",
        actor: "agent",
        metadataMasked: { ...maskMetadata(command), idempotency_key: idempotencyKey },
    });

    // 4. Call TMS (TmsClient retries 5xx/429/dropped socket with SAME idempotencyKey).
    try {
        await dispatchToTms(client, command, idempotencyKey);

        await db
            .update(tmsWriteIntents)
            .set({
                status: "SUCCEEDED",
                lastError: null,
                completedAt: new Date(),
                updatedAt: new Date(),
            })
            .where(eq(tmsWriteIntents.id, intent.id));

        await db.insert(timelineEvents).values({
            shipmentId,
            conversationId,
            eventType: "TMS_WRITE_SUCCEEDED",
            actor: "tms",
            metadataMasked: { ...maskMetadata(command), idempotency_key: idempotencyKey },
        });

        return { ok: true, idempotencyKey, skippedDuplicate: false };
    } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown TMS write failure";
        const retryable = err instanceof TmsError ? err.retryable : false;

        await db
            .update(tmsWriteIntents)
            .set({
                status: "FAILED",
                lastError: message,
                updatedAt: new Date(),
            })
            .where(eq(tmsWriteIntents.id, intent.id));

        await db.insert(timelineEvents).values({
            shipmentId,
            conversationId,
            eventType: "TMS_WRITE_FAILED",
            actor: "tms",
            metadataMasked: {
                ...maskMetadata(command),
                idempotency_key: idempotencyKey,
                retryable,
                error: message,
            },
        });

        return { ok: false, idempotencyKey, error: message, retryable };
    }
}