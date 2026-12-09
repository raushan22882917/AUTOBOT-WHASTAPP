"""For each resolved market fetch Polymarket's own minute-by-minute 'Up' price (public CLOB API) = the market's implied probability."""
import json, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from common import DATA
res = json.load(open(f"{DATA}/resolved.json"))[::2]   # every 2nd market: spread across all assets and times
def one(r):
    S = r["start"]
    url = f"https://clob.polymarket.com/prices-history?market={r['token_up']}&startTs={S-120}&endTs={S+300}&fidelity=1"
    for i in range(4):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'expiry-radar-research/1.0', 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=20) as x:
                h = json.load(x)["history"]
            return {"asset": r["asset"], "start": S, "up": r["up"], "hist": [[p["t"], p["p"]] for p in h]}
        except Exception:
            time.sleep(1 + i)
    return None
out = []
with ThreadPoolExecutor(12) as ex:
    for i, r in enumerate(ex.map(one, res)):
        if r: out.append(r)
        if i % 500 == 0: print(i, len(res), flush=True)
json.dump(out, open(f"{DATA}/market_prices.json", "w"))
print("saved", len(out))
