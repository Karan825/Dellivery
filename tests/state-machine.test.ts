import { describe, expect, it } from "vitest";
import {
    assertTransition,
    canSendAutomatedMessage,
    canSendReminder,
    canTransition,
} from "@/src/domain/state-machine";

describe("state-machine", () => {
    it("allows valid happy-path transitions", () => {
        expect(canTransition("OPEN", "OUTREACH_SENT")).toBe(true);
        expect(canTransition("OUTREACH_SENT", "COLLECTING")).toBe(true);
        expect(canTransition("AWAITING_CONFIRMATION", "EXECUTING_WRITEBACK")).toBe(true);
        expect(assertTransition("EXECUTING_WRITEBACK", "RESOLVED")).toBe("RESOLVED");
    });

    it("blocks any transition out of terminal states (OPTED_OUT, RESOLVED, etc.)", () => {
        expect(canTransition("OPTED_OUT", "OUTREACH_SENT")).toBe(false);
        expect(canTransition("OPTED_OUT", "COLLECTING")).toBe(false);
        expect(canTransition("RESOLVED", "COLLECTING")).toBe(false);
        expect(canTransition("CLOSED_POLITELY", "REMINDER_SENT")).toBe(false);
        expect(() => assertTransition("OPTED_OUT", "OUTREACH_SENT")).toThrow(
            /Illegal conversation transition/
        );
    });

    it("blocks skipping confirmation before TMS write-back", () => {
        expect(canTransition("COLLECTING", "EXECUTING_WRITEBACK")).toBe(false);
        expect(canTransition("OUTREACH_SENT", "RESOLVED")).toBe(false);
    });

    it("silences AI during HUMAN_TAKEOVER and terminal states", () => {
        expect(canSendAutomatedMessage("HUMAN_TAKEOVER")).toBe(false);
        expect(canSendAutomatedMessage("OPTED_OUT")).toBe(false);
        expect(canSendAutomatedMessage("EXECUTING_WRITEBACK")).toBe(false);
        expect(canSendAutomatedMessage("COLLECTING")).toBe(true);
    });

    it("enforces at most 1 reminder", () => {
        expect(canSendReminder("OUTREACH_SENT", 0)).toBe(true);
        expect(canSendReminder("OUTREACH_SENT", 1)).toBe(false);
        expect(canSendReminder("REMINDER_SENT", 0)).toBe(false);
        expect(canSendReminder("OPTED_OUT", 0)).toBe(false);
    });
});