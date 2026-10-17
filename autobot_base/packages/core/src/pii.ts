/** Redacts common PII patterns. Heuristic (regex + Luhn), not a guarantee: it reduces exposure, it does not certify de-identification. */
import { isValidAadhaar, isValidGstin } from "./india.js";

const luhn = (digits: string) => { let sum = 0, alt = false; for (let i = digits.length - 1; i >= 0; i--) { let d = Number(digits[i]); if (alt) { d *= 2; if (d > 9) d -= 9; } sum += d; alt = !alt; } return sum % 10 === 0; };

export function redactPii(text: string): { text: string; found: Record<string, number> } {
  const found: Record<string, number> = {};
  const bump = (k: string) => { found[k] = (found[k] ?? 0) + 1; };
  // India first (more specific patterns before the generic ones).
  let out = text.replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g, (m) => (isValidGstin(m) ? (bump("gstin"), "[GSTIN]") : m));
  out = out.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, () => { bump("pan"); return "[PAN]"; });
  out = out.replace(/\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g, (m) => (isValidAadhaar(m) ? (bump("aadhaar"), "[AADHAAR]") : m));
  out = out.replace(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, () => { bump("ifsc"); return "[IFSC]"; });
  out = out.replace(/\b[\w.-]{2,64}@(?:ok(?:icici|hdfcbank|axis|sbi)|ybl|ibl|axl|paytm|upi|apl|fbl|oksbi|waicici|jupiteraxis)\b/gi, () => { bump("upi"); return "[UPI]"; });
  out = out.replace(/(?<![\w@])(?:\+91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g, () => { bump("phone"); return "[PHONE]"; });
  out = out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, () => { bump("email"); return "[EMAIL]"; });
  out = out.replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => { const d = m.replace(/\D/g, ""); if (d.length >= 13 && d.length <= 19 && luhn(d)) { bump("card"); return "[CARD]"; } return m; });
  out = out.replace(/\b\d{3}-\d{2}-\d{4}\b/g, () => { bump("ssn"); return "[SSN]"; });
  out = out.replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, (m) => { if (/^[A-Z]{2}\d{2}/.test(m) && m.length >= 15) { bump("iban"); return "[IBAN]"; } return m; });
  out = out.replace(/(?<![\w@])(?:\+?\d{1,3}[ .-]?)?(?:\(\d{2,4}\)|\d{2,4})[ .-]?\d{3,4}[ .-]?\d{3,4}(?!\w)/g, (m) => { const d = m.replace(/\D/g, ""); if (d.length >= 9 && d.length <= 15) { bump("phone"); return "[PHONE]"; } return m; });
  return { text: out, found };
}
