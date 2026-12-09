"""Train + honestly backtest 5-minute Up/Down predictors.  Time-ordered split, never shuffled:
   first 70% of time -> train, next 15% -> validation/calibration, last 15% -> TEST (never touched while tuning)."""
import json, numpy as np, pandas as pd, warnings
from scipy.stats import norm
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression
from sklearn.neural_network import MLPClassifier
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import accuracy_score, log_loss, brier_score_loss, roc_auc_score
from common import DATA, ASSETS
from features import FEATURES, snapshot_features
warnings.filterwarnings("ignore")
np.random.seed(7)

df = pd.read_pickle(f"{DATA}/dataset.pkl")
starts = np.sort(df.start_ms.unique())
t_tr, t_va = starts[int(len(starts) * .70)], starts[int(len(starts) * .85)]
tr, va, te = df[df.start_ms < t_tr], df[(df.start_ms >= t_tr) & (df.start_ms < t_va)], df[df.start_ms >= t_va]
fmt = lambda ms: pd.to_datetime(ms, unit="ms").strftime("%Y-%m-%d %H:%M")
print(f"train {len(tr):,} ({fmt(tr.start_ms.min())}..{fmt(tr.start_ms.max())})  val {len(va):,}  test {len(te):,} ({fmt(te.start_ms.min())}..{fmt(te.start_ms.max())})")

sc = StandardScaler().fit(tr[FEATURES])
X = lambda d: sc.transform(d[FEATURES])
Xtr, Xva, Xte = X(tr), X(va), X(te)

logit = lambda p: np.log(np.clip(p, 1e-4, 1 - 1e-4) / (1 - np.clip(p, 1e-4, 1 - 1e-4)))
lr = LogisticRegression(C=0.5, max_iter=2000).fit(Xtr, tr.y)
mlp = MLPClassifier(hidden_layer_sizes=(64, 32), alpha=1e-3, learning_rate_init=1e-3, early_stopping=True,
                    n_iter_no_change=8, max_iter=200, random_state=7).fit(Xtr, tr.y)
gb = HistGradientBoostingClassifier(max_depth=4, learning_rate=0.05, max_iter=300, early_stopping=True,
                                    l2_regularization=1.0, random_state=7).fit(Xtr, tr.y)

def raw_ens(Xm): return (lr.predict_proba(Xm)[:, 1] + mlp.predict_proba(Xm)[:, 1]) / 2
# Platt scaling fitted on VALIDATION only
platt = LogisticRegression(C=1e6).fit(logit(raw_ens(Xva)).reshape(-1, 1), va.y)
pa, pb = float(platt.coef_[0, 0]), float(platt.intercept_[0])
def ens(Xm): return 1 / (1 + np.exp(-(pa * logit(raw_ens(Xm)) + pb)))

def baseline(d):          # textbook random-walk model: P(up) = Phi(z)
    return norm.cdf(d.z.values)

models = {"Random-walk formula Φ(z)": lambda d: baseline(d),
          "Logistic regression": lambda d: lr.predict_proba(X(d))[:, 1],
          "Neural net (MLP 64-32)": lambda d: mlp.predict_proba(X(d))[:, 1],
          "Gradient boosting": lambda d: gb.predict_proba(X(d))[:, 1],
          "Ensemble LR+MLP (calibrated) — SERVED": lambda d: ens(X(d))}

def metrics(y, p):
    p = np.clip(p, 1e-4, 1 - 1e-4)
    return dict(n=int(len(y)), accuracy=round(float(accuracy_score(y, p > .5)), 4), log_loss=round(float(log_loss(y, p)), 4),
                brier=round(float(brier_score_loss(y, p)), 4), auc=round(float(roc_auc_score(y, p)), 4))

report = {"split": {"train": [fmt(tr.start_ms.min()), fmt(tr.start_ms.max())], "validation": [fmt(va.start_ms.min()), fmt(va.start_ms.max())],
                    "test": [fmt(te.start_ms.min()), fmt(te.start_ms.max())], "rows": {"train": len(tr), "val": len(va), "test": len(te)}},
          "always_up_accuracy": round(float(max(te.y.mean(), 1 - te.y.mean())), 4), "models": {}}
