/** Minimal robots.txt evaluation (RFC 9309 subset): longest-match Allow/Disallow for our UA, falling back to "*". */
export interface Robots { allowed(path: string): boolean; sitemaps: string[] }

export function parseRobots(txt: string, ua = "agentbasebot"): Robots {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  const sitemaps: string[] = [];
  let cur: (typeof groups)[number] | null = null; let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const i = line.indexOf(":");
    if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase(); const v = line.slice(i + 1).trim();
    if (k === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue;
    }
    lastWasAgent = false;
    if (k === "sitemap") sitemaps.push(v);
    else if ((k === "allow" || k === "disallow") && cur && v) cur.rules.push({ allow: k === "allow", path: v });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && ua.includes(a)));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  const match = (rule: string, path: string) => {
    const re = new RegExp("^" + rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
    return re.test(path);
  };
  return {
    sitemaps,
    allowed(path) {
      let best: { allow: boolean; len: number } | null = null;
      for (const r of rules) if (match(r.path, path) && (!best || r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length };
      return best ? best.allow : true;
    },
  };
}

export function parseSitemap(xml: string): { urls: string[]; sitemaps: string[] } {
  const locs = (tag: string) => [...xml.matchAll(new RegExp(`<${tag}>\\s*<loc>\\s*([^<\\s]+)\\s*</loc>`, "gi"))].map((m) => m[1]!);
  return { urls: locs("url"), sitemaps: locs("sitemap") };
}
