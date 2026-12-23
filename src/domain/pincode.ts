export type PincodeExtraction =
    | { status: "valid"; value: string }
    | { status: "malformed"; value: string }
    | { status: "missing"; value: null };

const INDIAN_PINCODE_REGEX = /^[1-9]\d{5}$/;

// Matches explicit pincode labels in English, Hinglish, Hindi, and Tamil.
const LABELED_PINCODE_REGEX =
    /(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\s*[:\-–]?\s*(\d{4,8})(?!\d)/i;

// Standalone digit runs NOT touching another digit (ignores 10-digit phone numbers).
const STANDALONE_DIGITS_REGEX = /(?<!\d)(\d{5,7})(?!\d)/g;

/** True only for 6-digit Indian pincodes (cannot start with 0). */
export function isValidIndianPincode(pin: string): boolean {
    return INDIAN_PINCODE_REGEX.test(pin.trim());
}

/** Extracts a pincode candidate from multilingual customer text without catching phone numbers or flat numbers. */
export function extractPincodeCandidate(text: string): PincodeExtraction {
    const labeledMatch = LABELED_PINCODE_REGEX.exec(text);
    if (labeledMatch) {
        const candidate = labeledMatch[1];
        return isValidIndianPincode(candidate)
            ? { status: "valid", value: candidate }
            : { status: "malformed", value: candidate };
    }

    // Fallback for follow-up replies like "Sorry, 411021 hai" or "41102".
    const candidates = Array.from(
        text.matchAll(STANDALONE_DIGITS_REGEX),
        (m) => m[1]
    );

    const valid = candidates.find((c) => isValidIndianPincode(c));
    if (valid) {
        return { status: "valid", value: valid };
    }

    if (candidates.length > 0) {
        return { status: "malformed", value: candidates[0] };
    }

    return { status: "missing", value: null };
}