"""
Network layer. Every function returns plain Python data or raises.

Data sources (all free / public):
  NSE website JSON API   https://www.nseindia.com/api/...        (needs a cookie handshake)
  NSE archives           https://nsearchives.nseindia.com/...    (static CSV/ZIP files, no cookies)
  Nifty Indices          https://niftyindices.com/IndexConstituent/...
  Yahoo Finance          via the `yfinance` package (OHLCV, fundamentals, global markets)
See DATA_SOURCES.md for the full deep dive.
"""
from __future__ import annotations

import io
import time
import zipfile
from datetime import datetime, timedelta

import pandas as pd
import requests

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")


class NSE:
    """Minimal NSE client. NSE's API rejects requests without the cookies that the
    home page sets (nsit, nseappid, bm_sv ...), so we warm the session first."""

    BASE = "https://www.nseindia.com"

    def __init__(self):
        self.s = requests.Session()
        self.s.headers.update({
            "User-Agent": UA,
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "en-US,en;q=0.9",
            "Referer": "https://www.nseindia.com/",
        })
        self.warm = False
        self.fails = 0          # circuit breaker: stop calling NSE API after repeated failures

    def _warm(self):
        for path in ("/", "/market-data/live-equity-market", "/option-chain"):
            try:
                self.s.get(self.BASE + path, timeout=15)
            except requests.RequestException:
                pass
        self.warm = True

    def visit(self, page: str):
        """Load an NSE page first, as a browser does, so page-specific cookies are set."""
        try:
            self.s.get(self.BASE + page, timeout=15)
        except requests.RequestException:
            pass

    def get(self, path: str, params: dict | None = None, retries: int = 3, referer: str | None = None):
        if self.fails >= 3:
            raise RuntimeError(f"NSE API skipped after repeated failures ({path})")
        if not self.warm:
            self._warm()
        last = None
        for a in range(retries):
            try:
                hdr = {"Referer": self.BASE + referer} if referer else None
                r = self.s.get(self.BASE + path, params=params, timeout=20, headers=hdr)
                if r.status_code == 200 and r.text.strip():
                    self.fails = 0
                    return r.json()
                last = f"HTTP {r.status_code}"
                if r.status_code in (401, 403):
                    self._warm()
            except (requests.RequestException, ValueError) as e:
                last = str(e)
            time.sleep(1.5 * (a + 1))
        self.fails += 1
        raise RuntimeError(f"NSE {path} failed: {last}")

    def archive(self, url: str) -> bytes:
        r = self.s.get(url, timeout=30, headers={"User-Agent": UA})
        if r.status_code != 200:
            raise RuntimeError(f"{url} -> HTTP {r.status_code}")
        return r.content


# ----------------------------------------------------------------------- universe
def nifty500_list(nse: NSE) -> pd.DataFrame:
    urls = ["https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv",
            "https://niftyindices.com/IndexConstituent/ind_nifty500list.csv"]
    for u in urls:
        try:
            df = pd.read_csv(io.BytesIO(nse.archive(u)))
            df.columns = [c.strip() for c in df.columns]
            return df.rename(columns={"Company Name": "name", "Industry": "sector", "Symbol": "symbol"})[
                ["symbol", "name", "sector"]]
        except Exception:
            continue
    raise RuntimeError("Nifty 500 constituents unavailable")


def fno_lots(nse: NSE) -> dict:
    raw = nse.archive("https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv").decode("utf-8", "ignore")
    lots = {}
    for line in raw.splitlines()[1:]:
        parts = [p.strip() for p in line.split(",")]
        if len(parts) > 2 and parts[1] and parts[1].upper() != "SYMBOL":
            for v in parts[2:]:
                if v.isdigit():
                    lots[parts[1]] = int(v)
                    break
    if not lots:
        raise RuntimeError("empty lot file")
    return lots


def ban_list(nse: NSE) -> list[str]:
    raw = nse.archive("https://nsearchives.nseindia.com/content/fo/fo_secban.csv").decode("utf-8", "ignore")
    out = []
    for line in raw.splitlines()[1:]:
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 2 and parts[1]:
            out.append(parts[1])
    return out


def _recent_days(n=7):
    d = datetime.utcnow() + timedelta(hours=5, minutes=30)
    for i in range(n):
        yield d - timedelta(days=i)


