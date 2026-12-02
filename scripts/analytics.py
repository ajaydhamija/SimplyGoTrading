"""
Pure analytics on OHLCV DataFrames (columns: Open, High, Low, Close, Volume; DatetimeIndex).
No network access here, so everything in this file can be unit-tested offline.

Covers:
  * classic technicals  - EMA/SMA, RSI, MACD, ATR, Supertrend, Bollinger, relative volume
  * levels              - Floor pivots, CPR (central pivot range), Camarilla, PDH/PDL
  * candlestick / OHLC  - doji, hammer, engulfing, inside bar, NR7, stars, marubozu ...
  * Smart Money Concepts - swings, BOS / CHoCH, order blocks, fair value gaps,
                          equal highs/lows (resting liquidity), premium/discount, OTE
  * Stop-loss hunting   - liquidity sweeps: wick through a swing / PDH / PDL then close back inside
  * fundamentals        - quality score and valuation verdict
"""
from __future__ import annotations

import math
import numpy as np
import pandas as pd


def _r(x, n=2):
    try:
        if x is None or (isinstance(x, float) and (math.isnan(x) or math.isinf(x))):
            return None
        return round(float(x), n)
    except (TypeError, ValueError):
        return None


# --------------------------------------------------------------------------- indicators
def ema(s: pd.Series, n: int) -> pd.Series:
    return s.ewm(span=n, adjust=False).mean()


def rsi(close: pd.Series, n: int = 14) -> pd.Series:
    d = close.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    rs = up / dn.replace(0, np.nan)
    return (100 - 100 / (1 + rs)).fillna(100)


def atr(df: pd.DataFrame, n: int = 14) -> pd.Series:
    pc = df.Close.shift()
    tr = pd.concat([df.High - df.Low, (df.High - pc).abs(), (df.Low - pc).abs()], axis=1).max(axis=1)
    return tr.ewm(alpha=1 / n, adjust=False).mean()


def supertrend(df: pd.DataFrame, n: int = 10, mult: float = 3.0):
    a = atr(df, n)
    hl2 = (df.High + df.Low) / 2
    ub, lb = (hl2 + mult * a).values, (hl2 - mult * a).values
    c = df.Close.values
    fub, flb = ub.copy(), lb.copy()
    direction = np.ones(len(df), dtype=int)
    for i in range(1, len(df)):
        fub[i] = ub[i] if (ub[i] < fub[i - 1] or c[i - 1] > fub[i - 1]) else fub[i - 1]
        flb[i] = lb[i] if (lb[i] > flb[i - 1] or c[i - 1] < flb[i - 1]) else flb[i - 1]
        if c[i] > fub[i - 1]:
            direction[i] = 1
        elif c[i] < flb[i - 1]:
            direction[i] = -1
        else:
            direction[i] = direction[i - 1]
    line = np.where(direction == 1, flb, fub)
    return pd.Series(line, index=df.index), pd.Series(direction, index=df.index)


