// Live track record: logs the model's prediction once per minute-bucket for every covered market,
// then later grades it against the REAL Polymarket resolution. This is the honest "how often is it right" number.
const fs = require("fs");
const path = require("path");
const { predict, SLUG } = require("./predictor");

const DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
const FILE = path.join(DIR, "predictions.json");
const GAMMA = "https://gamma-api.polymarket.com";
let entries = {};
try { entries = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
let dirty = false;

const save = () => {
  if (!dirty) return;
  const cutoff = Date.now() - 3 * 86400_000;           // keep 3 days
  for (const [k, e] of Object.entries(entries)) if (e.endMs < cutoff) delete entries[k];
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(entries));
  fs.renameSync(FILE + ".tmp", FILE);
  dirty = false;
};

// Log one prediction per (market, minutes-left bucket); first sighting in the bucket wins.
async function record(markets) {
  const now = Date.now();
  await Promise.all(markets.map(async (m) => {
    const mt = SLUG.exec(m.slug || ""); if (!mt) return;
    const S = Number(mt[2]) * 1000, endMs = S + 300000;
    if (now < S || now >= endMs) return;
    const bucket = Math.min(5, Math.max(1, Math.ceil((endMs - now) / 60000)));
    const key = `${m.slug}|${bucket}`;
    if (entries[key]) return;
    const p = await predict(m, now);
    if (!p.covered) return;
    entries[key] = { slug: m.slug, asset: p.asset, bucket, endMs, pUp: p.pUp, marketUp: p.marketUp, outcomeUp: null };
    dirty = true;
  }));
}

// Grade finished markets against Polymarket's real resolution.
async function resolvePending(limit = 12) {
  const now = Date.now();
  const slugs = [...new Set(Object.values(entries).filter((e) => e.outcomeUp === null && e.endMs + 90_000 < now).map((e) => e.slug))].slice(0, limit);
  await Promise.all(slugs.map(async (slug) => {
    try {
      const r = await fetch(`${GAMMA}/events?slug=${slug}`, { signal: AbortSignal.timeout(8000) });
      const m = (await r.json())[0]?.markets?.[0];   // /events also returns closed markets (/markets does not)
      if (!m || !m.closed) return;
      const prices = JSON.parse(m.outcomePrices).map(Number), outs = JSON.parse(m.outcomes);
      if (!(prices.includes(1) && prices.includes(0))) return;
      const upIdx = outs.findIndex((o) => String(o).toLowerCase() === "up");
      for (const e of Object.values(entries)) if (e.slug === slug) { e.outcomeUp = prices[upIdx] === 1 ? 1 : 0; dirty = true; }
    } catch {}
  }));
}

function scorecard() {
  const done = Object.values(entries).filter((e) => e.outcomeUp !== null);
  const stat = (arr) => {
    const n = arr.length; if (!n) return { n: 0 };
    const mc = arr.filter((e) => e.marketUp !== null && e.marketUp !== 0.5);
    return {
      n, accuracy: arr.filter((e) => (e.pUp >= 0.5 ? 1 : 0) === e.outcomeUp).length / n,
      marketN: mc.length, marketAccuracy: mc.length ? mc.filter((e) => (e.marketUp > 0.5 ? 1 : 0) === e.outcomeUp).length / mc.length : null,
      modelOnSameN: mc.length ? mc.filter((e) => (e.pUp >= 0.5 ? 1 : 0) === e.outcomeUp).length / mc.length : null,
    };
  };
  const byBucket = {};
  for (let b = 5; b >= 1; b--) byBucket[b] = stat(done.filter((e) => e.bucket === b));
  return {
    overall: stat(done), byMinutesLeft: byBucket, pendingGrading: Object.values(entries).filter((e) => e.outcomeUp === null).length,
    marketsGraded: new Set(done.map((e) => e.slug)).size, since: done.length ? Math.min(...done.map((e) => e.endMs)) : null,
  };
}

function start(getMarkets) {
  const tick = async () => {
    try { const d = await getMarkets(); await record(d.markets); await resolvePending(); save(); } catch (e) { /* retry next tick */ }
  };
  setInterval(tick, 15000); tick();
}

module.exports = { start, scorecard, flush: save };
