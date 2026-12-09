"""Feature engineering shared by training (and mirrored 1:1 in ../predictor.js for live use).

A Polymarket 5-min market for window [S, S+5min) resolves Up if the 60s TWAP at the end >= the 60s TWAP at the start.
We approximate each 60s TWAP with the OHLC/4 of the 1-minute candle that ends at that instant.
A "snapshot" is the moment k whole minutes into the window (k = 0..4); only candles that have CLOSED by then are used.
"""
import numpy as np

FEATURES = ["rem", "ret_sf", "z", "ret1", "ret3", "ret5", "ret15", "ret60", "vol60", "vol_ratio",
            "taker5", "volu_ratio", "pos_in_range", "btc_ret_sf", "btc_ret5", "hour_sin", "hour_cos"]
BIN = 3  # column indexes in candle array: 0 t,1 o,2 h,3 l,4 c,5 vol,6 taker_buy_base

def ohlc4(a):
    return (a[:, 1] + a[:, 2] + a[:, 3] + a[:, 4]) / 4

def snapshot_features(c, i_next, S_ms, k, btc=None):
    """c: candle array for the asset. i_next: index of first candle NOT yet closed at the snapshot
    (i.e. candle opening at S+60k). Returns feature vector or None."""
    if i_next < 62: return None
    closes = c[:i_next, 4]
    ref = ohlc4(c[i_next - k - 1: i_next - k])[0]          # candle ending at S  (open time S-60s)
    cur = closes[-1]
    lr = np.diff(np.log(closes[-61:]))
    vol60 = lr.std() + 1e-9
    rem = 5 - k
    ret_sf = np.log(cur / ref)
    z = ret_sf / (vol60 * np.sqrt(rem)) if k > 0 else 0.0
    def r(n): return np.log(cur / closes[-1 - n])
    win = c[i_next - k: i_next] if k > 0 else None
    if win is not None and len(win):
        hi, lo = win[:, 2].max(), win[:, 3].min()
        pos = (cur - lo) / (hi - lo) if hi > lo else 0.5
    else:
        pos = 0.5
    last5 = c[i_next - 5: i_next]
    vsum5 = last5[:, 5].sum() + 1e-9
    taker5 = 2 * last5[:, 6].sum() / vsum5 - 1
    volu_ratio = (vsum5 / 5) / (c[i_next - 60: i_next, 5].mean() + 1e-9)
    vol_ratio = (lr[-10:].std() + 1e-9) / vol60
    b_sf = b5 = 0.0
    if btc is not None:
        bc, bi = btc
        bref = ohlc4(bc[bi - k - 1: bi - k])[0]
        b_sf = np.log(bc[bi - 1, 4] / bref)
        b5 = np.log(bc[bi - 1, 4] / bc[bi - 6, 4])
    hour = (S_ms / 3_600_000) % 24
    return [rem, ret_sf, z, r(1), r(3), r(5), r(15), r(60), vol60, vol_ratio, taker5, volu_ratio, pos, b_sf, b5,
            np.sin(2 * np.pi * hour / 24), np.cos(2 * np.pi * hour / 24)]