def fo_bhavcopy(nse: NSE) -> tuple[pd.DataFrame, str]:
    """UDiFF F&O bhavcopy (format used by NSE since July 2024)."""
    for d in _recent_days():
        if d.weekday() >= 5:
            continue
        url = (f"https://nsearchives.nseindia.com/content/fo/"
               f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip")
        try:
            z = zipfile.ZipFile(io.BytesIO(nse.archive(url)))
            df = pd.read_csv(z.open(z.namelist()[0]))
            return df, f"{d:%Y-%m-%d}"
        except Exception:
            continue
    raise RuntimeError("F&O bhavcopy not found for last 7 days")


def delivery_data(nse: NSE) -> tuple[dict, str]:
    """Cash-market full bhavcopy incl. delivery quantity / delivery %."""
    for d in _recent_days():
        if d.weekday() >= 5:
            continue
        url = f"https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{d:%d%m%Y}.csv"
        try:
            df = pd.read_csv(io.BytesIO(nse.archive(url)))
            df.columns = [c.strip() for c in df.columns]
            df = df[df.SERIES.str.strip() == "EQ"]
            out = {}
            for _, r in df.iterrows():
                try:
                    out[r.SYMBOL.strip()] = float(str(r.DELIV_PER).strip())
                except ValueError:
                    pass
            return out, f"{d:%Y-%m-%d}"
        except Exception:
            continue
    raise RuntimeError("delivery bhavcopy not found")


def option_chain(nse: NSE, symbol: str) -> dict:
    """Tries NSE's v3 option-chain endpoint (2025+) then the legacy one."""
    try:
        info = nse.get("/api/option-chain-contract-info", {"symbol": symbol})
        expiry = info["expiryDates"][0]
        data = nse.get("/api/option-chain-v3", {"type": "Indices", "symbol": symbol, "expiry": expiry})
        rows = data.get("records", {}).get("data") or data.get("filtered", {}).get("data") or []
        und = data.get("records", {}).get("underlyingValue")
        if rows:
            return {"expiry": expiry, "rows": rows, "underlying": und}
    except Exception:
        pass
    data = nse.get("/api/option-chain-indices", {"symbol": symbol})
    rec = data["records"]
    expiry = rec["expiryDates"][0]
    rows = [r for r in rec["data"] if r.get("expiryDate") == expiry]
    return {"expiry": expiry, "rows": rows, "underlying": rec.get("underlyingValue")}


# ----------------------------------------------------------------------- yahoo
def yahoo_daily(tickers: list[str], period="2y", min_len: int = 31) -> dict[str, pd.DataFrame]:
    import yfinance as yf
    out = {}
    for i in range(0, len(tickers), 100):
        chunk = tickers[i:i + 100]
        data = yf.download(chunk, period=period, interval="1d", group_by="ticker",
                           auto_adjust=False, threads=True, progress=False)
        for t in chunk:
            try:
                df = data[t] if len(chunk) > 1 else data
                df = df[["Open", "High", "Low", "Close", "Volume"]].dropna()
                if len(df) >= min_len:
                    out[t] = df
            except Exception:
                continue
        time.sleep(1)
    return out


def yahoo_intraday(tickers: list[str], interval="15m", period="5d") -> dict[str, pd.DataFrame]:
    import yfinance as yf
    out = {}
    for i in range(0, len(tickers), 100):
        chunk = tickers[i:i + 100]
        data = yf.download(chunk, period=period, interval=interval, group_by="ticker",
                           auto_adjust=False, threads=True, progress=False)
        for t in chunk:
            try:
                df = (data[t] if len(chunk) > 1 else data)[["Open", "High", "Low", "Close", "Volume"]].dropna()
                if not df.empty:
                    df.index = df.index.tz_convert("Asia/Kolkata")
                    out[t] = df
            except Exception:
                continue
    return out


def yahoo_fundamentals(ticker: str) -> dict:
    import yfinance as yf
    i = yf.Ticker(ticker).info or {}
    pct = lambda v: round(v * 100, 2) if isinstance(v, (int, float)) else None
    return {
        "mcap": i.get("marketCap"), "pe": i.get("trailingPE"), "fpe": i.get("forwardPE"),
        "pb": i.get("priceToBook"), "peg": i.get("trailingPegRatio") or i.get("pegRatio"),
        "eps": i.get("trailingEps"), "bvps": i.get("bookValue"),
        "roe": pct(i.get("returnOnEquity")), "roa": pct(i.get("returnOnAssets")),
        "de": i.get("debtToEquity"), "margin": pct(i.get("profitMargins")),
        "op_margin": pct(i.get("operatingMargins")),
        "rev_growth": pct(i.get("revenueGrowth")), "eps_growth": pct(i.get("earningsGrowth")),
        "div_yield": i.get("dividendYield"), "beta": i.get("beta"),
        "current_ratio": i.get("currentRatio"), "fcf": i.get("freeCashflow"),
        "promoter_hold": pct(i.get("heldPercentInsiders")),
        "inst_hold": pct(i.get("heldPercentInstitutions")),
        "fetched": datetime.utcnow().strftime("%Y-%m-%d"),
    }
