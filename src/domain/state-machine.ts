import type { ConversationState } from "./types";

const ALLOWED_TRANSITIONS: Readonly<
    Record<ConversationState, readonly ConversationState[]>
> = {
    OPEN: ["OUTREACH_SENT", "OPTED_OUT", "HUMAN_TAKEOVER"],
    OUTREACH_SENT: [
        "REMINDER_SENT",
        "COLLECTING",
        "AWAITING_CONFIRMATION",
        "OPTED_OUT",
        "CLOSED_POLITELY",
        "HUMAN_TAKEOVER",
        "ESCALATED_OPS",
    ],
    REMINDER_SENT: [
        "COLLECTING",
        "AWAITING_CONFIRMATION",
        "OPTED_OUT",
        "CLOSED_POLITELY",
        "HUMAN_TAKEOVER",
        "ESCALATED_OPS",
    ],
    COLLECTING: [
        "COLLECTING",
        "AWAITING_CONFIRMATION",
        "OPTED_OUT",
        "CLOSED_POLITELY",
        "HUMAN_TAKEOVER",
        "ESCALATED_OPS",
    ],
    AWAITING_CONFIRMATION: [
        "COLLECTING",
        "AWAITING_CONFIRMATION",
        "EXECUTING_WRITEBACK",
        "OPTED_OUT",
        "CLOSED_POLITELY",
        "HUMAN_TAKEOVER",
        "ESCALATED_OPS",
    ],
    EXECUTING_WRITEBACK: ["RESOLVED", "ESCALATED_OPS"],
    HUMAN_TAKEOVER: ["RESOLVED", "OPTED_OUT", "CLOSED_POLITELY", "ESCALATED_OPS"],
    // Terminal states: once reached, automated conversation never restarts.
    RESOLVED: [],
    ESCALATED_OPS: [],
    OPTED_OUT: [],
    CLOSED_POLITELY: [],
};

export const TERMINAL_STATES: ReadonlySet<ConversationState> = new Set([
    "RESOLVED",
    "ESCALATED_OPS",
    "OPTED_OUT",
    "CLOSED_POLITELY",
]);

export function canTransition(
    from: ConversationState,
    to: ConversationState
): boolean {
    return ALLOWED_TRANSITIONS[from].includes(to);
}

/** Throws loudly on illegal transitions instead of silently corrupting state. */
export function assertTransition(
    from: ConversationState,
    to: ConversationState
): ConversationState {
    if (!canTransition(from, to)) {
        throw new Error(`Illegal conversation transition: ${from} -> ${to}`);
    }
    return to;
}

export function isTerminalState(state: ConversationState): boolean {
    return TERMINAL_STATES.has(state);
}

/** False when terminal, paused for a human agent, or mid-TMS-write. */
export function canSendAutomatedMessage(state: ConversationState): boolean {
    return (
        !isTerminalState(state) &&
        state !== "HUMAN_TAKEOVER" &&
        state !== "EXECUTING_WRITEBACK"
    );
}

/** Enforces Ritu's "one reminder, then hand to ops" rule mathematically. */
export function canSendReminder(
    state: ConversationState,
    reminderCount: number
): boolean {
    return state === "OUTREACH_SENT" && reminderCount === 0;
}