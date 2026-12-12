/* SimplyGo Trading — static single-page app. Reads JSON built by scripts/build_data.py */
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const main = $("#main");
const cache = {};
// Data lives on the gh-pages branch (published by GitHub Actions). If Pages is serving another
// branch, fall back to reading the same files straight from gh-pages via raw.githubusercontent.com.
// Paid-plan files live in a private Supabase bucket once accounts are switched on (site_config.premium).
const RAW = "https://raw.githubusercontent.com/ajaydhamija/SimplyGoTrading/gh-pages/data/";
let dataBase = null;
let CFG = null;
const PREMIUM_DATA = name => ["stocks", "backtest", "fundamentals", "commodities"].includes(name) || name.startsWith("ohlc/");
const locked = () => CFG?.premium === "supabase";
const canPremium = () => !locked() || Acct.paid;
async function load(name) {
  if (cache[name]) return cache[name];
  if (locked() && PREMIUM_DATA(name)) {
    if (!Acct.paid || !Acct.sb) return null;
    try {
      const { data, error } = await Acct.sb.storage.from("premium").download(name + ".json");
      if (error || !data) return null;
      return (cache[name] = JSON.parse(await data.text()));
    } catch (e) { return null; }
  }
  const v = Math.floor(Date.now() / 300000);
  for (const base of dataBase ? [dataBase] : ["data/", RAW]) {
    try {
      const r = await fetch(`${base}${name}.json?v=${v}`);
      if (!r.ok) continue;
      const j = await r.json();
      dataBase = base;
      return (cache[name] = j);
    } catch (e) { /* try next source */ }
  }
  return null;
}
// Free stock list (heatmap, search, headers). Older builds only had the full file.
const freeStocks = async () => (await load("stocks_free")) || (canPremium() ? await load("stocks") : null);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const n = (v, d = 2) => v == null || isNaN(v) ? "—" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });
const n0 = v => n(v, 0);
const pct = v => v == null ? "—" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : "dim"}">${v > 0 ? "+" : ""}${n(v)}%</span>`;
const cr = v => v == null ? "—" : n(v / 1e7, 0) + " Cr";
const link = s => `<a href="#/stock/${encodeURIComponent(s)}">${esc(s)}</a>`;
const tag = (t, k = "") => `<span class="tag ${k}">${esc(t)}</span>`;
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } }
};

