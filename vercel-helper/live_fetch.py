#!/usr/bin/env python3
"""
On-demand live market & exchange rate fetcher for US Power Grid + NGPL Dashboard v1.3.0.
Runs ONLY when explicitly invoked (by helper/server.py on an HTTP request, or by refresh_data.py).
No background threads, no scheduled jobs, no polling when closed.

Reads optional API keys ONLY from environment variables (never hardcoded, printed, or logged):
  - EIA_API_KEY  (optional; fetches EIA-930 demand, interchange, fuel mix and estimated CO2 if configured)
  - PJM_API_KEY  (optional; free PJM Data Miner 2 key for PJM live prices/load/fuel)
  - AESO_API_KEY (optional; free AESO API portal key for Alberta live pool price)
"""
from __future__ import annotations

import concurrent.futures
import json
import math
import os
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

from eia_live import fetch_eia930

try:
    from zoneinfo import ZoneInfo
    CT_TZ = ZoneInfo("America/Chicago")
except Exception:
    CT_TZ = timezone(timedelta(hours=-6))

# Direct combustion CO2 emission factors (g CO2 / kWh)
# Source: U.S. EIA FAQ "How much carbon dioxide is produced per kilowatthour of U.S. electricity generation?"
# Coal: 2.26 lb/kWh = 1025 g/kWh; Natural Gas: 0.97 lb/kWh = 440 g/kWh; Petroleum/Oil: 2.44 lb/kWh = 1107 g/kWh;
# Other (mixed residual fossil/waste): 450 g/kWh; Zero-carbon direct combustion (Nuclear, Hydro, Wind, Solar, Storage): 0.
EMISSION_FACTORS_G_KWH: Dict[str, float] = {
    "Coal": 1025.0,
    "Natural Gas": 440.0,
    "Oil": 1107.0,
    "Other": 450.0,
    "Nuclear": 0.0,
    "Hydro": 0.0,
    "Wind": 0.0,
    "Solar": 0.0,
    "Storage": 0.0,
}

EMISSION_FACTORS_SOURCE = (
    "U.S. EIA direct combustion factors (Coal 1,025; Natural Gas 440; Oil/Petroleum 1,107; "
    "Other residual 450; Nuclear/Hydro/Wind/Solar/Storage 0 g CO2/kWh)"
)

