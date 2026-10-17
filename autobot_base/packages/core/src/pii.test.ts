import { describe, expect, it } from "vitest";
import { redactPii } from "./pii.js";

describe("PII redaction", () => {
  it("redacts emails, valid cards (Luhn), SSNs, phones and IBANs", () => {
    const r = redactPii("Mail ann@example.com, card 4242 4242 4242 4242, ssn 123-45-6789, call +1 415-555-0132, iban GB82WEST12345698765432.");
    expect(r.text).toBe("Mail [EMAIL], card [CARD], ssn [SSN], call [PHONE], iban [IBAN].");
    expect(r.found).toMatchObject({ email: 1, card: 1, ssn: 1, phone: 1, iban: 1 });
  });
  it("leaves non-PII numbers alone", () => {
    expect(redactPii("Order 12345 shipped in 3 days for $49.99, invalid card 1234 5678 9012 3456").text).toContain("Order 12345 shipped in 3 days for $49.99");
    expect(redactPii("version 1.2.3 and year 2026").found).toEqual({});
  });
});