/* ---------------------------------------------------------------- table helper */
function table(cols, rows, opts = {}) {
  const id = "t" + Math.random().toString(36).slice(2, 8);
  const state = { key: opts.sort || null, dir: opts.dir || -1 };
  const wrap = document.createElement("div");
  function render() {
    let rs = rows.slice();
    if (state.key) {
      const c = cols.find(c => c.k === state.key);
      const val = c.v || (r => r[c.k]);
      rs.sort((a, b) => { const x = val(a), y = val(b); if (x == null) return 1; if (y == null) return -1; return (x > y ? 1 : x < y ? -1 : 0) * state.dir; });
    }
    const lim = opts.limit ? rs.slice(0, opts.limit) : rs;
    wrap.innerHTML = rows.length ? `<div class="tablewrap"><table id="${id}"><thead><tr>${cols.map(c =>
      `<th class="${c.l ? "l" : ""}" data-k="${c.k}" scope="col" tabindex="0" aria-sort="${state.key === c.k ? (state.dir > 0 ? "ascending" : "descending") : "none"}">${esc(c.h)}${state.key === c.k ? (state.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
      <tbody>${lim.map(r => `<tr>${cols.map(c => `<td class="${c.l ? "l" : ""}">${c.f ? c.f(r) : esc(r[c.k] ?? "—")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">${opts.empty || "Nothing matches right now. Try another screen or check back after the next data refresh."}</div>`;
    wrap.querySelectorAll("th").forEach(th => {
      const go = () => { const k = th.dataset.k; state.dir = state.key === k ? -state.dir : -1; state.key = k; render(); };
      th.onclick = go; th.onkeydown = e => { if (e.key === "Enter") go(); };
    });
  }
  render();
  wrap.csv = () => {
    const lines = [cols.map(c => c.h).join(",")].concat(rows.map(r => cols.map(c => {
      const v = c.v ? c.v(r) : r[c.k]; return `"${String(v ?? "").replace(/"/g, '""')}"`;
    }).join(",")));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = (opts.name || "export") + ".csv"; a.click();
  };
  return wrap;
}
const C = {
  sym: { k: "s", h: "Symbol", l: 1, f: r => link(r.s) + (r.ban ? " " + tag("ban", "s") : "") },
  ltp: { k: "ltp", h: "LTP", f: r => n(r.ltp) },
  chg: { k: "chg", h: "Chg %", f: r => pct(r.chg) },
  rsi: { k: "rsi", h: "RSI", f: r => n(r.rsi, 1) },
  rv: { k: "rel_vol", h: "Rel vol", f: r => r.rel_vol == null ? "—" : n(r.rel_vol, 1) + "×" },
  st: { k: "st_dir", h: "Supertrend", f: r => r.st_dir === 1 ? tag("Buy", "b") : tag("Sell", "s") },
  smc: { k: "smcs", h: "SMC score", v: r => r.smc?.smc_score, f: r => { const v = r.smc?.smc_score; return v == null ? "—" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${v}</span>`; } },
  sec: { k: "sec", h: "Sector", l: 1, f: r => `<span class="dim">${esc(r.sec)}</span>` },
  deliv: { k: "deliv", h: "Deliv %", f: r => r.deliv == null ? "—" : n(r.deliv, 1) },
};

/* ---------------------------------------------------------------- screens */
const recent = (r, kind, dir, bars = 5) => r.smc && r.smc.last_event === kind && r.smc.last_event_dir === dir && r.smc.last_event_bars_ago <= bars;
const bullPats = ["Hammer", "Bullish Engulfing", "Morning Star", "Piercing Line", "Bullish Marubozu", "Three White Soldiers"];
const bearPats = ["Shooting Star", "Bearish Engulfing", "Evening Star", "Dark Cloud Cover", "Bearish Marubozu", "Three Black Crows", "Hanging Man"];
const SCREENS = [
  // Smart money / SL hunting
  { g: "Smart money", id: "sweep_bull", t: "Sell-side sweep (bullish SL hunt)", d: "Wick took out a resting swing low, close came back above it", f: r => r.smc?.sweep?.dir === 1, x: [{ k: "sw", h: "Swept level", v: r => r.smc.sweep.level, f: r => n(r.smc.sweep.level) }] },
  { g: "Smart money", id: "sweep_bear", t: "Buy-side sweep (bearish SL hunt)", d: "Wick ran stops above a swing high, then closed back below", f: r => r.smc?.sweep?.dir === -1, x: [{ k: "sw", h: "Swept level", v: r => r.smc.sweep.level, f: r => n(r.smc.sweep.level) }] },
  { g: "Smart money", id: "choch_bull", t: "Bullish CHoCH (last 5 days)", d: "First break of structure upward after a downtrend", f: r => recent(r, "CHoCH", "bull") },
  { g: "Smart money", id: "choch_bear", t: "Bearish CHoCH (last 5 days)", d: "First break of structure downward after an uptrend", f: r => recent(r, "CHoCH", "bear") },
  { g: "Smart money", id: "bos_bull", t: "Bullish BOS (last 3 days)", d: "Uptrend continuation — new swing high broken", f: r => recent(r, "BOS", "bull", 3) },
  { g: "Smart money", id: "bos_bear", t: "Bearish BOS (last 3 days)", d: "Downtrend continuation — new swing low broken", f: r => recent(r, "BOS", "bear", 3) },
  { g: "Smart money", id: "in_bull_ob", t: "Retesting bullish order block", d: "Price tapped an unmitigated demand OB", f: r => r.smc?.in_bull_ob, x: [{ k: "ob", h: "OB zone", v: r => r.smc.bull_ob?.bot, f: r => r.smc.bull_ob ? n(r.smc.bull_ob.bot) + "–" + n(r.smc.bull_ob.top) : "—" }] },
  { g: "Smart money", id: "in_bear_ob", t: "Retesting bearish order block", d: "Price tapped an unmitigated supply OB", f: r => r.smc?.in_bear_ob, x: [{ k: "ob", h: "OB zone", v: r => r.smc.bear_ob?.bot, f: r => r.smc.bear_ob ? n(r.smc.bear_ob.bot) + "–" + n(r.smc.bear_ob.top) : "—" }] },
  { g: "Smart money", id: "ote_long", t: "Uptrend pullback into OTE", d: "Bullish structure, price in the 62–79% retracement", f: r => r.smc?.trend === "bullish" && r.smc.in_ote },
  { g: "Smart money", id: "eql", t: "Equal lows below (stop cluster)", d: "Two matching swing lows within 3% — liquidity target", f: r => r.smc?.eql && (r.ltp - r.smc.eql) / r.ltp < 0.03, x: [{ k: "eql", h: "Equal lows", v: r => r.smc.eql, f: r => n(r.smc.eql) }] },
  { g: "Smart money", id: "eqh", t: "Equal highs above (stop cluster)", d: "Two matching swing highs within 3% — buy-side liquidity", f: r => r.smc?.eqh && (r.smc.eqh - r.ltp) / r.ltp < 0.03, x: [{ k: "eqh", h: "Equal highs", v: r => r.smc.eqh, f: r => n(r.smc.eqh) }] },
  { g: "Smart money", id: "i_sweep", t: "Intraday 15-min SL hunt", d: "F&O stocks: sweep on the 15-minute chart today", f: r => r.ismc?.sweep, x: [{ k: "isw", h: "15m sweep", v: r => r.ismc.sweep.dir, f: r => r.ismc.sweep.dir > 0 ? tag("Bullish", "b") : tag("Bearish", "s") }] },
  // Technical
  { g: "Technical", id: "ema_stack", t: "EMA 20 > 50 > 200", d: "Price above a fully bullish EMA stack", f: r => r.ltp > r.ema20 && r.ema20 > r.ema50 && r.ema50 > r.ema200 },
  { g: "Technical", id: "golden", t: "Golden cross today", d: "50 EMA crossed above 200 EMA", f: r => r.golden_cross },
  { g: "Technical", id: "death", t: "Death cross today", d: "50 EMA crossed below 200 EMA", f: r => r.death_cross },
  { g: "Technical", id: "rsi_os", t: "RSI oversold (< 30)", d: "Stretched to the downside", f: r => r.rsi < 30 },
  { g: "Technical", id: "rsi_ob", t: "RSI overbought (> 70)", d: "Stretched to the upside", f: r => r.rsi > 70 },
  { g: "Technical", id: "rsi50", t: "RSI crossed above 50", d: "Momentum turning positive", f: r => r.rsi_prev < 50 && r.rsi >= 50 },
  { g: "Technical", id: "macd", t: "MACD bullish crossover", d: "MACD crossed above its signal line", f: r => r.macd_cross === "bull" },
  { g: "Technical", id: "st_buy", t: "Supertrend turned buy", d: "Supertrend (10,3) flipped up today", f: r => r.st_flip && r.st_dir === 1 },
  { g: "Technical", id: "st_sell", t: "Supertrend turned sell", d: "Supertrend (10,3) flipped down today", f: r => r.st_flip && r.st_dir === -1 },
  { g: "Technical", id: "vol", t: "Volume shockers", d: "Volume at least 2× the 20-day average, price up", f: r => r.rel_vol >= 2 && r.chg > 0 },
  { g: "Technical", id: "deliv", t: "High delivery + price up", d: "Delivery above 60% on an up day — possible accumulation", f: r => r.deliv >= 60 && r.chg > 0 },
  { g: "Technical", id: "h52", t: "Near 52-week high", d: "Within 3% of the yearly high", f: r => r.from_high52 > -3, x: [{ k: "from_high52", h: "From 52w high", f: r => pct(r.from_high52) }] },
  { g: "Technical", id: "squeeze", t: "Bollinger squeeze", d: "Band width at a 6-month low — expansion due", f: r => r.bb_squeeze },
  { g: "Technical", id: "bullc", t: "Bullish candlestick", d: bullPats.slice(0, 4).join(", ") + "…", f: r => r.patterns?.some(p => bullPats.includes(p)), x: [{ k: "pat", h: "Pattern", l: 1, v: r => r.patterns.join(", "), f: r => r.patterns.filter(p => bullPats.includes(p)).map(p => tag(p, "b")).join("") }] },
  { g: "Technical", id: "bearc", t: "Bearish candlestick", d: bearPats.slice(0, 4).join(", ") + "…", f: r => r.patterns?.some(p => bearPats.includes(p)), x: [{ k: "pat", h: "Pattern", l: 1, v: r => r.patterns.join(", "), f: r => r.patterns.filter(p => bearPats.includes(p)).map(p => tag(p, "s")).join("") }] },
  // Intraday
  { g: "Intraday", id: "ncpr", t: "Narrow CPR (trending day)", d: "CPR width under 0.15% of price", f: r => r.plan?.narrow_cpr, x: [{ k: "cw", h: "CPR width %", v: r => r.plan.cpr_width_pct, f: r => n(r.plan.cpr_width_pct, 3) }] },
  { g: "Intraday", id: "nr7", t: "NR7 / inside day", d: "Range contraction before expansion", f: r => r.plan?.nr7 || r.plan?.inside_day },
  { g: "Intraday", id: "orb_up", t: "ORB up + above VWAP", d: "Above the first 15-min high and VWAP", f: r => r.orb?.orb_status === "above ORH" && r.orb.above_vwap },
  { g: "Intraday", id: "orb_dn", t: "ORB down + below VWAP", d: "Below the first 15-min low and VWAP", f: r => r.orb?.orb_status === "below ORL" && !r.orb.above_vwap },
  { g: "Intraday", id: "pdh", t: "Above previous day high", d: "Trading above PDH", f: r => r.plan && r.ltp > r.plan.pdh && r.date !== r.plan.levels_date },
  { g: "Intraday", id: "pdl", t: "Below previous day low", d: "Trading below PDL", f: r => r.plan && r.ltp < r.plan.pdl && r.date !== r.plan.levels_date },
  // Fundamental
  { g: "Fundamental", id: "quality", t: "Quality score ≥ 70", d: "ROE, debt, margins, growth, cash flow", f: r => r.quality >= 70, x: [{ k: "quality", h: "Quality" }] },
  { g: "Fundamental", id: "under", t: "Undervalued", d: "Graham value, sector P/E and PEG agree", f: r => r.valuation === "undervalued", x: [{ k: "pe", h: "P/E", v: r => r.f?.pe, f: r => n(r.f?.pe, 1) }, { k: "graham_upside", h: "Graham upside", f: r => pct(r.graham_upside) }] },
  { g: "Fundamental", id: "over", t: "Overvalued", d: "Expensive vs sector and intrinsic value", f: r => r.valuation === "overvalued", x: [{ k: "pe", h: "P/E", v: r => r.f?.pe, f: r => n(r.f?.pe, 1) }, { k: "pe_vs_sector", h: "P/E vs sector", f: r => n(r.pe_vs_sector) + "×" }] },
  { g: "Fundamental", id: "roe", t: "High ROE, low debt", d: "ROE above 18%, debt/equity under 0.3", f: r => r.f?.roe > 18 && r.f?.de != null && r.f.de < 30, x: [{ k: "roe", h: "ROE %", v: r => r.f.roe, f: r => n(r.f.roe, 1) }] },
  { g: "Fundamental", id: "div", t: "Dividend yield above 2%", d: "Income stocks", f: r => r.f?.div_yield > 2, x: [{ k: "dy", h: "Yield %", v: r => r.f.div_yield, f: r => n(r.f.div_yield) }] },
  // Strategy playbooks
  { g: "Playbook", id: "pb_momentum", t: "Momentum swing", d: "Above EMA20/50, RSI 55–70, 1-month gain > 5%, volume pick-up", f: r => r.ltp > r.ema20 && r.ema20 > r.ema50 && r.rsi >= 55 && r.rsi <= 70 && r.r1m > 5 && r.rel_vol > 1.2 },
  { g: "Playbook", id: "pb_reversal", t: "Reversal hunter", d: "Bullish SL hunt or CHoCH while in the discount zone", f: r => (r.smc?.sweep?.dir === 1 || recent(r, "CHoCH", "bull")) && r.smc?.zone === "discount" },
  { g: "Playbook", id: "pb_breakout", t: "Breakout trader", d: "Within 1% of 52-week high on 1.5× volume", f: r => r.from_high52 > -1 && r.rel_vol > 1.5 },
  { g: "Playbook", id: "pb_orb", t: "Intraday ORB stack", d: "Narrow CPR + ORB up + VWAP hold", f: r => r.plan?.narrow_cpr && r.orb?.orb_status === "above ORH" && r.orb.above_vwap },
  { g: "Playbook", id: "pb_qv", t: "Quality value portfolio", d: "Quality ≥ 60 and undervalued", f: r => r.quality >= 60 && r.valuation === "undervalued" },
  { g: "Playbook", id: "pb_short", t: "Short setup", d: "Below EMA50, Supertrend sell, bearish SMC trigger", f: r => r.ltp < r.ema50 && r.st_dir === -1 && (r.smc?.sweep?.dir === -1 || r.smc?.in_bear_ob || recent(r, "CHoCH", "bear")) },
];

/* ---------------------------------------------------------------- views */
const V = {};

V.home = async () => {
  const [m, meta, fd] = await Promise.all([load("market"), load("meta"), load("fiidii")]);
  if (!m) return noData();
  const nifty = m.indices.find(i => i.name === "NIFTY 50") || m.indices[0] || {};
  const b = m.breadth || {}; const tot = (b.adv || 0) + (b.dec || 0) + (b.unch || 0) || 1;
  const last = fd?.history?.slice(-1)[0];
  main.innerHTML = `${meta?.demo ? `<div class="banner">Demo data is showing. Real NSE data appears after the GitHub Actions workflow runs.</div>` : ""}
  <h1>Market today</h1>
  <section class="tape" aria-label="Nifty 50 and market breadth">
    <div><div class="dim">${esc(nifty.name || "NIFTY 50")}</div><div class="big">${n(nifty.last)}<small>${pct(nifty.chg)}</small></div></div>
    <div>
      <div class="breadth" role="img" aria-label="${b.adv} advancing, ${b.dec} declining"><i style="width:${(b.adv / tot * 100)}%;background:var(--up)"></i><i style="width:${(b.unch / tot * 100)}%;background:var(--muted)"></i><i style="width:${(b.dec / tot * 100)}%;background:var(--down)"></i></div>
      <div class="breadth-legend"><span class="up">${n0(b.adv)} advancing</span><span>A/D ratio ${n((b.adv || 0) / (b.dec || 1))}</span><span class="down">${n0(b.dec)} declining</span></div>
      <div class="chips">${m.indices.filter(i => i !== nifty).slice(0, 10).map(i => `<div class="chip"><b>${esc(i.name)}</b><span>${n(i.last)} ${pct(i.chg)}</span></div>`).join("")}</div>
    </div>
  </section>
  <div class="grid2">
    <div><h2>Sectors</h2><div id="secbars"></div></div>
    <div><h2>Institutional flow ${last ? `<span class="dim" style="font-size:.85rem">${esc(last.date)}</span>` : ""}</h2>
      ${last ? `<dl class="kv"><dt>FII / FPI net</dt><dd>${pct0cr(last.fii?.net)}</dd><dt>DII net</dt><dd>${pct0cr(last.dii?.net)}</dd></dl><p><a href="#/fiidii">See the flow history</a></p>` : `<p class="dim">FII/DII figures appear after NSE publishes them (around 6–7 pm IST).</p>`}
      <h2>Global markets</h2><div id="glob"></div>
      <h2>Commodities &amp; currency</h2><div id="com"></div>
      ${m.inr_metals ? `<p class="dim">Gold ≈ ₹${n0(m.inr_metals.gold_10g)}/10 g · Silver ≈ ₹${n0(m.inr_metals.silver_kg)}/kg (${esc(m.inr_metals.note)})</p>` : ""}
    </div>
  </div>
  <div class="grid2"><div><h2>Top gainers</h2><div id="g"></div></div><div><h2>Top losers</h2><div id="l"></div></div></div>
  <div class="grid2"><div><h2>Volume shockers</h2><div id="v"></div></div><div><h2>Smart-money triggers today</h2><div id="smcq"></div></div></div>
  <h2>Latest headlines</h2><div id="hn"></div><p><a href="#/news">All news</a></p>`;
  load("news").then(d => { if (d && $("#hn")) $("#hn").innerHTML = newsList(d.items.filter(i => i.cat === "Markets").slice(0, 8)); });
  const mx = Math.max(...m.sectors.map(s => Math.abs(s.chg || 0)), 0.5);
  $("#secbars").innerHTML = m.sectors.map(s => `<div style="display:grid;grid-template-columns:1fr 90px 60px;gap:.6rem;align-items:center;font-size:.86rem;margin:2px 0">
    <span>${esc(s.name)}</span><span style="height:8px;background:var(--panel);position:relative;border-radius:4px"><i style="position:absolute;${s.chg >= 0 ? "left:50%" : `right:50%`};width:${Math.abs(s.chg) / mx * 50}%;height:100%;background:${s.chg >= 0 ? "var(--up)" : "var(--down)"};border-radius:4px"></i></span><span style="text-align:right">${pct(s.chg)}</span></div>`).join("");
  const mini = [C.sym, C.ltp, C.chg, C.rv];
  $("#g").append(table(mini, m.gainers, { limit: 10 }));
  $("#l").append(table(mini, m.losers, { limit: 10 }));
  $("#v").append(table(mini, m.volume_shockers, { limit: 10 }));
  $("#glob").append(table([{ k: "name", h: "Index", l: 1 }, { k: "last", h: "Last", f: r => n(r.last) }, { k: "chg", h: "Chg", f: r => pct(r.chg) }], m.global));
  $("#com").append(table([{ k: "name", h: "Instrument", l: 1 }, { k: "last", h: "Last", f: r => n(r.last) }, { k: "chg", h: "Chg", f: r => pct(r.chg) }], m.commod));
  if (Acct.user && (Prefs.get("watchlist") || []).length) {
    const fs = await freeStocks();
    const wl = (fs?.rows || []).filter(r => Prefs.get("watchlist").includes(r.s));
    if (wl.length) { const box = document.createElement("section"); box.innerHTML = `<h2>My watchlist</h2>`; box.append(table([C.sym, C.ltp, C.chg, C.rv, C.deliv], wl, { sort: "chg" })); $(".tape").after(box); }
  }
  if (!canPremium()) { $("#smcq").innerHTML = paywallHTML("Today's stop-loss hunts and structure shifts", true); return; }
  const st = await load("stocks");
  if (st) {
    const hits = st.rows.filter(r => r.smc?.sweep || recent(r, "CHoCH", "bull", 1) || recent(r, "CHoCH", "bear", 1))
      .map(r => ({ ...r, sig: r.smc.sweep ? (r.smc.sweep.dir > 0 ? "Bullish SL hunt" : "Bearish SL hunt") : `${r.smc.last_event_dir === "bull" ? "Bullish" : "Bearish"} CHoCH` }));
    $("#smcq").append(table([C.sym, C.ltp, C.chg, { k: "sig", h: "Signal", l: 1, f: r => tag(r.sig, /Bull/.test(r.sig) ? "b" : "s") }], hits, { limit: 10, empty: "No sweeps or structure shifts on the last bar." }));
  }
};
const pct0cr = v => v == null ? "—" : `<span class="${v >= 0 ? "up" : "down"}">${v >= 0 ? "+" : ""}₹${n(v, 0)} Cr</span>`;

V.heatmap = async sector => {
  const full = canPremium() ? await load("stocks") : null;
  const st = full || await freeStocks(); if (!st) return noData();
  sector = sector ? decodeURIComponent(sector) : null;
  const mode = Prefs.get("heatUniverse") || "all";
  const rows = st.rows.filter(r => mode === "all" || r.fno);
  const size = r => Math.sqrt(r.ffmc || r.f?.mcap || 1e10);
  const color = c => { const a = Math.min(Math.abs(c || 0) / 3, 1); return c >= 0 ? `rgba(31,${150 + a * 40 | 0},${120 + a * 20 | 0},${0.3 + a * 0.65})` : `rgba(${190 + a * 40 | 0},60,85,${0.3 + a * 0.65})`; };
  const toggle = `<div class="tabs" role="group" aria-label="Universe">${[["all", "Nifty 500"], ["fno", "F&O stocks"]].map(([k, t]) => `<button aria-pressed="${mode === k}" data-m="${k}">${t}</button>`).join("")}</div>`;
  const wire = () => main.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { Prefs.set({ heatUniverse: b.dataset.m }); V.heatmap(sector ? encodeURIComponent(sector) : ""); });
  const groups = {};
  rows.forEach(r => (groups[r.sec] ??= []).push(r));
  const secs = Object.entries(groups).map(([k, v]) => {
    const w = v.reduce((s, r) => s + size(r), 0);
    return { k, v, w, chg: v.reduce((s, r) => s + (r.chg || 0) * size(r), 0) / w, adv: v.filter(r => r.chg > 0).length };
  }).sort((a, b) => b.chg - a.chg);

  if (!sector || !groups[sector]) {
    const wmax = Math.max(...secs.map(s => s.w));
    main.innerHTML = `<h1>Sector heatmap</h1><p class="lede">Sectors from strongest to weakest today, weighted by free-float market cap. Tile size follows the sector's market cap. Tap a sector to see its stocks.</p>${toggle}
    <div class="heat sectors">${secs.map(s => `<a class="cell" href="#/heatmap/${encodeURIComponent(s.k)}" style="flex-basis:${140 + 260 * Math.sqrt(s.w / wmax) | 0}px;min-height:92px;background:${color(s.chg)}" aria-label="${esc(s.k)} ${n(s.chg)}%">
      <b style="font-size:.95rem">${esc(s.k)}</b><span style="font-size:1.05rem;font-weight:600">${s.chg > 0 ? "+" : ""}${n(s.chg)}%</span><span>${s.adv} up · ${s.v.length - s.adv} down</span></a>`).join("")}</div>`;
    wire(); return;
  }
  const s = secs.find(x => x.k === sector);
  const list = s.v.slice().sort((a, b) => b.chg - a.chg);
  const smax = Math.max(...list.map(size));
  const i = secs.indexOf(s);
  main.innerHTML = `<p><a href="#/heatmap">All sectors</a></p><h1>${esc(sector)}</h1>
    <p class="lede">${pct(s.chg)} today · ${s.adv} of ${list.length} stocks up · ranked ${i + 1} of ${secs.length} sectors. Stocks run from strongest to weakest; tile size follows market cap.</p>${toggle}
    <div class="heat">${list.map(r => `<a class="cell" href="#/stock/${encodeURIComponent(r.s)}" style="flex-basis:${90 + 230 * size(r) / smax | 0}px;min-height:70px;background:${color(r.chg)}" title="${esc(r.n)}"><b>${esc(r.s)}</b><span>${n(r.ltp)}</span><span>${r.chg > 0 ? "+" : ""}${n(r.chg)}%</span></a>`).join("")}</div>
    <h2>Stocks in this sector</h2><div id="sect"></div>
    <p>${i > 0 ? `<a href="#/heatmap/${encodeURIComponent(secs[i - 1].k)}">Stronger: ${esc(secs[i - 1].k)}</a>` : ""}${i > 0 && i < secs.length - 1 ? " &nbsp;·&nbsp; " : ""}${i < secs.length - 1 ? `<a href="#/heatmap/${encodeURIComponent(secs[i + 1].k)}">Weaker: ${esc(secs[i + 1].k)}</a>` : ""}</p>`;
  $("#sect").append(table(full ? [C.sym, C.ltp, C.chg, C.rv, C.rsi, C.st, C.smc, C.deliv]
    : [C.sym, C.ltp, C.chg, C.rv, C.deliv, { k: "from_high52", h: "From 52w high", f: r => pct(r.from_high52) }], list, { sort: "chg" }));
  wire();
};

V.screener = async (arg, groupsOnly) => {
  if (gate(groupsOnly?.[0] === "Smart money" ? "The smart money scanner" : groupsOnly ? "Intraday levels" : "Screeners")) return;
  const st = await load("stocks"); if (!st) return noData();
  if (!arg && Prefs.get("screen") && !groupsOnly) arg = Prefs.get("screen");
  const groups = groupsOnly || [...new Set(SCREENS.map(s => s.g))];
  const all = SCREENS.filter(s => groups.includes(s.g));
  let cur = all.find(s => s.id === arg) || all[0];
  const title = groupsOnly ? (groupsOnly[0] === "Smart money" ? "Smart money scanner" : "Intraday levels") : "Screeners";
  const lede = groupsOnly?.[0] === "Smart money"
    ? "Break of structure, change of character, order blocks, fair value gaps and stop-loss hunts — computed on daily candles (and 15-minute candles for F&O stocks)."
    : "Pick a ready-made screen, or build your own with the filters below. Click a column header to sort.";
  let grp = cur.g;
  main.innerHTML = `<h1>${title}</h1><p class="lede">${lede}</p>
    ${groups.length > 1 ? `<div class="tabs" role="group" aria-label="Screen family">${groups.map(g => `<button data-g="${g}" aria-pressed="${g === grp}">${g}</button>`).join("")}</div>` : ""}
    <div class="screens" id="scr"></div>
    <h2 id="sh"></h2><p class="dim" id="btline"></p>
    <div class="filters" id="flt">
      <label class="count"><input type="checkbox" id="fnoOnly" ${Prefs.get("fnoOnly") ? "checked" : ""}> F&amp;O only</label>
      <select id="fsec"><option value="">All sectors</option>${[...new Set(st.rows.map(r => r.sec))].sort().map(s => `<option>${esc(s)}</option>`).join("")}</select>
      <select id="ff">${FIELDS.map(f => `<option value="${f[0]}">${f[1]}</option>`).join("")}</select>
      <select id="fo"><option>&gt;</option><option>&lt;</option></select>
      <input id="fv" type="number" step="any" placeholder="value" style="width:90px" aria-label="Filter value">
      <button class="btn" id="fadd">Add filter</button><span id="fl"></span>
      <button class="btn" id="csv" style="margin-left:auto">Download CSV</button>
      <span class="count" id="cnt"></span>
    </div><div id="res"></div>`;
  let extra = [];
  const run = () => {
    $("#sh").textContent = cur.t;
    load("backtest").then(bt => { const b = bt?.results?.[cur.id]; const el = $("#btline"); if (!el) return;
      el.innerHTML = b?.trades ? `Backtest (${esc(b.first)} → ${esc(b.last)}): ${b.trades} trades, ${b.win_rate}% winners, average ${b.avg_r > 0 ? "+" : ""}${b.avg_r}R per trade, profit factor ${b.profit_factor ?? "—"}. <a href="#/backtest/${cur.id}">See the details</a>`
        : bt?.not_testable?.[cur.id] ? `Not backtested: ${esc(bt.not_testable[cur.id])}` : ""; });
    const fno = $("#fnoOnly").checked, sec = $("#fsec").value;
    const rows = st.rows.filter(r => { try { return cur.f(r); } catch { return false; } })
      .filter(r => (!fno || r.fno) && (!sec || r.sec === sec))
      .filter(r => extra.every(([k, op, v]) => { const x = getF(r, k); return x != null && (op === ">" ? x > v : x < v); }));
    $("#cnt").textContent = `${rows.length} stocks`;
    const cols = [C.sym, C.ltp, C.chg, ...(cur.x || []), C.rsi, C.rv, C.st, C.smc, C.sec];
    const t = table(cols, rows, { sort: "chg", name: cur.id });
    $("#res").replaceChildren(t); $("#csv").onclick = () => t.csv();
    location.replace(`#/${groupsOnly ? (groupsOnly[0] === "Smart money" ? "smc" : "intraday") : "screener"}/${cur.id}`);
  };
  const drawScreens = () => {
    $("#scr").innerHTML = all.filter(s => s.g === grp).map(s => `<button data-id="${s.id}" aria-pressed="${s === cur}">${esc(s.t)}<small>${esc(s.d)}</small></button>`).join("");
    $("#scr").querySelectorAll("button").forEach(b => b.onclick = () => {
      cur = all.find(s => s.id === b.dataset.id);
      $("#scr").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); run();
    });
  };
  main.querySelectorAll("[data-g]").forEach(b => b.onclick = () => {
    grp = b.dataset.g; main.querySelectorAll("[data-g]").forEach(x => x.setAttribute("aria-pressed", x === b));
    cur = all.find(s => s.g === grp); drawScreens(); run();
  });
  drawScreens();
  $("#fnoOnly").onchange = run; $("#fsec").onchange = run;
  $("#fadd").onclick = () => {
    const v = parseFloat($("#fv").value); if (isNaN(v)) return;
    extra.push([$("#ff").value, $("#fo").value, v]);
    $("#fl").innerHTML = extra.map((e, i) => `<button class="tag g" data-i="${i}" title="Remove">${esc(FIELDS.find(f => f[0] === e[0])[1])} ${e[1]} ${e[2]} ✕</button>`).join("");
    $("#fl").querySelectorAll("button").forEach(b => b.onclick = () => { extra.splice(+b.dataset.i, 1); b.remove(); run(); });
    run();
  };
  run();
};
const FIELDS = [["chg", "Change %"], ["ltp", "Price"], ["rsi", "RSI"], ["rel_vol", "Relative volume"], ["atr_pct", "ATR %"], ["r1m", "1-month return"], ["r3m", "3-month return"], ["r1y", "1-year return"],
["from_high52", "% from 52w high"], ["deliv", "Delivery %"], ["smc.smc_score", "SMC score"], ["smc.range_pos", "Range position %"], ["plan.cpr_width_pct", "CPR width %"],
["quality", "Quality score"], ["f.pe", "P/E"], ["f.pb", "P/B"], ["f.roe", "ROE %"], ["f.de", "Debt/Equity (%)"], ["f.rev_growth", "Revenue growth %"], ["f.div_yield", "Dividend yield"], ["graham_upside", "Graham upside %"]];
const getF = (r, k) => k.split(".").reduce((o, p) => o?.[p], r);
V.smc = a => V.screener(a, ["Smart money"]);
V.intraday = async a => { await V.screener(a, ["Intraday"]); };

V.stock = async sym => {
  sym = decodeURIComponent(sym || "");
  if (!canPremium()) {
    const fs = await freeStocks(); const fr = fs?.rows.find(x => x.s === sym);
    if (!fr) { main.innerHTML = `<h1>${esc(sym)}</h1><div class="empty">This symbol isn't in the Nifty 500 universe we track. Try the search box.</div>`; return; }
    main.innerHTML = `<h1>${esc(fr.s)} <span class="dim" style="font-size:1rem;font-weight:400">${esc(fr.n)}</span> ${starBtn(fr.s)}</h1>
      <div class="tape" style="padding-top:.2rem"><div><div class="big">${n(fr.ltp)}<small>${pct(fr.chg)}</small></div><div class="dim">${esc(fr.sec)}</div></div>
      <div class="chips">${[["52-week range", `${n(fr.low52)} – ${n(fr.high52)}`], ["Relative volume", fr.rel_vol ? n(fr.rel_vol, 1) + "×" : "—"], ["Delivery", fr.deliv ? n(fr.deliv, 1) + "%" : "—"]].map(([k, v]) => `<div class="chip"><b>${k}</b><span>${v}</span></div>`).join("")}</div></div>
      ${paywallHTML("The chart, smart-money read, levels, technicals and fundamentals for " + fr.s)}<div id="snews"></div>`;
    wireStar(); newsFor(fr.s); return;
  }
  const st = await load("stocks"); if (!st) return noData();
  const r = st.rows.find(x => x.s === sym);
  if (!r) { main.innerHTML = `<h1>${esc(sym)}</h1><div class="empty">This symbol isn't in the Nifty 500 universe we track. Try the search box.</div>`; return; }
  const o = await load("ohlc/" + r.file);
  const s = r.smc || {}, p = r.plan || {};
  main.innerHTML = `<h1>${esc(r.s)} <span class="dim" style="font-size:1rem;font-weight:400">${esc(r.n)}</span> ${starBtn(r.s)}</h1>
  <div class="tape" style="padding-top:.2rem"><div><div class="big">${n(r.ltp)}<small>${pct(r.chg)}</small></div><div class="dim">${esc(r.sec)}${r.fno ? ` · F&amp;O lot ${r.lot}` : ""}${r.ban ? " · in F&amp;O ban" : ""}</div></div>
  <div class="chips">${[["RSI", n(r.rsi, 1)], ["Supertrend", r.st_dir === 1 ? "Buy" : "Sell"], ["SMC trend", s.trend], ["SMC score", s.smc_score], ["Quality", r.quality ?? "—"], ["Valuation", r.valuation ?? "—"], ["Delivery", r.deliv ? n(r.deliv, 1) + "%" : "—"], ["1Y", r.r1y != null ? n(r.r1y) + "%" : "—"]].map(([k, v]) => `<div class="chip"><b>${k}</b><span>${esc(v)}</span></div>`).join("")}</div></div>
  <div class="tabs" role="group" aria-label="Chart overlays">${[["smc", "SMC zones"], ["cpr", "CPR & pivots"], ["none", "Clean"]].map(([k, t], i) => `<button data-o="${k}" aria-pressed="${i === 0}">${t}</button>`).join("")}
  <a class="btn" style="margin-left:auto;text-decoration:none" target="_blank" rel="noopener" href="https://www.tradingview.com/chart/?symbol=NSE:${encodeURIComponent(r.s)}">Open in TradingView</a></div>
  <div class="chart" id="chart" role="img" aria-label="Daily candlestick chart"></div>
  <div class="grid2">
    <div><h2>Smart money read</h2><dl class="kv">
      <dt>Structure</dt><dd>${esc(s.trend)} — last ${esc(s.last_event || "—")} ${s.last_event_dir ? `(${s.last_event_dir}) at ${n(s.last_event_level)}, ${s.last_event_bars_ago} bars ago` : ""}</dd>
      <dt>Stop-loss hunt</dt><dd>${s.sweep ? `${esc(s.sweep.label)} at ${n(s.sweep.level)}` : "None on the last 3 bars"}</dd>
      <dt>Demand OB</dt><dd>${s.bull_ob ? `${n(s.bull_ob.bot)} – ${n(s.bull_ob.top)} (${s.bull_ob.date})` : "—"}</dd>
      <dt>Supply OB</dt><dd>${s.bear_ob ? `${n(s.bear_ob.bot)} – ${n(s.bear_ob.top)} (${s.bear_ob.date})` : "—"}</dd>
      <dt>Open FVGs</dt><dd>${(s.fvgs || []).map(f => `${f.dir > 0 ? "▲" : "▼"} ${n(f.bot)}–${n(f.top)}`).join("<br>") || "—"}</dd>
      <dt>Equal highs / lows</dt><dd>${n(s.eqh)} / ${n(s.eql)}</dd>
      <dt>Dealing range</dt><dd>${n(s.range_lo)} – ${n(s.range_hi)} · ${s.range_pos}% (${esc(s.zone)})</dd>
      <dt>OTE zone</dt><dd>${n(s.ote_lo)} – ${n(s.ote_hi)}${s.in_ote ? " · price inside" : ""}</dd>
      ${r.ismc ? `<dt>15-min structure</dt><dd>${esc(r.ismc.trend)}, ${esc(r.ismc.last_event || "")} ${r.ismc.sweep ? "· " + esc(r.ismc.sweep.label) : ""}</dd>` : ""}
    </dl></div>
    <div><h2>Levels for ${esc(nextLabel(p))}</h2><div class="levels">${[["R3", p.r3], ["R2", p.r2], ["R1", p.r1], ["TC", p.tc], ["Pivot", p.pivot], ["BC", p.bc], ["S1", p.s1], ["S2", p.s2], ["S3", p.s3], ["PDH", p.pdh], ["PDL", p.pdl], ["Cam H4", p.cam_h4], ["Cam H3", p.cam_h3], ["Cam L3", p.cam_l3], ["Cam L4", p.cam_l4]].map(([k, v]) => `<div><b>${k}</b>${n(v)}</div>`).join("")}</div>
    <p class="dim">CPR width ${n(p.cpr_width_pct, 3)}% (${p.narrow_cpr ? "narrow — trending day likely" : p.wide_cpr ? "wide — range day likely" : "normal"}), ${esc(p.cpr_trend || "")} vs previous day${p.nr7 ? ", NR7" : ""}${p.inside_day ? ", inside day" : ""}.</p>
    ${r.orb ? `<p>Opening range ${n(r.orb.orl)} – ${n(r.orb.orh)} · ${esc(r.orb.orb_status)} · VWAP ${n(r.orb.vwap)} · first candle ${esc(r.orb.first_candle)}</p>` : ""}</div>
    <div><h2>Technicals</h2><dl class="kv"><dt>EMA 20 / 50 / 200</dt><dd>${n(r.ema20)} / ${n(r.ema50)} / ${n(r.ema200)}</dd><dt>MACD / signal</dt><dd>${n(r.macd)} / ${n(r.macd_signal)}</dd>
      <dt>ATR (14)</dt><dd>${n(r.atr)} (${n(r.atr_pct)}%)</dd><dt>Bollinger</dt><dd>${n(r.bb_lower)} – ${n(r.bb_upper)}${r.bb_squeeze ? " · squeeze" : ""}</dd>
      <dt>52-week range</dt><dd>${n(r.low52)} – ${n(r.high52)}</dd><dt>Relative volume</dt><dd>${n(r.rel_vol, 1)}×</dd>
      <dt>Returns 1W / 1M / 3M / 1Y</dt><dd>${[r.r1w, r.r1m, r.r3m, r.r1y].map(pct).join(" ")}</dd>
      <dt>Candles</dt><dd>${(r.patterns || []).map(x => tag(x, bullPats.includes(x) ? "b" : bearPats.includes(x) ? "s" : "")).join("") || "—"}</dd></dl></div>
    <div><h2>Fundamentals</h2><dl class="kv">${[["Market cap", cr(r.f?.mcap)], ["P/E", n(r.f?.pe, 1)], ["P/B", n(r.f?.pb, 1)], ["PEG", n(r.f?.peg)], ["ROE", n(r.f?.roe, 1) + "%"], ["Debt / equity", r.f?.de != null ? n(r.f.de / 100) : "—"],
      ["Net margin", n(r.f?.margin, 1) + "%"], ["Revenue growth", n(r.f?.rev_growth, 1) + "%"], ["Earnings growth", n(r.f?.eps_growth, 1) + "%"], ["Dividend yield", n(r.f?.div_yield) + "%"], ["Graham value", n(r.graham) + (r.graham_upside != null ? ` (${n(r.graham_upside)}%)` : "")], ["P/E vs sector", r.pe_vs_sector ? n(r.pe_vs_sector) + "×" : "—"]].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl></div>
  </div><div id="snews"></div>`;
  drawChart(o, s, p);
  wireStar(); newsFor(r.s);
};
function drawChart(o, s, p) {
  if (!o || !window.LightweightCharts) { $("#chart").innerHTML = `<div class="empty">Chart data isn't available yet.</div>`; return; }
  const prec = o.bars.length && o.bars[o.bars.length - 1][4] < 20 ? 4 : 2;
  const ch = LightweightCharts.createChart($("#chart"), { layout: { background: { color: "#152740" }, textColor: "#93A7C4", fontFamily: "IBM Plex Sans" }, grid: { vertLines: { color: "#1f3452" }, horzLines: { color: "#1f3452" } }, rightPriceScale: { borderColor: "#28405F" }, timeScale: { borderColor: "#28405F" }, autoSize: true });
  const cs = ch.addCandlestickSeries({ priceFormat: { type: "price", precision: prec, minMove: 1 / 10 ** prec }, upColor: "#2BC4A0", downColor: "#F0607A", borderVisible: false, wickUpColor: "#2BC4A0", wickDownColor: "#F0607A" });
  cs.setData(o.bars.map(b => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4] })));
  const vs = ch.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "v" });
  ch.priceScale("v").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  vs.setData(o.bars.map(b => ({ time: b[0], value: b[5], color: b[4] >= b[1] ? "rgba(43,196,160,.35)" : "rgba(240,96,122,.35)" })));
  const emaLine = (len, col) => { const k = 2 / (len + 1); let e; const d = o.bars.map(b => (e = e == null ? b[4] : b[4] * k + e * (1 - k), { time: b[0], value: +e.toFixed(2) })); const sr = ch.addLineSeries({ color: col, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }); sr.setData(d.slice(len)); };
  emaLine(20, "#F2A93B"); emaLine(50, "#8AB4F8");
  let lines = [];
  const draw = mode => {
    lines.forEach(l => cs.removePriceLine(l)); lines = [];
    const L = (price, title, color, style = 2) => price != null && lines.push(cs.createPriceLine({ price, title, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true }));
    if (mode === "smc") {
      if (s.bull_ob) { L(s.bull_ob.top, "Demand OB", "#2BC4A0", 0); L(s.bull_ob.bot, "", "#2BC4A0", 0); }
      if (s.bear_ob) { L(s.bear_ob.top, "Supply OB", "#F0607A", 0); L(s.bear_ob.bot, "", "#F0607A", 0); }
      (s.fvgs || []).slice(-2).forEach(f => { L(f.top, "FVG", "#B39DDB"); L(f.bot, "", "#B39DDB"); });
      L(s.eqh, "EQH liquidity", "#F2A93B"); L(s.eql, "EQL liquidity", "#F2A93B");
      if (s.sweep) L(s.sweep.level, "Swept", "#ffffff", 1);
    } else if (mode === "cpr") {
      L(p.tc, "TC", "#F2A93B", 0); L(p.bc, "BC", "#F2A93B", 0); L(p.r1, "R1", "#F0607A"); L(p.s1, "S1", "#2BC4A0"); L(p.r2, "R2", "#F0607A"); L(p.s2, "S2", "#2BC4A0"); L(p.pdh, "PDH", "#93A7C4", 1); L(p.pdl, "PDL", "#93A7C4", 1);
    }
  };
  draw("smc");
  main.querySelectorAll("[data-o]").forEach(b => b.onclick = () => { main.querySelectorAll("[data-o]").forEach(x => x.setAttribute("aria-pressed", x === b)); draw(b.dataset.o); });
  ch.timeScale().fitContent();
}
const nextLabel = p => p.levels_date ? `the session after ${p.levels_date}` : "next session";

