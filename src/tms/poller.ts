import type { AppDb } from "@/src/db";
import type { TmsClient } from "./client";
import { ingestNdrEvent } from "./ingest";

export interface PollSummary {
    fetched: number;
    inserted: number;
    skipped: number;
    newNdrEventIds: string[];
}

/** Pulls open NDRs page-by-page and files new ones into Postgres via ingestNdrEvent(). */
export async function pollOpenNdrs(params: {
    db: AppDb;
    client: TmsClient;
    maxPages?: number;
}): Promise<PollSummary> {
    const { db, client, maxPages } = params;
    const tenantHash = client.getTenantHash();
    const events = await client.listAllNdrs({ status: "open", maxPages });

    let inserted = 0;
    let skipped = 0;
    const newNdrEventIds: string[] = [];

    for (const event of events) {
        const result = await ingestNdrEvent({ db, tenantHash, event, via: "poll" });
        if (result.inserted) {
            inserted += 1;
            newNdrEventIds.push(result.ndrEventId);
        } else {
            skipped += 1;
        }
    }

    return { fetched: events.length, inserted, skipped, newNdrEventIds };
}