def technicals(df: pd.DataFrame) -> dict:
    c = df.Close
    out = {}
    last = c.iloc[-1]
    for n in (20, 50, 200):
        if len(c) >= n:
            e = ema(c, n).iloc[-1]
            out[f"ema{n}"] = _r(e)
            out[f"above_ema{n}"] = bool(last > e)
    for n in (20, 50, 200):
        if len(c) >= n:
            out[f"sma{n}"] = _r(c.rolling(n).mean().iloc[-1])
    r = rsi(c)
    out["rsi"] = _r(r.iloc[-1], 1)
    out["rsi_prev"] = _r(r.iloc[-2], 1) if len(r) > 1 else None
    m = ema(c, 12) - ema(c, 26)
    sig = ema(m, 9)
    out["macd"] = _r(m.iloc[-1])
    out["macd_signal"] = _r(sig.iloc[-1])
    out["macd_cross"] = (
        "bull" if m.iloc[-1] > sig.iloc[-1] and m.iloc[-2] <= sig.iloc[-2]
        else "bear" if m.iloc[-1] < sig.iloc[-1] and m.iloc[-2] >= sig.iloc[-2]
        else None
    )
    a = atr(df)
    out["atr"] = _r(a.iloc[-1])
    out["atr_pct"] = _r(a.iloc[-1] / last * 100)
    st_line, st_dir = supertrend(df)
    out["supertrend"] = _r(st_line.iloc[-1])
    out["st_dir"] = int(st_dir.iloc[-1])
    out["st_flip"] = bool(st_dir.iloc[-1] != st_dir.iloc[-2])
    mid = c.rolling(20).mean()
    sd = c.rolling(20).std()
    out["bb_upper"], out["bb_lower"] = _r((mid + 2 * sd).iloc[-1]), _r((mid - 2 * sd).iloc[-1])
    bw = ((4 * sd) / mid).iloc[-120:]
    out["bb_squeeze"] = bool(len(bw.dropna()) > 20 and bw.iloc[-1] <= bw.min() * 1.05)
    v = df.Volume
    avg = v.iloc[-21:-1].mean()
    out["vol"] = int(v.iloc[-1]) if not math.isnan(v.iloc[-1]) else None
    out["rel_vol"] = _r(v.iloc[-1] / avg) if avg and avg > 0 else None
    win = df.iloc[-252:]
    h52, l52 = win.High.max(), win.Low.min()
    out["high52"], out["low52"] = _r(h52), _r(l52)
    out["from_high52"] = _r((last / h52 - 1) * 100)
    out["from_low52"] = _r((last / l52 - 1) * 100)
    for label, n in (("r1w", 5), ("r1m", 21), ("r3m", 63), ("r6m", 126), ("r1y", 250)):
        if len(c) > n:
            out[label] = _r((last / c.iloc[-n - 1] - 1) * 100)
    out["golden_cross"] = bool(len(c) > 201 and ema(c, 50).iloc[-1] > ema(c, 200).iloc[-1]
                               and ema(c, 50).iloc[-2] <= ema(c, 200).iloc[-2])
    out["death_cross"] = bool(len(c) > 201 and ema(c, 50).iloc[-1] < ema(c, 200).iloc[-1]
                              and ema(c, 50).iloc[-2] >= ema(c, 200).iloc[-2])
    return out


# --------------------------------------------------------------------------- levels
def levels(h: float, l: float, c: float) -> dict:
    p = (h + l + c) / 3
    bc = (h + l) / 2
    tc = 2 * p - bc
    rng = h - l
    return {
        "pivot": _r(p), "tc": _r(max(tc, bc)), "bc": _r(min(tc, bc)),
        "cpr_width_pct": _r(abs(tc - bc) / p * 100, 3),
        "r1": _r(2 * p - l), "s1": _r(2 * p - h),
        "r2": _r(p + rng), "s2": _r(p - rng),
        "r3": _r(h + 2 * (p - l)), "s3": _r(l - 2 * (h - p)),
        "cam_h3": _r(c + rng * 1.1 / 4), "cam_l3": _r(c - rng * 1.1 / 4),
        "cam_h4": _r(c + rng * 1.1 / 2), "cam_l4": _r(c - rng * 1.1 / 2),
        "pdh": _r(h), "pdl": _r(l), "pdc": _r(c),
    }


def intraday_plan(df: pd.DataFrame, base_idx: int) -> dict:
    """Levels from session `base_idx` (the last COMPLETED day) applied to the next session."""
    b = df.iloc[base_idx]
    lv = levels(b.High, b.Low, b.Close)
    prev = df.iloc[base_idx - 1] if len(df) > abs(base_idx) else None
    if prev is not None:
        pp = levels(prev.High, prev.Low, prev.Close)
        # CPR relationship (virgin / ascending / descending) between consecutive days
        lv["cpr_trend"] = ("ascending" if lv["bc"] > pp["tc"] else
                           "descending" if lv["tc"] < pp["bc"] else "overlapping")
    sub = df.iloc[: len(df) + base_idx + 1]
    rngs = sub.High - sub.Low
    lv["nr7"] = bool(len(rngs) >= 7 and rngs.iloc[-1] <= rngs.iloc[-7:].min())
    lv["inside_day"] = bool(prev is not None and b.High <= prev.High and b.Low >= prev.Low)
    lv["narrow_cpr"] = bool(lv["cpr_width_pct"] is not None and lv["cpr_width_pct"] < 0.15)
    lv["wide_cpr"] = bool(lv["cpr_width_pct"] is not None and lv["cpr_width_pct"] > 0.6)
    lv["levels_date"] = str(df.index[base_idx].date())
    return lv


