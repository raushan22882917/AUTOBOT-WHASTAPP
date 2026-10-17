import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret, parseMasterKey } from "./crypto.js";

describe("envelope encryption", () => {
  const key = randomBytes(32);
  it("round-trips and never contains the plaintext", () => {
    const e = encryptSecret(key, "sk_live_supersecret", "ws-1");
    expect(JSON.stringify(e)).not.toContain("supersecret");
    expect(decryptSecret(key, e, "ws-1")).toBe("sk_live_supersecret");
  });
  it("fails with the wrong master key, wrong tenant context, or tampering", () => {
    const e = encryptSecret(key, "x", "ws-1");
    expect(() => decryptSecret(randomBytes(32), e, "ws-1")).toThrow();
    expect(() => decryptSecret(key, e, "ws-2")).toThrow();
    expect(() => decryptSecret(key, { ...e, ct: Buffer.from("AAAA").toString("base64") }, "ws-1")).toThrow();
  });
  it("uses a fresh DEK/IV per secret", () => {
    const a = encryptSecret(key, "same", "w"), b = encryptSecret(key, "same", "w");
    expect(a.ct).not.toBe(b.ct); expect(a.edk).not.toBe(b.edk);
  });
  it("validates master key length", () => { expect(() => parseMasterKey("short")).toThrow(); expect(parseMasterKey(randomBytes(32).toString("base64"))).toHaveLength(32); });
});
