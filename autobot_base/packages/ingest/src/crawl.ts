import { safeFetch, type SafeFetchOptions } from "./ssrf.js";
import { extractLinks } from "./parse.js";
import { parseRobots, parseSitemap } from "./robots.js";

export interface CrawlOptions extends SafeFetchOptions {
  maxPages: number; maxDepth: number; useSitemap?: boolean; onProgress?: (done: number, total: number) => Promise<void> | void;
}
export interface CrawledPage { url: string; contentType: string; body: Buffer }

/** Same-origin BFS crawl honouring robots.txt, depth and page limits; optionally seeds from sitemap(s). */
export async function crawl(startUrl: string, opts: CrawlOptions): Promise<CrawledPage[]> {
  const start = new URL(startUrl);
  const fetchOpts: SafeFetchOptions = { resolver: opts.resolver, allowPrivateHosts: opts.allowPrivateHosts, maxBytes: opts.maxBytes ?? 3 * 1024 * 1024, timeoutMs: opts.timeoutMs ?? 10_000 };
  let robots = parseRobots("");
  try {
    const r = await safeFetch(new URL("/robots.txt", start).toString(), fetchOpts);
    if (r.status === 200) robots = parseRobots(r.body.toString("utf8"));
  } catch { /* no robots.txt: allowed */ }

  const sameOrigin = (u: string) => new URL(u).origin === start.origin;
  const queue: { url: string; depth: number }[] = [{ url: start.toString(), depth: 0 }];
  if (opts.useSitemap !== false) {
    const maps = robots.sitemaps.length ? robots.sitemaps : [new URL("/sitemap.xml", start).toString()];
    for (const m of maps.slice(0, 3)) {
      try {
        const r = await safeFetch(m, fetchOpts);
        if (r.status === 200) for (const u of parseSitemap(r.body.toString("utf8")).urls) if (sameOrigin(u)) queue.push({ url: u, depth: 1 });
      } catch { /* ignore */ }
    }
  }
  const seen = new Set<string>(); const pages: CrawledPage[] = [];
  while (queue.length && pages.length < opts.maxPages) {
    const { url, depth } = queue.shift()!;
    const key = url.replace(/#.*/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    if (!sameOrigin(key) || !robots.allowed(new URL(key).pathname)) continue;
    let res;
    try { res = await safeFetch(key, fetchOpts); } catch { continue; }
    if (res.status !== 200) continue;
    const ct = res.contentType.toLowerCase();
    if (!ct.includes("html") && !ct.includes("text/plain") && !ct.includes("pdf")) continue;
    pages.push({ url: res.url, contentType: res.contentType, body: res.body });
    await opts.onProgress?.(pages.length, opts.maxPages);
    if (ct.includes("html") && depth < opts.maxDepth) for (const l of extractLinks(res.body.toString("utf8"), res.url)) if (sameOrigin(l)) queue.push({ url: l, depth: depth + 1 });
  }
  return pages;
}
