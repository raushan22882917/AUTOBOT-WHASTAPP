import { describe, expect, it } from "vitest";
import { baseFromInclusive, computeGst, financialYear, formatInr, isValidAadhaar, isValidGstin } from "./india.js";
import { redactPii } from "./pii.js";

describe("GST", () => {
  it("splits CGST/SGST intra-state and IGST inter-state", () => {
    expect(computeGst(100_000, "29", "29")).toMatchObject({ cgst: 9_000, sgst: 9_000, igst: 0, total: 118_000, place: "intra" });
    expect(computeGst(100_000, "29", "27")).toMatchObject({ cgst: 0, sgst: 0, igst: 18_000, total: 118_000, place: "inter" });
    expect(computeGst(100_000, "29", null).place).toBe("inter");
    expect(computeGst(99_999, "29", "29").cgst + computeGst(99_999, "29", "29").sgst).toBe(18_000); // no paise lost
  });
  it("backs out the base from a GST-inclusive amount", () => { expect(baseFromInclusive(471_882)).toBe(399_900); });
  it("labels Indian financial years and formats rupees", () => {
    expect(financialYear(new Date("2026-03-31"))).toBe("2025-26"); expect(financialYear(new Date("2026-04-01"))).toBe("2026-27");
    expect(formatInr(399_900)).toBe("₹3,999"); expect(formatInr(12_345_678)).toBe("₹1,23,456.78");
  });
  it("validates GSTIN format, state and checksum", () => {
    expect(isValidGstin("27AAPFU0939F1ZV")).toBe(true);
    expect(isValidGstin("27AAPFU0939F1ZX")).toBe(false); // bad checksum
    expect(isValidGstin("99AAPFU0939F1ZV")).toBe(false); // unknown state
    expect(isValidGstin("not-a-gstin")).toBe(false);
  });
});

describe("Aadhaar & Indian PII redaction", () => {
  it("validates Aadhaar with the Verhoeff checksum", () => {
    expect(isValidAadhaar("2234 5678 9017")).toBe(false);
    expect(isValidAadhaar("499118665246")).toBe(true);
    expect(isValidAadhaar("123456789012")).toBe(false); // can't start with 1
  });
  it("redacts Aadhaar, PAN, GSTIN, UPI, IFSC and Indian mobiles", () => {
    const r = redactPii("Aadhaar 4991 1866 5246, PAN ABCDE1234F, GSTIN 27AAPFU0939F1ZV, UPI ravi@okicici, IFSC SBIN0001234, call +91 98765 43210 or 9876543210, mail a@b.in");
    expect(r.text).toBe("Aadhaar [AADHAAR], PAN [PAN], GSTIN [GSTIN], UPI [UPI], IFSC [IFSC], call [PHONE] or [PHONE], mail [EMAIL]");
  });
  it("does not redact ordinary numbers or invalid Aadhaar-like digits", () => {
    expect(redactPii("order 2234 5678 9017 shipped, qty 12345").text).not.toContain("[AADHAAR]"); // fails the checksum (the generic phone rule may still over-redact, which is the safe side)
    expect(redactPii("qty 12345, version 2.4.1").text).toBe("qty 12345, version 2.4.1");
  });
});