print(f"\nTEST (unseen, later in time).  Majority-class baseline accuracy: {report['always_up_accuracy']:.4f}")
print(f"{'model':45s}{'acc':>8s}{'logloss':>9s}{'brier':>8s}{'auc':>8s}")
for name, f in models.items():
    m = metrics(te.y.values, f(te)); report["models"][name] = m
    print(f"{name:45s}{m['accuracy']:8.4f}{m['log_loss']:9.4f}{m['brier']:8.4f}{m['auc']:8.4f}")

pt = ens(Xte); yt = te.y.values
# accuracy by time remaining
report["by_minutes_left"] = {}
print("\nSERVED model by minutes left in the window:")
for rem in [5, 4, 3, 2, 1]:
    msk = (te.rem == rem).values
    m = metrics(yt[msk], pt[msk]); report["by_minutes_left"][str(rem)] = m
    print(f"  {rem} min left: acc {m['accuracy']:.4f}  n={m['n']:,}")
# accuracy by confidence
conf = np.maximum(pt, 1 - pt); correct = ((pt > .5).astype(int) == yt)
report["by_confidence"] = []
print("\nAccuracy by stated confidence (is 80% confidence really right 80% of the time?):")
for lo, hi in [(.5, .6), (.6, .7), (.7, .8), (.8, .9), (.9, 1.01)]:
    msk = (conf >= lo) & (conf < hi)
    if msk.sum() == 0: continue
    row = dict(bucket=f"{int(lo*100)}-{min(int(hi*100),100)}%", n=int(msk.sum()), avg_confidence=round(float(conf[msk].mean()), 4), actual_accuracy=round(float(correct[msk].mean()), 4))
    report["by_confidence"].append(row)
    print(f"  {row['bucket']:8s} n={row['n']:6,}  claimed {row['avg_confidence']:.3f}  actual {row['actual_accuracy']:.3f}")
report["by_asset"] = {a: metrics(yt[(te.asset == a).values], pt[(te.asset == a).values]) for a in ASSETS}

# ---- REAL Polymarket resolutions (what the market actually paid out) ----
try:
    res = json.load(open(f"{DATA}/resolved.json"))
    cand = {a: np.load(f"{DATA}/{a}_1m.npy") for a in ASSETS}; idx = {a: {int(t): i for i, t in enumerate(c[:, 0])} for a, c in cand.items()}
    from features import ohlc4
    agree, tot, rows = 0, 0, []
    for r in res:
        a, S = r["asset"], r["start"] * 1000
        try:
            c = cand[a]; o4 = ohlc4(c); proxy = int(o4[idx[a][S + 240000]] >= o4[idx[a][S - 60000]])
        except KeyError: continue
        tot += 1; agree += int(proxy == r["up"])
        for k in range(5):
            f = snapshot_features(c, idx[a][S + 60000 * k], S, k, (cand["btc"], idx["btc"][S + 60000 * k]))
            if f: rows.append([r["up"], k] + f)
    d2 = pd.DataFrame(rows, columns=["y", "k"] + FEATURES).replace([np.inf, -np.inf], np.nan).dropna()
    p2 = ens(sc.transform(d2[FEATURES]))
    real = {"markets": tot, "label_proxy_agreement": round(agree / tot, 4), "by_minutes_left": {}}
    for rem in [5, 4, 3, 2, 1]:
        msk = (d2.rem == rem).values
        real["by_minutes_left"][str(rem)] = dict(n=int(msk.sum()), accuracy=round(float(((p2[msk] > .5) == d2.y.values[msk]).mean()), 4))
    real["overall_accuracy"] = round(float(((p2 > .5) == d2.y.values).mean()), 4)
    report["real_polymarket"] = real
    print("\nREAL resolved Polymarket markets:", json.dumps(real, indent=1))
except FileNotFoundError:
    print("no resolved.json yet")

# ---- export model for the Node server ----
def mat(a): return np.asarray(a).round(7).tolist()
model = {"features": FEATURES, "mean": mat(sc.mean_), "scale": mat(sc.scale_),
         "logreg": {"coef": mat(lr.coef_[0]), "intercept": float(lr.intercept_[0])},
         "mlp": {"weights": [mat(w) for w in mlp.coefs_], "biases": [mat(b) for b in mlp.intercepts_]},
         "platt": {"a": pa, "b": pb}}
json.dump(model, open("../model/model.json", "w"))
json.dump(report, open("../model/report.json", "w"), indent=1)
print("\nsaved ../model/model.json and report.json")