V.fno = async tab => {
  const f = await load("fno"); if (!f) return noData();
  tab = tab || "chain";
  main.innerHTML = `<h1>F&amp;O</h1><div class="tabs" role="group">${[["chain", "Option chain"], ["buildup", "OI build-up"], ["ban", "Ban list"], ["lots", "Lot sizes"]].map(([k, t]) => `<button data-t="${k}" aria-pressed="${k === tab}">${t}</button>`).join("")}</div><div id="fb"></div>`;
  main.querySelectorAll("[data-t]").forEach(b => b.onclick = () => location.hash = "#/fno/" + b.dataset.t);
  const fb = $("#fb");
  if (tab === "chain") {
    const ks = Object.keys(f.chains);
    if (!ks.length) { fb.innerHTML = `<div class="empty">Option-chain data comes from NSE during market hours. It will appear after the next successful refresh.</div>`; return; }
    fb.innerHTML = ks.map(k => { const c = f.chains[k]; if (c.error) return `<h2>${k}</h2><p class="dim">Unavailable this run: ${esc(c.error)}</p>`;
      const mx = Math.max(...c.strikes.map(s => Math.max(s.ce_oi, s.pe_oi)), 1);
      return `<h2>${k} <span class="dim" style="font-size:.9rem">expiry ${esc(c.expiry)}</span></h2>
      <div class="chips">${[["Spot", n(c.underlying)], ["PCR", n(c.pcr)], ["Max pain", n0(c.max_pain)], ["OI resistance (calls)", n0(c.resistance)], ["OI support (puts)", n0(c.support)], ["ATM straddle", n(c.straddle) + ` (±${n(c.exp_move_pct)}%)`], ["ATM IV", n(c.atm_iv)]].map(([a, b]) => `<div class="chip"><b>${a}</b><span>${b}</span></div>`).join("")}</div>
      <p class="dim">PCR above 1.2 often reads as put writers defending — supportive; below 0.7 as call writers capping. Bars: <span class="down">call OI</span> vs <span class="up">put OI</span> around ATM.</p>
      <div style="display:grid;grid-template-columns:1fr 70px 1fr;gap:2px 6px;font-size:.8rem;max-width:720px">${c.strikes.map(s => `<div style="text-align:right"><i style="display:inline-block;height:10px;width:${s.ce_oi / mx * 100}%;background:var(--down)"></i></div><div style="text-align:center;${s.k === c.atm ? "color:var(--gold);font-weight:600" : ""}">${n0(s.k)}</div><div><i style="display:inline-block;height:10px;width:${s.pe_oi / mx * 100}%;background:var(--up)"></i></div>`).join("")}</div>`; }).join("");
  } else if (tab === "buildup") {
    const types = ["Long Build-up", "Short Build-up", "Short Covering", "Long Unwinding"];
    fb.innerHTML = `<p class="lede">Stock futures, all expiries combined, from NSE's F&amp;O bhavcopy ${esc(f.buildup_date || "")}. Price up + OI up = longs adding; price down + OI up = shorts adding.</p><div class="grid2">${types.map(t => `<div><h2>${t}</h2><div data-b="${t}"></div></div>`).join("")}</div>`;
    types.forEach(t => fb.querySelector(`[data-b="${t}"]`).append(table([C.sym, { k: "fut", h: "Fut", f: r => n(r.fut) }, { k: "chg", h: "Price", f: r => pct(r.chg) }, { k: "oi_chg", h: "OI chg", f: r => pct(r.oi_chg) }], f.buildup.filter(r => r.type === t), { sort: "oi_chg", limit: 20, empty: "No data from the latest bhavcopy." })));
  } else if (tab === "ban") {
    fb.innerHTML = f.ban.length ? `<p class="lede">Stocks above 95% of market-wide position limit — no fresh positions allowed today.</p>${f.ban.map(s => tag(s, "s")).join(" ")}` : `<div class="empty">No securities in the F&amp;O ban period.</div>`;
  } else {
    fb.append(table([{ k: "s", h: "Symbol", l: 1, f: r => link(r.s) }, { k: "lot", h: "Lot size" }], Object.entries(f.lots).map(([s, lot]) => ({ s, lot })), { sort: "s", dir: 1 }));
  }
};

