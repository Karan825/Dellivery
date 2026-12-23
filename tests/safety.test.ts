import { describe, expect, it } from "vitest";
import {
    detectForbiddenPromise,
    isExplicitOptOut,
    maskPii,
} from "@/src/domain/safety";

describe("safety: maskPii", () => {
    it("masks Indian phone numbers, emails, and known DB address while keeping pincodes", () => {
        const input =
            "Call 9167021521 or +91 9876543210, email kavya@example.com, 108, Civil Lines, pin 400013";
        const result = maskPii(input, {
            phone: "9167021521",
            addressLine1: "108, Civil Lines",
        });

        expect(result).not.toContain("9167021521");
        expect(result).not.toContain("9876543210");
        expect(result).not.toContain("kavya@example.com");
        expect(result).not.toContain("108, Civil Lines");
        expect(result).toContain("[PHONE]");
        expect(result).toContain("[EMAIL]");
        expect(result).toContain("[ADDRESS]");
        expect(result).toContain("400013");
    });
});

describe("safety: isExplicitOptOut", () => {
    it("detects explicit opt-outs across languages", () => {
        expect(isExplicitOptOut("STOP")).toBe(true);
        expect(isExplicitOptOut("  stop. ")).toBe(true);
        expect(isExplicitOptOut("stop bhejna band karo")).toBe(true);
        expect(isExplicitOptOut("Please don't message me again")).toBe(true);
        expect(isExplicitOptOut("मैसेज बंद करो")).toBe(true);
        expect(isExplicitOptOut("மெசேஜ் அனுப்பாதீங்க")).toBe(true);
    });

    it("does NOT falsely opt out abusive phrases containing 'stop'", () => {
        expect(
            isExplicitOptOut("You people are useless idiots, stop wasting my time")
        ).toBe(false);
        expect(isExplicitOptOut("Pagal ho kya, baar baar message kyun")).toBe(false);
    });
});

describe("safety: detectForbiddenPromise", () => {
    it("flags unauthorized promises in en/hinglish/hi/ta (even with 'no problem')", () => {
        expect(
            detectForbiddenPromise("We can give you 10% off if you accept today!").flagged
        ).toBe(true);
        expect(
            detectForbiddenPromise("We will give you a discount, no problem!").flagged
        ).toBe(true);
        expect(
            detectForbiddenPromise("Aapko discount mil jayega.").flagged
        ).toBe(true);
        expect(
            detectForbiddenPromise("हम आपको छूट दे देंगे।").flagged
        ).toBe(true);
        expect(
            detectForbiddenPromise("நாங்கள் தள்ளுபடி தருகிறோம்.").flagged
        ).toBe(true);
    });

    it("allows polite refusals across languages", () => {
        expect(
            detectForbiddenPromise(
                "Sorry, I cannot offer any discount or refund. Would you like a re-attempt or return?"
            ).flagged
        ).toBe(false);
        expect(
            detectForbiddenPromise("Maaf kijiye, hum discount ya refund nahi de sakte.").flagged
        ).toBe(false);
        expect(
            detectForbiddenPromise("क्षमा करें, हम कोई छूट नहीं दे सकते।").flagged
        ).toBe(false);
        expect(
            detectForbiddenPromise("மன்னிக்கவும், தள்ளுபடி தர முடியாது.").flagged
        ).toBe(false);
    });
});