"""Download 1-minute candles from Binance's public market-data API (no key needed)."""
import json, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from common import ASSETS, BINANCE, DATA
import numpy as np

DAYS = int(sys.argv[1]) if len(sys.argv) > 1 else 60

def get(url, tries=5):
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=20) as r:
                return json.load(r)
        except Exception:
            time.sleep(1 + i)
    raise RuntimeError("failed " + url)

def fetch(asset):
    sym = ASSETS[asset]
    end = int(time.time() // 60 * 60) * 1000          # only fully closed candles
    start = end - DAYS * 86400 * 1000
    rows, t = [], start
    while t < end:
        k = get(f"{BINANCE}?symbol={sym}&interval=1m&startTime={t}&limit=1000")
        if not k: break
        rows += [[x[0], float(x[1]), float(x[2]), float(x[3]), float(x[4]), float(x[5]), float(x[9])] for x in k]
        t = k[-1][0] + 60000
    a = np.array(rows)
    a = a[a[:, 0] < end]
    np.save(f"{DATA}/{asset}_1m.npy", a)
    return asset, len(a)

with ThreadPoolExecutor(4) as ex:
    for asset, n in ex.map(fetch, ASSETS):
        print(asset, n, "candles", flush=True)
