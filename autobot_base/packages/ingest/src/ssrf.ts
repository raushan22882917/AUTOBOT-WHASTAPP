import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { AppError } from "@agentbase/core";

const blocked = new BlockList();
for (const [net, p] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, p, "ipv4");
for (const [net, p] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["2001:db8::", 32], ["64:ff9b::", 96], ["100::", 64]] as const)
  blocked.addSubnet(net, p, "ipv6");

/** True when the address is loopback, private, link-local, metadata or otherwise non-public. */
export function isBlockedIp(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isBlockedIp(mapped[1]!);
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (hexMapped) {
    const a = parseInt(hexMapped[1]!, 16), b = parseInt(hexMapped[2]!, 16);
    return isBlockedIp(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`);
  }
  const v = isIP(ip);
  if (!v) return true; // unparseable: fail closed
  return blocked.check(ip, v === 4 ? "ipv4" : "ipv6");
}

export interface ResolvedAddr { address: string; family: 4 | 6 }
export type Resolver = (hostname: string) => Promise<ResolvedAddr[]>;
export const systemResolver: Resolver = async (h) =>
  (await dnsLookup(h, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family as 4 | 6 }));

export interface SafeFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: string | Buffer;
  /** Injectable for tests (DNS rebinding simulation). */
  resolver?: Resolver;
  /** TEST ONLY: exact hostnames exempt from the private-range check. Never set in production code paths. */
  allowPrivateHosts?: string[];
}
export interface SafeResponse { status: number; url: string; contentType: string; body: Buffer; headers: http.IncomingHttpHeaders }

const bad = (m: string) => new AppError("validation_error", m);

/** Resolve once, validate EVERY address, and return the one to pin the connection to. */
export async function resolvePublic(hostname: string, opts: SafeFetchOptions): Promise<ResolvedAddr> {
  const host = hostname.replace(/^\[|\]$/g, "");
  const addrs: ResolvedAddr[] = isIP(host) ? [{ address: host, family: isIP(host) as 4 | 6 }] : await (opts.resolver ?? systemResolver)(host);
  if (addrs.length === 0) throw bad(`Could not resolve ${hostname}`);
  if (!opts.allowPrivateHosts?.includes(host)) {
    for (const a of addrs) if (isBlockedIp(a.address)) throw bad("Destination address is not allowed");
  }
  return addrs[0]!;
}

function once(url: URL, pinned: ResolvedAddr, opts: Required<Pick<SafeFetchOptions, "maxBytes" | "timeoutMs">> & SafeFetchOptions): Promise<SafeResponse> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ""), port: url.port || undefined, path: url.pathname + url.search, method: opts.method ?? "GET",
        headers: { "user-agent": "AgentbaseBot/1.0 (+https://agentbase.dev/bot)", accept: "*/*", ...(opts.body !== undefined ? { "content-length": String(Buffer.byteLength(opts.body)) } : {}), ...opts.headers },
        // Pin the connection to the validated address: a second DNS answer (rebinding) is never used.
        lookup: (_h, _o, cb) => (_o && (_o as { all?: boolean }).all ? (cb as unknown as (e: null, a: ResolvedAddr[]) => void)(null, [pinned]) : cb(null, pinned.address, pinned.family)),
        timeout: opts.timeoutMs,
        // No ambient credentials: never forward agent/proxy settings.
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = []; let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > opts.maxBytes) { req.destroy(); reject(bad("Response too large")); return; }
          chunks.push(c);
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, url: url.toString(), contentType: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks), headers: res.headers }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => { req.destroy(); reject(bad("Request timed out")); });
    req.on("error", (e) => reject(e instanceof AppError ? e : bad(`Fetch failed: ${(e as Error).message}`)));
    req.end(opts.body);
  });
}

/**
 * SSRF-safe GET: http(s) only, DNS resolved and validated per hop, connection pinned to the validated IP,
 * redirects followed manually (each hop re-validated), size and time capped, no cookies or credentials.
 */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeResponse> {
  const opts = { maxBytes: 10 * 1024 * 1024, timeoutMs: 15_000, maxRedirects: 5, ...options };
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw bad("Invalid URL"); }
  for (let hop = 0; hop <= opts.maxRedirects; hop++) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw bad("Only http and https URLs are allowed");
    if (url.username || url.password) throw bad("Credentials in URLs are not allowed");
    const pinned = await resolvePublic(url.hostname, opts);
    const res = await once(url, pinned, opts);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      if (opts.method && opts.method !== "GET") throw bad("Redirects are not followed for non-GET requests");
      url = new URL(String(res.headers.location), url);
      continue;
    }
    return res;
  }
  throw bad("Too many redirects");
}
