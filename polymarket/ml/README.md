# Predictor pipeline

Predicts the outcome of Polymarket's 5-minute crypto "Up or Down" markets and measures how often it is right.

```bash
cd ml
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python fetch_klines.py 60        # 60 days of 1-min candles (Binance public API, no key)
.venv/bin/python fetch_labels.py 48        # real resolved Polymarket outcomes (Gamma API, no key)
.venv/bin/python build_dataset.py          # features + labels
.venv/bin/python train.py                  # time-ordered split, trains + backtests, writes ../model/*.json
.venv/bin/python fetch_market_prices.py    # Polymarket's own minute-by-minute odds (CLOB API, no key)
.venv/bin/python compare_market.py         # model vs the market on real resolved markets
```

- Split is chronological (70% train / 15% validation / 15% test) — the test period is never used for fitting or tuning.
- `predictor.js` mirrors `features.py` and runs the exported logistic + MLP ensemble in Node.
- `tracker.js` records live predictions and grades them against real Polymarket resolutions.
