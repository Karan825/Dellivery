import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { getEnv } from "@/src/config/env";
import * as schema from "./schema";

export type AppDb = PostgresJsDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
    __pgClient?: ReturnType<typeof postgres>;
    __drizzleDb?: AppDb;
};

/** Returns a singleton Drizzle DB instance configured for Supabase pooling. */
export function getDb(): AppDb {
    if (globalForDb.__drizzleDb) return globalForDb.__drizzleDb;

    const { DATABASE_URL } = getEnv();
    // `prepare: false` is required for Supabase Transaction Pooler (port 6543).
    const client = postgres(DATABASE_URL, {
        prepare: false,
        max: 5,
    });

    const db = drizzle(client, { schema });
    globalForDb.__pgClient = client;
    globalForDb.__drizzleDb = db;
    return db;
}