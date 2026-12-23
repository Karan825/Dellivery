const INDIAN_PHONE_REGEX = /(?<!\d)(?:\+91[\s-]?)?[6-9]\d{9}(?!\d)/g;
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const EXACT_OPT_OUT_REGEX =
    /^(?:stop|unsubscribe|opt[\s-]?out|dnd|बंद|रोको|நிறுத்து)$/iu;

const PHRASE_OPT_OUT_PATTERNS: readonly RegExp[] = [
    // English (explicitly requires messaging intent — ignores "stop wasting my time")
    /\b(?:stop\s+(?:messaging|texting|sending|contacting)|(?:do\s+not|don'?t)\s+(?:message|text|contact)|unsubscribe\s+me|opt\s+me\s+out)\b/i,
    // Hinglish
    /\b(?:(?:message|msg|sms|whatsapp)\s*(?:mat\s*bhej\w*|bhejna\s*band|band\s*kar\w*)|stop\s*bhejna\s*band\s*kar\w*|bhejna\s*band\s*kar\w*|dobara\s*message\s*mat)\b/i,
    // Hindi (Devanagari)
    /(?:मैसेज\s*(?:बंद|मत\s*भेज)|भेजना\s*बंद|संदेश\s*बंद)/u,
    // Tamil
    /(?:மெசேஜ்\s*(?:அனுப்பாத|நிறுத்து)|செய்தி\s*(?:அனுப்பாத|நிறுத்து)|அனுப்ப\s*வேண்டாம்)/u,
];

const PROMISE_TERM_PATTERNS: readonly RegExp[] = [
    /\b(?:discounts?|refunds?|cash\s*back|coupons?|promo\s*codes?|free\s+delivery|waiv(?:e|er))\b/i,
    /\b\d+\s*%\s*off\b/i,
    /\b(?:chhoot|chut|muft\s+delivery)\b/i,
    /(?:छूट|रिफंड|मुफ़्त\s*डिलीवरी|मुफ्त\s*डिलीवरी|कैशबैक)/u,
    /(?:தள்ளுபடி|பணம்\s*திரும்ப|இலவச\s*டெலிவரி|கேஷ்பேக்)/u,
];

// Strong refusal patterns only (never bare "no" — avoids "discount, no problem!").
const REFUSAL_PATTERNS: readonly RegExp[] = [
    /\b(?:cannot|can't|cant|unable\s+to|not\s+(?:able|possible|authorized|authorised|allowed)|(?:do\s+not|don'?t)\s+(?:offer|provide|give|promise)|no\s+(?:discount|refund|cashback|coupon|free\s+delivery|waiver|offer))\b/i,
    /\b(?:nahi|nahin|mumkin\s+nahi|de\s+nahi\s+sakt\w*|offer\s+nahi\s+kar\s+sakt\w*)\b/i,
    /(?:नहीं|मुमकिन\s*नहीं|असमर्थ)/u,
    /(?:முடியாது|இல்லை|இயலாது)/u,
];

export interface KnownPii {
    phone?: string | null;
    addressLine1?: string | null;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Scrubs known DB PII, Indian phone numbers, and emails before LLM calls or logs. */
export function maskPii(text: string, known?: KnownPii): string {
    let masked = text;

    if (known?.addressLine1 && known.addressLine1.trim().length >= 4) {
        const addrRegex = new RegExp(escapeRegExp(known.addressLine1.trim()), "gi");
        masked = masked.replace(addrRegex, "[ADDRESS]");
    }

    if (known?.phone) {
        const digits = known.phone.replace(/\D/g, "");
        if (digits.length >= 10) {
            const last10 = digits.slice(-10);
            const phoneRegex = new RegExp(`(?:\\+?91[\\s-]?)?${escapeRegExp(last10)}`, "g");
            masked = masked.replace(phoneRegex, "[PHONE]");
        }
    }

    return masked
        .replace(EMAIL_REGEX, "[EMAIL]")
        .replace(INDIAN_PHONE_REGEX, "[PHONE]");
}

/** True only for explicit opt-out intent — avoids false positives on angry abuse. */
export function isExplicitOptOut(text: string): boolean {
    const cleaned = text.trim().replace(/^[\s.,!?।;:"']+|[\s.,!?।;:"']+$/g, "");
    if (!cleaned) return false;

    if (EXACT_OPT_OUT_REGEX.test(cleaned)) return true;
    return PHRASE_OPT_OUT_PATTERNS.some((pattern) => pattern.test(cleaned));
}

export interface PromiseCheckResult {
    flagged: boolean;
    matchedSentence: string | null;
}

/** Post-LLM guardrail: blocks promises of discounts/refunds/free delivery while allowing polite refusals. */
export function detectForbiddenPromise(replyText: string): PromiseCheckResult {
    const sentences = replyText.split(/[.!?।\n]+/);

    for (const rawSentence of sentences) {
        const sentence = rawSentence.trim();
        if (!sentence) continue;

        const mentionsPromise = PROMISE_TERM_PATTERNS.some((p) => p.test(sentence));
        if (!mentionsPromise) continue;

        const isRefusal = REFUSAL_PATTERNS.some((r) => r.test(sentence));
        if (!isRefusal) {
            return { flagged: true, matchedSentence: sentence };
        }
    }

    return { flagged: false, matchedSentence: null };
}