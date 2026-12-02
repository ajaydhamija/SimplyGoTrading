# Data deep dive — where every number comes from

SimplyGo Trading has no server and no paid feed. A GitHub Actions job runs `scripts/build_data.py`,
which pulls free public data, computes all analytics in Python, writes JSON into `data/`, and
publishes the site plus data to the `gh-pages` branch. The browser only reads static JSON.

```
 NSE API ─┐                                ┌─ market.json   (indices, breadth, sectors, movers, global)
 NSE archives ─┤                           ├─ stocks.json   (≈500 rows: technicals, SMC, CPR, fundamentals)
 Nifty Indices ─┤─► build_data.py ─► data/ ├─ ohlc/SYM.json (160 daily bars + SMC zones per stock)
 Yahoo Finance ─┘   (analytics.py)          ├─ fno.json      (option chains, OI build-up, ban, lots)
                                            ├─ fiidii.json   (flow history, kept by us)
                                            ├─ calendar.json, insider.json, meta.json (build status)
```

## 1. Sources

| Data | Endpoint | Notes |
|---|---|---|
| Index levels, A/D per index, index P/E | `https://www.nseindia.com/api/allIndices` | Needs cookies — the client first loads the NSE home page |
| Live quotes + free-float mcap for 500 stocks | `/api/equity-stockIndices?index=NIFTY 500` | Same call returns overall advances/declines |
| Option chain | `/api/option-chain-contract-info?symbol=NIFTY` → `/api/option-chain-v3?type=Indices&symbol=NIFTY&expiry=…` | Falls back to legacy `/api/option-chain-indices` |
| FII / DII cash | `/api/fiidiiTradeReact` | Only the latest day — history is accumulated in `.cache/` |
| Board meetings / results | `/api/event-calendar` | |
| IPOs | `/api/ipo-current-issue`, `/api/all-upcoming-issues?category=ipo` | |
| Insider trades (SEBI PIT) | `/api/corporates-pit?index=equities&from_date=dd-mm-yyyy&to_date=…` | |
| F&O bhavcopy (UDiFF) | `nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_YYYYMMDD_F_0000.csv.zip` | `FinInstrmTp=STF` rows → price & OI change for stock futures |
| Delivery % | `nsearchives.nseindia.com/products/content/sec_bhavdata_full_DDMMYYYY.csv` | `DELIV_PER` column |
| Ban list | `nsearchives.nseindia.com/content/fo/fo_secban.csv` | |
| Lot sizes | `nsearchives.nseindia.com/content/fo/fo_mktlots.csv` | |
| Nifty 500 constituents + industry | `nsearchives.nseindia.com/content/indices/ind_nifty500list.csv` | Fallback: niftyindices.com, then a built-in list of ~130 stocks |
| Daily OHLCV, 2 years | Yahoo Finance via `yfinance` (`RELIANCE.NS`) | Batched 100 tickers per request |
| 15-minute bars (F&O stocks) | Yahoo Finance, `period=5d, interval=15m` | ORB, VWAP, intraday SMC |
| Fundamentals | `yf.Ticker(t).info` | Slow and rate-limited → 150 stocks per run, each refreshed every 7 days |
| Global indices, commodities, FX | Yahoo: `^GSPC ^DJI ^IXIC ^FTSE ^GDAXI ^N225 ^HSI GC=F SI=F CL=F BZ=F BTC-USD USDINR=X DX-Y.NYB ^TNX` | INR gold/silver = international parity, ex duty and GST |

## 2. Reliability rules

* **Every section is isolated.** If one source fails, the last good JSON for that section is reused and
  `meta.json` marks it `stale`. The *Data & method* page shows this table live.
* **NSE blocks some cloud IP ranges.** When the NSE API fails from GitHub's runners, prices still come from
  Yahoo, and breadth/sector moves are computed from the universe. Archive files (`nsearchives`) are
  blocked far less often than the JSON API.
* **Don't hammer NSE.** One warm-up, ~10 API calls per run, retry with back-off. Respect their terms.
* **Delays.** GitHub cron is best-effort (often 5–20 min late). Yahoo NSE quotes are ~15 min delayed.

## 3. Analytics (scripts/analytics.py)

* **Technicals** — EMA/SMA 20/50/200, RSI(14, Wilder), MACD(12,26,9), ATR(14), Supertrend(10,3),
  Bollinger(20,2) + squeeze, relative volume vs 20-day average, 52-week distance, multi-period returns,
  golden/death cross.
* **Levels** — floor pivots R1–R3/S1–S3, CPR (TC/Pivot/BC, width %, ascending/descending/overlapping),
  Camarilla H3/H4/L3/L4, PDH/PDL, NR7, inside day. Levels always come from the last *completed* session.