# --------------------------------------------------------------------------- candlesticks
def candle_patterns(df: pd.DataFrame) -> list[str]:
    if len(df) < 4:
        return []
    o, h, l, c = (df[k].values for k in ("Open", "High", "Low", "Close"))
    pats = []
    body = abs(c[-1] - o[-1])
    rng = max(h[-1] - l[-1], 1e-9)
    upper = h[-1] - max(c[-1], o[-1])
    lower = min(c[-1], o[-1]) - l[-1]
    trend_down = c[-1] < df.Close.iloc[-10:-1].mean()
    trend_up = not trend_down
    if body / rng < 0.1:
        pats.append("Doji")
    if lower > 2 * body and upper < body * 0.6 and body / rng > 0.1:
        pats.append("Hammer" if trend_down else "Hanging Man")
    if upper > 2 * body and lower < body * 0.6 and body / rng > 0.1:
        pats.append("Shooting Star" if trend_up else "Inverted Hammer")
    if body / rng > 0.9:
        pats.append("Bullish Marubozu" if c[-1] > o[-1] else "Bearish Marubozu")
    pb, cb = c[-2] - o[-2], c[-1] - o[-1]
    if pb < 0 < cb and c[-1] >= o[-2] and o[-1] <= c[-2]:
        pats.append("Bullish Engulfing")
    if pb > 0 > cb and c[-1] <= o[-2] and o[-1] >= c[-2]:
        pats.append("Bearish Engulfing")
    if pb < 0 < cb and o[-1] < c[-2] and c[-1] > (o[-2] + c[-2]) / 2 and c[-1] < o[-2]:
        pats.append("Piercing Line")
    if pb > 0 > cb and o[-1] > c[-2] and c[-1] < (o[-2] + c[-2]) / 2 and c[-1] > o[-2]:
        pats.append("Dark Cloud Cover")
    if h[-1] <= h[-2] and l[-1] >= l[-2]:
        pats.append("Inside Bar")
    if h[-1] > h[-2] and l[-1] < l[-2]:
        pats.append("Outside Bar")
    b3 = c[-3] - o[-3]
    small2 = abs(c[-2] - o[-2]) < abs(b3) * 0.3
    if b3 < 0 and small2 and cb > 0 and c[-1] > (o[-3] + c[-3]) / 2:
        pats.append("Morning Star")
    if b3 > 0 and small2 and cb < 0 and c[-1] < (o[-3] + c[-3]) / 2:
        pats.append("Evening Star")
    if all(c[-i] > o[-i] for i in (1, 2, 3)) and c[-1] > c[-2] > c[-3]:
        pats.append("Three White Soldiers")
    if all(c[-i] < o[-i] for i in (1, 2, 3)) and c[-1] < c[-2] < c[-3]:
        pats.append("Three Black Crows")
    rngs = df.High - df.Low
    if rngs.iloc[-1] <= rngs.iloc[-7:].min():
        pats.append("NR7")
    if o[-1] > h[-2]:
        pats.append("Gap Up")
    if o[-1] < l[-2]:
        pats.append("Gap Down")
    return pats


# --------------------------------------------------------------------------- Smart Money Concepts
def swings(df: pd.DataFrame, n: int = 3):
    """Fractal swing highs/lows: bar is higher/lower than `n` bars on each side."""
    h, l = df.High.values, df.Low.values
    sh, sl = [], []
    for i in range(n, len(df) - n):
        if h[i] == max(h[i - n:i + n + 1]):
            sh.append(i)
        if l[i] == min(l[i - n:i + n + 1]):
            sl.append(i)
    return sh, sl


