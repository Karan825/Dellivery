import { describe, expect, it } from "vitest";
import {
    extractPincodeCandidate,
    isValidIndianPincode,
} from "@/src/domain/pincode";

describe("pincode", () => {
    it("validates Indian 6-digit pincodes", () => {
        expect(isValidIndianPincode("560038")).toBe(true);
        expect(isValidIndianPincode(" 411021 ")).toBe(true);
        expect(isValidIndianPincode("41102")).toBe(false);
        expect(isValidIndianPincode("011001")).toBe(false);
        expect(isValidIndianPincode("5600381")).toBe(false);
    });

    it("extracts valid pincodes across en/hi/ta", () => {
        expect(
            extractPincodeCandidate("Flat 302, near SBI ATM, pincode 560038")
        ).toEqual({ status: "valid", value: "560038" });

        expect(
            extractPincodeCandidate("SBI ATM அருகில், பின்கோடு 600020")
        ).toEqual({ status: "valid", value: "600020" });

        expect(extractPincodeCandidate("Sorry, 411021 hai")).toEqual({
            status: "valid",
            value: "411021",
        });
    });

    it("flags malformed 5-digit pincodes from real dataset cases", () => {
        expect(
            extractPincodeCandidate("SBI ATM ke paas, pincode 41102")
        ).toEqual({ status: "malformed", value: "41102" });

        expect(extractPincodeCandidate("pincode 011001")).toEqual({
            status: "malformed",
            value: "011001",
        });
    });

    it("does NOT mistake phone numbers or 4-digit flat numbers for pincodes", () => {
        expect(
            extractPincodeCandidate("Call me on 9167021521, Flat 1204 Sector 21")
        ).toEqual({ status: "missing", value: null });
    });
});