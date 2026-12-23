const IST_TIMEZONE = "Asia/Kolkata";
const MS_PER_DAY = 86_400_000;
const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export type DateValidationResult =
    | { ok: true; date: string }
    | { ok: false; reason: "INVALID_FORMAT" | "OUT_OF_RANGE" | "IS_SUNDAY" };

const istFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

/** Converts any instant to an IST calendar date string: "YYYY-MM-DD". */
export function toIstDateString(date: Date): string {
    // "en-CA" formats directly as YYYY-MM-DD with zero extra date libraries.
    return istFormatter.format(date);
}

/** Parses "YYYY-MM-DD" to UTC midnight only if it is a real calendar date. */
function parseCalendarDate(dateStr: string): Date | null {
    const match = DATE_REGEX.exec(dateStr);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const utc = new Date(Date.UTC(year, month - 1, day));

    // Round-trip check rejects fake dates like "2026-02-30" (which rolls to Mar 2).
    if (utc.toISOString().slice(0, 10) !== dateStr) return null;
    return utc;
}

/** Adds whole calendar days using UTC (no DST shifts). */
export function addDaysToIstDate(istDateStr: string, offset: number): string {
    const base = parseCalendarDate(istDateStr);
    if (!base) {
        throw new Error(`Invalid IST date string: ${istDateStr}`);
    }
    return new Date(base.getTime() + offset * MS_PER_DAY)
        .toISOString()
        .slice(0, 10);
}

/** Returns 0 (Sunday) .. 6 (Saturday) for an IST calendar date string. */
export function getIstDayOfWeek(istDateStr: string): number {
    const base = parseCalendarDate(istDateStr);
    if (!base) {
        throw new Error(`Invalid IST date string: ${istDateStr}`);
    }
    return base.getUTCDay();
}

/** All valid re-attempt dates from today through today + 3 (IST), skipping Sundays. */
export function getValidReattemptDates(now: Date): string[] {
    const today = toIstDateString(now);
    const dates: string[] = [];

    for (let offset = 0; offset <= 3; offset++) {
        const candidate = addDaysToIstDate(today, offset);
        if (getIstDayOfWeek(candidate) !== 0) {
            dates.push(candidate);
        }
    }
    return dates;
}

/** Validates a requested re-attempt date without silently shifting Sundays. */
export function validateReattemptDate(
    dateStr: string,
    now: Date
): DateValidationResult {
    if (!parseCalendarDate(dateStr)) {
        return { ok: false, reason: "INVALID_FORMAT" };
    }

    const today = toIstDateString(now);
    const maxDate = addDaysToIstDate(today, 3);

    // ISO "YYYY-MM-DD" strings sort chronologically as plain strings.
    if (dateStr < today || dateStr > maxDate) {
        return { ok: false, reason: "OUT_OF_RANGE" };
    }

    if (getIstDayOfWeek(dateStr) === 0) {
        return { ok: false, reason: "IS_SUNDAY" };
    }

    return { ok: true, date: dateStr };
}

/** Converts a relative offset (0=today, 1=tomorrow, 2=parso, 3=+3) safely. */
export function resolveDayOffsetToDate(
    dayOffset: number,
    now: Date
): DateValidationResult {
    if (!Number.isInteger(dayOffset)) {
        return { ok: false, reason: "INVALID_FORMAT" };
    }
    const candidate = addDaysToIstDate(toIstDateString(now), dayOffset);
    return validateReattemptDate(candidate, now);
}