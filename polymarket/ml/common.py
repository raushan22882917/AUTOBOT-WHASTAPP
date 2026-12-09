import os
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
# Polymarket 5-minute "Up or Down" assets -> Binance spot symbol (public market-data, no API key)
ASSETS = {"btc": "BTCUSDT", "eth": "ETHUSDT", "sol": "SOLUSDT", "xrp": "XRPUSDT",
          "doge": "DOGEUSDT", "bnb": "BNBUSDT", "hype": "HYPEUSDT", "zec": "ZECUSDT"}
BINANCE = "https://data-api.binance.vision/api/v3/klines"
