#!/usr/bin/env python3
"""
On-demand live market & exchange rate fetcher for US Power Grid + NGPL Dashboard v1.4.0.
Runs ONLY when explicitly invoked (by api/index.py on an HTTP request, or by refresh_data.py).
No background threads, no scheduled jobs, no polling when closed.

Lane B (v1.4.0): keyless public 5-minute load and fuel mix for ERCOT, CAISO, MISO, SPP,
NYISO, and ISO-NE, with completeness filtering, exact UTC/CT conversion, and per-feed
status (ok / stale / partial / error) + age in minutes.
Lane A: PJM demand and fuel mix use EIA-930 in the browser (no PJM key required).

Reads optional API keys ONLY from environment variables (never hardcoded, printed, or logged):
  - EIA_API_KEY  (optional; fetches EIA-930 bulk fallback if configured)
  - PJM_API_KEY  (optional; PJM price only — Lane A demand/fuel use EIA-930)
  - AESO_API_KEY (optional; free AESO API portal key for Alberta live pool price)
"""
from __future__ import annotations

import concurrent.futures
import json
import math
import os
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

# MISO market time is Eastern Standard Time (UTC-5) year-round (no DST).
MISO_EST_TZ = timezone(timedelta(hours=-5))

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

# Plan v2.1 Lane B: all six keyless public operator 5-min feeds drive live Strain & Carbon "now".
# Lane A: PJM uses EIA-930 in the browser (no PJM key).
LANE_B_OPERATORS = {"ERCO", "CISO", "MISO", "SWPP", "NYIS", "ISNE"}
OPERATOR_CARBON_ALLOWED = set(LANE_B_OPERATORS)
STALE_FEED_MINUTES = 30.0
FEED_TIMEOUT_SECONDS = 20.0


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def fmt_ct_short(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    d = dt.astimezone(CT_TZ)
    return d.strftime("%b %d, %I:%M %p CT").replace(" 0", " ")


def fmt_ct_time(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    d = dt.astimezone(CT_TZ)
    return d.strftime("%I:%M %p CT").lstrip("0")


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
    by_fuel.sort(key=lambda x: (-x["co2_g_kwh"], -x["mw"]))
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
        latest_dt = datetime.strptime(latest["date"], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        age_days = (fetched - latest_dt).total_seconds() / 86400.0
        return {
            "status": "ok",
            "pair": "USD per CAD",
            "rate_usd_per_cad": latest["rate_usd_per_cad"],
            "date": latest["date"],
            "stale": age_days > 5.5,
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


def fetch_miso_public_fuel_mix() -> Tuple[Optional[Dict[str, float]], Optional[datetime]]:
    """Fetch MISO's current 5-minute public fuel mix directly from public-api.misoenergy.org.
    MISO retired the legacy MISORTWDDataBroker endpoint used by older gridstatus versions.
    MISO market timestamps (INTERVALEST) are fixed EST (UTC-5) year-round without DST.
    """
    url = "https://public-api.misoenergy.org/api/FuelMix"
    r = requests.get(url, timeout=10, headers={"Accept": "application/json", "User-Agent": "PowerGridNGPL/1.4"})
    r.raise_for_status()
    payload = r.json()
    rows = ((payload.get("Fuel") or {}).get("Type")) or []
    fuel_mw: Dict[str, float] = {}
    ts_utc: Optional[datetime] = None
    for item in rows:
        cat = str(item.get("CATEGORY") or "").strip()
        canon = map_fuel_column(cat)
        if not canon:
            continue
        val = safe_float(item.get("ACT"))
        if val is not None:
            fuel_mw[canon] = fuel_mw.get(canon, 0.0) + val
        if ts_utc is None and item.get("INTERVALEST"):
            try:
                dt_est = datetime.strptime(str(item["INTERVALEST"]).strip(), "%Y-%m-%d %I:%M:%S %p")
                ts_utc = dt_est.replace(tzinfo=MISO_EST_TZ).astimezone(timezone.utc)
            except Exception:
                pass
    pos_fuels = [k for k, v in fuel_mw.items() if v > 0]
    total_pos = sum(v for v in fuel_mw.values() if v > 0)
    if len(pos_fuels) >= 2 and total_pos > 100.0 and ts_utc is not None:
        return fuel_mw, ts_utc
    return None, None


def extract_fuel_from_df(df) -> Tuple[Optional[Dict[str, float]], Optional[datetime]]:
    """Lane B Condition 2: scan backwards and return the latest fully reported fuel interval
    (valid timestamp, >= 2 positive fuel categories, total positive MW > 100).
    """
    if df is None or len(df) == 0:
        return None, None
    has_start = "Interval Start" in df.columns
    for idx in range(len(df) - 1, -1, -1):
        row = df.iloc[idx]
        ts = parse_ts(row.get("Interval Start") if has_start else row.get("Time"))
        if ts is None:
            continue
        fuel_mw: Dict[str, float] = {}
        for col in df.columns:
            canon = map_fuel_column(str(col))
            if not canon:
                continue
            v = safe_float(row[col])
            if v is not None:
                fuel_mw[canon] = fuel_mw.get(canon, 0.0) + v
        pos_fuels = [k for k, v in fuel_mw.items() if v > 0]
        total_pos = sum(v for v in fuel_mw.values() if v > 0)
        if len(pos_fuels) >= 2 and total_pos > 100.0:
            return fuel_mw, ts
    return None, None


def extract_load_from_df(df, col_candidates=("Load", "Ontario Load", "Market Total Load")) -> Tuple[Optional[float], Optional[datetime]]:
    """Lane B Condition 2: scan backwards and return the latest interval with non-zero demand."""
    if df is None or len(df) == 0:
        return None, None
    has_start = "Interval Start" in df.columns
    present_cols = [c for c in col_candidates if c in df.columns]
    if not present_cols:
        return None, None
    for idx in range(len(df) - 1, -1, -1):
        row = df.iloc[idx]
        ts = parse_ts(row.get("Interval Start") if has_start else row.get("Time"))
        if ts is None:
            continue
        for c in present_cols:
            v = safe_float(row[c])
            if v is not None and v > 0:
                return round(v, 1), ts
    return None, None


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


def _age_minutes(fetched: datetime, ts: Optional[datetime]) -> Optional[float]:
    if ts is None:
        return None
    return round(max(0.0, (fetched - ts).total_seconds() / 60.0), 1)


def _metric_status(has_value: bool, age_min: Optional[float]) -> str:
    if not has_value:
        return "error"
    if age_min is not None and age_min > STALE_FEED_MINUTES:
        return "stale"
    return "ok"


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
    is_lane_b = iso_id in LANE_B_OPERATORS
    out: Dict[str, Any] = {
        "id": iso_id,
        "name": name,
        "source": f"gridstatus · {name}",
        "interval_label": "5-min" if is_lane_b else None,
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
        "load_ts_ct_time": None,
        "load_age_min": None,
        "load_status": "error",
        "fuel_mix": None,
        "fuel_ts_utc": None,
        "fuel_ts_ct": None,
        "fuel_ts_ct_time": None,
        "fuel_age_min": None,
        "fuel_status": "error",
        "feed_status": "error",
        "feed_reason": None,
        "carbon": None,
        "operator_carbon_allowed": iso_id in OPERATOR_CARBON_ALLOWED,
    }

    # Lane A: PJM uses EIA-930 in the browser (no PJM key required for demand/fuel).
    if iso_id == "PJM" and not os.environ.get("PJM_API_KEY"):
        out["status"] = "no_key"
        out["reason"] = "PJM uses EIA-930 (no PJM key required for demand/fuel; price requires PJM_API_KEY)"
        out["load_status"] = "eia_only"
        out["fuel_status"] = "eia_only"
        out["feed_status"] = "eia_only"
        out["feed_reason"] = "Lane A: EIA-930 in browser"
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
        out["feed_reason"] = f"Init failed: {type(e).__name__}"
        return out

    errors: List[str] = []
    feed_errors: List[str] = []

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

    # 2. Load (5-min demand)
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
            out["load_ts_ct_time"] = fmt_ct_time(ts_l)
            out["load_age_min"] = _age_minutes(fetched, ts_l)
        else:
            feed_errors.append("load: no complete interval")
    except Exception as e:
        msg = f"load: {type(e).__name__}: {str(e)[:120]}"
        errors.append(msg)
        feed_errors.append(msg)

    # 3. Fuel mix & Carbon (all 6 Lane B operators)
    try:
        fuel_mw: Optional[Dict[str, float]] = None
        ts_f: Optional[datetime] = None
        if iso_id == "MISO":
            # MISO retired MISORTWDDataBroker; call MISO's keyless public FuelMix API directly.
            try:
                fuel_mw, ts_f = fetch_miso_public_fuel_mix()
                if fuel_mw:
                    out["fuel_source"] = "MISO public FuelMix API"
            except Exception as e_pub:
                feed_errors.append(f"fuel_pub: {type(e_pub).__name__}: {str(e_pub)[:80]}")
            if not fuel_mw and hasattr(iso, "get_fuel_mix"):
                df_f = iso.get_fuel_mix(date="latest")
                fuel_mw, ts_f = extract_fuel_from_df(df_f)
        else:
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
            out["fuel_ts_ct_time"] = fmt_ct_time(ts_f)
            out["fuel_age_min"] = _age_minutes(fetched, ts_f)
            carb = compute_carbon_from_fuel_mw(fuel_mw)
            if carb:
                out["carbon"] = carb
        else:
            feed_errors.append("fuel: no complete interval")
    except Exception as e:
        msg = f"fuel: {type(e).__name__}: {str(e)[:120]}"
        errors.append(msg)
        feed_errors.append(msg)

    # Per-feed status & staleness (Lane B Conditions 4 & 5)
    out["load_status"] = _metric_status(out["load_mw"] is not None, out["load_age_min"])
    out["fuel_status"] = _metric_status(out["fuel_mix"] is not None, out["fuel_age_min"])
    if out["load_status"] == "ok" and out["fuel_status"] == "ok":
        out["feed_status"] = "ok"
        out["feed_reason"] = None
    elif out["load_status"] == "error" and out["fuel_status"] == "error":
        out["feed_status"] = "error"
        out["feed_reason"] = "; ".join(feed_errors) if feed_errors else "Load and fuel mix unavailable"
    elif "stale" in (out["load_status"], out["fuel_status"]):
        out["feed_status"] = "stale"
        parts = []
        if out["load_status"] == "stale":
            parts.append(f"load {out['load_age_min']}m old")
        if out["fuel_status"] == "stale":
            parts.append(f"fuel {out['fuel_age_min']}m old")
        if feed_errors:
            parts.extend(feed_errors)
        out["feed_reason"] = "; ".join(parts) if parts else "Feed older than 30 min"
    else:
        out["feed_status"] = "partial"
        out["feed_reason"] = "; ".join(feed_errors) if feed_errors else "Partial feed"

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
    """Run one on-demand fetch across BoC FX + all 9 ISOs in parallel (per-feed timeout ~20s)."""
    t0 = now_utc()
    fx = fetch_boc_cad_usd()
    fx_rate = fx.get("rate_usd_per_cad") if fx.get("status") == "ok" else None
    fx_date = fx.get("date") if fx.get("status") == "ok" else None
    fx_stale = bool(fx.get("stale")) if fx.get("status") == "ok" else True

    iso_ids = ["ERCO", "CISO", "MISO", "SWPP", "NYIS", "ISNE", "PJM", "IESO", "AESO"]
    markets: Dict[str, Any] = {}

    ex = concurrent.futures.ThreadPoolExecutor(max_workers=len(iso_ids))
    futs = {ex.submit(fetch_one_iso, iid, fx_rate, fx_date, fx_stale): iid for iid in iso_ids}
    try:
        for fut in concurrent.futures.as_completed(futs, timeout=FEED_TIMEOUT_SECONDS + 5):
            iid = futs[fut]
            try:
                markets[iid] = fut.result(timeout=1)
            except Exception as e:
                markets[iid] = {
                    "id": iid,
                    "name": iid,
                    "status": "error",
                    "feed_status": "error",
                    "load_status": "error",
                    "fuel_status": "error",
                    "reason": f"Error: {type(e).__name__}: {str(e)[:120]}",
                    "feed_reason": f"Error: {type(e).__name__}",
                    "fetched_utc": now_utc().isoformat(),
                    "fetched_ct": fmt_ct_short(now_utc()),
                }
    except concurrent.futures.TimeoutError:
        pass
    finally:
        for fut, iid in futs.items():
            if iid not in markets:
                fut.cancel()
                markets[iid] = {
                    "id": iid,
                    "name": iid,
                    "status": "error",
                    "feed_status": "error",
                    "load_status": "error",
                    "fuel_status": "error",
                    "reason": f"Timeout after {int(FEED_TIMEOUT_SECONDS)}s",
                    "feed_reason": f"Timeout after {int(FEED_TIMEOUT_SECONDS)}s",
                    "fetched_utc": now_utc().isoformat(),
                    "fetched_ct": fmt_ct_short(now_utc()),
                }
        ex.shutdown(wait=False, cancel_futures=True)

    elapsed_s = round((now_utc() - t0).total_seconds(), 2)
    ok_prices = [k for k, v in markets.items() if v.get("price_usd_mwh") is not None]
    ok_lane_b = [k for k in sorted(LANE_B_OPERATORS) if (markets.get(k) or {}).get("feed_status") == "ok"]
    return {
        "schema_version": "1.4.0",
        "fetched_utc": now_utc().isoformat(),
        "fetched_ct": fmt_ct_short(now_utc()),
        "elapsed_s": elapsed_s,
        "eia_api_key_configured": bool(os.environ.get("EIA_API_KEY")),
        "emission_factors": EMISSION_FACTORS_G_KWH,
        "emission_factors_source": EMISSION_FACTORS_SOURCE,
        "fx_cad_usd": fx,
        "markets_with_price": sorted(ok_prices),
        "lane_b_ok": ok_lane_b,
        "markets": markets,
    }


# The offline refresh script handles EIA separately and saves only market data here.
fetch_all_live = _fetch_all_markets


if __name__ == "__main__":
    res = fetch_all_live()
    out_path = Path(__file__).resolve().parent.parent / "data" / "live_markets.json"
    out_path.write_text(json.dumps(res, indent=2), encoding="utf-8")
    print(f"Wrote {out_path} in {res['elapsed_s']}s; prices ok ({len(res['markets_with_price'])}/9): {res['markets_with_price']}; lane_b_ok ({len(res['lane_b_ok'])}/6): {res['lane_b_ok']}")
    for k, m in res["markets"].items():
        print(f"  {k:4s}: feed={m.get('feed_status'):8s} load={m.get('load_mw')} ({m.get('load_age_min')}m) fuel_n={len(m.get('fuel_mix') or {})} ({m.get('fuel_age_min')}m) carbon={((m.get('carbon') or {}).get('carbon_g_kwh'))} reason={m.get('feed_reason') or m.get('reason')}")