V.fiidii = async () => {
  const d = await load("fiidii"); const h = d?.history || [];
  if (!h.length) { main.innerHTML = `<h1>FII / DII flows</h1><div class="empty">NSE publishes provisional cash-market figures after market close. The history builds up one day per run.</div>`; return; }
  const sum = (k, nDays) => h.slice(-nDays).reduce((s, x) => s + (x[k]?.net || 0), 0);
  const mx = Math.max(...h.slice(-60).flatMap(x => [Math.abs(x.fii?.net || 0), Math.abs(x.dii?.net || 0)]), 1);
  main.innerHTML = `<h1>FII / DII flows</h1><p class="lede">Provisional cash-market activity, ₹ crore.</p>
  <div class="chips">${[5, 10, 20].map(k => `<div class="chip"><b>FII ${k}-day</b><span>${pct0cr(sum("fii", k))}</span></div><div class="chip"><b>DII ${k}-day</b><span>${pct0cr(sum("dii", k))}</span></div>`).join("")}</div>
  <h2>FII net, last 60 sessions</h2><div class="bars" role="img" aria-label="FII net flows">${h.slice(-60).map(x => `<i title="${esc(x.date)}: ${n0(x.fii?.net)}" style="height:${Math.abs(x.fii?.net || 0) / mx * 50}%;background:${(x.fii?.net || 0) >= 0 ? "var(--up)" : "var(--down)"};align-self:${(x.fii?.net || 0) >= 0 ? "flex-end" : "flex-start"}"></i>`).join("")}</div>
  <h2>Daily table</h2><div id="ft"></div>`;
  $("#ft").append(table([{ k: "date", h: "Date", l: 1 }, { k: "fb", h: "FII buy", v: r => r.fii?.buy, f: r => n0(r.fii?.buy) }, { k: "fs", h: "FII sell", v: r => r.fii?.sell, f: r => n0(r.fii?.sell) }, { k: "fn", h: "FII net", v: r => r.fii?.net, f: r => pct0cr(r.fii?.net) },
  { k: "db", h: "DII buy", v: r => r.dii?.buy, f: r => n0(r.dii?.buy) }, { k: "ds", h: "DII sell", v: r => r.dii?.sell, f: r => n0(r.dii?.sell) }, { k: "dn", h: "DII net", v: r => r.dii?.net, f: r => pct0cr(r.dii?.net) }], h.slice().reverse()));
};

const IPO_RAW = "https://raw.githubusercontent.com/ajaydhamija/IPO_Tracker/main/data/";
async function loadExt(url) { if (cache[url]) return cache[url]; try { const r = await fetch(url + "?v=" + Math.floor(Date.now() / 300000)); if (!r.ok) return null; return (cache[url] = await r.json()); } catch { return null; } }
const pick = (o, ...ks) => { for (const k of ks) if (o?.[k] != null && o[k] !== "") return o[k]; return null; };
const sigTag = s => !s ? "—" : tag(s, /GOOD|HIGH|STRONG|APPLY/i.test(s) ? "b" : /AVOID|WEAK|SKIP/i.test(s) ? "s" : "g");

V.calendar = async tab => {
  tab = tab || "ipo";
  const [c, mb, sme] = await Promise.all([load("calendar"), loadExt(IPO_RAW + "tracker.json"), loadExt(IPO_RAW + "sme_tracker.json")]);
  const cal = c || {};
  main.innerHTML = `<h1>Results &amp; IPOs</h1>
  <div class="tabs" role="group">${[["ipo", "IPO scorecard"], ["nse", "IPOs on NSE"], ["results", "Results & board meetings"]].map(([k, l]) => `<button data-t="${k}" aria-pressed="${k === tab}">${l}</button>`).join("")}</div><div id="cb"></div>`;
  main.querySelectorAll("[data-t]").forEach(b => b.onclick = () => location.hash = "#/calendar/" + b.dataset.t);
  const cb = $("#cb");
  const stale = k => (cal.stale || []).includes(k) ? `<p class="dim">NSE didn't respond on the latest refresh, so this is the last copy we received.</p>` : "";
  if (tab === "ipo") {
    const cols = sme => [{ k: "ipo", h: "IPO", l: 1, f: r => `<b>${esc(r.ipo)}</b>` }, { k: "close", h: "Closes", l: 1 },
      { k: "signal", h: "Signal", l: 1, f: r => sigTag(r.signal) }, { k: "final", h: "Score", f: r => r.final != null ? n(r.final, 1) : r.preopen != null ? `<span class="dim">${n(r.preopen, 0)} pre</span>` : "—" },
      ...(sme ? [{ k: "total", h: "Total ×", f: r => n(r.total) }] : []),
      { k: "qib", h: "QIB ×", f: r => n(r.qib) }, { k: "nii", h: "NII ×", f: r => n(r.nii) }, { k: "rii", h: "Retail ×", f: r => n(r.rii) },
      { k: "gmp", h: "GMP %", f: r => r.gmp == null ? "—" : pct(r.gmp) }, { k: "listing_gain", h: "Listing gain", f: r => r.listing_gain == null ? "—" : pct(r.listing_gain) },
      { k: "decision", h: "Decision", l: 1, f: r => `<span style="white-space:normal">${esc(r.decision)}</span>` },
      { k: "notes", h: "Notes", l: 1, f: r => `<span class="dim" style="white-space:normal;display:block;min-width:260px">${esc(r.notes)}</span>` }];
    cb.innerHTML = `<p class="lede">Scores and apply/avoid calls from your IPO scoring system, read live from the <a href="https://ajaydhamija.github.io/IPO_Tracker/" target="_blank" rel="noopener">IPO_Tracker</a> repository.</p>
      <h2>Mainboard</h2><div id="mb"></div><h2>SME</h2><div id="sme"></div>`;
    $("#mb").append(table(cols(false), mb || [], { sort: "close", empty: "Couldn't read the mainboard tracker right now." }));
    $("#sme").append(table(cols(true), sme || [], { sort: "close", empty: "Couldn't read the SME tracker right now." }));
  } else if (tab === "nse") {
    const ipoCols = [{ k: "co", h: "Company", l: 1, v: r => pick(r, "companyName", "company", "name"), f: r => `<b>${esc(pick(r, "companyName", "company", "name"))}</b>` },
      { k: "sym", h: "Symbol", l: 1, v: r => pick(r, "symbol") }, { k: "ser", h: "Type", l: 1, v: r => pick(r, "series", "issueType") },
      { k: "op", h: "Opens", l: 1, v: r => pick(r, "issueStartDate", "startDate") }, { k: "cl", h: "Closes", l: 1, v: r => pick(r, "issueEndDate", "endDate") },
      { k: "pr", h: "Price band", l: 1, v: r => pick(r, "issuePrice", "priceBand", "price") }, { k: "sz", h: "Shares offered", v: r => +pick(r, "issueSize", "noOfSharesOffered") || null, f: r => n0(+pick(r, "issueSize", "noOfSharesOffered")) },
      { k: "sub", h: "Subscribed ×", v: r => +pick(r, "noOfTime") || null, f: r => pick(r, "noOfTime") == null ? "—" : n(+pick(r, "noOfTime")) + "×" }];
    const V2 = c => c.map(x => ({ ...x, f: x.f || (r => esc(x.v(r) ?? "—")) }));
    cb.innerHTML = `${stale("ipo_current")}<h2>Open now</h2><div id="ic"></div><h2>Upcoming</h2><div id="iu"></div>`;
    $("#ic").append(table(V2(ipoCols), cal.ipo_current || [], { empty: "No IPO data from NSE yet. It appears after the next refresh where NSE responds." }));
    $("#iu").append(table(V2(ipoCols.slice(0, 7)), cal.ipo_upcoming || [], { empty: "No upcoming issues listed by NSE right now." }));
  } else {
    cb.innerHTML = `${stale("events")}<div id="ev"></div>`;
    $("#ev").append(table([{ k: "date", h: "Date", l: 1 }, { k: "s", h: "Symbol", l: 1, f: r => link(r.s) }, { k: "purpose", h: "Purpose", l: 1 }, { k: "desc", h: "Details", l: 1, f: r => `<span class="dim" style="white-space:normal">${esc(r.desc)}</span>` }],
      cal.events || [], { empty: "No board meetings from NSE yet. They appear after the next refresh where NSE responds." }));
  }
};

