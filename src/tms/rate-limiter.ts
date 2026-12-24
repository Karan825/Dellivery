import { createHash } from "node:crypto";

export interface RateLimiterOptions {
    /** Keep slightly below TMS limit (30/min) for clock-skew safety. */
    maxPerMinute?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
}

interface BucketState {
    tokens: number;
    lastRefillMs: number;
    blockedUntilMs: number;
    queue: Promise<void>;
}

const DEFAULT_SLEEP = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

/** Non-reversible tenant identifier safe for logs, DB scoping, and rate-limit buckets. */
export function hashTenantKey(apiKey: string): string {
    return createHash("sha256").update(apiKey).digest("hex").slice(0, 16);
}

/** Per-tenant token-bucket rate limiter with Retry-After backoff support. */
export class TenantRateLimiter {
    private readonly capacity: number;
    private readonly refillPerMs: number;
    private readonly now: () => number;
    private readonly sleep: (ms: number) => Promise<void>;
    private readonly buckets = new Map<string, BucketState>();

    constructor(options: RateLimiterOptions = {}) {
        this.capacity = options.maxPerMinute ?? 28;
        this.refillPerMs = this.capacity / 60_000;
        this.now = options.now ?? (() => Date.now());
        this.sleep = options.sleep ?? DEFAULT_SLEEP;
    }

    private getBucket(tenantHash: string): BucketState {
        let bucket = this.buckets.get(tenantHash);
        if (!bucket) {
            bucket = {
                tokens: this.capacity,
                lastRefillMs: this.now(),
                blockedUntilMs: 0,
                queue: Promise.resolve(),
            };
            this.buckets.set(tenantHash, bucket);
        }
        return bucket;
    }

    private refill(bucket: BucketState, currentMs: number): void {
        const elapsed = Math.max(0, currentMs - bucket.lastRefillMs);
        bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillPerMs);
        bucket.lastRefillMs = currentMs;
    }

    /** Serializes callers per tenant so concurrent requests cannot burst past the limit. */
    async acquire(tenantHash: string): Promise<void> {
        const bucket = this.getBucket(tenantHash);

        const turn = bucket.queue.then(async () => {
            while (true) {
                const currentMs = this.now();
                this.refill(bucket, currentMs);

                if (currentMs < bucket.blockedUntilMs) {
                    await this.sleep(bucket.blockedUntilMs - currentMs);
                    continue;
                }

                if (bucket.tokens >= 1) {
                    bucket.tokens -= 1;
                    return;
                }

                const waitMs = Math.ceil((1 - bucket.tokens) / this.refillPerMs);
                await this.sleep(Math.max(10, waitMs));
            }
        });

        // Keep queue alive even if something unexpected rejects.
        bucket.queue = turn.catch(() => { });
        return turn;
    }

    /** Pauses all future calls for this tenant when TMS responds with 429 + Retry-After. */
    penalize(tenantHash: string, retryAfterMs: number): void {
        const bucket = this.getBucket(tenantHash);
        const until = this.now() + Math.max(0, retryAfterMs);
        bucket.blockedUntilMs = Math.max(bucket.blockedUntilMs, until);
        bucket.tokens = 0;
    }
}

// Shared singleton across the server process so all routes share one budget per tenant.
export const sharedRateLimiter = new TenantRateLimiter();