* **Candles** — doji, hammer/hanging man, shooting star/inverted hammer, engulfing, piercing, dark cloud,
  morning/evening star, three soldiers/crows, marubozu, inside/outside bar, gaps, NR7.
* **Smart Money Concepts**
  * swings: 3-bar fractals (2-bar on 15-minute data), confirmed only after `n` bars so there is no look-ahead
  * BOS / CHoCH: close beyond the latest confirmed swing; CHoCH when it goes against the current trend
  * order block: last opposite-colour candle of the leg that broke structure; dropped once a close goes through it
  * fair value gap: candle-1 high < candle-3 low (or the reverse), kept while unfilled, with fill %
  * equal highs/lows: two swings within 0.2% = resting liquidity
  * premium/discount and OTE (62–79%) of the current dealing range
  * composite SMC score from −100 to +100
* **Stop-loss hunt / liquidity sweep** — in the last 3 bars, a wick through a swing level that had not been
  touched since it formed (so stops were still resting there), a close back inside, and price still holding
  inside now. Bullish = sell-side liquidity taken; bearish = buy-side.
* **ORB** — first 15-minute candle high/low, current status, first-candle shape, session VWAP.
* **F&O** — PCR (OI), max pain (strike that minimises option-writer payout), highest call/put OI walls,
  ATM straddle and implied move, ATM IV; futures build-up classification from price change × OI change.
* **Fundamentals** — quality score /100 (ROE ≥ 15, D/E < 0.5, margin ≥ 10, revenue and EPS growth ≥ 10,
  current ratio ≥ 1.5, positive FCF); valuation verdict from Graham number, P/E vs sector median and PEG.

## 3b. News, commodities, backtests

* **News** — RSS headlines (ET Markets, ET Stocks, Moneycontrol, Mint, Business Standard, CNBC, ET Commodities,
  SEBI, RBI, NSE circulars) plus NSE `/api/corporate-announcements`. Only title, link, source and time are
  stored. Headlines are tagged with NSE symbols they mention and given a keyword tone (+/−).
* **Commodities** — Yahoo futures `GC=F SI=F CL=F BZ=F NG=F HG=F ALI=F PL=F`, `BTC-USD ETH-USD`, `USDINR=X`.
  Same technical/SMC/CPR engine as stocks, daily and 15-minute. ₹ parity = futures × USD/INR × unit factor
  (gold/10 g, silver/kg, copper/kg, aluminium/kg, crude/bbl, gas/mmBtu), before duty and GST.
* **Backtests** (`scripts/backtest.py`) — every screen that can be expressed on daily bars is replayed over
  3 years of data per stock with a no-look-ahead SMC engine. Entry next open, structure or 1.5×ATR stop,
  2R target, 10-day time exit, 0.1% costs, one trade per stock at a time. On a random-walk control
  universe every strategy comes out near 0R, which is the check that no future data leaks into signals.
  ORB and quality-value playbooks are not backtested (no free multi-year intraday or point-in-time fundamentals).

## 4. How the reference sites compare

| Feature | Stockezee | BluDragon | SimplyGo Trading |
|---|---|---|---|
| Technical screeners (MA, oscillators, volume, pivots, candles) | ✓ | scanner | ✓ 40+ screens + custom filters + CSV |
| Smart Money Concepts / SL-hunt scanner | — | — | ✓ daily + 15-min |
| Intraday booster (CPR, ORB, PDH/PDL) | ✓ | FNO breakout scanner | ✓ |
| Heatmap | — | ✓ | ✓ sector-grouped, ffmc-weighted |
| Option chain analytics / straddle | F&O movements | Straddle charts | ✓ PCR, max pain, OI walls, straddle |
| FII/DII, insider, ban list, lot size | ✓ | — | ✓ |
| Fundamentals, quality, valuation | ✓ | — | ✓ |
| Results / IPO calendar | ✓ | — | ✓ |
| Trade journal | ✓ | ✓ | ✓ (browser-local, CSV import/export) |
| News feed | — | ✓ | ✓ RSS + NSE filings, tagged by stock |
| Commodity scanner | gold/silver prices | MCX indicators | ✓ SMC/SL-hunt/CPR on 10 commodities + crypto |
| Strategy backtests | — | trading experiments | ✓ 13 screens, no look-ahead |
| Jobs, simulators, AI analysis | partly | ✓ | not planned |

## 5. Going real-time (paid / account-based)

For tick data, run a tiny backend (Cloudflare Worker, Render, a VPS) that holds a broker WebSocket
(Zerodha Kite Connect, Upstox, Angel One SmartAPI, Fyers, Dhan), and push snapshots to the page via
Server-Sent Events. Broker data licences usually forbid public redistribution — keep such a version private.