V.insider = async () => {
  const d = await load("insider"); const rows = d?.rows || [];
  if (d?.source === "announcements") {
    const kinds = ["All", ...new Set(rows.map(r => r.kind))];
    main.innerHTML = `<h1>Insider trades &amp; stake changes</h1><p class="lede">Filings from the last 7 days where promoters, directors or large holders reported buying, selling or pledging shares. NSE's structured insider feed doesn't answer automated requests, so these come from company filings. Open a filing for the quantity and price.</p>
    <div class="tabs" role="group">${kinds.map((k, i) => `<button data-f="${esc(k)}" aria-pressed="${i === 0}">${esc(k)}</button>`).join("")}</div><div id="it"></div>`;
    const draw = f => $("#it").replaceChildren(table([{ k: "date", h: "Filed", l: 1 }, { k: "s", h: "Symbol", l: 1, f: r => link(r.s) }, { k: "who", h: "Company", l: 1 },
      { k: "kind", h: "Type", l: 1, f: r => tag(r.kind, /Insider/.test(r.kind) ? "g" : /Pledge/.test(r.kind) ? "s" : "") },
      { k: "text", h: "Filing", l: 1, f: r => `<span style="white-space:normal;display:block;min-width:300px">${esc(r.text)}</span>` },
      { k: "url", h: "", f: r => r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">Open PDF</a>` : "" }],
      rows.filter(r => f === "All" || r.kind === f), { empty: "No filings of this type this week." }));
    main.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { main.querySelectorAll("[data-f]").forEach(x => x.setAttribute("aria-pressed", x === b)); draw(b.dataset.f); });
    draw("All"); return;
  }
  main.innerHTML = `<h1>Insider trades</h1><p class="lede">SEBI insider-trading disclosures from the last 30 days. Promoter buying in the open market is the signal most traders watch.</p><div class="tabs" role="group">${["All", "Buy", "Sell"].map((t, i) => `<button data-f="${t}" aria-pressed="${i === 0}">${t}</button>`).join("")}</div><div id="it"></div>`;
  const draw = f => $("#it").replaceChildren(table([{ k: "date", h: "Date", l: 1 }, { k: "s", h: "Symbol", l: 1, f: r => link(r.s) }, { k: "who", h: "Person", l: 1 }, { k: "cat", h: "Category", l: 1 }, { k: "type", h: "Type", l: 1, f: r => tag(r.type, /buy/i.test(r.type) ? "b" : /sell/i.test(r.type) ? "s" : "") }, { k: "mode", h: "Mode", l: 1 }, { k: "qty", h: "Qty", f: r => n0(r.qty) }, { k: "val", h: "Value", f: r => cr(r.val) }],
    rows.filter(r => f === "All" || new RegExp(f, "i").test(r.type || "")), { sort: "val", empty: "No disclosures loaded yet." }));
  main.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { main.querySelectorAll("[data-f]").forEach(x => x.setAttribute("aria-pressed", x === b)); draw(b.dataset.f); });
  draw("All");
};

