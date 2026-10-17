/* global performance, fetch */
// Minimal load test (no dependencies): N concurrent workers hit an endpoint for D seconds and report latency percentiles.
// Usage: node scripts/load-test.mjs <url> [concurrency=20] [seconds=10] [authorization-header-value]
const [url, c = "20", d = "10", auth] = process.argv.slice(2);
if (!url) { console.error("usage: node scripts/load-test.mjs <url> [concurrency] [seconds] [authorization]"); process.exit(1); }
const lat = []; let ok = 0, bad = 0; const end = Date.now() + Number(d) * 1000;
async function worker() {
  while (Date.now() < end) {
    const t0 = performance.now();
    try { const r = await fetch(url, { headers: auth ? { authorization: auth } : {} }); await r.arrayBuffer(); if (r.status < 400) ok++; else bad++; } catch { bad++; }
    lat.push(performance.now() - t0);
  }
}
await Promise.all(Array.from({ length: Number(c) }, worker));
lat.sort((a, b) => a - b); const p = (q) => lat[Math.min(lat.length - 1, Math.floor(lat.length * q))].toFixed(1);
console.log(JSON.stringify({ url, concurrency: Number(c), seconds: Number(d), requests: lat.length, rps: +(lat.length / Number(d)).toFixed(1), ok, errors: bad, p50_ms: +p(0.5), p95_ms: +p(0.95), p99_ms: +p(0.99) }, null, 2));