# Operator feeds allowed to supersede EIA-930 in CARBON mode per Troi Spec v1.1 Item B:
# "Use CAISO, PJM, MISO, ISO-NE, and NYISO when a newer complete fuel set is available.
#  ERCOT, SPP, and unavailable operator feeds use hourly EIA-930 CO2 by fuel."
OPERATOR_CARBON_ALLOWED = {"CISO", "PJM", "MISO", "ISNE", "NYIS"}


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def fmt_ct_short(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    d = dt.astimezone(CT_TZ)
    return d.strftime("%b %d, %I:%M %p CT").replace(" 0", " ")


def fmt_ct_iso(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    return dt.astimezone(CT_TZ).isoformat()


def parse_ts(val: Any) -> Optional[datetime]:
    if val is None:
        return None
    try:
        if hasattr(val, "to_pydatetime"):
            dt = val.to_pydatetime()
        elif isinstance(val, datetime):
            dt = val
        else:
            dt = datetime.fromisoformat(str(val))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def safe_float(v: Any) -> Optional[float]:
    if v is None:
        return None
    try:
        f = float(v)
        if math.isnan(f) or math.isinf(f):
            return None
        return f
    except Exception:
        return None


def map_fuel_column(col: str) -> Optional[str]:
    c = col.strip().lower()
    if c in ("time", "interval start", "interval end", "date", "timestamp"):
        return None
    if "import" in c or "total" in c:
        return None
    if "coal" in c or "lignite" in c:
        return "Coal"
    if "gas" in c and "landfill" not in c and "biogas" not in c:
        return "Natural Gas"
    if "nuclear" in c:
        return "Nuclear"
    if "wind" in c:
        return "Wind"
    if "solar" in c:
        return "Solar"
    if "hydro" in c or "water" in c:
        return "Hydro"
    if "storage" in c or "batter" in c or "pumped" in c:
        return "Storage"
    if "oil" in c or "diesel" in c or "petrol" in c or "kerosene" in c:
        return "Oil"
    if any(k in c for k in ("other", "bio", "geo", "waste", "refuse", "wood", "landfill", "dual", "thermal")):
        return "Other"
    return "Other"


def compute_carbon_from_fuel_mw(fuel_mw: Dict[str, float]) -> Optional[Dict[str, Any]]:
    """Compute g CO2/kWh from positive generation MW by canonical fuel."""
    pos_mw: Dict[str, float] = {}
    total_mw = 0.0
    for k, v in fuel_mw.items():
        if v is None or v <= 0:
            continue
        pos_mw[k] = pos_mw.get(k, 0.0) + float(v)
        total_mw += float(v)
    if total_mw <= 0:
        return None
    total_co2_rate = 0.0
    by_fuel: List[Dict[str, Any]] = []
    for k, mw in pos_mw.items():
        ef = EMISSION_FACTORS_G_KWH.get(k, 450.0)
        contrib_g_kwh = (mw / total_mw) * ef
        total_co2_rate += contrib_g_kwh
        by_fuel.append({
            "fuel": "Other" if k == "Oil" else k,
            "raw_fuel": k,
            "mw": round(mw, 1),
            "share_pct": round(100.0 * mw / total_mw, 1),
            "ef_g_kwh": ef,
            "co2_g_kwh": round(contrib_g_kwh, 1),
        })
    # Merge if both Other and Oil exist into separate or keep raw_fuel for clarity
    by_fuel.sort(key=lambda x: (-x["co2_g_kwh"], -x["mw"]))
    # Also compute 8-fuel pct map matching dashboard
    pct_8: Dict[str, float] = {f: 0.0 for f in ("Hydro", "Storage", "Natural Gas", "Other", "Wind", "Nuclear", "Solar", "Coal")}
    for item in by_fuel:
        f8 = item["fuel"] if item["fuel"] in pct_8 else "Other"
        pct_8[f8] = round(pct_8[f8] + item["share_pct"], 1)
    return {
        "carbon_g_kwh": round(total_co2_rate, 1),
        "total_gen_mw": round(total_mw, 1),
        "by_fuel": by_fuel,
        "fuel_mix_pct": pct_8,
    }


def fetch_boc_cad_usd() -> Dict[str, Any]:
    """Fetch daily CAD -> USD rate (USD per 1 CAD) from Bank of Canada Valet API."""
    url = "https://www.bankofcanada.ca/valet/observations/FXCADUSD/json?recent=15"
    fetched = now_utc()
    try:
        r = requests.get(url, timeout=12)
        r.raise_for_status()
        payload = r.json()
        obs = payload.get("observations", [])
        history: List[Dict[str, Any]] = []
        for o in obs:
            d = o.get("d")
            v = safe_float((o.get("FXCADUSD") or {}).get("v"))
            if d and v is not None and v > 0:
                history.append({"date": d, "rate_usd_per_cad": v})
        history.sort(key=lambda x: x["date"])
        if not history:
            return {
                "status": "error",
                "error": "No FXCADUSD observations returned",
                "source": "Bank of Canada Valet API (FXCADUSD)",
                "source_url": "https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/",
                "fetched_utc": fetched.isoformat(),
                "fetched_ct": fmt_ct_short(fetched),
            }
        latest = history[-1]
        # Bank of Canada publishes on business days; check age (>4 calendar days = stale)
        latest_dt = datetime.strptime(latest["date"], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        age_days = (fetched - latest_dt).total_seconds() / 86400.0
        return {
            "status": "ok",
            "pair": "USD per CAD",
            "rate_usd_per_cad": latest["rate_usd_per_cad"],
            "date": latest["date"],
            "stale": age_days > 5.5,  # accounts for 3-day holiday weekends (e.g. Dec 25-28)
            "history": history,
            "source": "Bank of Canada Valet API (FXCADUSD)",
            "source_url": "https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/",
            "fetched_utc": fetched.isoformat(),
            "fetched_ct": fmt_ct_short(fetched),
        }
    except Exception as e:
        return {
            "status": "error",
            "error": str(e),
            "source": "Bank of Canada Valet API (FXCADUSD)",
            "source_url": "https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/",
            "fetched_utc": fetched.isoformat(),
            "fetched_ct": fmt_ct_short(fetched),
        }


def extract_fuel_from_df(df) -> Tuple[Optional[Dict[str, float]], Optional[datetime]]:
    if df is None or len(df) == 0:
        return None, None
    row = df.iloc[-1]
    ts = parse_ts(row.get("Interval Start") if "Interval Start" in df.columns else row.get("Time"))
    fuel_mw: Dict[str, float] = {}
    for col in df.columns:
        canon = map_fuel_column(str(col))
        if not canon:
            continue
        v = safe_float(row[col])
        if v is not None:
            fuel_mw[canon] = fuel_mw.get(canon, 0.0) + v
    return (fuel_mw if fuel_mw else None), ts


def extract_load_from_df(df, col_candidates=("Load", "Ontario Load", "Market Total Load")) -> Tuple[Optional[float], Optional[datetime]]:
    if df is None or len(df) == 0:
        return None, None
    row = df.iloc[-1]
    ts = parse_ts(row.get("Interval Start") if "Interval Start" in df.columns else row.get("Time"))
    for c in col_candidates:
        if c in df.columns:
            v = safe_float(row[c])
            if v is not None:
                return round(v, 1), ts
    return None, ts


def pick_lmp_row(df, preferred_locs: List[str], price_col: str = "LMP"):
    if df is None or len(df) == 0 or price_col not in df.columns:
        return None, None, None
    loc_col = "Location" if "Location" in df.columns else None
    chosen_row = None
    chosen_loc = None
    if loc_col:
        for loc in preferred_locs:
            sub = df[df[loc_col].astype(str).str.strip().str.upper() == loc.upper()]
            if len(sub) > 0:
                chosen_row = sub.iloc[-1]
                chosen_loc = str(chosen_row[loc_col]).strip()
                break
        if chosen_row is None:
            chosen_row = df.iloc[-1]
            chosen_loc = str(chosen_row[loc_col]).strip()
    else:
        chosen_row = df.iloc[-1]
        chosen_loc = preferred_locs[0] if preferred_locs else "System"
    price = safe_float(chosen_row[price_col])
    ts = parse_ts(chosen_row.get("Interval Start") if "Interval Start" in df.columns else chosen_row.get("Time"))
    return price, chosen_loc, ts


def fetch_one_iso(iso_id: str, fx_rate: Optional[float], fx_date: Optional[str], fx_stale: bool) -> Dict[str, Any]:
    import gridstatus

    fetched = now_utc()
    meta_map = {
        "ERCO": ("ERCOT", "Ercot", "USD", ["HB_HUBAVG", "HB_HOUSTON"], "ERCOT Hub Average (HB_HUBAVG)", False),
        "CISO": ("CAISO", "CAISO", "USD", ["TH_SP15_GEN-APND", "TH_NP15_GEN-APND"], "CAISO SP15 Trading Hub (TH_SP15_GEN-APND)", False),
        "MISO": ("MISO", "MISO", "USD", ["INDIANA.HUB", "ILLINOIS.HUB"], "MISO Indiana Hub (INDIANA.HUB)", True),
        "SWPP": ("SPP", "SPP", "USD", ["SPPSOUTH_HUB", "SPPNORTH_HUB"], "SPP South Hub (SPPSOUTH_HUB)", True),
        "NYIS": ("NYISO", "NYISO", "USD", ["N.Y.C.", "HUD VL", "CENTRL"], "NYISO Zone J — N.Y.C.", False),
        "ISNE": ("ISO-NE", "ISONE", "USD", [".H.INTERNAL_HUB"], "ISO-NE Internal Hub (.H.INTERNAL_HUB)", False),
        "PJM":  ("PJM", "PJM", "USD", ["WESTERN HUB", "PJM-RTO"], "PJM Western Hub (WESTERN HUB)", True),
        "IESO": ("IESO", "IESO", "CAD", ["ONZP"], "IESO Ontario Zonal Price (ONZP)", False),
        "AESO": ("AESO", "AESO", "CAD", ["POOL"], "AESO System Pool Price", False),
    }
    name, cls_name, currency, hubs, hub_desc, approx_area = meta_map[iso_id]
    out: Dict[str, Any] = {
        "id": iso_id,
        "name": name,
        "source": f"gridstatus · {name}",
        "currency": currency,
        "hub_label": hub_desc,
        "approximate_area": approx_area,
        "status": "error",
        "reason": None,
        "fetched_utc": fetched.isoformat(),
        "fetched_ct": fmt_ct_short(fetched),
        "price_usd_mwh": None,
        "price_native": None,
        "price_location": None,
        "price_ts_utc": None,
        "price_ts_ct": None,
        "fx_converted": currency != "USD",
        "fx_rate_usd_per_cad": fx_rate if currency == "CAD" else None,
        "fx_date": fx_date if currency == "CAD" else None,
        "fx_stale": fx_stale if currency == "CAD" else False,
        "load_mw": None,
        "load_ts_utc": None,
        "load_ts_ct": None,
        "fuel_mix": None,
        "fuel_ts_utc": None,
        "fuel_ts_ct": None,
        "carbon": None,
        "operator_carbon_allowed": iso_id in OPERATOR_CARBON_ALLOWED,
    }

    # Check API key requirements without ever logging or printing key values
    if iso_id == "PJM" and not os.environ.get("PJM_API_KEY"):
        out["status"] = "no_key"
        out["reason"] = "Requires free PJM Data Miner 2 API key (PJM_API_KEY env var on helper host)"
        return out
    if iso_id == "AESO" and not os.environ.get("AESO_API_KEY"):
        out["status"] = "no_key"
        out["reason"] = "Requires free AESO API key (AESO_API_KEY env var on helper host)"
        return out

    try:
        iso = getattr(gridstatus, cls_name)()
    except Exception as e:
        out["status"] = "error"
        out["reason"] = f"Init failed: {e}"
        return out

    errors: List[str] = []

    # 1. Price
    try:
        df_p = None
        if iso_id == "ERCO":
            df_p = iso.get_lmp(date="latest")
        elif iso_id in ("CISO", "MISO", "NYIS", "ISNE", "PJM"):
            df_p = iso.get_lmp(date="latest", market="REAL_TIME_5_MIN")
        elif iso_id == "SWPP":
            df_p = iso.get_lmp_real_time_5_min_by_location(date="latest")
        elif iso_id == "IESO":
            df_p = iso.get_lmp_real_time_5_min_ontario_zonal(date="latest")
        elif iso_id == "AESO":
            if hasattr(iso, "get_pool_price"):
                df_p = iso.get_pool_price(date="latest")
        p_col = "Pool Price" if (df_p is not None and "Pool Price" in df_p.columns) else "LMP"
        price_native, loc, ts_p = pick_lmp_row(df_p, hubs, price_col=p_col)
        if price_native is not None:
            out["price_native"] = round(price_native, 2)
            out["price_location"] = loc
            out["price_ts_utc"] = ts_p.isoformat() if ts_p else None
            out["price_ts_ct"] = fmt_ct_short(ts_p)
            if currency == "USD":
                out["price_usd_mwh"] = round(price_native, 2)
            elif currency == "CAD":
                if fx_rate is not None and fx_rate > 0:
                    out["price_usd_mwh"] = round(price_native * fx_rate, 2)
                else:
                    out["price_usd_mwh"] = None
                    errors.append("Exchange rate unavailable")
    except Exception as e:
        errors.append(f"price: {type(e).__name__}: {str(e)[:120]}")

    # 2. Load
    try:
        df_l = None
        if iso_id in ("ERCO", "NYIS"):
            df_l = iso.get_load(date="today")
        elif iso_id == "IESO":
            df_l = iso.get_real_time_totals(date="latest")
        elif hasattr(iso, "get_load"):
            df_l = iso.get_load(date="latest")
        load_mw, ts_l = extract_load_from_df(df_l)
        if load_mw is not None:
            out["load_mw"] = load_mw
            out["load_ts_utc"] = ts_l.isoformat() if ts_l else None
            out["load_ts_ct"] = fmt_ct_short(ts_l)
    except Exception as e:
        errors.append(f"load: {type(e).__name__}: {str(e)[:120]}")

    # 3. Fuel mix & Carbon (for allowed ISOs)
    try:
        df_f = None
        if iso_id == "NYIS":
            df_f = iso.get_fuel_mix(date="today")
        elif hasattr(iso, "get_fuel_mix"):
            df_f = iso.get_fuel_mix(date="latest")
        fuel_mw, ts_f = extract_fuel_from_df(df_f)
        if fuel_mw:
            out["fuel_mix"] = {k: round(v, 1) for k, v in fuel_mw.items()}
            out["fuel_ts_utc"] = ts_f.isoformat() if ts_f else None
            out["fuel_ts_ct"] = fmt_ct_short(ts_f)
            carb = compute_carbon_from_fuel_mw(fuel_mw)
            if carb:
                out["carbon"] = carb
    except Exception as e:
        errors.append(f"fuel: {type(e).__name__}: {str(e)[:120]}")

    if out["price_usd_mwh"] is not None or out["load_mw"] is not None or out["fuel_mix"] is not None:
        out["status"] = "ok" if out["price_usd_mwh"] is not None else "partial"
        if errors:
            out["reason"] = "; ".join(errors)
    else:
        out["status"] = "error"
        out["reason"] = "; ".join(errors) if errors else "No data returned"

    return out


def fetch_helper_live() -> Dict[str, Any]:
    """Fetch market data and, when configured, EIA-930, only for this call."""
    key = (os.environ.get("EIA_API_KEY") or "").strip()
    if not key:
        return _fetch_all_markets()

    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as ex:
        eia_future = ex.submit(fetch_eia930, key)
        started = now_utc()
        payload = _fetch_all_markets()
        try:
            payload["eia930"] = eia_future.result()
        except Exception as exc:
            # Keep market data; the map falls back to its static EIA file.
            # Never return the upstream exception text, which may contain the key.
            detail = str(exc).strip()
            try:
                from eia_live import _scrub_secret
                detail = _scrub_secret(detail, key)
            except Exception:
                detail = type(exc).__name__
            if detail and detail != type(exc).__name__:
                payload["eia930_error"] = f"EIA-930 fetch failed ({type(exc).__name__}: {detail})"
            else:
                payload["eia930_error"] = f"EIA-930 fetch failed ({type(exc).__name__})"
        payload["elapsed_s"] = round(max(payload.get("elapsed_s", 0), (now_utc() - started).total_seconds()), 2)
        return payload


def _fetch_all_markets() -> Dict[str, Any]:
    """Run one on-demand fetch across BoC FX + all 9 ISOs in parallel."""
    t0 = now_utc()
    fx = fetch_boc_cad_usd()
    fx_rate = fx.get("rate_usd_per_cad") if fx.get("status") == "ok" else None
    fx_date = fx.get("date") if fx.get("status") == "ok" else None
    fx_stale = bool(fx.get("stale")) if fx.get("status") == "ok" else True

    iso_ids = ["ERCO", "CISO", "MISO", "SWPP", "NYIS", "ISNE", "PJM", "IESO", "AESO"]
    markets: Dict[str, Any] = {}

    with concurrent.futures.ThreadPoolExecutor(max_workers=7) as ex:
        futs = {ex.submit(fetch_one_iso, iid, fx_rate, fx_date, fx_stale): iid for iid in iso_ids}
        for fut in concurrent.futures.as_completed(futs, timeout=25):
            iid = futs[fut]
            try:
                markets[iid] = fut.result(timeout=20)
            except Exception as e:
                markets[iid] = {
                    "id": iid,
                    "name": iid,
                    "status": "error",
                    "reason": f"Timeout/error: {e}",
                    "fetched_utc": now_utc().isoformat(),
                    "fetched_ct": fmt_ct_short(now_utc()),
                }

    elapsed_s = round((now_utc() - t0).total_seconds(), 2)
    ok_prices = [k for k, v in markets.items() if v.get("price_usd_mwh") is not None]
    return {
        "schema_version": "1.3.0",
        "fetched_utc": now_utc().isoformat(),
        "fetched_ct": fmt_ct_short(now_utc()),
        "elapsed_s": elapsed_s,
        "eia_api_key_configured": bool(os.environ.get("EIA_API_KEY")),
        "emission_factors": EMISSION_FACTORS_G_KWH,
        "emission_factors_source": EMISSION_FACTORS_SOURCE,
        "fx_cad_usd": fx,
        "markets_with_price": sorted(ok_prices),
        "markets": markets,
    }


# The offline refresh script handles EIA separately and saves only market data here.
fetch_all_live = _fetch_all_markets


if __name__ == "__main__":
    res = fetch_all_live()
    out_path = Path(__file__).resolve().parent.parent / "data" / "live_markets.json"
    out_path.write_text(json.dumps(res, indent=2), encoding="utf-8")
    print(f"Wrote {out_path} in {res['elapsed_s']}s; prices ok ({len(res['markets_with_price'])}/9): {res['markets_with_price']}")
    for k, m in res["markets"].items():
        print(f"  {k:4s}: status={m.get('status'):7s} price_usd={m.get('price_usd_mwh')} loc={m.get('price_location')} load={m.get('load_mw')} carbon={((m.get('carbon') or {}).get('carbon_g_kwh'))} ts={m.get('price_ts_ct')} reason={m.get('reason')}")
