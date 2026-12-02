"""
Market news from public RSS feeds + NSE corporate announcements.
Only headline, link, source and time are stored — readers click through to the publisher.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta
from email.utils import parsedate_to_datetime

import requests

UA = {"User-Agent": "Mozilla/5.0 (compatible; SimplyGoTrading/1.0; +https://github.com/ajaydhamija/SimplyGoTrading)"}

FEEDS = [
    ("Markets", "Economic Times", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"),
    ("Markets", "ET Stocks", "https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms"),
    ("Markets", "Moneycontrol", "https://www.moneycontrol.com/rss/marketreports.xml"),
    ("Markets", "Moneycontrol", "https://www.moneycontrol.com/rss/business.xml"),
    ("Markets", "Mint", "https://www.livemint.com/rss/markets"),
    ("Markets", "Business Standard", "https://www.business-standard.com/rss/markets-106.rss"),
    ("Global", "CNBC", "https://www.cnbc.com/id/20910258/device/rss/rss.html"),
    ("Global", "CNBC", "https://www.cnbc.com/id/100003114/device/rss/rss.html"),
    ("Commodities", "ET Commodities", "https://economictimes.indiatimes.com/markets/commodities/rssfeeds/1808152121.cms"),
    ("Regulators", "SEBI", "https://www.sebi.gov.in/sebirss.xml"),
    ("Regulators", "RBI", "https://www.rbi.org.in/pressreleases_rss.xml"),
    ("Regulators", "NSE circulars", "https://nsearchives.nseindia.com/content/RSS/Circulars.xml"),
]

POS = re.compile(r"\b(surge|surges|jump|jumps|soar|soars|rally|rallies|gain|gains|rise|rises|beat|beats|upgrade|"
                 r"record high|bullish|buy|outperform|profit up|wins|bags|order win|approval)\b", re.I)
NEG = re.compile(r"\b(fall|falls|slump|slumps|plunge|plunges|crash|tank|tanks|drop|drops|decline|declines|miss|misses|"
                 r"downgrade|bearish|sell|loss|losses|probe|penalty|fraud|default|cut|cuts|weak|slips|sinks)\b", re.I)


def _date(s: str | None):
    if not s:
        return None
    try:
        d = parsedate_to_datetime(s)
    except (TypeError, ValueError):
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone(timedelta(hours=5, minutes=30)))
    return d.astimezone(timezone(timedelta(hours=5, minutes=30))).isoformat(timespec="minutes")


def tone(title: str) -> int:
    p, n = len(POS.findall(title)), len(NEG.findall(title))
    return 1 if p > n else -1 if n > p else 0


def fetch_feeds(session: requests.Session | None = None) -> tuple[list[dict], dict]:
    s = session or requests.Session()
    items, health = [], {}
    for cat, src, url in FEEDS:
        try:
            r = s.get(url, headers=UA, timeout=15)
            r.raise_for_status()
            root = ET.fromstring(r.content)
            n = 0
            for it in root.iter("item"):
                title = (it.findtext("title") or "").strip()
                link = (it.findtext("link") or "").strip()
                if not title or not link:
                    continue
                items.append({"cat": cat, "src": src, "title": re.sub(r"\s+", " ", title)[:220], "url": link,
                              "t": _date(it.findtext("pubDate") or it.findtext("{http://purl.org/dc/elements/1.1/}date"))})
                n += 1
                if n >= 40:
                    break
            health[f"{src} ({cat})"] = n
        except Exception as e:
            health[f"{src} ({cat})"] = f"error: {str(e)[:60]}"
    seen, out = set(), []
    for it in sorted(items, key=lambda x: x["t"] or "", reverse=True):
        k = it["title"].lower()[:80]
        if k in seen:
            continue
        seen.add(k)
        it["tone"] = tone(it["title"])
        out.append(it)
    return out, health


STOP = {"india", "indian", "bank", "the", "national", "state", "power", "united", "general", "global", "life",
        "capital", "finance", "home", "first", "new", "great", "star", "central", "eastern", "max", "oil", "gas"}


def tag_symbols(items: list[dict], universe: list[dict]) -> None:
    """Attach NSE symbols mentioned in a headline (symbol as a word, or the company's name)."""
    pats = []
    for u in universe:
        sym, name = u["symbol"], re.sub(r"\b(Ltd\.?|Limited|India|\(.*?\))", "", u.get("name") or "", flags=re.I).strip(" .")
        keys = set()
        if len(sym) >= 3 and sym.isalpha():
            keys.add(r"\b" + re.escape(sym) + r"\b")
        words = name.split()
        if words:
            if len(words) >= 2:
                keys.add(r"\b" + re.escape(" ".join(words[:2])) + r"\b")
            if len(words[0]) >= 5 and words[0].lower() not in STOP:
                keys.add(r"\b" + re.escape(words[0]) + r"\b")
        if keys:
            pats.append((sym, re.compile("|".join(keys), re.I if not sym.isupper() else 0)))
    for it in items:
        hits = []
        for sym, p in pats:
            if p.search(it["title"]):
                hits.append(sym)
        it["syms"] = hits[:4]


def announcements(nse) -> list[dict]:
    d = nse.get("/api/corporate-announcements", {"index": "equities"})
    rows = d if isinstance(d, list) else d.get("data", [])
    out = []
    for r in rows[:300]:
        out.append({"s": r.get("symbol"), "co": r.get("sm_name"), "subject": r.get("desc"),
                    "text": (r.get("attchmntText") or "")[:240], "t": r.get("an_dt") or r.get("sort_date"),
                    "url": r.get("attchmntFile")})
    return out
