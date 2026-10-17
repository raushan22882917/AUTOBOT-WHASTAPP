import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Envelope encryption: each secret gets a random 256-bit data key (DEK) used with AES-256-GCM; the DEK is itself
 * encrypted (wrapped) with the master key (KEK). In production the KEK comes from a KMS/vault via MASTER_KEY.
 * Rotating the KEK only requires re-wrapping DEKs.
 */
export interface Envelope { v: 1; edk: string; edkIv: string; edkTag: string; iv: string; tag: string; ct: string }

const seal = (key: Buffer, plain: Buffer, aad?: Buffer) => {
  const iv = randomBytes(12); const c = createCipheriv("aes-256-gcm", key, iv);
  if (aad) c.setAAD(aad);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return { iv, ct, tag: c.getAuthTag() };
};
const open = (key: Buffer, iv: Buffer, ct: Buffer, tag: Buffer, aad?: Buffer) => {
  const d = createDecipheriv("aes-256-gcm", key, iv); d.setAuthTag(tag);
  if (aad) d.setAAD(aad);
  return Buffer.concat([d.update(ct), d.final()]);
};
const b = (x: Buffer) => x.toString("base64");
const u = (s: string) => Buffer.from(s, "base64");

export function parseMasterKey(raw: string | undefined): Buffer {
  if (!raw) throw new Error("MASTER_KEY is required (base64, 32 bytes)");
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("MASTER_KEY must decode to exactly 32 bytes");
  return k;
}

/** `context` (e.g. workspace id) is bound as AAD so ciphertext cannot be replayed into another tenant's row. */
export function encryptSecret(masterKey: Buffer, plaintext: string, context: string): Envelope {
  const dek = randomBytes(32); const aad = Buffer.from(context);
  const data = seal(dek, Buffer.from(plaintext, "utf8"), aad);
  const wrap = seal(masterKey, dek, aad);
  return { v: 1, edk: b(wrap.ct), edkIv: b(wrap.iv), edkTag: b(wrap.tag), iv: b(data.iv), tag: b(data.tag), ct: b(data.ct) };
}

export function decryptSecret(masterKey: Buffer, env: Envelope, context: string): string {
  const aad = Buffer.from(context);
  const dek = open(masterKey, u(env.edkIv), u(env.edk), u(env.edkTag), aad);
  return open(dek, u(env.iv), u(env.ct), u(env.tag), aad).toString("utf8");
}
