"""
Builds every JSON file the website reads (into ./data).

    python scripts/build_data.py            # real data (run by GitHub Actions)
    python scripts/build_data.py --demo     # offline synthetic data, for UI development only

Each section is isolated: if a source fails, the last good copy from .cache/ is reused
and the section is flagged as stale in data/meta.json, so the site never goes blank.
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
import time
import traceback
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).parent))
import analytics as A                       # noqa: E402
from fallback_universe import fallback_rows  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE = ROOT / ".cache"
DATA.mkdir(exist_ok=True)
(DATA / "ohlc").mkdir(exist_ok=True)
CACHE.mkdir(exist_ok=True)

DEMO = "--demo" in sys.argv
NOW_IST = datetime.utcnow() + timedelta(hours=5, minutes=30)
FUND_REFRESH_DAYS = 7
FUND_PER_RUN = int(os.environ.get("FUND_PER_RUN", "150"))

status: dict[str, dict] = {}


# ----------------------------------------------------------------------- helpers
def clean(o):
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating, float)):
        f = float(o)
        return None if math.isnan(f) or math.isinf(f) else f
    if isinstance(o, np.bool_):
        return bool(o)
    return o


def save(name: str, obj):
    txt = json.dumps(clean(obj), separators=(",", ":"))
    (DATA / name).write_text(txt)
    (CACHE / name.replace("/", "__")).write_text(txt)


def load_cache(name: str):
    p = CACHE / name.replace("/", "__")
    return json.loads(p.read_text()) if p.exists() else None


def section(name: str, fn, out_file: str | None = None):
    t = time.time()
    try:
        res = fn()
        if out_file:
            save(out_file, res)
        status[name] = {"ok": True, "secs": round(time.time() - t, 1)}
        return res
    except Exception as e:
        traceback.print_exc()
        status[name] = {"ok": False, "error": str(e)[:200], "secs": round(time.time() - t, 1)}
        if out_file:
            old = load_cache(out_file)
            if old is not None:
                (DATA / out_file).write_text(json.dumps(old, separators=(",", ":")))
                status[name]["stale"] = True
                return old
        return None


def remember(key: str, value):
    """Store a good value in .cache so a later blocked run can reuse it."""
    if value:
        (CACHE / f"keep__{key}.json").write_text(json.dumps(clean(value)))
    return value


def recall(key: str):
    p = CACHE / f"keep__{key}.json"
    return json.loads(p.read_text()) if p.exists() else None


def fnum(x):
    try:
        if isinstance(x, str):
            x = x.replace(",", "").strip()
        v = float(x)
        return None if math.isnan(v) else v
    except (TypeError, ValueError):
        return None


def safe_file(sym: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "_", sym)


def market_live() -> bool:
    t = NOW_IST.time()
    return NOW_IST.weekday() < 5 and (9, 15) <= (t.hour, t.minute) <= (15, 30)


# ----------------------------------------------------------------------- demo data
def demo_frames(rows):
    rng = np.random.default_rng(7)
    idx = pd.bdate_range(end=NOW_IST.date(), periods=400)
    out = {}
    for r in rows:
        p0 = rng.uniform(80, 4000)
        drift = rng.normal(0.0004, 0.0006)
        ret = rng.normal(drift, 0.017, len(idx))
        close = p0 * np.exp(np.cumsum(ret))
        open_ = close * np.exp(rng.normal(0, 0.006, len(idx)))
        high = np.maximum(open_, close) * np.exp(np.abs(rng.normal(0, 0.009, len(idx))))
        low = np.minimum(open_, close) * np.exp(-np.abs(rng.normal(0, 0.009, len(idx))))
        vol = rng.lognormal(13, 0.5, len(idx))
        out[r["symbol"] + ".NS"] = pd.DataFrame(
            {"Open": open_, "High": high, "Low": low, "Close": close, "Volume": vol}, index=idx)
    return out


# ----------------------------------------------------------------------- main
def main():
    nse = None
    if not DEMO:
        from sources import NSE
        nse = NSE()
    import sources as S

    # ---------- universe
    def get_universe():
        if DEMO:
            raise RuntimeError("demo")
        return S.nifty500_list(nse).to_dict("records")
    uni = remember("universe", section("universe", get_universe)) or (None if DEMO else recall("universe"))
    if not uni:
        uni = fallback_rows()
    elif not status["universe"]["ok"]:
        status["universe"]["stale"] = True
    uni = [u for u in uni if isinstance(u.get("symbol"), str)]
    sector_of = {u["symbol"]: u["sector"] for u in uni}
    name_of = {u["symbol"]: u["name"] for u in uni}

    if DEMO:
        lots = {u["symbol"]: 500 for u in uni[:80]}
    else:
        lots = remember("lots", section("fno_lots", lambda: S.fno_lots(nse))) or recall("lots") or {}
    bans = section("ban_list", lambda: [] if DEMO else S.ban_list(nse))
    if bans is None:
        bans = recall("bans") or []
    else:
        remember("bans", bans or ["__none__"])
    bans = [b for b in bans if b != "__none__"]

    # ---------- live NSE snapshot (indices + Nifty 500 quotes)
    live = None
    if not DEMO:
        idx = section("nse_indices", lambda: nse.get("/api/allIndices"))
        # NSE wants %20, not '+', in the index name
        n500 = section("nse_n500", lambda: nse.get("/api/equity-stockIndices?index=NIFTY%20500"))
        if idx or n500:
            live = (idx or {}, n500 or {})
    live_quotes = {}
    if live:
        for d in live[1].get("data", []):
            if d.get("symbol") and d.get("priority", 0) == 0:
                live_quotes[d["symbol"]] = d

    # ---------- OHLC
    tickers = [u["symbol"] + ".NS" for u in uni]
    def daily():
        fr = demo_frames(uni) if DEMO else S.yahoo_daily(tickers, period="3y")
        if not fr:
            raise RuntimeError("no daily OHLC downloaded")
        return fr
    frames = section("ohlc_daily", daily) or {}
    fno_syms = [s for s in lots if s + ".NS" in frames]
    intraday = {}
    if not DEMO and fno_syms:
        intraday = section("ohlc_15m", lambda: S.yahoo_intraday([s + ".NS" for s in fno_syms])) or {}

    # ---------- delivery %
    deliv = {}
    if not DEMO:
        r = section("delivery", lambda: S.delivery_data(nse))
        if r:
            deliv = r[0]

    # ---------- fundamentals (slow; refreshed gradually and cached)
    fund = load_cache("fundamentals.json") or {}
    if DEMO:
        rng = np.random.default_rng(3)
        for u in uni:
            fund[u["symbol"]] = {"pe": float(rng.uniform(8, 80)), "pb": float(rng.uniform(1, 12)),
                                 "roe": float(rng.uniform(-5, 35)), "de": float(rng.uniform(0, 150)),
                                 "margin": float(rng.uniform(-3, 30)), "rev_growth": float(rng.uniform(-10, 40)),
                                 "eps_growth": float(rng.uniform(-20, 50)), "current_ratio": float(rng.uniform(0.6, 3)),
                                 "fcf": float(rng.uniform(-1e9, 5e10)), "eps": float(rng.uniform(5, 150)),
                                 "bvps": float(rng.uniform(40, 900)), "mcap": float(rng.uniform(5e10, 2e13)),
                                 "div_yield": float(rng.uniform(0, 4)), "peg": float(rng.uniform(0.4, 4))}
    else:
        def refresh_fund():
            todo = []
            for u in uni:
                f = fund.get(u["symbol"])
                age = 999 if not f else (datetime.utcnow() - datetime.strptime(f.get("fetched", "2000-01-01"), "%Y-%m-%d")).days
                if age >= FUND_REFRESH_DAYS:
                    todo.append(u["symbol"])
            n, streak = 0, 0
            for s in todo[:FUND_PER_RUN]:
                if streak >= 8:          # Yahoo is rate-limiting or unreachable: try next run
                    break
                try:
                    fund[s] = S.yahoo_fundamentals(s + ".NS")
                    n += 1; streak = 0
                except Exception:
                    streak += 1
                time.sleep(0.4)
            return {"refreshed": n, "pending": max(0, len(todo) - n)}
        r = section("fundamentals", refresh_fund)
        if r:
            status["fundamentals"].update(r)
    save("fundamentals.json", fund)

    # sector median PE for relative valuation
    sec_pe = {}
    for sec in set(sector_of.values()):
        pes = [fund[s]["pe"] for s in sector_of if sector_of[s] == sec and s in fund
               and fund[s].get("pe") and 0 < fund[s]["pe"] < 300]
        if pes:
            sec_pe[sec] = float(np.median(pes))

    # ---------- per-stock analytics
    live_now = market_live()
    rows = []
    for u in uni:
        sym = u["symbol"]
        df = frames.get(sym + ".NS")
        if df is None or len(df) < 60:
            continue
        try:
            last_date = df.index[-1].date()
            base_idx = -2 if (live_now and last_date == NOW_IST.date()) else -1
            ltp = float(df.Close.iloc[-1])
            prev = float(df.Close.iloc[-2])
            q = live_quotes.get(sym)
            if q and fnum(q.get("lastPrice")):
                ltp = fnum(q["lastPrice"])
                prev = fnum(q.get("previousClose")) or prev
            row = {"s": sym, "n": name_of.get(sym, sym), "sec": sector_of.get(sym, "Others"),
                   "ltp": A._r(ltp), "chg": A._r((ltp / prev - 1) * 100), "prev": A._r(prev),
                   "date": str(last_date), "fno": sym in lots, "lot": lots.get(sym),
                   "ban": sym in bans, "deliv": deliv.get(sym), "file": safe_file(sym)}
            if q:
                row["ffmc"] = fnum(q.get("ffmc"))
            row.update(A.technicals(df))
            row["patterns"] = A.candle_patterns(df)
            row["plan"] = A.intraday_plan(df, base_idx)
            sm = A.smc(df)
            row["smc"] = sm
            it = intraday.get(sym + ".NS")
            if it is not None and len(it) > 20:
                row["orb"] = A.orb(it)
                ism = A.smc(it, n=2, lookback=120)
                row["ismc"] = {k: ism.get(k) for k in ("trend", "last_event", "last_event_dir", "sweep", "smc_score",
                                                      "in_bull_ob", "in_bear_ob", "zone")} if ism else None
            f = fund.get(sym) or {}
            fsub = {k: f.get(k) for k in ("mcap", "pe", "pb", "roe", "de", "margin", "rev_growth",
                                         "eps_growth", "div_yield", "peg", "promoter_hold", "beta")}
            row["f"] = fsub
            row["quality"] = A.quality_score(f)
            row.update(A.valuation(f, ltp, sec_pe.get(row["sec"])))
            rows.append(row)

            bars = df.iloc[-160:]
            (DATA / "ohlc" / f"{row['file']}.json").write_text(json.dumps(clean({
                "s": sym, "bars": [[str(i.date()), A._r(r.Open), A._r(r.High), A._r(r.Low), A._r(r.Close), int(r.Volume)]
                                   for i, r in bars.iterrows()],
                "smc": sm, "plan": row["plan"]}), separators=(",", ":")))
        except Exception:
            traceback.print_exc()
    status["analytics"] = {"ok": bool(rows), "stocks": len(rows)}
    if rows:
        save("stocks.json", {"updated": NOW_IST.isoformat(timespec="minutes"), "rows": rows})
        # Free subset for the heatmap, search box and stock headers (no signals or levels)
        keep = ("s", "n", "sec", "ltp", "chg", "prev", "fno", "ffmc", "rel_vol", "deliv", "from_high52", "high52", "low52", "date")
        save("stocks_free.json", {"updated": NOW_IST.isoformat(timespec="minutes"),
                                  "rows": [dict({k: r.get(k) for k in keep}, mcap=(r.get("f") or {}).get("mcap")) for r in rows]})
    elif load_cache("stocks.json"):
        (DATA / "stocks.json").write_text(json.dumps(load_cache("stocks.json")))
        if load_cache("stocks_free.json"):
            (DATA / "stocks_free.json").write_text(json.dumps(load_cache("stocks_free.json")))
        status["analytics"]["stale"] = True

    # ---------- market overview
    def market():
        out = {"indices": [], "global": [], "commod": [], "sectors": []}
        if live:
            keep = {"NIFTY 50", "NIFTY BANK", "NIFTY FINANCIAL SERVICES", "NIFTY MIDCAP SELECT", "NIFTY NEXT 50",
                    "NIFTY MIDCAP 100", "NIFTY SMALLCAP 100", "INDIA VIX", "NIFTY IT", "NIFTY AUTO", "NIFTY PHARMA",
                    "NIFTY FMCG", "NIFTY METAL", "NIFTY REALTY", "NIFTY ENERGY", "NIFTY PSU BANK", "NIFTY MEDIA",
                    "NIFTY PRIVATE BANK", "NIFTY INFRASTRUCTURE", "NIFTY 500", "NIFTY CPSE", "NIFTY OIL & GAS"}
            for d in live[0].get("data", []):
                if d.get("index") in keep:
                    out["indices"].append({"name": d["index"], "last": fnum(d.get("last")),
                                           "chg": fnum(d.get("percentChange")), "adv": fnum(d.get("advances")),
                                           "dec": fnum(d.get("declines")), "pe": fnum(d.get("pe")),
                                           "yh": fnum(d.get("yearHigh")), "yl": fnum(d.get("yearLow"))})
            adv = live[1].get("advance") or {}
            n5 = next((i for i in out["indices"] if i["name"] == "NIFTY 500"), None)
            if adv.get("advances"):
                out["breadth"] = {"adv": fnum(adv.get("advances")), "dec": fnum(adv.get("declines")),
                                  "unch": fnum(adv.get("unchanged")), "src": "NSE Nifty 500 live"}
            elif n5 and n5.get("adv") is not None:
                out["breadth"] = {"adv": n5["adv"], "dec": n5["dec"], "unch": max(0, 500 - n5["adv"] - n5["dec"]),
                                  "src": "NSE allIndices (Nifty 500)"}
        yq = {"^NSEI": "NIFTY 50", "^NSEBANK": "NIFTY BANK", "^BSESN": "SENSEX", "^INDIAVIX": "INDIA VIX",
              "^CNXIT": "NIFTY IT", "^GSPC": "S&P 500", "^DJI": "Dow Jones", "^IXIC": "Nasdaq",
              "^FTSE": "FTSE 100", "^GDAXI": "DAX", "^N225": "Nikkei 225", "^HSI": "Hang Seng",
              "000001.SS": "Shanghai", "^STI": "Straits Times", "^KS11": "KOSPI",
              "GC=F": "Gold ($/oz)", "SI=F": "Silver ($/oz)", "CL=F": "Crude WTI ($)", "BZ=F": "Brent ($)",
              "NG=F": "Natural Gas", "HG=F": "Copper", "BTC-USD": "Bitcoin ($)", "ETH-USD": "Ethereum ($)",
              "USDINR=X": "USD/INR", "DX-Y.NYB": "Dollar Index", "^TNX": "US 10Y yield"}
        if DEMO:
            rng = np.random.default_rng(1)
            yd = {k: pd.DataFrame({"Close": [100.0, 100 * (1 + rng.normal(0, 0.01))]}) for k in yq}
        else:
            yd = S.yahoo_daily(list(yq), period="5d", min_len=2)
        gl, cm = [], []
        for k, nm in yq.items():
            d = yd.get(k)
            if d is None or len(d) < 2:
                continue
            item = {"name": nm, "last": A._r(d.Close.iloc[-1]), "chg": A._r((d.Close.iloc[-1] / d.Close.iloc[-2] - 1) * 100)}
            if k in ("GC=F", "SI=F", "CL=F", "BZ=F", "NG=F", "HG=F", "BTC-USD", "ETH-USD", "USDINR=X", "DX-Y.NYB", "^TNX"):
                cm.append(item)
            elif k in ("^NSEI", "^NSEBANK", "^BSESN", "^INDIAVIX", "^CNXIT"):
                if not out["indices"] or nm == "SENSEX":
                    out["indices"].append(item)
            else:
                gl.append(item)
        out["global"], out["commod"] = gl, cm
        usd = next((c["last"] for c in cm if c["name"] == "USD/INR"), None)
        gold = next((c["last"] for c in cm if c["name"] == "Gold ($/oz)"), None)
        silver = next((c["last"] for c in cm if c["name"] == "Silver ($/oz)"), None)
        if usd and gold:
            out["inr_metals"] = {"gold_10g": A._r(gold * usd / 31.1035 * 10, 0),
                                 "silver_kg": A._r(silver * usd / 31.1035 * 1000, 0) if silver else None,
                                 "note": "International parity (ex import duty & GST)"}
        if "breadth" not in out and rows:
            out["breadth"] = {"adv": sum(r["chg"] > 0 for r in rows), "dec": sum(r["chg"] < 0 for r in rows),
                              "unch": sum(r["chg"] == 0 for r in rows), "src": "computed from universe"}
        sec = {}
        for r in rows:
            w = r.get("ffmc") or (r["f"].get("mcap") or 1e10)
            s = sec.setdefault(r["sec"], {"w": 0, "wc": 0, "n": 0, "adv": 0})
            s["w"] += w; s["wc"] += w * (r["chg"] or 0); s["n"] += 1; s["adv"] += r["chg"] > 0
        out["sectors"] = sorted([{"name": k, "chg": A._r(v["wc"] / v["w"]), "n": v["n"], "adv": v["adv"]}
                                 for k, v in sec.items()], key=lambda x: -x["chg"])
        srt = sorted(rows, key=lambda r: r["chg"] or 0)
        pick = lambda r: {"s": r["s"], "ltp": r["ltp"], "chg": r["chg"], "rel_vol": r.get("rel_vol")}
        out["gainers"] = [pick(r) for r in srt[::-1][:15]]
        out["losers"] = [pick(r) for r in srt[:15]]
        out["volume_shockers"] = [pick(r) for r in sorted(rows, key=lambda r: -(r.get("rel_vol") or 0))[:15]]
        out["near_52wh"] = [pick(r) for r in rows if (r.get("from_high52") or -99) > -2][:20]
        out["live"] = live_now
        if not out["indices"] and not rows:
            raise RuntimeError("no market data this run")
        return out
    section("market", market, "market.json")

    # ---------- F&O: option chains + OI build-up
    def fno():
        out = {"chains": {}, "buildup": [], "ban": bans, "lots": lots}
        if DEMO:
            return out
        for sym in ("NIFTY", "BANKNIFTY", "FINNIFTY"):
            try:
                oc = S.option_chain(nse, sym)
                out["chains"][sym] = remember(f"chain_{sym}", summarise_chain(oc))
            except Exception as e:
                old = recall(f"chain_{sym}")
                out["chains"][sym] = dict(old, stale=True) if old else {"error": str(e)[:120]}
        try:
            bc, d = S.fo_bhavcopy(nse)
            fut = bc[bc.FinInstrmTp == "STF"].copy()
            fut["XpryDt"] = pd.to_datetime(fut.XpryDt)
            agg = fut.groupby("TckrSymb").agg(oi=("OpnIntrst", "sum"), doi=("ChngInOpnIntrst", "sum"))
            near = fut.sort_values("XpryDt").groupby("TckrSymb").first()
            for sym, r in near.iterrows():
                p, pp = fnum(r.ClsPric), fnum(r.PrvsClsgPric)
                oi, doi = agg.loc[sym, "oi"], agg.loc[sym, "doi"]
                if not p or not pp or not oi:
                    continue
                pc = (p / pp - 1) * 100
                oic = doi / max(oi - doi, 1) * 100
                kind = ("Long Build-up" if pc > 0 and oic > 0 else "Short Build-up" if pc < 0 and oic > 0
                        else "Short Covering" if pc > 0 else "Long Unwinding")
                out["buildup"].append({"s": sym, "fut": A._r(p), "chg": A._r(pc), "oi": int(oi),
                                       "oi_chg": A._r(oic), "type": kind})
            out["buildup_date"] = d
            remember("buildup", {"rows": out["buildup"], "date": d})
        except Exception as e:
            old = recall("buildup")
            if old:
                out["buildup"], out["buildup_date"], out["buildup_stale"] = old["rows"], old["date"], True
            else:
                out["buildup_error"] = str(e)[:120]
        return out
    section("fno", fno, "fno.json")

    # ---------- FII / DII (NSE publishes daily; we keep our own history)
    def fiidii():
        hist = load_cache("fiidii_hist.json") or []
        if not DEMO:
            data = nse.get("/api/fiidiiTradeReact")
            day = {}
            for d in data:
                cat = "fii" if "FII" in d.get("category", "") else "dii"
                day["date"] = d.get("date")
                day[cat] = {"buy": fnum(d.get("buyValue")), "sell": fnum(d.get("sellValue")), "net": fnum(d.get("netValue"))}
            if day.get("date") and not any(h["date"] == day["date"] for h in hist):
                hist.append(day)
        hist = hist[-250:]
        (CACHE / "fiidii_hist.json").write_text(json.dumps(hist))
        return {"history": hist}
    section("fiidii", fiidii, "fiidii.json")

    # ---------- calendars, IPOs, insider trades
    def calendars():
        if DEMO:
            return {}
        out, errs = {}, {}
        calls = {"events": ("/api/event-calendar", None), "ipo_current": ("/api/ipo-current-issue", None),
                 "ipo_upcoming": ("/api/all-upcoming-issues", {"category": "ipo"})}
        for key, (path, params) in calls.items():
            try:
                v = nse.get(path, params)
                if key == "events":
                    v = [{"s": e.get("symbol"), "co": e.get("company"), "purpose": e.get("purpose"),
                          "desc": (e.get("bm_desc") or "")[:200], "date": e.get("date")} for e in v][:400]
                out[key] = remember(f"cal_{key}", v) if v else v
            except Exception as e:
                errs[key] = str(e)[:120]
                old = recall(f"cal_{key}")
                if old is not None:
                    out[key] = old
                    out.setdefault("stale", []).append(key)
        if not any(k in out for k in calls):
            raise RuntimeError("; ".join(f"{k}: {v}" for k, v in errs.items()))
        if errs:
            out["errors"] = errs
        return out
    section("calendars", calendars, "calendar.json")

    def insider():
        if DEMO:
            return {"rows": []}
        to = NOW_IST
        fr = to - timedelta(days=30)
        page = "/companies-listing/corporate-filings-insider-trading"
        nse.visit(page)
        tries = [{"index": "equities", "from_date": f"{fr:%d-%m-%Y}", "to_date": f"{to:%d-%m-%Y}"},
                 {"index": "equities"}]
        raw, seen = [], []
        for params in tries:
            try:
                d = nse.get("/api/corporates-pit", params, referer=page)
            except Exception as e:
                seen.append(str(e)[:60]); continue
            raw = d if isinstance(d, list) else (d.get("data") or [])
            seen.append(f"{len(raw)} rows")
            if raw:
                break
        if raw:
            rows_ = [{"s": r.get("symbol"), "who": r.get("acqName"), "cat": r.get("personCategory"),
                      "type": r.get("tdpTransactionType") or r.get("acqMode"), "mode": r.get("acqMode"),
                      "qty": fnum(r.get("secAcq")), "val": fnum(r.get("secVal")),
                      "date": r.get("acqfromDt") or r.get("date"), "intim": r.get("intimDt")} for r in raw[:800]]
            return {"source": "pit", "rows": rows_}
        # Backup: insider / takeover disclosures among the last 7 days of corporate filings
        apage = "/companies-listing/corporate-filings-announcements"
        nse.visit(apage)
        f7 = to - timedelta(days=7)
        ann = nse.get("/api/corporate-announcements",
                      {"index": "equities", "from_date": f"{f7:%d-%m-%Y}", "to_date": f"{to:%d-%m-%Y}"}, referer=apage)
        ann = ann if isinstance(ann, list) else ann.get("data", [])
        def kind(a):
            txt = f"{a.get('desc')} {a.get('attchmntText')}"
            if re.search(r"trading window", txt, re.I):
                return None
            if re.search(r"open offer", txt, re.I):
                return "Open offer"
            if re.search(r"pledge", txt, re.I):
                return "Pledge"
            if re.search(r"prohibition of insider|insider trading|\bPIT\b|reg(ulation)?\.? ?7 ?\(2\)|form [bcd]\b", txt, re.I):
                return "Insider trade (PIT)"
            if re.search(r"takeover|substantial acquisition|\bSAST\b|reg(ulation)?\.? ?(29|31|10) ?\(", txt, re.I):
                return "Stake change (SAST)"
            return None
        hits = [(a, kind(a)) for a in ann]
        hits = [(a, k) for a, k in hits if k]
        status["insider_debug"] = {"ok": True, "detail": f"PIT: {', '.join(seen)}; announcements 7d: {len(ann)}, matched {len(hits)}"}
        if not hits:
            raise RuntimeError(f"PIT feed empty ({', '.join(seen)}); no insider filings among {len(ann)} announcements")
        clean_txt = lambda s: re.sub(r"^.*?has (informed|submitted to) the Exchange (regarding|about|a copy of)\s*'?", "", s or "", flags=re.I).strip(" '")
        return {"source": "announcements", "rows": [{"s": a.get("symbol"), "who": a.get("sm_name"), "kind": k,
                 "text": clean_txt(a.get("attchmntText"))[:220], "date": a.get("an_dt"), "url": a.get("attchmntFile")}
                for a, k in hits[:400]]}
    section("insider", insider, "insider.json")

    # ---------- news (RSS headlines + NSE corporate announcements)
    def news():
        import news as NW
        if DEMO:
            items = [{"cat": "Markets", "src": "Demo", "title": f"{u['name']} shares rise after quarterly results",
                      "url": "https://example.com", "t": NOW_IST.isoformat(timespec="minutes"), "tone": 1} for u in uni[:12]]
            health = {"demo": len(items)}
        else:
            items, health = NW.fetch_feeds(nse.s)
        NW.tag_symbols(items, uni)
        ann = []
        if not DEMO:
            try:
                ann = NW.announcements(nse)
            except Exception as e:
                health["NSE announcements"] = f"error: {str(e)[:60]}"
        if not items and not ann:
            raise RuntimeError("no news fetched")
        status.setdefault("news_feeds", {"ok": True, "detail": health})
        return {"items": items[:400], "announcements": ann, "feeds": health}
    section("news", news, "news.json")

    # ---------- commodities (international futures as MCX proxies) + crypto
    COMMOD = {"GC=F": ("Gold", "₹/10 g", lambda p, fx: p * fx / 31.1035 * 10),
              "SI=F": ("Silver", "₹/kg", lambda p, fx: p * fx / 31.1035 * 1000),
              "CL=F": ("Crude oil (WTI)", "₹/bbl", lambda p, fx: p * fx),
              "BZ=F": ("Brent crude", "₹/bbl", lambda p, fx: p * fx),
              "NG=F": ("Natural gas", "₹/mmBtu", lambda p, fx: p * fx),
              "HG=F": ("Copper", "₹/kg", lambda p, fx: p * fx * 2.20462),
              "ALI=F": ("Aluminium", "₹/kg", lambda p, fx: p * fx / 1000),
              "PL=F": ("Platinum", "₹/10 g", lambda p, fx: p * fx / 31.1035 * 10),
              "BTC-USD": ("Bitcoin", "₹", lambda p, fx: p * fx),
              "ETH-USD": ("Ethereum", "₹", lambda p, fx: p * fx),
              "USDINR=X": ("USD/INR", "₹", lambda p, fx: p)}
    def commodities():
        if DEMO:
            cf = demo_frames([{"symbol": k} for k in COMMOD])
            cf = {k.replace(".NS", ""): v for k, v in cf.items()}
            ci = {}
        else:
            cf = S.yahoo_daily(list(COMMOD), period="2y")
            ci = S.yahoo_intraday(list(COMMOD), interval="15m", period="5d")
        if not cf:
            raise RuntimeError("no commodity data")
        fx = float(cf["USDINR=X"].Close.iloc[-1]) if "USDINR=X" in cf else None
        out = []
        for tk, (name, unit, conv) in COMMOD.items():
            df = cf.get(tk)
            if df is None or len(df) < 60:
                continue
            ltp, prev = float(df.Close.iloc[-1]), float(df.Close.iloc[-2])
            row = {"s": tk, "n": name, "unit": unit, "ltp": A._r(ltp), "chg": A._r((ltp / prev - 1) * 100),
                   "inr": A._r(conv(ltp, fx), 0) if fx else None, "file": "C_" + safe_file(tk),
                   "date": str(df.index[-1].date())}
            row.update(A.technicals(df))
            row["patterns"] = A.candle_patterns(df)
            row["plan"] = A.intraday_plan(df, -1)
            row["smc"] = A.smc(df)
            it = ci.get(tk)
            if it is not None and len(it) > 30:
                ism = A.smc(it, n=2, lookback=160)
                row["ismc"] = {k: ism.get(k) for k in ("trend", "last_event", "last_event_dir", "sweep",
                                                      "smc_score", "in_bull_ob", "in_bear_ob", "zone")} if ism else None
            out.append(row)
            bars = df.iloc[-160:]
            (DATA / "ohlc" / f"{row['file']}.json").write_text(json.dumps(clean({
                "s": tk, "bars": [[str(i.date()), A._r(r.Open, 4), A._r(r.High, 4), A._r(r.Low, 4), A._r(r.Close, 4), int(r.Volume or 0)]
                                  for i, r in bars.iterrows()], "smc": row["smc"], "plan": row["plan"]}), separators=(",", ":")))
        return {"rows": out, "usdinr": A._r(fx, 3) if fx else None}
    section("commodities", commodities, "commodities.json")

    # ---------- backtests (heavy: once every ~20 hours)
    def backtests():
        import backtest as BT
        prev = load_cache("backtest.json")
        if prev and not DEMO:
            age = (NOW_IST - datetime.fromisoformat(prev["updated"])).total_seconds() / 3600
            if age < 20:
                status["backtest_skip"] = {"ok": True, "detail": f"reused, {age:.1f} h old"}
                return prev
        res = BT.run(frames)
        res["updated"] = NOW_IST.isoformat(timespec="minutes")
        return res
    section("backtest", backtests, "backtest.json")

    save("meta.json", {"updated": NOW_IST.isoformat(timespec="minutes"), "demo": DEMO,
                       "market_live": live_now, "status": status})
    print(json.dumps(status, indent=1))


def summarise_chain(oc: dict) -> dict:
    rows = oc["rows"]
    und = fnum(oc.get("underlying"))
    strikes = []
    for r in rows:
        k = fnum(r.get("strikePrice"))
        ce, pe = r.get("CE") or {}, r.get("PE") or {}
        strikes.append({"k": k, "ce_oi": fnum(ce.get("openInterest")) or 0, "pe_oi": fnum(pe.get("openInterest")) or 0,
                        "ce_doi": fnum(ce.get("changeinOpenInterest")) or 0, "pe_doi": fnum(pe.get("changeinOpenInterest")) or 0,
                        "ce_ltp": fnum(ce.get("lastPrice")), "pe_ltp": fnum(pe.get("lastPrice")),
                        "ce_iv": fnum(ce.get("impliedVolatility")), "pe_iv": fnum(pe.get("impliedVolatility"))})
    strikes = sorted([s for s in strikes if s["k"]], key=lambda s: s["k"])
    tce, tpe = sum(s["ce_oi"] for s in strikes), sum(s["pe_oi"] for s in strikes)
    pain = None
    best = None
    for s in strikes:
        K = s["k"]
        loss = sum(x["ce_oi"] * max(0, K - x["k"]) + x["pe_oi"] * max(0, x["k"] - K) for x in strikes)
        if best is None or loss < best:
            best, pain = loss, K
    atm = min(strikes, key=lambda s: abs(s["k"] - und)) if und and strikes else None
    near = [s for s in strikes if atm and abs(s["k"] - atm["k"]) <= (und * 0.04)]
    res = max(strikes, key=lambda s: s["ce_oi"]) if strikes else None
    sup = max(strikes, key=lambda s: s["pe_oi"]) if strikes else None
    straddle = (atm["ce_ltp"] or 0) + (atm["pe_ltp"] or 0) if atm else None
    return {"expiry": oc.get("expiry"), "underlying": und, "pcr": A._r(tpe / tce if tce else None),
            "max_pain": pain, "resistance": res["k"] if res else None, "support": sup["k"] if sup else None,
            "atm": atm["k"] if atm else None, "straddle": A._r(straddle),
            "exp_move_pct": A._r(straddle / und * 100) if straddle and und else None,
            "atm_iv": A._r(((atm["ce_iv"] or 0) + (atm["pe_iv"] or 0)) / 2) if atm else None,
            "strikes": near}


if __name__ == "__main__":
    main()
