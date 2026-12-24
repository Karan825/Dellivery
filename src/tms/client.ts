import { z } from "zod";
import { TmsNdrEventSchema, type Slot, type TmsNdrEvent } from "@/src/domain/types";
import {
    TenantRateLimiter,
    hashTenantKey,
    sharedRateLimiter,
} from "./rate-limiter";

export const NdrPageSchema = z.object({
    data: z.array(TmsNdrEventSchema),
    page: z.number().int().positive(),
    per_page: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    next_page: z.number().int().positive().nullable(),
});
export type NdrPage = z.infer<typeof NdrPageSchema>;

export const PincodeServiceabilitySchema = z.object({
    pincode: z.string(),
    valid: z.boolean(),
    serviceable: z.boolean(),
});
export type PincodeServiceability = z.infer<typeof PincodeServiceabilitySchema>;

export class TmsError extends Error {
    constructor(
        message: string,
        public readonly status: number | null,
        public readonly code: string,
        public readonly retryable: boolean
    ) {
        super(message);
        this.name = "TmsError";
    }
}

export interface TmsClientOptions {
    baseUrl?: string;
    apiKey: string;
    maxRetries?: number;
    timeoutMs?: number;
    rateLimiter?: TenantRateLimiter;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
}

const DEFAULT_BASE_URL = "https://d2fx6o52qv8n2b.cloudfront.net";
const DEFAULT_SLEEP = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

function parseRetryAfterMs(headerValue: string | null): number {
    if (!headerValue) return 2_000;
    const seconds = Number(headerValue);
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.min(60_000, Math.ceil(seconds * 1_000));
    }
    const dateMs = Date.parse(headerValue);
    if (Number.isFinite(dateMs)) {
        return Math.min(60_000, Math.max(500, dateMs - Date.now()));
    }
    return 2_000;
}

function isRetryableStatus(status: number): boolean {
    return status === 429 || status >= 500;
}

export class TmsClient {
    private readonly baseUrl: string;
    private readonly apiKey: string;
    private readonly tenantHash: string;
    private readonly maxRetries: number;
    private readonly timeoutMs: number;
    private readonly rateLimiter: TenantRateLimiter;
    private readonly fetchImpl: typeof fetch;
    private readonly sleep: (ms: number) => Promise<void>;
    private readonly random: () => number;

    constructor(options: TmsClientOptions) {
        if (!options.apiKey.trim()) {
            throw new Error("TmsClient requires a non-empty apiKey");
        }
        this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
        this.apiKey = options.apiKey.trim();
        this.tenantHash = hashTenantKey(this.apiKey);
        this.maxRetries = options.maxRetries ?? 4;
        this.timeoutMs = options.timeoutMs ?? 10_000;
        this.rateLimiter = options.rateLimiter ?? sharedRateLimiter;
        this.fetchImpl = options.fetchImpl ?? fetch;
        this.sleep = options.sleep ?? DEFAULT_SLEEP;
        this.random = options.random ?? Math.random;
    }

    getTenantHash(): string {
        return this.tenantHash;
    }

    private backoffMs(attempt: number): number {
        const cap = Math.min(8_000, 250 * 2 ** attempt);
        // Equal jitter (50%–100%) prevents synchronized retry storms.
        return Math.round(cap * (0.5 + 0.5 * this.random()));
    }