V.journal = () => {
  const J = store.get("journal", []);
  const calc = t => { const dir = t.side === "Long" ? 1 : -1; const pnl = (t.exit - t.entry) * dir * t.qty - (t.fees || 0); const risk = Math.abs(t.entry - t.sl) * t.qty; return { pnl, r: risk ? pnl / risk : null }; };
  const rows = J.map((t, i) => ({ ...t, i, ...calc(t) }));
  const wins = rows.filter(r => r.pnl > 0), losses = rows.filter(r => r.pnl <= 0);
  const net = rows.reduce((s, r) => s + r.pnl, 0);
  let eq = 0; const curve = rows.map(r => eq += r.pnl); const mx = Math.max(...curve.map(Math.abs), 1);
  main.innerHTML = `<h1>Trade journal</h1><p class="lede">Saved only in this browser. Download a CSV to keep a copy.</p>
  <form class="journal" id="jf">
    ${[["date", "Date", "date"], ["sym", "Symbol", "text"], ["side", "Side", "sel"], ["setup", "Setup", "text"], ["entry", "Entry", "number"], ["sl", "Stop loss", "number"], ["exit", "Exit", "number"], ["qty", "Qty", "number"], ["fees", "Charges", "number"], ["note", "What I felt", "text"]].map(([k, l, t]) =>
      `<label>${l}${t === "sel" ? `<select class="field" name="${k}"><option>Long</option><option>Short</option></select>` : `<input class="field" name="${k}" type="${t}" step="any" ${["entry", "exit", "qty", "sl"].includes(k) ? "required" : ""}>`}</label>`).join("")}
    <button class="btn primary">Add trade</button></form>
  <div class="chips">${[["Trades", rows.length], ["Win rate", rows.length ? n(wins.length / rows.length * 100, 0) + "%" : "—"], ["Net P&L", "₹" + n0(net)], ["Avg win", "₹" + n0(wins.reduce((s, r) => s + r.pnl, 0) / (wins.length || 1))], ["Avg loss", "₹" + n0(losses.reduce((s, r) => s + r.pnl, 0) / (losses.length || 1))], ["Avg R", n(rows.filter(r => r.r != null).reduce((s, r) => s + r.r, 0) / (rows.filter(r => r.r != null).length || 1))]].map(([a, b]) => `<div class="chip"><b>${a}</b><span>${b}</span></div>`).join("")}</div>
  ${rows.length ? `<h2>Equity curve</h2><div class="bars" style="height:100px">${curve.map(v => `<i style="height:${Math.abs(v) / mx * 50}%;align-self:${v >= 0 ? "flex-end" : "flex-start"};background:${v >= 0 ? "var(--up)" : "var(--down)"}"></i>`).join("")}</div>` : ""}
  <div class="filters" style="margin-top:1rem"><button class="btn" id="jcsv">Download CSV</button><label class="btn">Import CSV<input type="file" id="jimp" accept=".csv" hidden></label></div><div id="jt"></div>`;
  const t = table([{ k: "date", h: "Date", l: 1 }, { k: "sym", h: "Symbol", l: 1 }, { k: "side", h: "Side", l: 1 }, { k: "setup", h: "Setup", l: 1 }, { k: "entry", h: "Entry" }, { k: "exit", h: "Exit" }, { k: "qty", h: "Qty" }, { k: "pnl", h: "P&L", f: r => `<span class="${r.pnl >= 0 ? "up" : "down"}">₹${n0(r.pnl)}</span>` }, { k: "r", h: "R", f: r => n(r.r) }, { k: "note", h: "Notes", l: 1 }, { k: "i", h: "", f: r => `<button class="btn" data-del="${r.i}" aria-label="Delete trade">Delete</button>` }], rows, { name: "trade-journal", empty: "Log your first trade above to start tracking win rate and R-multiples." });
  $("#jt").append(t);
  $("#jt").onclick = e => { const i = e.target.dataset?.del; if (i != null) { J.splice(+i, 1); store.set("journal", J); V.journal(); } };
  $("#jcsv").onclick = () => t.csv();
  $("#jf").onsubmit = e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); ["entry", "sl", "exit", "qty", "fees"].forEach(k => d[k] = parseFloat(d[k]) || 0); d.sym = (d.sym || "").toUpperCase(); J.push(d); store.set("journal", J); V.journal(); };
  $("#jimp").onchange = async e => { const txt = await e.target.files[0].text(); const [hd, ...ls] = txt.trim().split(/\r?\n/); const H = hd.split(",").map(x => x.replace(/"/g, "").trim().toLowerCase());
    ls.forEach(l => { const v = l.split(",").map(x => x.replace(/"/g, "")); const g = k => v[H.indexOf(k)]; J.push({ date: g("date"), sym: g("symbol"), side: g("side") || "Long", setup: g("setup"), entry: +g("entry"), exit: +g("exit"), qty: +g("qty"), sl: +(g("sl") || g("entry")), fees: 0, note: g("notes") || "" }); });
    store.set("journal", J); V.journal(); };
};

V.learn = () => {
  main.innerHTML = `<div class="prose"><h1>Playbooks</h1><p class="lede">How each scanner thinks, so you can judge its output instead of following it blindly.</p>
  <h2>Smart Money Concepts</h2>
  <h3>Market structure — BOS and CHoCH</h3><p>We mark swing highs and lows with a 3-bar fractal. When a close breaks the latest swing high in an uptrend, that's a <b>break of structure</b> (continuation). When the break goes against the prevailing trend, it's a <b>change of character</b> — the first sign the trend may be turning.</p>
  <h3>Order blocks</h3><p>The last opposite-colour candle before the move that broke structure. Institutions are assumed to have left orders there, so price often reacts on a return. We drop an order block once a candle closes through it (mitigated).</p>
  <h3>Fair value gaps</h3><p>A three-candle imbalance where candle 1's high and candle 3's low don't overlap. Price tends to come back to rebalance. We show how much of each open gap has been filled.</p>
  <h3>Premium, discount and OTE</h3><p>Within the current swing range, above 50% is premium (better for selling), below is discount (better for buying). The optimal trade entry is the 62–79% retracement of the last leg.</p>
  <h2>Stop-loss hunting (liquidity sweeps)</h2>
  <p>Retail stops cluster just beyond obvious swing lows, swing highs, equal highs/lows and the previous day's range. A <b>sweep</b> is a candle whose wick runs through one of those untouched levels and then <b>closes back inside</b>. That pattern says the stops were triggered to fill larger orders, and the breakout failed.</p>
  <ul><li><b>Bullish SL hunt</b>: wick below an untouched swing low, close above it. Look for a bullish CHoCH on a lower timeframe for entry; stop below the sweep wick.</li>
  <li><b>Bearish SL hunt</b>: wick above an untouched swing high, close below it.</li>
  <li><b>Equal highs/lows</b> are where stops pile up the most — treat them as targets, not as support or resistance.</li>
  <li>To avoid being hunted yourself: place stops beyond the liquidity pool plus ~0.5× ATR, not exactly at the swing.</li></ul>
  <h2>CPR and pivots for intraday</h2><p>The central pivot range uses yesterday's high, low and close. A <b>narrow CPR</b> (under 0.15% of price) often precedes a trending day; a <b>wide CPR</b> a sideways one. An ascending CPR (today's above yesterday's) is a bullish bias. Camarilla H3/L3 are common reversal levels and H4/L4 breakout levels.</p>
  <h2>Strategy playbooks</h2><ul>
  <li><a href="#/screener/pb_momentum">Momentum swing</a> — trend + rising RSI + volume. Trail below EMA20.</li>
  <li><a href="#/screener/pb_reversal">Reversal hunter</a> — SL hunt or CHoCH in discount. Stop beyond the sweep wick; first target the opposite liquidity pool.</li>
  <li><a href="#/screener/pb_breakout">Breakout trader</a> — 52-week high on heavy volume. Beware buy-side sweeps that close back below.</li>
  <li><a href="#/screener/pb_orb">Intraday ORB stack</a> — narrow CPR + opening-range breakout + VWAP hold.</li>
  <li><a href="#/screener/pb_qv">Quality value</a> — for investing, not trading.</li>
  <li><a href="#/screener/pb_short">Short setup</a> — trend down plus a bearish SMC trigger. F&amp;O stocks only for overnight shorts.</li></ul>
  <h2>Risk rules that matter more than any signal</h2><ul><li>Risk 0.5–1% of capital per trade; size = risk ÷ (entry − stop).</li><li>No new F&amp;O positions in stocks on the ban list.</li><li>Log every trade in the journal and review your R-multiples weekly.</li></ul></div>`;
};

V.data = async () => {
  const meta = await load("meta");
  const S = [["Live index levels, Nifty 500 quotes, breadth, free-float market cap", "NSE API /api/allIndices, /api/equity-stockIndices?index=NIFTY 500", "Every 15 min in market hours"],
  ["Daily OHLCV (2 years) for ~500 stocks", "Yahoo Finance via yfinance (SYMBOL.NS)", "Every run"],
  ["15-minute bars for F&O stocks (ORB, VWAP, intraday SMC)", "Yahoo Finance via yfinance, 5 days", "Every run"],
  ["Nifty 500 constituents + sector", "NSE archives ind_nifty500list.csv", "Every run"],
  ["Option chain NIFTY / BANKNIFTY / FINNIFTY", "NSE /api/option-chain-v3 (legacy /api/option-chain-indices fallback)", "Every run"],
  ["Futures OI build-up", "NSE F&O UDiFF bhavcopy BhavCopy_NSE_FO_*.csv.zip", "After close"],
  ["Delivery %", "NSE sec_bhavdata_full_DDMMYYYY.csv", "After close"],
  ["F&O ban list, lot sizes", "NSE archives fo_secban.csv, fo_mktlots.csv", "Daily"],
  ["FII / DII cash flows", "NSE /api/fiidiiTradeReact (history kept by us)", "After ~6 pm"],
  ["Results / board meetings, IPOs", "NSE /api/event-calendar, /api/ipo-current-issue, /api/all-upcoming-issues", "Daily"],
  ["Insider trades (SEBI PIT)", "NSE /api/corporates-pit", "Daily"],
  ["Fundamentals (P/E, ROE, debt, growth…)", "Yahoo Finance .info, ~150 stocks per run, 7-day cache", "Weekly per stock"],
  ["Global indices, commodities, currency", "Yahoo Finance (^GSPC, GC=F, USDINR=X …)", "Every run"],
  ["Commodity scanner (MCX proxies)", "Yahoo futures GC=F SI=F CL=F BZ=F NG=F HG=F ALI=F PL=F, BTC/ETH, daily + 15-min", "Every run"],
  ["News headlines", "RSS: Economic Times, Moneycontrol, Mint, CNBC, SEBI, RBI", "Every run"],
  ["Corporate announcements", "NSE /api/corporate-announcements", "Every run"],
  ["Backtests", "Computed from the daily OHLCV above (3 years)", "Once a day"]];
  main.innerHTML = `<div class="prose"><h1>Data &amp; method</h1><p class="lede">Everything here is built from free public sources by a GitHub Actions job — no server, no paid feed. Last build: ${esc(meta?.updated || "not yet")} IST.</p>
  <div id="src"></div><h2>Status of the last build</h2><div id="stt"></div>
  <h2>Upgrading to real-time</h2><ul><li>GitHub Actions can run at most every 5 minutes and is often delayed; this site refreshes roughly every 15 minutes during market hours.</li>
  <li>For tick-level data, connect a broker API (Zerodha Kite Connect, Upstox, Angel SmartAPI, Fyers, Dhan) through a small server or Cloudflare Worker and stream WebSocket quotes to the page.</li>
  <li>NSE sometimes blocks cloud IP ranges. When it does, the build falls back to Yahoo data and keeps the last good copy of each NSE section, flagged as stale below.</li></ul></div>`;
  $("#src").append(table([{ k: 0, h: "What", l: 1, f: r => esc(r[0]) }, { k: 1, h: "Source", l: 1, f: r => `<span style="white-space:normal">${esc(r[1])}</span>` }, { k: 2, h: "Refresh", l: 1, f: r => esc(r[2]) }], S));
  const st = Object.entries(meta?.status || {}).map(([k, v]) => ({ k, ...v }));
  $("#stt").append(table([{ k: "k", h: "Section", l: 1 }, { k: "ok", h: "Result", l: 1, f: r => r.ok ? tag("OK", "b") : tag(r.stale ? "Failed — showing last good copy" : "Failed", "s") }, { k: "secs", h: "Seconds" }, { k: "error", h: "Detail", l: 1, f: r => `<span class="dim">${esc(r.error || r.stocks || (r.refreshed != null ? `${r.refreshed} refreshed, ${r.pending} pending` : ""))}</span>` }], st));
};


/* ---------------------------------------------------------------- news */
const ago = iso => { if (!iso) return ""; const m = (Date.now() - new Date(iso)) / 60000; return m < 60 ? `${Math.max(1, m | 0)} min ago` : m < 1440 ? `${m / 60 | 0} h ago` : new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" }); };
const toneTag = v => v > 0 ? tag("Positive tone", "b") : v < 0 ? tag("Negative tone", "s") : "";
const newsList = items => items.length ? `<ul style="list-style:none;padding:0;margin:0">${items.map(i => `<li style="padding:.55rem 0;border-bottom:1px solid var(--line)">
  <a href="${esc(i.url)}" target="_blank" rel="noopener" style="color:var(--text);text-decoration:none;font-weight:500">${esc(i.title)}</a>
  <div class="dim" style="font-size:.82rem">${esc(i.src)} · ${ago(i.t)} ${toneTag(i.tone)} ${(i.syms || []).map(s => `<a class="tag g" style="text-decoration:none" href="#/stock/${encodeURIComponent(s)}">${esc(s)}</a>`).join("")}</div></li>`).join("")}</ul>`
  : `<div class="empty">No headlines in this section right now.</div>`;
const annList = rows => rows.length ? `<ul style="list-style:none;padding:0;margin:0">${rows.map(a => `<li style="padding:.55rem 0;border-bottom:1px solid var(--line)">
  ${a.s ? `<a class="tag g" style="text-decoration:none" href="#/stock/${encodeURIComponent(a.s)}">${esc(a.s)}</a> ` : ""}<b>${esc(a.subject)}</b>
  <div class="dim" style="font-size:.85rem">${esc(a.text)}</div><div class="dim" style="font-size:.8rem">${esc(a.t)}${a.url ? ` · <a href="${esc(a.url)}" target="_blank" rel="noopener">Filing (PDF)</a>` : ""}</div></li>`).join("")}</ul>`
  : `<div class="empty">No corporate announcements loaded.</div>`;

V.news = async tab => {
  const d = await load("news"); if (!d) return noData();
  tab = tab || "All";
  const cats = ["All", "Markets", "Global", "Commodities", "Regulators", "Announcements"];
  main.innerHTML = `<h1>News</h1><p class="lede">Headlines from Economic Times, Moneycontrol, Mint, CNBC, SEBI and RBI plus NSE filings, refreshed with every data build. Tone is a simple keyword read, not a verdict.</p>
  <div class="tabs" role="group">${cats.map(c => `<button data-c="${c}" aria-pressed="${c === tab}">${c}</button>`).join("")}</div>
  <div class="filters"><input id="nq" class="field" style="max-width:320px" placeholder="Filter by word or symbol" aria-label="Filter headlines"><label class="count"><input type="checkbox" id="ntag"> Only headlines that mention a stock</label></div><div id="nl"></div>`;
  const draw = () => {
    const q = $("#nq").value.trim().toLowerCase(), only = $("#ntag").checked;
    if (tab === "Announcements") { $("#nl").innerHTML = annList((d.announcements || []).filter(a => !q || `${a.s} ${a.subject} ${a.text}`.toLowerCase().includes(q))); return; }
    $("#nl").innerHTML = newsList(d.items.filter(i => (tab === "All" || i.cat === tab) && (!only || i.syms?.length) && (!q || (i.title + " " + (i.syms || []).join(" ")).toLowerCase().includes(q))).slice(0, 150));
  };
  main.querySelectorAll("[data-c]").forEach(b => b.onclick = () => { tab = b.dataset.c; main.querySelectorAll("[data-c]").forEach(x => x.setAttribute("aria-pressed", x === b)); location.replace("#/news/" + tab); draw(); });
  $("#nq").oninput = draw; $("#ntag").onchange = draw; draw();
};
async function newsFor(sym) {
  const d = await load("news"); const el = $("#snews"); if (!d || !el) return;
  const items = d.items.filter(i => i.syms?.includes(sym)).slice(0, 12);
  const ann = (d.announcements || []).filter(a => a.s === sym).slice(0, 8);
  if (!items.length && !ann.length) return;
  el.innerHTML = `<div class="grid2">${items.length ? `<div><h2>In the news</h2>${newsList(items)}</div>` : ""}${ann.length ? `<div><h2>Exchange filings</h2>${annList(ann)}</div>` : ""}</div>`;
}

/* ---------------------------------------------------------------- commodities */
const CSCREENS = [
  ["all", "All", () => true], ["sweep", "SL hunt (daily)", r => r.smc?.sweep], ["isweep", "SL hunt (15-min)", r => r.ismc?.sweep],
  ["choch", "CHoCH last 5 days", r => r.smc?.last_event === "CHoCH" && r.smc.last_event_bars_ago <= 5],
  ["ob", "At an order block", r => r.smc?.in_bull_ob || r.smc?.in_bear_ob], ["ncpr", "Narrow CPR", r => r.plan?.narrow_cpr],
  ["st", "Supertrend flip", r => r.st_flip], ["rsi", "RSI extreme", r => r.rsi < 30 || r.rsi > 70]];
V.commodities = async () => {
  if (gate("Commodities scanner")) return;
  const d = await load("commodities"); if (!d) return noData();
  let cur = CSCREENS[0];
  main.innerHTML = `<h1>Commodities</h1><p class="lede">MCX tracks international futures converted at USD/INR (${n(d.usdinr, 3)}). The ₹ column is that parity price before import duty, GST and MCX's contract premium, so MCX quotes for gold and silver run a few percent higher. MCX trades Mon–Fri, 9:00 am to 11:30 pm IST.</p>
  <div class="tabs" role="group">${CSCREENS.map((s, i) => `<button data-k="${s[0]}" aria-pressed="${i === 0}">${s[1]}</button>`).join("")}</div><div id="cl"></div>`;
  const draw = () => $("#cl").replaceChildren(table([
    { k: "n", h: "Commodity", l: 1, f: r => `<a href="#/commodity/${encodeURIComponent(r.s)}">${esc(r.n)}</a>` },
    { k: "ltp", h: "Futures ($)", f: r => n(r.ltp, r.ltp < 20 ? 4 : 2) }, { k: "inr", h: "₹ parity", f: r => r.inr == null ? "—" : `${n0(r.inr)} <span class="dim">${esc(r.unit)}</span>` },
    { k: "chg", h: "Chg %", f: r => pct(r.chg) }, C.rsi, C.st,
    { k: "tr", h: "Structure", l: 1, v: r => r.smc?.trend, f: r => tag(r.smc?.trend || "—", r.smc?.trend === "bullish" ? "b" : r.smc?.trend === "bearish" ? "s" : "") + (r.smc?.last_event && r.smc.last_event_bars_ago <= 5 ? tag(`${r.smc.last_event} ${r.smc.last_event_bars_ago}d ago`, "g") : "") },
    { k: "sw", h: "SL hunt", l: 1, v: r => r.smc?.sweep?.dir, f: r => [r.smc?.sweep && tag("Daily " + (r.smc.sweep.dir > 0 ? "bullish" : "bearish"), r.smc.sweep.dir > 0 ? "b" : "s"), r.ismc?.sweep && tag("15-min " + (r.ismc.sweep.dir > 0 ? "bullish" : "bearish"), r.ismc.sweep.dir > 0 ? "b" : "s")].filter(Boolean).join("") || "—" },
    C.smc, { k: "cw", h: "CPR width %", v: r => r.plan?.cpr_width_pct, f: r => n(r.plan?.cpr_width_pct, 3) }],
    d.rows.filter(r => { try { return cur[2](r); } catch { return false; } }), { sort: "chg", empty: "No commodity matches this screen today." }));
  main.querySelectorAll("[data-k]").forEach(b => b.onclick = () => { cur = CSCREENS.find(s => s[0] === b.dataset.k); main.querySelectorAll("[data-k]").forEach(x => x.setAttribute("aria-pressed", x === b)); draw(); });
  draw();
};
V.commodity = async tk => {
  if (gate("Commodities scanner")) return;
  tk = decodeURIComponent(tk || "");
  const d = await load("commodities"); const r = d?.rows.find(x => x.s === tk);
  if (!r) { main.innerHTML = `<div class="empty">Unknown commodity.</div>`; return; }
  const o = await load("ohlc/" + r.file); const s = r.smc || {}, p = r.plan || {}; const dp = r.ltp < 20 ? 4 : 2;
  main.innerHTML = `<h1>${esc(r.n)} <span class="dim" style="font-size:1rem;font-weight:400">${esc(r.s)}</span></h1>
  <div class="tape" style="padding-top:.2rem"><div><div class="big">${n(r.ltp, dp)}<small>${pct(r.chg)}</small></div><div class="dim">${r.inr != null ? `≈ ₹${n0(r.inr)} ${esc(r.unit)} (parity)` : ""}</div></div>
  <div class="chips">${[["RSI", n(r.rsi, 1)], ["Supertrend", r.st_dir === 1 ? "Buy" : "Sell"], ["Daily structure", s.trend], ["15-min structure", r.ismc?.trend || "—"], ["SMC score", s.smc_score], ["ATR %", n(r.atr_pct)]].map(([k, v]) => `<div class="chip"><b>${k}</b><span>${esc(v)}</span></div>`).join("")}</div></div>
  <div class="tabs" role="group">${[["smc", "SMC zones"], ["cpr", "CPR & pivots"], ["none", "Clean"]].map(([k, t], i) => `<button data-o="${k}" aria-pressed="${i === 0}">${t}</button>`).join("")}</div>
  <div class="chart" id="chart" role="img" aria-label="Daily candlestick chart"></div>
  <div class="grid2"><div><h2>Smart money read</h2><dl class="kv">
    <dt>Structure</dt><dd>${esc(s.trend)} — last ${esc(s.last_event || "—")} ${s.last_event_dir ? `at ${n(s.last_event_level, dp)}, ${s.last_event_bars_ago} bars ago` : ""}</dd>
    <dt>Stop-loss hunt</dt><dd>${s.sweep ? `${esc(s.sweep.label)} at ${n(s.sweep.level, dp)}` : "None on the last 3 bars"}${r.ismc?.sweep ? `<br>15-min: ${esc(r.ismc.sweep.label)}` : ""}</dd>
    <dt>Demand OB</dt><dd>${s.bull_ob ? `${n(s.bull_ob.bot, dp)} – ${n(s.bull_ob.top, dp)}` : "—"}</dd><dt>Supply OB</dt><dd>${s.bear_ob ? `${n(s.bear_ob.bot, dp)} – ${n(s.bear_ob.top, dp)}` : "—"}</dd>
    <dt>Equal highs / lows</dt><dd>${n(s.eqh, dp)} / ${n(s.eql, dp)}</dd><dt>Range position</dt><dd>${s.range_pos}% (${esc(s.zone)})</dd></dl></div>
  <div><h2>Levels for the next session</h2><div class="levels">${[["R2", p.r2], ["R1", p.r1], ["TC", p.tc], ["Pivot", p.pivot], ["BC", p.bc], ["S1", p.s1], ["S2", p.s2], ["PDH", p.pdh], ["PDL", p.pdl], ["Cam H4", p.cam_h4], ["Cam L4", p.cam_l4]].map(([k, v]) => `<div><b>${k}</b>${n(v, dp)}</div>`).join("")}</div>
  <p class="dim">Levels in futures dollars from ${esc(p.levels_date)}. Multiply by USD/INR (and the unit factor) for an MCX estimate.</p></div></div>`;
  drawChart(o, s, p);
};

/* ---------------------------------------------------------------- backtests */
const spark = (curve, w = 640, h = 160) => {
  if (!curve?.length) return "";
  const ys = curve.map(c => c[1]), mn = Math.min(0, ...ys), mx = Math.max(0, ...ys), sy = v => h - 10 - (v - mn) / ((mx - mn) || 1) * (h - 20);
  const pts = ys.map((v, i) => `${(i / Math.max(1, ys.length - 1) * w).toFixed(1)},${sy(v).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto" role="img" aria-label="Cumulative R curve"><line x1="0" x2="${w}" y1="${sy(0)}" y2="${sy(0)}" stroke="#28405F"/><polyline fill="none" stroke="${ys[ys.length - 1] >= 0 ? "#2BC4A0" : "#F0607A"}" stroke-width="2" points="${pts}"/></svg>
  <div class="breadth-legend" style="max-width:${w}px"><span>${esc(curve[0][0])}</span><span>${n(ys[ys.length - 1], 1)}R</span><span>${esc(curve[curve.length - 1][0])}</span></div>`;
};
V.backtest = async id => {
  if (gate("Backtests")) return;
  const bt = await load("backtest"); if (!bt) return noData();
  const name = k => SCREENS.find(s => s.id === k)?.t || k;
  if (id && bt.results[id]) {
    const b = bt.results[id];
    main.innerHTML = `<p><a href="#/backtest">All backtests</a></p><h1>${esc(name(id))}</h1><p class="lede">${esc(SCREENS.find(s => s.id === id)?.d || "")}</p>
    <div class="chips">${[["Trades", b.trades], ["Winners", b.win_rate + "%"], ["Average per trade", (b.avg_r > 0 ? "+" : "") + b.avg_r + "R"], ["Profit factor", b.profit_factor ?? "—"], ["Average win / loss", `${b.avg_win}R / ${b.avg_loss}R`], ["Hit target / stop", `${b.targets}% / ${b.stops}%`], ["Average hold", b.avg_bars + " days"]].map(([k, v]) => `<div class="chip"><b>${k}</b><span>${esc(v)}</span></div>`).join("")}</div>
    <h2>Cumulative R, all trades in exit order</h2>${spark(b.curve)}
    <h2>Most recent trades</h2><div id="bt"></div><p><a href="#/screener/${id}">Open this screen</a></p>`;
    $("#bt").append(table([{ k: "s", h: "Symbol", l: 1, f: r => link(r.s) }, { k: "in", h: "Entry date", l: 1 }, { k: "entry", h: "Entry", f: r => n(r.entry) }, { k: "out", h: "Exit date", l: 1 }, { k: "exit", h: "Exit", f: r => n(r.exit) }, { k: "why", h: "Exit reason", l: 1 }, { k: "r", h: "Result", f: r => `<span class="${r.r > 0 ? "up" : "down"}">${r.r > 0 ? "+" : ""}${n(r.r)}R</span>` }], b.recent));
    return;
  }
  const rows = Object.entries(bt.results).filter(([, v]) => v.trades).map(([k, v]) => ({ k, ...v }));
  main.innerHTML = `<h1>Backtests</h1><p class="lede">Each screen replayed day by day on ${bt.stocks} stocks over about two years, using only data available on the signal day. Run ${esc((bt.updated || "").replace("T", " "))} IST.</p>
  <p>Rules: enter at the ${esc(bt.rules.entry)}; stop at ${esc(bt.rules.stop)}; target ${esc(bt.rules.target)}; exit after ${bt.rules.max_hold} days if neither is hit; ${esc(bt.rules.cost)} costs. One open trade per stock. <b>R</b> is profit measured in units of the initial risk, so +0.2R means the average trade made a fifth of what it risked.</p>
  <div id="btt"></div>
  <h2>What these numbers can't tell you</h2><ul class="prose"><li>The universe is today's Nifty 500, so companies that fell out of the index are missing (survivorship bias) — real results are usually worse.</li>
  <li>Opening gaps, slippage beyond 0.1% and position limits aren't modelled.</li><li>Two years is one market regime. Treat a positive average R as a reason to study a setup, not to trade it blindly.</li>
  ${Object.entries(bt.not_testable || {}).map(([k, v]) => `<li><b>${esc(name(k))}</b> isn't backtested: ${esc(v)}</li>`).join("")}</ul>`;
  $("#btt").append(table([{ k: "k", h: "Screen", l: 1, v: r => name(r.k), f: r => `<a href="#/backtest/${r.k}">${esc(name(r.k))}</a>` }, { k: "trades", h: "Trades" }, { k: "win_rate", h: "Winners %", f: r => n(r.win_rate, 1) },
    { k: "avg_r", h: "Avg R", f: r => `<span class="${r.avg_r > 0 ? "up" : "down"}">${r.avg_r > 0 ? "+" : ""}${n(r.avg_r, 3)}</span>` }, { k: "profit_factor", h: "Profit factor", f: r => n(r.profit_factor) },
    { k: "total_r", h: "Total R", f: r => n(r.total_r, 1) }, { k: "avg_bars", h: "Avg days held", f: r => n(r.avg_bars, 1) }, { k: "targets", h: "Hit target %", f: r => n(r.targets, 1) }], rows, { sort: "avg_r" }));
};

function noData() { main.innerHTML = `<h1>No data yet</h1><div class="empty">The data files haven't been built. Run the "Update market data" workflow in GitHub Actions, or locally: <code>python scripts/build_data.py</code></div>`; }

/* ---------------------------------------------------------------- preferences (cookie) */
// Preferences live in a first-party cookie once you're signed in, and are mirrored to your
// Supabase profile so they follow you to other devices. Signed-out visitors get defaults.
const Prefs = (() => {
  const NAME = "sgt_prefs";
  const PATH = location.pathname.replace(/[^/]*$/, "") || "/";
  const DEFAULTS = { home: "", heatUniverse: "all", fnoOnly: false, screen: "", watchlist: [] };
  let mem = { ...DEFAULTS };
  const readCookie = () => {
    const m = document.cookie.split("; ").find(c => c.startsWith(NAME + "="));
    if (!m) return null;
    try { return JSON.parse(decodeURIComponent(m.slice(NAME.length + 1))); } catch { return null; }
  };
  const writeCookie = v => {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${NAME}=${encodeURIComponent(JSON.stringify(v))}; Max-Age=31536000; Path=${PATH}; SameSite=Lax${secure}`;
  };
  const clearCookie = () => { document.cookie = `${NAME}=; Max-Age=0; Path=${PATH}; SameSite=Lax`; };
  let saveTimer = null;
  return {
    get: k => mem[k] ?? DEFAULTS[k],
    all: () => ({ ...mem }),
    /** Called on sign-in: server copy wins, then whatever the cookie had fills the gaps. */
    adopt(serverPrefs) { mem = { ...DEFAULTS, ...(readCookie() || {}), ...(serverPrefs || {}) }; writeCookie(mem); },
    loadCookie() { const c = readCookie(); if (c) mem = { ...DEFAULTS, ...c }; return !!c; },
    set(patch) {
      mem = { ...mem, ...patch };
      if (!Acct.user) return;                       // only persisted for signed-in users
      writeCookie(mem);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => Acct.sb?.from("profiles").update({ prefs: mem, updated_at: new Date().toISOString() }).eq("id", Acct.user.id).then(() => {}), 600);
    },
    reset() { mem = { ...DEFAULTS }; clearCookie(); },
  };
})();

/* ---------------------------------------------------------------- accounts & plan */
const Acct = {
  sb: null, user: null, sub: null, profile: null, paid: false, ready: false,
  enabled: () => !!(CFG?.supabase_url && CFG?.supabase_anon_key && window.supabase),
  payments: () => !!CFG?.razorpay_key_id,
  async init() {
    if (!this.enabled()) { this.ready = true; this.renderBadge(); return; }
    this.sb = window.supabase.createClient(CFG.supabase_url, CFG.supabase_anon_key, {
      auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    this.sb.auth.onAuthStateChange(async (evt, session) => {
      if (evt === "PASSWORD_RECOVERY") { location.hash = "#/reset"; }
      if (evt === "SIGNED_IN" || evt === "SIGNED_OUT" || evt === "USER_UPDATED") {
        const before = this.paid;
        await this.refresh(session);
        if (this.ready && before !== this.paid) { for (const k in cache) delete cache[k]; lastRoute = ""; route(); }
      }
    });
    const { data } = await this.sb.auth.getSession();
    await this.refresh(data.session);
    // Clean ?code=… left by email confirmation / password-reset links
    if (/[?&](code|error)=/.test(location.search)) history.replaceState(null, "", location.pathname + location.hash);
    this.ready = true;
  },
  async refresh(session) {
    this.user = session?.user || null;
    this.sub = null; this.profile = null; this.paid = false;
    if (this.user) {
      const [p, s] = await Promise.all([
        this.sb.from("profiles").select("*").eq("id", this.user.id).maybeSingle(),
        this.sb.from("subscriptions").select("*").eq("user_id", this.user.id).maybeSingle(),
      ]);
      this.profile = p.data || null; this.sub = s.data || null;
      this.paid = !!(this.sub && ["active", "cancelled"].includes(this.sub.status) && new Date(this.sub.current_end) > new Date());
      Prefs.adopt(this.profile?.prefs);
    } else {
      Prefs.reset();
    }
    this.renderBadge();
  },
  renderBadge() {
    const el = $("#acct"); if (!el) return;
    if (!this.enabled()) { el.hidden = true; return; }
    el.hidden = false;
    if (this.user) {
      el.href = "#/account";
      el.innerHTML = `<b class="av">${esc((this.profile?.full_name || this.user.email || "?").trim()[0].toUpperCase())}</b><span>${this.paid ? "Pro" : "Account"}</span>`;
      el.classList.toggle("pro", this.paid);
    } else { el.href = "#/login"; el.innerHTML = `<span>Sign in</span>`; el.classList.remove("pro"); }
  },
  async call(fn, body) {
    const { data, error } = await this.sb.functions.invoke(fn, { body });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).error || msg; } catch { }
      throw new Error(msg);
    }
    return data;
  },
};

const PRO_FEATURES = ["40+ screeners with custom filters and CSV download", "Smart-money scanner: BOS/CHoCH, order blocks, FVGs, stop-loss hunts",
  "Intraday levels: CPR, pivots, Camarilla, opening-range breakouts",
  "Stock pages with SMC chart zones, technicals and fundamentals", "Commodities scanner: SMC, stop-loss hunts and CPR on gold, silver, crude and more", "Backtests for every screen"];
const FREE_FEATURES = ["Market today, sector heatmap, gainers and losers", "News and NSE filings", "F&O: option-chain PCR, max pain, OI walls, OI build-up, ban list", "FII/DII flows, IPO scorecard, results calendar, insider filings", "Trade journal"];

function paywallHTML(what, compact) {
  const p = CFG || {};
  return `<div class="paywall${compact ? " compact" : ""}"><h2>Unlock ${esc(what.charAt(0).toLowerCase() + what.slice(1))} with SimplyGo Pro</h2>
    ${compact ? "" : `<ul>${PRO_FEATURES.map(f => `<li>${esc(f)}</li>`).join("")}</ul>`}
    <p>₹${n0(p.price_monthly || 199)} a month or ₹${n0(p.price_yearly || 1499)} a year.</p>
    <p class="row"><a class="btn primary" href="#/pricing">See plans</a>${Acct.user ? "" : ` <a class="btn" href="#/login">Sign in</a>`}</p></div>`;
}
/** Renders the paywall in place of a premium page. Returns true when the page should stop. */
function gate(what) {
  if (canPremium()) return false;
  main.innerHTML = `<h1>${esc(what)}</h1>${paywallHTML(what, false)}`;
  return true;
}
const starBtn = sym => !Acct.enabled() ? "" : `<button class="star" data-star="${esc(sym)}" aria-pressed="${(Prefs.get("watchlist") || []).includes(sym)}">${(Prefs.get("watchlist") || []).includes(sym) ? "★ In watchlist" : "☆ Add to watchlist"}</button>`;
function wireStar() {
  main.querySelectorAll("[data-star]").forEach(b => b.onclick = () => {
    if (!Acct.user) { location.hash = "#/login"; return; }
    const s = b.dataset.star, wl = new Set(Prefs.get("watchlist") || []);
    wl.has(s) ? wl.delete(s) : wl.add(s);
    Prefs.set({ watchlist: [...wl] });
    b.setAttribute("aria-pressed", wl.has(s)); b.textContent = wl.has(s) ? "★ In watchlist" : "☆ Add to watchlist";
  });
}
const notReady = () => { main.innerHTML = `<h1>Accounts are coming soon</h1><div class="empty">Sign-up isn't switched on yet. Everything on the site is free to use in the meantime.</div>`; };
const fmtDate = iso => iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : "—";

V.login = async mode => {
  if (!Acct.enabled()) return notReady();
  if (Acct.user) { location.hash = "#/account"; return; }
  mode = mode === "signup" ? "signup" : mode === "forgot" ? "forgot" : "signin";
  const titles = { signin: "Sign in", signup: "Create your account", forgot: "Reset your password" };
  main.innerHTML = `<div class="authbox"><h1>${titles[mode]}</h1>
    <form id="af" class="authform" novalidate>
      ${mode === "signup" ? `<label>Name<input class="field" name="name" autocomplete="name" required></label>` : ""}
      <label>Email<input class="field" name="email" type="email" autocomplete="email" required></label>
      ${mode !== "forgot" ? `<label>Password<input class="field" name="password" type="password" minlength="8" autocomplete="${mode === "signup" ? "new-password" : "current-password"}" required></label>` : ""}
      ${mode === "signup" ? `<p class="dim small">At least 8 characters. By creating an account you agree to the <a href="#/terms">terms</a> and <a href="#/privacy">privacy policy</a>.</p>` : ""}
      <button class="btn primary" type="submit">${mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Email me a reset link"}</button>
      <p id="amsg" role="status" class="small"></p>
    </form>
    <p class="small">${mode === "signin" ? `New here? <a href="#/login/signup">Create an account</a> · <a href="#/login/forgot">Forgot password?</a>` : `Already have an account? <a href="#/login">Sign in</a>`}</p></div>`;
  const msg = (t, ok) => { const m = $("#amsg"); m.textContent = t; m.className = "small " + (ok ? "up" : "down"); };
  $("#af").onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (!/^\S+@\S+\.\S+$/.test(f.email || "")) return msg("Enter a valid email address.");
    if (mode !== "forgot" && (f.password || "").length < 8) return msg("Passwords need at least 8 characters.");
    const btn = e.target.querySelector("button"); btn.disabled = true;
    const home = location.origin + location.pathname;
    try {
      if (mode === "signin") {
        const { error } = await Acct.sb.auth.signInWithPassword({ email: f.email, password: f.password });
        if (error) throw error;
        location.hash = sessionStorageGet("after_login") || (Prefs.get("home") ? "#/" + Prefs.get("home") : "#/");
      } else if (mode === "signup") {
        const { data, error } = await Acct.sb.auth.signUp({ email: f.email, password: f.password, options: { data: { full_name: f.name }, emailRedirectTo: home } });
        if (error) throw error;
        if (data.session) { location.hash = "#/account"; } else { msg("Check your inbox — we've sent a link to confirm your email.", true); }
      } else {
        const { error } = await Acct.sb.auth.resetPasswordForEmail(f.email, { redirectTo: home });
        if (error) throw error;
        msg("If that email has an account, a reset link is on its way.", true);
      }
    } catch (err) { msg(err.message || "Something went wrong. Try again."); }
    btn.disabled = false;
  };
};
const sessionStorageGet = k => { try { const v = sessionStorage.getItem(k); sessionStorage.removeItem(k); return v; } catch { return null; } };

V.reset = async () => {
  if (!Acct.enabled()) return notReady();
  if (!Acct.user) { main.innerHTML = `<h1>Reset link expired</h1><div class="empty">Open the latest reset email again, or <a href="#/login/forgot">request a new link</a>.</div>`; return; }
  main.innerHTML = `<div class="authbox"><h1>Choose a new password</h1><form id="rf" class="authform"><label>New password<input class="field" name="password" type="password" minlength="8" autocomplete="new-password" required></label>
    <button class="btn primary">Save password</button><p id="amsg" role="status" class="small"></p></form></div>`;
  $("#rf").onsubmit = async e => {
    e.preventDefault(); const pw = new FormData(e.target).get("password");
    if (pw.length < 8) { $("#amsg").textContent = "Passwords need at least 8 characters."; return; }
    const { error } = await Acct.sb.auth.updateUser({ password: pw });
    $("#amsg").textContent = error ? error.message : "Password saved. You're signed in.";
    $("#amsg").className = "small " + (error ? "down" : "up");
  };
};

V.pricing = async () => {
  const p = CFG || {}, m = p.price_monthly || 199, y = p.price_yearly || 1499, save = m * 12 - y;
  main.innerHTML = `<h1>Plans</h1><p class="lede">Market basics stay free. Pro unlocks the scanners and analytics.</p>
  <div class="plans">
    <div class="plan"><h2>Free</h2><div class="price">₹0</div><ul>${FREE_FEATURES.map(f => `<li>${esc(f)}</li>`).join("")}</ul>
      ${Acct.enabled() && !Acct.user ? `<a class="btn" href="#/login/signup">Create a free account</a>` : ""}</div>
    <div class="plan"><h2>Pro monthly</h2><div class="price">₹${n0(m)}<small> / month</small></div><ul><li>Everything in Free</li>${PRO_FEATURES.map(f => `<li>${esc(f)}</li>`).join("")}</ul>
      <button class="btn primary" data-plan="monthly">Subscribe monthly</button></div>
    <div class="plan best"><h2>Pro yearly</h2><div class="price">₹${n0(y)}<small> / year</small></div><p class="up">Save ₹${n0(save)} — about ${Math.round(save / m)} months free</p><ul><li>Everything in Pro monthly</li></ul>
      <button class="btn primary" data-plan="yearly">Subscribe yearly</button></div>
  </div>
  <p id="pmsg" role="status"></p>
  <p class="dim small">Prices in Indian rupees. Plans renew automatically until you cancel; cancelling stops the next renewal and you keep access until the end of the period you've paid for. Payments are processed by Razorpay (UPI, cards, net banking); we never see your card or UPI details. See <a href="#/refunds">refunds &amp; cancellation</a> and <a href="#/terms">terms</a>.</p>`;
  const msg = (t, ok) => { $("#pmsg").textContent = t; $("#pmsg").className = ok ? "up" : "down"; };
  main.querySelectorAll("[data-plan]").forEach(b => {
    if (!Acct.enabled() || !Acct.payments()) { b.disabled = true; b.textContent = "Coming soon"; return; }
    if (Acct.paid) { b.disabled = true; b.textContent = Acct.sub?.plan === b.dataset.plan ? "Your current plan" : "Already on Pro"; return; }
    b.onclick = async () => {
      if (!Acct.user) { try { sessionStorage.setItem("after_login", "#/pricing"); } catch { } location.hash = "#/login/signup"; return; }
      b.disabled = true; msg("Opening secure checkout…", true);
      try {
        await loadScript("https://checkout.razorpay.com/v1/checkout.js");
        const s = await Acct.call("create-subscription", { plan: b.dataset.plan });
        const rzp = new window.Razorpay({
          key: s.key_id, subscription_id: s.subscription_id, name: "SimplyGo Trading",
          description: b.dataset.plan === "yearly" ? "Pro — yearly" : "Pro — monthly",
          prefill: { email: s.email, name: s.name, contact: s.phone }, theme: { color: "#F2A93B" },
          handler: async resp => {
            msg("Payment received — switching on your plan…", true);
            try { await Acct.call("verify-payment", resp); await Acct.refresh((await Acct.sb.auth.getSession()).data.session); for (const k in cache) delete cache[k]; location.hash = "#/account"; }
            catch (err) { msg(err.message + " If money was debited, your plan will switch on within a few minutes."); }
          },
          modal: { ondismiss: () => { b.disabled = false; msg("Checkout closed. You haven't been charged."); } },
        });
        rzp.on("payment.failed", r => { b.disabled = false; msg(`Payment failed: ${r.error?.description || "try another method"}.`); });
        rzp.open();
      } catch (err) { b.disabled = false; msg(err.message); }
    };
  });
};
const loadScript = src => new Promise((ok, bad) => { if ([...document.scripts].some(s => s.src === src)) return ok(); const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => bad(new Error("Couldn't reach Razorpay. Check your connection and try again.")); document.head.append(s); });

V.account = async () => {
  if (!Acct.enabled()) return notReady();
  if (!Acct.user) { location.hash = "#/login"; return; }
  const s = Acct.sub, pr = Prefs.all();
  const status = !s || s.status === "none" || s.status === "created" ? `You're on the free plan. <a href="#/pricing">See Pro plans</a>`
    : s.status === "active" && !s.cancel_at_period_end ? `<b class="up">Pro ${esc(s.plan)}</b> — renews on ${fmtDate(s.current_end)}.`
    : Acct.paid ? `<b>Pro ${esc(s.plan)}</b> — renewal cancelled. You have access until ${fmtDate(s.current_end)}.`
    : s.status === "halted" ? `<b class="down">Your renewal payment failed.</b> Razorpay will retry; Pro features are paused until it succeeds. You can also <a href="#/pricing">subscribe again</a>.`
    : `Your Pro plan ended on ${fmtDate(s.current_end)}. <a href="#/pricing">Renew</a>`;
  const screens = SCREENS.map(x => `<option value="${x.id}" ${pr.screen === x.id ? "selected" : ""}>${esc(x.g)}: ${esc(x.t)}</option>`).join("");
  const homes = [["", "Market today"], ["heatmap", "Heatmap"], ["screener", "Screeners"], ["smc", "Smart money"], ["fno", "F&O"], ["news", "News"], ["commodities", "Commodities"]];
  main.innerHTML = `<h1>Your account</h1>
  <div class="grid2"><div>
    <h2>Plan</h2><p>${status}</p>
    ${s && s.status === "active" && !s.cancel_at_period_end ? `<button class="btn" id="cancel">Cancel auto-renewal</button> <span id="cmsg" class="small" role="status"></span>` : ""}
    <h2>Profile</h2>
    <form id="pf" class="authform"><label>Email<input class="field" value="${esc(Acct.user.email)}" disabled></label>
      <label>Name<input class="field" name="full_name" value="${esc(Acct.profile?.full_name || "")}" autocomplete="name"></label>
      <label>Mobile (pre-fills checkout)<input class="field" name="phone" value="${esc(Acct.profile?.phone || "")}" autocomplete="tel" inputmode="tel"></label>
      <button class="btn">Save profile</button> <span id="pmsg2" class="small" role="status"></span></form>
    <h2>Payments</h2><div id="pays"></div>
    <p><button class="btn" id="out">Sign out</button></p>
    <h2>Delete account</h2><p class="small dim">Deletes your login, profile, preferences and plan. Any active renewal is cancelled straight away. Payment records stay with Razorpay as the law requires.</p>
    <p><button class="btn" id="del">Delete my account</button> <span id="dmsg" class="small" role="status"></span></p>
  </div><div>
    <h2>Preferences</h2><p class="dim small">Saved in a cookie on this browser and in your account, so they follow you to other devices.</p>
    <form id="prf" class="authform">
      <label>Open the site on<select class="field" name="home">${homes.map(([v, l]) => `<option value="${v}" ${pr.home === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Heatmap shows<select class="field" name="heatUniverse"><option value="all" ${pr.heatUniverse !== "fno" ? "selected" : ""}>Nifty 500</option><option value="fno" ${pr.heatUniverse === "fno" ? "selected" : ""}>F&amp;O stocks</option></select></label>
      <label>Screeners open on<select class="field" name="screen"><option value="">First screen in the list</option>${screens}</select></label>
      <label class="check"><input type="checkbox" name="fnoOnly" ${pr.fnoOnly ? "checked" : ""}> Show only F&amp;O stocks in screeners</label>
      <div><b class="small">Watchlist</b><div id="wl" class="small">${(pr.watchlist || []).length ? pr.watchlist.map(x => `<button type="button" class="tag g" data-rm="${esc(x)}" title="Remove">${esc(x)} ✕</button>`).join(" ") : `<span class="dim">Add stocks with the ☆ button on any stock page.</span>`}</div></div>
      <button class="btn primary">Save preferences</button> <span id="prmsg" class="small" role="status"></span>
    </form></div></div>`;
  $("#out").onclick = async () => { await Acct.sb.auth.signOut(); location.hash = "#/"; };
  $("#pf").onsubmit = async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    const { error } = await Acct.sb.from("profiles").update({ full_name: f.full_name, phone: f.phone, updated_at: new Date().toISOString() }).eq("id", Acct.user.id);
    $("#pmsg2").textContent = error ? error.message : "Saved."; if (!error) { Acct.profile = { ...Acct.profile, ...f }; Acct.renderBadge(); } };
  $("#prf").onsubmit = e => { e.preventDefault(); const f = new FormData(e.target);
    Prefs.set({ home: f.get("home"), heatUniverse: f.get("heatUniverse"), screen: f.get("screen"), fnoOnly: f.get("fnoOnly") === "on" });
    $("#prmsg").textContent = "Saved."; };
  $("#wl").onclick = e => { const x = e.target.dataset?.rm; if (!x) return; Prefs.set({ watchlist: Prefs.get("watchlist").filter(s => s !== x) }); e.target.remove(); };
  const d = $("#del");
  d.onclick = async () => {
    if (!d.dataset.sure) { d.dataset.sure = 1; d.textContent = "Yes, delete everything"; $("#dmsg").textContent = "This can't be undone."; return; }
    d.disabled = true;
    try { await Acct.call("delete-account", {}); await Acct.sb.auth.signOut().catch(() => {}); Prefs.reset(); location.hash = "#/"; }
    catch (err) { $("#dmsg").textContent = err.message; d.disabled = false; }
  };
  const c = $("#cancel");
  if (c) c.onclick = async () => {
    if (!c.dataset.sure) { c.dataset.sure = 1; c.textContent = "Yes, cancel renewal"; $("#cmsg").textContent = `You'll keep Pro until ${fmtDate(s.current_end)}.`; return; }
    c.disabled = true;
    try { await Acct.call("cancel-subscription", {}); await Acct.refresh((await Acct.sb.auth.getSession()).data.session); V.account(); }
    catch (err) { $("#cmsg").textContent = err.message; c.disabled = false; }
  };
  const { data: pays } = await Acct.sb.from("payments").select("id, amount_paise, status, created_at").order("created_at", { ascending: false }).limit(24);
  $("#pays").append(table([{ k: "created_at", h: "Date", l: 1, f: r => fmtDate(r.created_at) }, { k: "amount_paise", h: "Amount", f: r => r.amount_paise ? "₹" + n(r.amount_paise / 100) : "—" }, { k: "status", h: "Status", l: 1 }, { k: "id", h: "Payment ID", l: 1, f: r => `<span class="dim">${esc(r.id)}</span>` }],
    pays || [], { empty: "No payments yet." }));
};

/* ---------------------------------------------------------------- policies (required by Razorpay) */
const contactLine = () => `Telegram <a href="https://t.me/mohalitrader" target="_blank" rel="noopener">t.me/mohalitrader</a>${CFG?.support_email ? `, or email <a href="mailto:${esc(CFG.support_email)}">${esc(CFG.support_email)}</a>` : ""}`;
const policy = (title, body) => { main.innerHTML = `<div class="prose"><h1>${title}</h1><p class="dim">Last updated 2 December 2026</p>${body}</div>`; };
V.terms = () => policy("Terms of use", `
  <h2>The service</h2><p>SimplyGo Trading provides software tools and data analytics for Indian markets: screeners, charts, levels, backtests and news. It is an information and education service. We are not registered with SEBI as an Investment Adviser or Research Analyst and we do not give personalised advice or buy/sell recommendations. You alone decide what to trade.</p>
  <h2>Accounts</h2><p>Keep your password private; an account is for one person. We may suspend accounts that share access, scrape the site or abuse the service.</p>
  <h2>Subscriptions</h2><p>Pro plans are billed in advance, monthly or yearly, through Razorpay and renew automatically until cancelled. You can cancel at any time from your account page; access continues until the end of the paid period. Prices can change with at least 15 days' notice and apply from your next renewal.</p>
  <h2>Data</h2><p>Data comes from public sources and may be delayed, incomplete or wrong. Features may change or be unavailable at times, for example when a source stops responding.</p>
  <h2>Liability</h2><p>To the extent the law allows, we are not liable for trading losses or indirect damages arising from use of the service. Our total liability is limited to the fees you paid in the previous three months.</p>
  <h2>Law</h2><p>These terms are governed by the laws of India, and courts at Mohali, Punjab have jurisdiction.</p>
  <h2>Contact</h2><p>${contactLine()}.</p>`);
V.privacy = () => policy("Privacy policy", `
  <h2>What we collect</h2><ul><li>Account details: email, name and (optionally) mobile number.</li><li>Your saved preferences and watchlist.</li><li>Subscription and payment status from Razorpay: plan, dates, payment IDs and amounts. Card, UPI and bank details go directly to Razorpay and never reach us.</li></ul>
  <h2>Cookies and storage</h2><ul><li><b>sgt_prefs</b> — a first-party cookie that stores your preferences while you're signed in (one year; removed when you sign out).</li><li>Your sign-in session is kept in your browser's local storage by Supabase, our login provider.</li><li>The trade journal is stored only in your browser.</li><li>We use no advertising or analytics trackers.</li></ul>
  <h2>Who processes it</h2><p>Supabase (accounts and database), Razorpay (payments) and GitHub Pages (hosting). We don't sell or share your data with anyone else.</p>
  <h2>Your choices</h2><p>You can edit your profile and preferences on the account page. You can delete your account and data yourself from the account page, or ask us to: ${contactLine()}.</p>`);
V.refunds = () => policy("Refunds &amp; cancellation", `
  <ul><li>You can cancel auto-renewal at any time from your account page. You keep Pro until the end of the period you've paid for, and you won't be charged again.</li>
  <li>Payments for a period that has already started are not refundable, except as below.</li>
  <li>If you were charged twice, charged after cancelling, or couldn't access Pro because of a fault on our side, contact us within 7 days of the charge and we will refund it in full. Approved refunds go back to your original payment method through Razorpay, usually within 5–7 working days.</li>
  <li>To request a refund: ${contactLine()}, with your payment ID from the account page.</li></ul>`);
V.contact = () => policy("Contact", `<p>Questions, billing help or feedback: ${contactLine()}.</p>
  <p>Videos and market walkthroughs: <a href="http://www.youtube.com/@SimplyGoTrading" target="_blank" rel="noopener">YouTube @SimplyGoTrading</a>.</p>`);

/* ---------------------------------------------------------------- router */
const routes = { "": V.home, heatmap: V.heatmap, screener: V.screener, smc: V.smc, intraday: V.intraday, stock: V.stock, fno: V.fno, fiidii: V.fiidii, calendar: V.calendar, insider: V.insider, journal: V.journal, learn: V.learn, data: V.data, news: V.news, commodities: V.commodities, commodity: V.commodity, backtest: V.backtest, login: V.login, reset: V.reset, pricing: V.pricing, account: V.account, terms: V.terms, privacy: V.privacy, refunds: V.refunds, contact: V.contact };
let lastRoute = "";
async function route() {
  const [, page = "", arg] = location.hash.replace(/^#/, "").split("/");
  const key = page + "/" + (["screener", "smc", "intraday", "news"].includes(page) ? "" : arg || "");
  document.querySelectorAll(".side a").forEach(a => a.classList.toggle("on", a.getAttribute("href") === "#/" + page));
  if (key === lastRoute && ["screener", "smc", "intraday", "news"].includes(page)) return;
  lastRoute = key;
  main.innerHTML = `<p class="dim">Loading…</p>`;
  await (routes[page] || V.home)(arg);
  main.focus({ preventScroll: true }); window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
(async () => {
  CFG = await load("site_config");
  await Acct.init().catch(e => console.warn("accounts unavailable", e));
  const [meta, st] = await Promise.all([load("meta"), freeStocks()]);
  $("#stamp").textContent = meta ? `Updated ${meta.updated.replace("T", " ")} IST${meta.market_live ? " · market open" : ""}` : "No data yet";
  if (st) $("#symlist").innerHTML = st.rows.map(r => `<option value="${esc(r.s)}">${esc(r.n)}</option>`).join("");
  if (!location.hash && Acct.user && Prefs.get("home")) location.replace("#/" + Prefs.get("home"));
  $("#searchForm").onsubmit = e => { e.preventDefault(); const v = $("#q").value.trim().toUpperCase(); if (v) location.hash = "#/stock/" + encodeURIComponent(v); $("#q").value = ""; };
  route();
})();
