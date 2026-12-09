// Live predictor for Polymarket 5-minute "Up or Down" crypto markets.
// Mirrors ml/features.py exactly and runs the model trained by ml/train.py (logistic regression + neural net, Platt-calibrated).
const fs = require("fs");
const path = require("path");

const MODEL = JSON.parse(fs.readFileSync(path.join(__dirname, "model", "model.json"), "utf8"));
let REPORT = {};
try { REPORT = JSON.parse(fs.readFileSync(path.join(__dirname, "model", "report.json"), "utf8")); } catch {}

const SYMBOLS = { btc: "BTCUSDT", eth: "ETHUSDT", sol: "SOLUSDT", xrp: "XRPUSDT", doge: "DOGEUSDT", bnb: "BNBUSDT", hype: "HYPEUSDT", zec: "ZECUSDT" };
const BINANCE = "https://data-api.binance.vision/api/v3/klines"; // public market data, no API key
const SLUG = /^([a-z]+)-updown-5m-(\d+)$/;

// ---------- model forward pass ----------
const sigmoid = (x) => 1 / (1 + Math.exp(-x));
function modelProb(f) {
  const x = f.map((v, i) => (v - MODEL.mean[i]) / MODEL.scale[i]);
  const pl = sigmoid(x.reduce((s, v, i) => s + v * MODEL.logreg.coef[i], MODEL.logreg.intercept));
  let h = x;
  const { weights, biases } = MODEL.mlp;
  weights.forEach((W, li) => {
    const out = biases[li].slice();
    for (let i = 0; i < h.length; i++) for (let j = 0; j < out.length; j++) out[j] += h[i] * W[i][j];
    h = li < weights.length - 1 ? out.map((v) => Math.max(0, v)) : out;
  });
  let raw = (pl + sigmoid(h[0])) / 2;
  raw = Math.min(Math.max(raw, 1e-4), 1 - 1e-4);
  return sigmoid(MODEL.platt.a * Math.log(raw / (1 - raw)) + MODEL.platt.b);
}

// ---------- candles ----------
const cache = new Map();
async function candles(asset) {
  const hit = cache.get(asset);
  if (hit && Date.now() - hit.at < 2500) return hit.p;       // cache the promise so concurrent callers share one request
  const p = (async () => {
    const r = await fetch(`${BINANCE}?symbol=${SYMBOLS[asset]}&interval=1m&limit=130`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`Binance ${r.status}`);
    // [openTime, open, high, low, close, volume, takerBuyBase]
    return (await r.json()).map((k) => [k[0], +k[1], +k[2], +k[3], +k[4], +k[5], +k[9]]);
  })();
  cache.set(asset, { at: Date.now(), p });
  p.catch(() => cache.delete(asset));
  return p;
}
const o4 = (c) => (c[1] + c[2] + c[3] + c[4]) / 4;
const std = (a) => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
const sum = (a) => a.reduce((s, v) => s + v, 0);