    private async request(
        method: "GET" | "POST",
        path: string,
        options: { body?: unknown; idempotencyKey?: string } = {}
    ): Promise<unknown> {
        if (method === "POST" && !options.idempotencyKey?.trim()) {
            throw new Error(`POST ${path} requires a non-empty Idempotency-Key`);
        }

        const url = `${this.baseUrl}${path}`;
        const headers: Record<string, string> = {
            Authorization: `Bearer ${this.apiKey}`,
            Accept: "application/json",
        };
        if (options.body !== undefined) {
            headers["Content-Type"] = "application/json";
        }
        if (options.idempotencyKey) {
            headers["Idempotency-Key"] = options.idempotencyKey;
        }

        let lastError: TmsError | null = null;

        for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
            await this.rateLimiter.acquire(this.tenantHash);

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), this.timeoutMs);

            try {
                const res = await this.fetchImpl(url, {
                    method,
                    headers,
                    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
                    signal: controller.signal,
                });
                clearTimeout(timer);

                if (res.ok) {
                    const text = await res.text();
                    return text ? JSON.parse(text) : {};
                }

                const errBody = await res.text().catch(() => "");
                let code = `HTTP_${res.status}`;
                let message = errBody || res.statusText;
                try {
                    const parsed = JSON.parse(errBody) as {
                        error?: { code?: string; message?: string };
                    };
                    if (parsed.error?.code) code = parsed.error.code;
                    if (parsed.error?.message) message = parsed.error.message;
                } catch {
                    // Keep raw message if response isn't JSON.
                }

                const retryable = isRetryableStatus(res.status);
                lastError = new TmsError(
                    `TMS ${method} ${path} failed (${res.status} ${code}): ${message}`,
                    res.status,
                    code,
                    retryable
                );

                if (!retryable || attempt === this.maxRetries) {
                    throw lastError;
                }

                if (res.status === 429) {
                    const retryMs = parseRetryAfterMs(res.headers.get("retry-after"));
                    this.rateLimiter.penalize(this.tenantHash, retryMs);
                    await this.sleep(retryMs);
                } else {
                    await this.sleep(this.backoffMs(attempt));
                }
            } catch (err) {
                clearTimeout(timer);
                if (err instanceof TmsError) throw err;

                // Network drop, reset socket, or timeout (includes "succeed-then-drop-response"!)
                const isTimeout = err instanceof Error && err.name === "AbortError";
                lastError = new TmsError(
                    `TMS ${method} ${path} ${isTimeout ? "timed out" : "network error"}`,
                    null,
                    isTimeout ? "TIMEOUT" : "NETWORK_ERROR",
                    true
                );

                if (attempt === this.maxRetries) throw lastError;
                await this.sleep(this.backoffMs(attempt));
            }
        }

        throw lastError ?? new TmsError(`TMS ${method} ${path} failed`, null, "UNKNOWN", false);
    }

    // ── Reads ───────────────────────────────────────────────────────────────
    async listNdrs(params: {
        status?: "open" | "closed";
        page?: number;
        perPage?: number;
        awb?: string;
    } = {}): Promise<NdrPage> {
        const query = new URLSearchParams();
        if (params.awb) {
            query.set("awb", params.awb);
        } else {
            query.set("status", params.status ?? "open");
            query.set("page", String(params.page ?? 1));
            query.set("per_page", String(params.perPage ?? 50));
        }
        const raw = await this.request("GET", `/v1/ndr?${query.toString()}`);
        return NdrPageSchema.parse(raw);
    }

    /** Walks every page until next_page === null (with a safety cap). */
    async listAllNdrs(params: {
        status?: "open" | "closed";
        perPage?: number;
        maxPages?: number;
    } = {}): Promise<TmsNdrEvent[]> {
        const results: TmsNdrEvent[] = [];
        const maxPages = params.maxPages ?? 100;
        let page: number | null = 1;
        let fetched = 0;

        while (page !== null && fetched < maxPages) {
            const resp = await this.listNdrs({
                status: params.status ?? "open",
                page,
                perPage: params.perPage ?? 50,
            });
            results.push(...resp.data);
            page = resp.next_page;
            fetched += 1;
        }
        return results;
    }

    async getNdrByAwb(awb: string): Promise<TmsNdrEvent | null> {
        const resp = await this.listNdrs({ awb });
        return resp.data.find((e) => e.awb === awb) ?? resp.data[0] ?? null;
    }

    async getShipment(awb: string): Promise<Record<string, unknown>> {
        const raw = await this.request("GET", `/v1/shipments/${encodeURIComponent(awb)}`);
        return raw as Record<string, unknown>;
    }

    /** Always inspects valid + serviceable flags (TMS returns HTTP 200 even when invalid!). */
    async checkPincode(pincode: string): Promise<PincodeServiceability> {
        const raw = await this.request("GET", `/v1/pincodes/${encodeURIComponent(pincode.trim())}`);
        return PincodeServiceabilitySchema.parse(raw);
    }

    // ── Writes (ALL strictly require Idempotency-Key) ──────────────────────
    async scheduleReattempt(
        awb: string,
        payload: { date: string; slot: Slot; note?: string },
        idempotencyKey: string
    ): Promise<unknown> {
        return this.request("POST", `/v1/shipments/${encodeURIComponent(awb)}/reattempt`, {
            body: payload,
            idempotencyKey,
        });
    }

    async updateAddress(
        awb: string,
        payload: { line1: string; landmark: string; city: string; pincode: string },
        idempotencyKey: string
    ): Promise<unknown> {
        return this.request("POST", `/v1/shipments/${encodeURIComponent(awb)}/address`, {
            body: payload,
            idempotencyKey,
        });
    }

    async switchToPrepaid(awb: string, idempotencyKey: string): Promise<unknown> {
        return this.request("POST", `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`, {
            body: { mode: "prepaid" },
            idempotencyKey,
        });
    }

    async confirmRto(
        awb: string,
        reason: string,
        idempotencyKey: string
    ): Promise<unknown> {
        return this.request("POST", `/v1/shipments/${encodeURIComponent(awb)}/rto`, {
            body: { reason },
            idempotencyKey,
        });
    }

    async optOut(awb: string, idempotencyKey: string): Promise<unknown> {
        return this.request("POST", `/v1/shipments/${encodeURIComponent(awb)}/opt-out`, {
            body: {},
            idempotencyKey,
        });
    }
}