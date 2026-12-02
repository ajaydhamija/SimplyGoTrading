"""
Moves paid-plan data out of the public site and into the private Supabase Storage bucket "premium".

Runs in GitHub Actions after build_data.py. Does nothing (site stays fully free) unless the repository
has the secrets SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Also writes data/site_config.json with the
PUBLIC settings the browser needs (Supabase URL + anon key, Razorpay key id, plan prices).

    python scripts/publish_premium.py _site
"""
from __future__ import annotations

import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

SITE = Path(sys.argv[1] if len(sys.argv) > 1 else "_site")
DATA = SITE / "data"

PREMIUM = ["stocks.json", "fno.json", "backtest.json", "fundamentals.json"]          # plus every stock chart file in data/ohlc/
FREE_OHLC_PREFIX = "C_"                                          # commodity charts stay free

url = os.environ.get("SUPABASE_URL", "").rstrip("/")
service = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
anon = os.environ.get("SUPABASE_ANON_KEY", "")

config = {
    "supabase_url": url or None,
    "supabase_anon_key": anon or None,
    "razorpay_key_id": os.environ.get("RAZORPAY_KEY_ID") or None,
    "price_monthly": int(os.environ.get("PRICE_MONTHLY") or 299),
    "price_yearly": int(os.environ.get("PRICE_YEARLY") or 2999),
    "support_email": os.environ.get("SUPPORT_EMAIL") or None,
    "premium": "public",
}


def upload(path: Path) -> tuple[str, bool, str]:
    key = path.relative_to(DATA).as_posix()
    r = requests.post(f"{url}/storage/v1/object/premium/{key}", data=path.read_bytes(), timeout=60,
                      headers={"Authorization": f"Bearer {service}", "apikey": service,
                               "Content-Type": "application/json", "x-upsert": "true",
                               "Cache-Control": "max-age=60"})
    return key, r.ok, "" if r.ok else f"{r.status_code} {r.text[:120]}"


def main():
    files = [DATA / f for f in PREMIUM if (DATA / f).exists()]
    files += [p for p in (DATA / "ohlc").glob("*.json") if not p.name.startswith(FREE_OHLC_PREFIX)]
    if url and service and anon:
        with ThreadPoolExecutor(16) as ex:
            results = list(ex.map(upload, files))
        failed = [r for r in results if not r[1]]
        print(f"uploaded {len(results) - len(failed)}/{len(results)} premium files")
        for f in failed[:10]:
            print("  failed:", f[0], f[2])
        # Only lock the site if the core files made it; otherwise stay public rather than break pages.
        core_ok = all(any(r[0] == f and r[1] for r in results) for f in PREMIUM if (DATA / f).exists())
        if core_ok:
            for p in files:
                p.unlink()
            config["premium"] = "supabase"
        else:
            print("core premium uploads failed — leaving data public this run")
    else:
        print("Supabase secrets not set — publishing all data publicly (no paywall)")
    (DATA / "site_config.json").write_text(json.dumps(config))
    meta = DATA / "meta.json"
    if meta.exists():
        m = json.loads(meta.read_text())
        m["premium"] = config["premium"]
        meta.write_text(json.dumps(m))


if __name__ == "__main__":
    main()