def smc(df: pd.DataFrame, n: int = 3, lookback: int = 150) -> dict:
    df = df.iloc[-lookback:]
    if len(df) < 4 * n + 5:
        return {}
    o, h, l, c = (df[k].values for k in ("Open", "High", "Low", "Close"))
    idx = df.index
    sh, sl = swings(df, n)
    events = []           # (bar, kind, direction, level)
    trend = 0             # 1 bullish, -1 bearish
    last_sh = last_sl = None
    shp = slp = 0
    obs = []              # order blocks
    for i in range(len(df)):
        # swings become "known" n bars after they form
        while shp < len(sh) and sh[shp] + n <= i:
            last_sh = sh[shp]; shp += 1
        while slp < len(sl) and sl[slp] + n <= i:
            last_sl = sl[slp]; slp += 1
        if last_sh is not None and c[i] > h[last_sh] and (not events or events[-1][3] != h[last_sh]):
            kind = "BOS" if trend == 1 else "CHoCH"
            events.append((i, kind, 1, h[last_sh]))
            trend = 1
            # bullish OB: last down candle between the swing low that started the leg and the break
            start = last_sl if last_sl is not None and last_sl < i else max(0, i - 10)
            for j in range(i - 1, start - 1, -1):
                if c[j] < o[j]:
                    obs.append({"dir": 1, "i": j, "top": h[j], "bot": l[j]})
                    break
            last_sh = None
        elif last_sl is not None and c[i] < l[last_sl] and (not events or events[-1][3] != l[last_sl]):
            kind = "BOS" if trend == -1 else "CHoCH"
            events.append((i, kind, -1, l[last_sl]))
            trend = -1
            start = last_sh if last_sh is not None and last_sh < i else max(0, i - 10)
            for j in range(i - 1, start - 1, -1):
                if c[j] > o[j]:
                    obs.append({"dir": -1, "i": j, "top": h[j], "bot": l[j]})
                    break
            last_sl = None

    price = c[-1]
    # OB mitigation: bullish OB invalid once a close prints below it; bearish once a close above
    live_obs = []
    for ob in obs:
        after = c[ob["i"] + 1:]
        if ob["dir"] == 1 and (after < ob["bot"]).any():
            continue
        if ob["dir"] == -1 and (after > ob["top"]).any():
            continue
        live_obs.append(ob)
    bull_ob = sorted([o_ for o_ in live_obs if o_["dir"] == 1 and o_["bot"] <= price],
                     key=lambda z: price - z["top"])[:1]
    bear_ob = sorted([o_ for o_ in live_obs if o_["dir"] == -1 and o_["top"] >= price],
                     key=lambda z: z["bot"] - price)[:1]

    # Fair value gaps (3-candle imbalance), keep unfilled ones
    fvgs = []
    for i in range(2, len(df)):
        if l[i] > h[i - 2]:
            top, bot = l[i], h[i - 2]
            if not (l[i + 1:] <= bot).any():
                fvgs.append({"dir": 1, "i": i, "top": top, "bot": bot,
                             "filled_pct": _r(max(0, (top - (l[i + 1:].min() if i + 1 < len(df) else top)) / (top - bot) * 100), 0)})
        if h[i] < l[i - 2]:
            top, bot = l[i - 2], h[i]
            if not (h[i + 1:] >= top).any():
                fvgs.append({"dir": -1, "i": i, "top": top, "bot": bot,
                             "filled_pct": _r(max(0, ((h[i + 1:].max() if i + 1 < len(df) else bot) - bot) / (top - bot) * 100), 0)})
    fvgs = fvgs[-6:]

    # Equal highs / lows = resting liquidity pools (stops cluster just beyond them)
    tol = 0.002
    eqh = eql = None
    shv = [h[i] for i in sh][-6:]
    slv = [l[i] for i in sl][-6:]
    for a in range(len(shv)):
        for b in range(a + 1, len(shv)):
            if abs(shv[a] - shv[b]) / shv[b] < tol and max(shv[a], shv[b]) > price:
                eqh = max(shv[a], shv[b])
    for a in range(len(slv)):
        for b in range(a + 1, len(slv)):
            if abs(slv[a] - slv[b]) / slv[b] < tol and min(slv[a], slv[b]) < price:
                eql = min(slv[a], slv[b])

    # Liquidity sweep / stop-loss hunt on the last 3 bars:
    # wick pierces a prior swing level (where retail stops sit) and the bar CLOSES back inside.
    sweep = None
    for k in (1, 2, 3):
        i = len(df) - k
        # only swing levels that were still untouched (= stops still resting there) before bar i
        prior_sh = [h[j] for j in sh if j + n <= i - 1 and h[j + 1:i].max() <= h[j]][-3:]
        prior_sl = [l[j] for j in sl if j + n <= i - 1 and l[j + 1:i].min() >= l[j]][-3:]
        lvl_hi = [x for x in prior_sh if h[i] > x and c[i] < x]
        lvl_lo = [x for x in prior_sl if l[i] < x and c[i] > x]
        lvl_lo = [x for x in lvl_lo if c[-1] > x]   # sweep still valid only while price holds back inside
        lvl_hi = [x for x in lvl_hi if c[-1] < x]
        if lvl_lo:
            sweep = {"dir": 1, "level": _r(max(lvl_lo)), "bars_ago": k - 1,
                     "label": "Sell-side liquidity swept (bullish SL hunt)"}
            break
        if lvl_hi:
            sweep = {"dir": -1, "level": _r(min(lvl_hi)), "bars_ago": k - 1,
                     "label": "Buy-side liquidity swept (bearish SL hunt)"}
            break

    # Premium / discount within the current dealing range
    rng_hi = h[sh[-1]] if sh else h.max()
    rng_lo = l[sl[-1]] if sl else l.min()
    if rng_hi <= rng_lo:
        rng_hi, rng_lo = h[-60:].max(), l[-60:].min()
    pos = (price - rng_lo) / (rng_hi - rng_lo) * 100 if rng_hi > rng_lo else 50
    zone = "premium" if pos > 50 else "discount"
    if trend == 1:
        ote = (rng_hi - 0.79 * (rng_hi - rng_lo), rng_hi - 0.62 * (rng_hi - rng_lo))
    else:
        ote = (rng_lo + 0.62 * (rng_hi - rng_lo), rng_lo + 0.79 * (rng_hi - rng_lo))
    in_ote = ote[0] <= price <= ote[1]

    last_ev = events[-1] if events else None
    in_bull_ob = bool(bull_ob and bull_ob[0]["bot"] <= l[-1] <= bull_ob[0]["top"])
    in_bear_ob = bool(bear_ob and bear_ob[0]["bot"] <= h[-1] <= bear_ob[0]["top"])

    # Composite bias score (-100..100)
    score = 0
    score += 30 * trend
    if last_ev and len(df) - 1 - last_ev[0] <= 5:
        score += (25 if last_ev[1] == "CHoCH" else 15) * last_ev[2]
    if sweep:
        score += 25 * sweep["dir"]
    if in_bull_ob:
        score += 15
    if in_bear_ob:
        score -= 15
    score += 10 if (trend == 1 and zone == "discount") else -10 if (trend == -1 and zone == "premium") else 0

    def zone_out(z):
        return {"dir": z["dir"], "top": _r(z["top"]), "bot": _r(z["bot"]), "date": str(idx[z["i"]].date()) if hasattr(idx[z["i"]], "date") else str(idx[z["i"]])}

    return {
        "trend": "bullish" if trend == 1 else "bearish" if trend == -1 else "neutral",
        "last_event": last_ev[1] if last_ev else None,
        "last_event_dir": ("bull" if last_ev[2] == 1 else "bear") if last_ev else None,
        "last_event_level": _r(last_ev[3]) if last_ev else None,
        "last_event_bars_ago": (len(df) - 1 - last_ev[0]) if last_ev else None,
        "bull_ob": zone_out(bull_ob[0]) if bull_ob else None,
        "bear_ob": zone_out(bear_ob[0]) if bear_ob else None,
        "in_bull_ob": in_bull_ob, "in_bear_ob": in_bear_ob,
        "fvgs": [dict(zone_out(f), filled_pct=f["filled_pct"]) for f in fvgs],
        "eqh": _r(eqh), "eql": _r(eql),
        "sweep": sweep,
        "range_hi": _r(rng_hi), "range_lo": _r(rng_lo),
        "range_pos": _r(pos, 0), "zone": zone,
        "ote_lo": _r(ote[0]), "ote_hi": _r(ote[1]), "in_ote": bool(in_ote),
        "smc_score": int(max(-100, min(100, score))),
        "swing_highs": [{"date": str(idx[i].date()), "price": _r(h[i])} for i in sh[-5:]],
        "swing_lows": [{"date": str(idx[i].date()), "price": _r(l[i])} for i in sl[-5:]],
    }


