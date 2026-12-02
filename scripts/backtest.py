"""
Walk-forward backtests of the screener playbooks on daily data.

Every signal is computed using only bars up to and including the signal day (swings are
confirmed n bars late, exactly as in analytics.smc), then a trade is simulated:

  entry   next day's open
  stop    structure stop (below the sweep wick / signal-bar low) or 1.5 x ATR, whichever is nearer
          but never tighter than 0.5 x ATR
  target  2R
  exit    stop, target, or close after MAX_HOLD bars; if stop and target are hit on the same bar
          we assume the stop (conservative)
  costs   0.1% of entry per round trip, expressed in R
  one open trade per stock at a time

Caveat shown on the site: the universe is today's Nifty 500, so results carry survivorship bias.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

import analytics as A

MAX_HOLD = 10
COST = 0.001


def smc_series(df: pd.DataFrame, n: int = 3) -> pd.DataFrame:
    """Per-bar structure state with no look-ahead: trend, BOS/CHoCH events, liquidity sweeps,
    and position inside the latest confirmed swing range."""
    h, l, c = df.High.values, df.Low.values, df.Close.values
    N = len(df)
    trend = np.zeros(N, int); event = np.zeros(N, int); sweep = np.zeros(N, int)
    rpos = np.full(N, np.nan); sweep_ext = np.full(N, np.nan)
    last_sh = last_sl = None            # latest confirmed swing (index) not yet broken
    rng_hi = rng_lo = None
    active_hi, active_lo = [], []       # untouched swing levels = resting stops
    t = 0
    for i in range(N):
        j = i - n                       # bar j becomes a confirmed swing at bar i
        if j >= n:
            if h[j] == h[j - n:j + n + 1].max():
                last_sh = j; rng_hi = h[j]; active_hi.append(h[j])
            if l[j] == l[j - n:j + n + 1].min():
                last_sl = j; rng_lo = l[j]; active_lo.append(l[j])
        # sweeps against resting levels
        swept_lo = [x for x in active_lo if l[i] < x]
        swept_hi = [x for x in active_hi if h[i] > x]
        if swept_lo and c[i] > max(swept_lo):
            sweep[i] = 1; sweep_ext[i] = l[i]
        elif swept_hi and c[i] < min(swept_hi):
            sweep[i] = -1; sweep_ext[i] = h[i]
        if swept_lo:
            active_lo = [x for x in active_lo if x not in swept_lo]
        if swept_hi:
            active_hi = [x for x in active_hi if x not in swept_hi]
        active_lo, active_hi = active_lo[-6:], active_hi[-6:]
        # structure breaks
        if last_sh is not None and c[i] > h[last_sh]:
            event[i] = 1 if t == 1 else 2       # 1 = bullish BOS, 2 = bullish CHoCH
            t = 1; last_sh = None
        elif last_sl is not None and c[i] < l[last_sl]:
            event[i] = -1 if t == -1 else -2
            t = -1; last_sl = None
        trend[i] = t
        if rng_hi is not None and rng_lo is not None and rng_hi > rng_lo:
            rpos[i] = (c[i] - rng_lo) / (rng_hi - rng_lo) * 100
    return pd.DataFrame({"trend": trend, "event": event, "sweep": sweep, "sweep_ext": sweep_ext,
                         "rpos": rpos}, index=df.index)


def features(df: pd.DataFrame) -> pd.DataFrame:
    c = df.Close
    f = pd.DataFrame(index=df.index)
    f["ema20"], f["ema50"], f["ema200"] = A.ema(c, 20), A.ema(c, 50), A.ema(c, 200)
    f["rsi"] = A.rsi(c)
    f["atr"] = A.atr(df)
    _, f["st"] = A.supertrend(df)
    f["relvol"] = df.Volume / df.Volume.shift(1).rolling(20).mean()
    f["r1m"] = c / c.shift(21) - 1
    f["hi252"] = df.High.rolling(252, min_periods=200).max()
    rng = df.High - df.Low
    f["nr7"] = rng <= rng.rolling(7).min()
    return f.join(smc_series(df))


def _recent(ev: pd.Series, val: int, bars: int) -> pd.Series:
    return (ev == val).astype(int).rolling(bars, min_periods=1).max().astype(bool)


# name -> (direction, signal(df, f) -> bool Series, uses structure stop)
STRATS = {
    "pb_momentum": (1, lambda d, f: (d.Close > f.ema20) & (f.ema20 > f.ema50) & f.rsi.between(55, 70)
                    & (f.r1m > 0.05) & (f.relvol > 1.2), False),
    "pb_reversal": (1, lambda d, f: ((f.sweep == 1) | _recent(f.event, 2, 5)) & (f.rpos < 50), True),
    "pb_breakout": (1, lambda d, f: (d.Close >= f.hi252 * 0.99) & (f.relvol > 1.5), False),
    "pb_short": (-1, lambda d, f: (d.Close < f.ema50) & (f.st == -1)
                 & ((f.sweep == -1) | _recent(f.event, -2, 5)), True),
    "sweep_bull": (1, lambda d, f: f.sweep == 1, True),
    "sweep_bear": (-1, lambda d, f: f.sweep == -1, True),
    "choch_bull": (1, lambda d, f: f.event == 2, True),
    "choch_bear": (-1, lambda d, f: f.event == -2, True),
    "ema_stack": (1, lambda d, f: (d.Close > f.ema20) & (f.ema20 > f.ema50) & (f.ema50 > f.ema200), False),
    "st_buy": (1, lambda d, f: (f.st == 1) & (f.st.shift() == -1), False),
    "rsi_os": (1, lambda d, f: f.rsi < 30, False),
    "vol": (1, lambda d, f: (f.relvol >= 2) & (d.Close > d.Close.shift()), False),
    "golden": (1, lambda d, f: (f.ema50 > f.ema200) & (f.ema50.shift() <= f.ema200.shift()), False),
}
NOT_TESTABLE = {
    "pb_orb": "Needs years of 15-minute history; free sources only give ~60 days.",
    "pb_qv": "Needs point-in-time fundamentals; free sources only give today's numbers.",
}


def simulate(sym, d: pd.DataFrame, f: pd.DataFrame, sig: pd.Series, direction: int, struct: bool, start: int):
    o, h, l, c = d.Open.values, d.High.values, d.Low.values, d.Close.values
    atr = f.atr.values; ext = f.sweep_ext.values
    s = sig.fillna(False).values
    trades, i, N = [], start, len(d)
    while i < N - 1:
        if not s[i]:
            i += 1; continue
        e = o[i + 1]
        if direction == 1:
            stop = e - 1.5 * atr[i]
            if struct:
                ref = ext[i] if not np.isnan(ext[i]) else l[i]
                stop = max(stop, ref - 0.1 * atr[i])
            stop = min(stop, e - 0.5 * atr[i])
        else:
            stop = e + 1.5 * atr[i]
            if struct:
                ref = ext[i] if not np.isnan(ext[i]) else h[i]
                stop = min(stop, ref + 0.1 * atr[i])
            stop = max(stop, e + 0.5 * atr[i])
        risk = abs(e - stop)
        if risk <= 0 or np.isnan(risk):
            i += 1; continue
        tgt = e + 2 * risk * direction
        exit_px, k, why = None, i + 1, "time"
        for k in range(i + 1, min(i + 1 + MAX_HOLD, N)):
            if direction == 1:
                if l[k] <= stop: exit_px, why = stop, "stop"; break
                if h[k] >= tgt: exit_px, why = tgt, "target"; break
            else:
                if h[k] >= stop: exit_px, why = stop, "stop"; break
                if l[k] <= tgt: exit_px, why = tgt, "target"; break
        if exit_px is None:
            exit_px = c[k]
        r = (exit_px - e) * direction / risk - COST * e / risk
        trades.append({"s": sym, "in": str(d.index[i + 1].date()), "out": str(d.index[k].date()),
                       "entry": round(float(e), 2), "exit": round(float(exit_px), 2),
                       "r": round(float(r), 2), "why": why, "bars": int(k - i)})
        i = k + 1
    return trades


def stats(trades: list[dict]) -> dict:
    if not trades:
        return {"trades": 0}
    r = np.array([t["r"] for t in trades])
    wins, losses = r[r > 0], r[r <= 0]
    tr = sorted(trades, key=lambda t: t["out"])
    eq = np.cumsum([t["r"] for t in tr])
    dd = float((eq - np.maximum.accumulate(eq)).min()) if len(eq) else 0
    # equity curve sampled weekly-ish (max ~120 points)
    step = max(1, len(tr) // 120)
    curve = [[tr[j]["out"], round(float(eq[j]), 1)] for j in range(0, len(tr), step)]
    if curve and curve[-1][0] != tr[-1]["out"]:
        curve.append([tr[-1]["out"], round(float(eq[-1]), 1)])
    return {
        "trades": len(r), "win_rate": round(float((r > 0).mean() * 100), 1),
        "avg_r": round(float(r.mean()), 3), "total_r": round(float(r.sum()), 1),
        "avg_win": round(float(wins.mean()), 2) if len(wins) else None,
        "avg_loss": round(float(losses.mean()), 2) if len(losses) else None,
        "profit_factor": round(float(wins.sum() / -losses.sum()), 2) if len(losses) and losses.sum() < 0 else None,
        "max_dd_r": round(dd, 1),
        "avg_bars": round(float(np.mean([t["bars"] for t in trades])), 1),
        "targets": round(sum(t["why"] == "target" for t in trades) / len(trades) * 100, 1),
        "stops": round(sum(t["why"] == "stop" for t in trades) / len(trades) * 100, 1),
        "first": tr[0]["in"], "last": tr[-1]["out"],
        "curve": curve,
        "recent": sorted(trades, key=lambda t: t["in"])[-25:][::-1],
    }


def run(frames: dict[str, pd.DataFrame]) -> dict:
    allt = {k: [] for k in STRATS}
    for t, d in frames.items():
        if len(d) < 260:
            continue
        try:
            f = features(d)
        except Exception:
            continue
        sym = t.replace(".NS", "")
        for name, (direction, fn, struct) in STRATS.items():
            try:
                sig = fn(d, f)
            except Exception:
                continue
            allt[name] += simulate(sym, d, f, sig, direction, struct, start=210)
    out = {name: stats(tr) for name, tr in allt.items()}
    return {"results": out, "not_testable": NOT_TESTABLE,
            "rules": {"entry": "next day's open", "stop": "structure or 1.5×ATR (min 0.5×ATR)",
                      "target": "2R", "max_hold": MAX_HOLD, "cost": "0.1% round trip"},
            "stocks": len(frames)}