// Build the feature vector at time `nowMs` for the window starting at S (ms).
function features(c, btc, S, nowMs) {
  const closed = c.filter((x) => x[0] + 60000 <= nowMs);           // fully closed candles
  const forming = c.find((x) => x[0] <= nowMs && x[0] + 60000 > nowMs); // current partial candle
  if (closed.length < 62 || !forming) return null;
  const ref = closed.find((x) => x[0] === S - 60000);               // candle ending at S
  if (!ref) return null;
  const bclosed = btc.filter((x) => x[0] + 60000 <= nowMs);
  const bform = btc.find((x) => x[0] <= nowMs && x[0] + 60000 > nowMs);
  const bref = bclosed.find((x) => x[0] === S - 60000);
  if (!bform || !bref || bclosed.length < 7) return null;

  const cur = forming[4];                                           // latest traded price
  const closes = closed.map((x) => x[4]).concat(cur);
  const c61 = closes.slice(-61);
  const lr = c61.slice(1).map((v, i) => Math.log(v / c61[i]));
  const vol60 = std(lr) + 1e-9;
  const remMin = Math.max((S + 300000 - nowMs) / 60000, 0.25);      // training saw rem>=1 min; clamp the extreme tail
  const retSf = Math.log(cur / o4(ref));
  const k = Math.max(0, Math.floor((nowMs - S) / 60000));
  const z = k > 0 || nowMs > S ? retSf / (vol60 * Math.sqrt(remMin)) : 0;
  const r = (n) => Math.log(cur / closes[closes.length - 1 - n]);
  const win = closed.filter((x) => x[0] >= S).concat([forming]);
  const hi = Math.max(...win.map((x) => x[2])), lo = Math.min(...win.map((x) => x[3]));
  const pos = win.length > 1 && hi > lo ? (cur - lo) / (hi - lo) : 0.5;
  const last5 = closed.slice(-5), last60 = closed.slice(-60);
  const v5 = sum(last5.map((x) => x[5])) + 1e-9;
  const taker5 = (2 * sum(last5.map((x) => x[6]))) / v5 - 1;
  const voluRatio = v5 / 5 / (sum(last60.map((x) => x[5])) / 60 + 1e-9);
  const volRatio = (std(lr.slice(-10)) + 1e-9) / vol60;
  const bcur = bform[4];
  const bsf = Math.log(bcur / o4(bref));
  const b5 = Math.log(bcur / bclosed[bclosed.length - 5][4]);
  const hour = (S / 3600000) % 24;
  const f = [Math.min(remMin, 5), retSf, z, r(1), r(3), r(5), r(15), r(60), vol60, volRatio, taker5, voluRatio, pos, bsf, b5,
    Math.sin((2 * Math.PI * hour) / 24), Math.cos((2 * Math.PI * hour) / 24)];
  return f.every(Number.isFinite) ? { f, cur, refPrice: o4(ref), retSf } : null;
}

function accuracyAtConfidence(conf) {
  const row = (REPORT.by_confidence || []).find((b) => {
    const [lo, hi] = b.bucket.replace("%", "").split("-").map(Number);
    return conf * 100 >= lo && conf * 100 < (hi === 100 ? 101 : hi);
  });
  return row ? row.actual_accuracy : null;
}

// Returns a prediction object (or {covered:false, reason}) for one market from /api/expiring
async function predict(m, nowMs = Date.now()) {
  const mt = SLUG.exec(m.slug || "");
  if (!mt || !SYMBOLS[mt[1]]) return { covered: false, reason: "Model covers only the 5-minute crypto Up/Down markets" };
  const asset = mt[1], S = Number(mt[2]) * 1000;
  if (nowMs < S) return { covered: false, reason: "Window hasn't started yet", startsInSec: Math.round((S - nowMs) / 1000) };
  try {
    const [c, btc] = await Promise.all([candles(asset), candles("btc")]);
    const ft = features(c, btc, S, nowMs);
    if (!ft) return { covered: false, reason: "Not enough price history yet" };
    const pUp = modelProb(ft.f);
    const upIsFirst = (m.outcomes[0] || "").toLowerCase() === "up";
    const pick = pUp >= 0.5 ? "Up" : "Down", conf = Math.max(pUp, 1 - pUp);
    return {
      covered: true, asset: asset.toUpperCase(), pUp, pDown: 1 - pUp, pick, confidence: conf,
      historicalAccuracy: accuracyAtConfidence(conf),
      moveSoFarPct: ft.retSf * 100, price: ft.cur, startRef: ft.refPrice,
      spark: c.slice(-40).map((x) => x[4]),             // real Binance 1-minute closes, for the card's mini price chart
      marketUp: m.prices && m.prices.length >= 2 ? (upIsFirst ? m.prices[0] : m.prices[1]) : null,
    };
  } catch (e) {
    return { covered: false, reason: "Price feed unavailable" };
  }
}

module.exports = { modelProb, predict, report: () => REPORT, SLUG };
