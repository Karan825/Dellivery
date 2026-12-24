import { and, eq } from "drizzle-orm";
import type { AppDb } from "@/src/db";
import { brandConfigs, ndrEvents, shipments, timelineEvents } from "@/src/db/schema";
import type { TmsNdrEvent } from "@/src/domain/types";

export interface IngestResult {
    inserted: boolean;
    shipmentId: string;
    ndrEventId: string;
    optedOut: boolean;
}

/** Shared idempotent ingestion for Poller, Webhook, and Eval Hooks. */
export async function ingestNdrEvent(params: {
    db: AppDb;
    tenantHash: string;
    event: TmsNdrEvent;
    via: "poll" | "webhook" | "eval";
}): Promise<IngestResult> {
    const { db, tenantHash, event, via } = params;

    // 1. Ensure a brand_configs row exists (G2 defaults).
    await db
        .insert(brandConfigs)
        .values({ brandName: event.brand })
        .onConflictDoNothing({ target: brandConfigs.brandName });

    // 2. Ensure the shipment row exists (unique per tenantHash + awb).
    await db
        .insert(shipments)
        .values({
            tenantHash,
            awb: event.awb,
            brandName: event.brand,
            paymentMode: event.payment_mode,
            codAmount: event.cod_amount,
            currentPincode: event.address.pincode,
        })
        .onConflictDoNothing({ target: [shipments.tenantHash, shipments.awb] });

    const [shipment] = await db
        .select()
        .from(shipments)
        .where(and(eq(shipments.tenantHash, tenantHash), eq(shipments.awb, event.awb)))
        .limit(1);

    if (!shipment) throw new Error(`Failed to load shipment ${event.awb}`);

    // 3. Atomic insert keyed by (tenantHash, ndrId). 0 returned rows = duplicate!
    const inserted = await db
        .insert(ndrEvents)
        .values({
            tenantHash,
            ndrId: event.ndr_id,
            shipmentId: shipment.id,
            reasonCode: event.reason_code,
            courierRemark: event.courier_remark,
            attemptNo: event.attempt_no,
            attemptedAt: new Date(event.attempted_at),
            customerName: event.customer.name,
            customerPhone: event.customer.phone,
            preferredLanguage: event.customer.preferred_language ?? null,
            addressLine1: event.address.line1,
            addressCity: event.address.city,
            addressPincode: event.address.pincode,
            items: event.items,
            ingestedVia: via,
        })
        .onConflictDoNothing({ target: [ndrEvents.tenantHash, ndrEvents.ndrId] })
        .returning({ id: ndrEvents.id });

    // 4a. Brand-new NDR → record masked timeline event (NO phone, NO address line1!).
    if (inserted.length > 0) {
        await db.insert(timelineEvents).values({
            shipmentId: shipment.id,
            eventType: "NDR_INGESTED",
            actor: via === "webhook" ? "tms" : "system",
            metadataMasked: {
                ndr_id: event.ndr_id,
                reason_code: event.reason_code,
                attempt_no: event.attempt_no,
                city: event.address.city,
                pincode: event.address.pincode,
                via,
            },
        });
        return { inserted: true, shipmentId: shipment.id, ndrEventId: inserted[0].id, optedOut: shipment.optedOut };
    }

    // 4b. Duplicate → return existing ID quietly (no duplicate timeline row!).
    const [existing] = await db
        .select({ id: ndrEvents.id })
        .from(ndrEvents)
        .where(and(eq(ndrEvents.tenantHash, tenantHash), eq(ndrEvents.ndrId, event.ndr_id)))
        .limit(1);

    if (!existing) throw new Error(`Failed to load existing NDR ${event.ndr_id}`);
    return { inserted: false, shipmentId: shipment.id, ndrEventId: existing.id, optedOut: shipment.optedOut };
}