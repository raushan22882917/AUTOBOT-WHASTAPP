"""Turn 1m candles into (snapshot features, label) rows for every 5-minute window."""
import numpy as np, pandas as pd
from common import ASSETS, DATA
from features import FEATURES, snapshot_features, ohlc4

cand = {a: np.load(f"{DATA}/{a}_1m.npy") for a in ASSETS}
idx = {a: {int(t): i for i, t in enumerate(c[:, 0])} for a, c in cand.items()}
rows = []
for a, c in cand.items():
    o4 = ohlc4(c)
    t0 = int(c[0, 0]); t1 = int(c[-1, 0])
    first = (t0 // 300000 + 1) * 300000 + 3_600_000          # leave 1h warm-up for the 60-candle lookbacks
    for S in range(first, t1 - 300000, 300000):
        try:
            i_ref = idx[a][S - 60000]; i_end = idx[a][S + 240000]   # candles ending at S and at S+5m
            y = int(o4[i_end] >= o4[i_ref])
            bi = idx["btc"]
            for k in range(5):
                i_next = idx[a][S + 60000 * k]
                bn = bi[S + 60000 * k]
                f = snapshot_features(c, i_next, S, k, (cand["btc"], bn))
                if f is None: continue
                rows.append([a, S, k, y] + f)
        except KeyError:
            continue   # gap in data
df = pd.DataFrame(rows, columns=["asset", "start_ms", "k", "y"] + FEATURES)
df = df.replace([np.inf, -np.inf], np.nan).dropna()
df.to_parquet(f"{DATA}/dataset.parquet") if False else df.to_pickle(f"{DATA}/dataset.pkl")
print(df.shape, "up-rate", round(df.y.mean(), 4))
print(df.groupby("asset").size().to_dict())
