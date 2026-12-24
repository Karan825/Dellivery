import { describe, expect, it } from "vitest";
import { TmsClient, TmsError } from "@/src/tms/client";
import { TenantRateLimiter } from "@/src/tms/rate-limiter";

function makeSampleNdr(id: number) {
    return {
        ndr_id: `NDR${id}`,
        awb: `DLV${id}`,
        brand: "Plum",
        reason_code: "CUSTOMER_NOT_REACHABLE",
        courier_remark: "No answer",
        attempt_no: 1,
        attempted_at: "2026-12-23T08:00:00.000Z",
        payment_mode: "COD",
        cod_amount: 499,
        customer: { name: "Test", phone: "9876543210", preferred_language: "en" },
        address: { line1: "1 Main St", city: "Bengaluru", pincode: "560038" },
        items: [{ sku: "SKU1", name: "Kurta", qty: 1 }],
    };
}

function makeClient(fetchImpl: typeof fetch) {
    const sleepCalls: number[] = [];
    const rateLimiter = new TenantRateLimiter({
        maxPerMinute: 1000,
        sleep: async () => { },
    });
    const client = new TmsClient({
        baseUrl: "https://mock-tms.local",
        apiKey: "tms_test_key_1234567890",
        rateLimiter,
        fetchImpl,
        sleep: async (ms) => {
            sleepCalls.push(ms);
        },
        random: () => 0.5,
    });
    return { client, sleepCalls };
}

describe("TmsClient resilience & chaos", () => {
    it("paginates through all pages until next_page is null", async () => {
        const fetchMock: typeof fetch = async (url) => {
            const u = new URL(String(url));
            const page = Number(u.searchParams.get("page"));
            return new Response(
                JSON.stringify({
                    data: [makeSampleNdr(page)],
                    page,
                    per_page: 1,
                    total: 3,
                    next_page: page < 3 ? page + 1 : null,
                }),
                { status: 200 }
            );
        };

        const { client } = makeClient(fetchMock);
        const all = await client.listAllNdrs({ perPage: 1 });
        expect(all.map((e) => e.awb)).toEqual(["DLV1", "DLV2", "DLV3"]);
    });

    it("retries transient 500s and succeeds", async () => {
        let calls = 0;
        const fetchMock: typeof fetch = async () => {
            calls += 1;
            if (calls < 3) {
                return new Response(JSON.stringify({ error: { code: "INTERNAL", message: "boom" } }), {
                    status: 500,
                });
            }
            return new Response(
                JSON.stringify({ pincode: "560038", valid: true, serviceable: true }),
                { status: 200 }
            );
        };

        const { client, sleepCalls } = makeClient(fetchMock);
        const res = await client.checkPincode("560038");
        expect(res).toEqual({ pincode: "560038", valid: true, serviceable: true });
        expect(calls).toBe(3);
        expect(sleepCalls).toHaveLength(2);
    });

    it("respects 429 Retry-After header", async () => {
        let calls = 0;
        const fetchMock: typeof fetch = async () => {
            calls += 1;
            if (calls === 1) {
                return new Response("Too many requests", {
                    status: 429,
                    headers: { "Retry-After": "3" },
                });
            }
            return new Response(
                JSON.stringify({ pincode: "560038", valid: true, serviceable: true }),
                { status: 200 }
            );
        };

        const { client, sleepCalls } = makeClient(fetchMock);
        await client.checkPincode("560038");
        expect(calls).toBe(2);
        expect(sleepCalls[0]).toBe(3000);
    });

    it("fails fast on 401 without retrying", async () => {
        let calls = 0;
        const fetchMock: typeof fetch = async () => {
            calls += 1;
            return new Response(
                JSON.stringify({ error: { code: "UNAUTHORIZED", message: "bad key" } }),
                { status: 401 }
            );
        };

        const { client } = makeClient(fetchMock);
        await expect(client.checkPincode("560038")).rejects.toBeInstanceOf(TmsError);
        expect(calls).toBe(1);
    });

    it("handles succeed-then-drop-response with identical Idempotency-Key (no double reschedule)", async () => {
        const committedByKey = new Map<string, number>();
        const seenKeys: string[] = [];
        let attempt = 0;

        const fetchMock: typeof fetch = async (_url, init) => {
            attempt += 1;
            const key = new Headers(init?.headers).get("Idempotency-Key") ?? "";
            seenKeys.push(key);

            // Simulate TMS committing write on attempt 1, then dropping TCP response!
            if (!committedByKey.has(key)) {
                committedByKey.set(key, 1);
            }
            if (attempt === 1) {
                throw new TypeError("fetch failed");
            }

            return new Response(JSON.stringify({ ok: true, deduped: true }), { status: 200 });
        };

        const { client } = makeClient(fetchMock);
        await client.scheduleReattempt(
            "DLV100",
            { date: "2026-12-25", slot: "morning" },
            "ndr:DLV100:conv1:reattempt:abc"
        );

        expect(attempt).toBe(2);
        expect(seenKeys[0]).toBe("ndr:DLV100:conv1:reattempt:abc");
        expect(seenKeys[1]).toBe("ndr:DLV100:conv1:reattempt:abc");
        expect(committedByKey.size).toBe(1);
    });

    it("treats valid/serviceable flags as truth even on HTTP 200", async () => {
        const fetchMock: typeof fetch = async (url) => {
            if (String(url).endsWith("999999")) {
                return new Response(
                    JSON.stringify({ pincode: "999999", valid: true, serviceable: false }),
                    { status: 200 }
                );
            }
            return new Response(
                JSON.stringify({ pincode: "41102", valid: false, serviceable: false }),
                { status: 200 }
            );
        };

        const { client } = makeClient(fetchMock);
        expect(await client.checkPincode("999999")).toEqual({
            pincode: "999999",
            valid: true,
            serviceable: false,
        });
        expect(await client.checkPincode("41102")).toEqual({
            pincode: "41102",
            valid: false,
            serviceable: false,
        });
    });
});