def orb(intra: pd.DataFrame) -> dict:
    """Opening-range breakout from 15-minute bars of the latest session."""
    if intra is None or intra.empty:
        return {}
    last_day = intra.index[-1].date()
    day = intra[intra.index.date == last_day]
    if day.empty:
        return {}
    first = day.iloc[0]
    ltp = day.Close.iloc[-1]
    status = "above ORH" if ltp > first.High else "below ORL" if ltp < first.Low else "inside OR"
    shape = ("bullish" if first.Close > first.Open else "bearish")
    body = abs(first.Close - first.Open) / max(first.High - first.Low, 1e-9)
    if body < 0.25:
        shape = "indecisive"
    tp = (day.High + day.Low + day.Close) / 3
    vwap = (tp * day.Volume).sum() / day.Volume.sum() if day.Volume.sum() > 0 else None
    return {"orh": _r(first.High), "orl": _r(first.Low), "orb_status": status,
            "first_candle": shape, "vwap": _r(vwap),
            "above_vwap": bool(vwap is not None and ltp > vwap), "orb_date": str(last_day)}


# --------------------------------------------------------------------------- fundamentals
def quality_score(f: dict) -> int | None:
    if not f:
        return None
    s, checks = 0, 0
    def chk(val, cond, pts):
        nonlocal s, checks
        if val is None:
            return
        checks += 1
        if cond(val):
            s += pts
    chk(f.get("roe"), lambda v: v >= 15, 20)
    chk(f.get("de"), lambda v: v < 50, 15)            # yfinance debtToEquity is in %
    chk(f.get("margin"), lambda v: v >= 10, 15)
    chk(f.get("rev_growth"), lambda v: v >= 10, 15)
    chk(f.get("eps_growth"), lambda v: v >= 10, 15)
    chk(f.get("current_ratio"), lambda v: v >= 1.5, 10)
    chk(f.get("fcf"), lambda v: v > 0, 10)
    return s if checks >= 3 else None


def valuation(f: dict, price: float, sector_pe: float | None) -> dict:
    out = {}
    eps, bv, pe = f.get("eps"), f.get("bvps"), f.get("pe")
    if eps and bv and eps > 0 and bv > 0:
        g = math.sqrt(22.5 * eps * bv)
        out["graham"] = _r(g)
        out["graham_upside"] = _r((g / price - 1) * 100)
    if pe and sector_pe:
        out["pe_vs_sector"] = _r(pe / sector_pe, 2)
    verdict = None
    votes = 0
    if out.get("graham_upside") is not None:
        votes += 1 if out["graham_upside"] > 15 else -1 if out["graham_upside"] < -40 else 0
    if out.get("pe_vs_sector") is not None:
        votes += 1 if out["pe_vs_sector"] < 0.75 else -1 if out["pe_vs_sector"] > 1.4 else 0
    peg = f.get("peg")
    if peg:
        votes += 1 if 0 < peg < 1 else -1 if peg > 2.5 else 0
    if votes >= 1:
        verdict = "undervalued"
    elif votes <= -1:
        verdict = "overvalued"
    elif out:
        verdict = "fair"
    out["valuation"] = verdict
    return out
