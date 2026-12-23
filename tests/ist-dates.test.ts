import { describe, expect, it } from "vitest";
import {
    addDaysToIstDate,
    getIstDayOfWeek,
    getValidReattemptDates,
    resolveDayOffsetToDate,
    toIstDateString,
    validateReattemptDate,
} from "@/src/domain/ist-dates";

describe("ist-dates", () => {
    it("rolls over to next calendar day at 18:30:00Z (00:00 IST)", () => {
        expect(toIstDateString(new Date("2026-12-23T18:29:59Z"))).toBe("2026-12-23");
        expect(toIstDateString(new Date("2026-12-23T18:30:00Z"))).toBe("2026-12-24");
    });

    it("handles month/year rollovers safely", () => {
        expect(addDaysToIstDate("2026-12-30", 3)).toBe("2027-01-02");
    });

    it("identifies Sunday accurately (2026-12-27 is Sunday)", () => {
        expect(getIstDayOfWeek("2026-12-27")).toBe(0);
        expect(getIstDayOfWeek("2026-12-26")).toBe(6);
    });

    it("excludes Sunday from valid re-attempt dates", () => {
        // Thu 2026-12-24 IST: window is Thu 24, Fri 25, Sat 26, Sun 27
        const thursday = new Date("2026-12-24T06:00:00Z");
        expect(getValidReattemptDates(thursday)).toEqual([
            "2026-12-24",
            "2026-12-25",
            "2026-12-26",
        ]);
    });

    it("rejects Sunday, out-of-range, and impossible calendar dates", () => {
        const thursday = new Date("2026-12-24T06:00:00Z");
        expect(validateReattemptDate("2026-12-27", thursday)).toEqual({
            ok: false,
            reason: "IS_SUNDAY",
        });
        expect(validateReattemptDate("2026-12-28", thursday)).toEqual({
            ok: false,
            reason: "OUT_OF_RANGE",
        });
        expect(validateReattemptDate("2026-12-23", thursday)).toEqual({
            ok: false,
            reason: "OUT_OF_RANGE",
        });
        expect(validateReattemptDate("2026-02-30", thursday)).toEqual({
            ok: false,
            reason: "INVALID_FORMAT",
        });
        expect(validateReattemptDate("2026-12-25", thursday)).toEqual({
            ok: true,
            date: "2026-12-25",
        });
    });

    it("resolves relative day_offset respecting IST midnight", () => {
        // 2026-12-23T20:00:00Z is already Thu 2026-12-24 01:30 IST
        const lateNightUtc = new Date("2026-12-23T20:00:00Z");
        expect(resolveDayOffsetToDate(1, lateNightUtc)).toEqual({
            ok: true,
            date: "2026-12-25",
        });
    });
});