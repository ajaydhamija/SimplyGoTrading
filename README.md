# SimplyGo Trading

Free Indian stock-market analytics in the spirit of Stockezee and BluDragon — technical and fundamental
screeners, a **Smart Money Concepts + stop-loss-hunt scanner**, CPR/ORB intraday levels, option-chain
analytics, OI build-up, FII/DII flows, heatmaps, results and IPO calendars, insider trades and a trade journal.

**Live site:** https://ajaydhamija.github.io/SimplyGoTrading/

## How it works

* `index.html` + `assets/` — a static single-page app (no framework, no build step).
* `scripts/build_data.py` — fetches NSE + Yahoo data and computes everything into `data/*.json`.
* `.github/workflows/update-data.yml` — runs every 15 minutes in market hours and twice after the close,
  then publishes site + data to the `gh-pages` branch.

See **[DATA_SOURCES.md](DATA_SOURCES.md)** for the full data deep dive (endpoints, formulas, reliability).

## One-time setup

1. **Settings → Pages → Build and deployment → Source: Deploy from a branch → `gh-pages` / root → Save.**
2. **Settings → Actions → General → Workflow permissions → Read and write.**
3. Actions tab → *Update market data* → *Run workflow* (or just wait for the next scheduled run).

## Run locally

```bash
pip install -r scripts/requirements.txt
python scripts/build_data.py          # real data (NSE may block some networks)
python scripts/build_data.py --demo   # synthetic data, offline UI testing
python -m http.server 8000            # open http://localhost:8000
```

## Roadmap ideas

* Market news feed (RSS from NSE circulars, Moneycontrol, ET Markets)
* Commodity (MCX) and crypto scanners
* Backtests for each playbook screen
* Broker-API real-time mode (private deployment)
* Pine Script versions of the SMC/SL-hunt logic for TradingView alerts

*Educational tool, not investment advice.*
