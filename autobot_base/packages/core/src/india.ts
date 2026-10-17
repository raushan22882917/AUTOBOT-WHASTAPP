/** India-specific billing and identifier helpers. Prices are PROPOSALS: edit PLAN_PRICES_INR / CREDIT_PACKS to your commercial terms. */
import type { Plan } from "./plans.js";

export const GST_RATE = 0.18; // SaaS (OIDAR/IT services) standard rate

/** Monthly list price in paise, EXCLUSIVE of GST. */
export const PLAN_PRICES_INR: Record<Plan, number | null> = { free: 0, standard: 399_900, pro: 1_199_900, enterprise: null };
export const CREDIT_PACKS = [
  { key: "pack_1000", credits: 1_000, price: 200_000 },
  { key: "pack_5000", credits: 5_000, price: 900_000 },
] as const;
export type CreditPackKey = (typeof CREDIT_PACKS)[number]["key"];

export const STATE_CODES: Record<string, string> = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar",
  "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand",
  "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala",
  "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman & Nicobar", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};

const GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** Format + state code + mod-36 checksum (the 15th character). */
export function isValidGstin(g: string): boolean {
  const s = g.trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s) || !STATE_CODES[s.slice(0, 2)]) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) { const v = GST_CHARS.indexOf(s[i]!) * (i % 2 === 0 ? 1 : 2); sum += Math.floor(v / 36) + (v % 36); }
  return GST_CHARS[(36 - (sum % 36)) % 36] === s[14];
}
export const gstinState = (g: string) => g.trim().slice(0, 2);

export interface GstBreakdown { base: number; cgst: number; sgst: number; igst: number; total: number; rate: number; place: "intra" | "inter" }
/** Amounts in paise. Intra-state supply splits into CGST+SGST; inter-state (or unknown buyer state) is IGST. */
export function computeGst(basePaise: number, sellerState: string, buyerState: string | null | undefined): GstBreakdown {
  const tax = Math.round(basePaise * GST_RATE); const intra = Boolean(buyerState) && buyerState === sellerState;
  const half = Math.floor(tax / 2);
  return { base: basePaise, cgst: intra ? half : 0, sgst: intra ? tax - half : 0, igst: intra ? 0 : tax, total: basePaise + tax, rate: GST_RATE, place: intra ? "intra" : "inter" };
}
/** Back-out the GST-exclusive base from a GST-inclusive amount (what Razorpay reports as charged). */
export const baseFromInclusive = (totalPaise: number) => Math.round(totalPaise / (1 + GST_RATE));

/** Indian financial year label for a date, e.g. 2026-27 (April to March). */
export function financialYear(d = new Date()): string {
  const y = d.getUTCFullYear(), m = d.getUTCMonth(); const start = m >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export const formatInr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

// Verhoeff checksum (used by Aadhaar numbers).
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export function isValidAadhaar(num: string): boolean {
  const d = num.replace(/\D/g, ""); if (!/^[2-9]\d{11}$/.test(d)) return false;
  let c = 0; [...d].reverse().forEach((ch, i) => { c = D[c]![P[i % 8]![Number(ch)]!]!; });
  return c === 0;
}
