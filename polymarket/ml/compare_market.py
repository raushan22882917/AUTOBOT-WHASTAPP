"""Head-to-head on REAL resolved markets: our model vs Polymarket's own implied probability at the same moment."""
import json, numpy as np
from common import ASSETS, DATA
from features import snapshot_features
M = json.load(open("../model/model.json")); R = json.load(open("../model/report.json"))

def predict(f):
    x = (np.array(f) - np.array(M["mean"])) / np.array(M["scale"])
    zl = float(np.dot(M["logreg"]["coef"], x) + M["logreg"]["intercept"]); pl = 1 / (1 + np.exp(-zl))
    h = x
    for i, (w, b) in enumerate(zip(M["mlp"]["weights"], M["mlp"]["biases"])):
        h = h @ np.array(w) + np.array(b)
        if i < len(M["mlp"]["weights"]) - 1: h = np.maximum(h, 0)
    pm = 1 / (1 + np.exp(-float(h[0])))
    raw = (pl + pm) / 2; raw = min(max(raw, 1e-4), 1 - 1e-4)
    return 1 / (1 + np.exp(-(M["platt"]["a"] * np.log(raw / (1 - raw)) + M["platt"]["b"])))

cand = {a: np.load(f"{DATA}/{a}_1m.npy") for a in ASSETS}
idx = {a: {int(t): i for i, t in enumerate(c[:, 0])} for a, c in cand.items()}
mk = json.load(open(f"{DATA}/market_prices.json"))
rows = []
for r in mk:
    a, S = r["asset"], r["start"]
    h = r["hist"]
    for k in range(5):
        t = S + 60 * k
        before = [p for ts, p in h if ts <= t + 5]
        if not before: continue
        try:
            f = snapshot_features(cand[a], idx[a][S * 1000 + 60000 * k], S * 1000, k, (cand["btc"], idx["btc"][S * 1000 + 60000 * k]))
        except KeyError: continue
        if f is None or not np.all(np.isfinite(f)): continue
        rows.append((k, r["up"], predict(f), before[-1]))
A = np.array(rows)
k, y, pm, pk = A[:, 0], A[:, 1], np.clip(A[:, 2], .001, .999), np.clip(A[:, 3], .001, .999)
ll = lambda y, p: float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))
out = {"n_markets": len(mk), "by_minutes_left": {}}
print(f"{'min left':>8} {'n':>6} | {'model acc':>9} {'market acc':>10} | {'model logloss':>13} {'market logloss':>14} | blend acc")
for kk in range(5):
    m = k == kk; n = int(m.sum())
    blend = (pm[m] + pk[m]) / 2
    d = dict(n=n, model_acc=round(float(((pm[m] > .5) == y[m]).mean()), 4), market_acc=round(float(((pk[m] > .5) == y[m]).mean()), 4),
             model_logloss=round(ll(y[m], pm[m]), 4), market_logloss=round(ll(y[m], pk[m]), 4), blend_acc=round(float(((blend > .5) == y[m]).mean()), 4))
    out["by_minutes_left"][str(5 - kk)] = d
    print(f"{5-kk:>8} {n:>6} | {d['model_acc']:>9} {d['market_acc']:>10} | {d['model_logloss']:>13} {d['market_logloss']:>14} | {d['blend_acc']}")
# when model and market disagree by >=10pp, who is right?
dis = np.abs(pm - pk) >= .10
side_model = (pm > .5) != (pk > .5)
out["disagreement"] = dict(n=int(dis.sum()), model_right=round(float(((pm[dis] > .5) == y[dis]).mean()), 4), market_right=round(float(((pk[dis] > .5) == y[dis]).mean()), 4))
print("model vs market disagree >=10pp:", out["disagreement"])
R["vs_market"] = out
json.dump(R, open("../model/report.json", "w"), indent=1)
