"""Fetch REAL resolved Polymarket outcomes for the 5-min markets (Gamma API, no key)."""
import json, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from common import ASSETS, DATA

HOURS = int(sys.argv[1]) if len(sys.argv) > 1 else 48
GAMMA = "https://gamma-api.polymarket.com/events?slug="

def get(url):
    for i in range(4):
        try:
            with urllib.request.urlopen(url, timeout=20) as r:
                return json.load(r)
        except Exception:
            time.sleep(1 + i)
    return None

def one(args):
    asset, ts = args
    d = get(f"{GAMMA}{asset}-updown-5m-{ts}")
    if not d: return None
    m = d[0]["markets"][0]
    if not m.get("closed"): return None
    try:
        p = [float(x) for x in json.loads(m["outcomePrices"])]
    except Exception:
        return None
    if sorted(p) != [0.0, 1.0]: return None
    return {"asset": asset, "start": ts, "up": 1 if p[0] == 1.0 else 0,
            "token_up": json.loads(m["clobTokenIds"])[0]}

now = int(time.time() // 300 * 300) - 600
jobs = [(a, now - 300 * i) for a in ASSETS for i in range(HOURS * 12)]
out = []
with ThreadPoolExecutor(16) as ex:
    for i, r in enumerate(ex.map(one, jobs)):
        if r: out.append(r)
        if i % 500 == 0: print(i, "/", len(jobs), len(out), flush=True)
json.dump(out, open(f"{DATA}/resolved.json", "w"))
print("resolved markets:", len(out))
