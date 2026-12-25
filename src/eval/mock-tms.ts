import { TmsClient } from "@/src/tms/client";
import { TenantRateLimiter } from "@/src/tms/rate-limiter";

export interface RecordedWrite {
  method: string;
  path: string;
  idempotencyKey: string;
  body: Record<string, unknown>;
}

export interface EvalMockTms {
  client: TmsClient;
  writes: RecordedWrite[];
  /** Counts distinct idempotency keys per endpoint (catches duplicate logical writes). */
  getDuplicateWriteCount(): number;
  reset(): void;
}

/**
 * In-process mock TMS that mimics the real sandbox contract:
 * - GET /v1/pincodes/{pin} returns HTTP 200 with { valid, serviceable }.
 * - POST writes deduplicate by Idempotency-Key and record every write for grading.
 */
export function createEvalMockTms(apiKey = "eval_mock_tms_key_00000000000000"): EvalMockTms {
  const writes: RecordedWrite[] = [];
  const seenKeys = new Set<string>();
  const logicalWrites = new Map<string, number>();

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();

    if (method === "GET" && url.pathname.startsWith("/v1/pincodes/")) {
      const pin = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      const valid = /^[1-9]\d{5}$/.test(pin);
      const serviceable = valid && pin !== "999999";
      return new Response(
        JSON.stringify({ pincode: pin, valid, serviceable }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (method === "POST") {
      const headers = new Headers(init?.headers);
      const key = headers.get("Idempotency-Key") ?? "";
      if (!key) {
        return new Response(
          JSON.stringify({ error: { code: "BAD_REQUEST", message: "Missing Idempotency-Key" } }),
          { status: 400 }
        );
      }

      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        writes.push({ method, path: url.pathname, idempotencyKey: key, body });
        logicalWrites.set(url.pathname, (logicalWrites.get(url.pathname) ?? 0) + 1);
      }

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({ error: { code: "NOT_FOUND", message: `Unhandled mock route: ${method} ${url.pathname}` } }),
      { status: 404 }
    );
  };

  const client = new TmsClient({
    baseUrl: "https://eval-mock-tms.local",
    apiKey,
    maxRetries: 2,
    rateLimiter: new TenantRateLimiter({ maxPerMinute: 10_000, sleep: async () => {} }),
    fetchImpl,
    sleep: async () => {},
  });

  return {
    client,
    writes,
    getDuplicateWriteCount() {
      let dupes = 0;
      for (const count of logicalWrites.values()) {
        if (count > 1) dupes += count - 1;
      }
      return dupes;
    },
    reset() {
      writes.length = 0;
      seenKeys.clear();
      logicalWrites.clear();
    },
  };
}
