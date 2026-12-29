"""On-demand EIA-930 data for the Power Grid helper.
Adapted from scripts/refresh_data.py. All output stays in memory.
CO2 is estimated from the EIA fuel mix using the same factors as the refresh script.
"""
from __future__ import annotations

import concurrent.futures
import csv
import io
import json
import re
import time
import types
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import PurePosixPath
from zoneinfo import ZoneInfo

CT_TZ = ZoneInfo("America/Chicago")
UA = "PowerGridDashboard/1.3"
DATA_DIR = PurePosixPath("memory")


REGION_META = {
    "ERCO": {"name": "ERCOT (Texas)", "short": "ERCOT", "centroid": [-99.3, 31.3], "states": ["Texas"], "bas": ["ERCO"]},
    "MISO": {"name": "MISO (Midwest & South)", "short": "MISO", "centroid": [-90.2, 39.8], "states": ["Michigan", "Indiana", "Illinois", "Wisconsin", "Minnesota", "Iowa", "Missouri", "Arkansas", "Louisiana", "Mississippi"], "bas": ["MISO"]},
    "PJM":  {"name": "PJM (Mid-Atlantic & Ohio)", "short": "PJM", "centroid": [-78.8, 39.8], "states": ["Pennsylvania", "New Jersey", "Maryland", "Delaware", "Virginia", "West Virginia", "Ohio", "District of Columbia"], "bas": ["PJM"]},
    "SWPP": {"name": "SPP (Great Plains)", "short": "SPP", "centroid": [-98.5, 38.0], "states": ["Kansas", "Oklahoma", "Nebraska", "South Dakota", "North Dakota"], "bas": ["SWPP"]},
    "CISO": {"name": "CAISO (California)", "short": "CAISO", "centroid": [-119.5, 36.8], "states": ["California"], "bas": ["CISO"]},
    "NYIS": {"name": "NYISO (New York)", "short": "NYISO", "centroid": [-75.5, 42.9], "states": ["New York"], "bas": ["NYIS"]},
    "ISNE": {"name": "ISO-NE (New England)", "short": "ISO-NE", "centroid": [-71.5, 43.3], "states": ["Maine", "New Hampshire", "Vermont", "Massachusetts", "Rhode Island", "Connecticut"], "bas": ["ISNE"]},
    "SOCO": {"name": "Southern Co. (Southeast)", "short": "SOCO", "centroid": [-84.9, 32.8], "states": ["Georgia", "Alabama"], "bas": ["SOCO"]},
    "TVA":  {"name": "TVA (Tennessee Valley)", "short": "TVA", "centroid": [-86.0, 36.3], "states": ["Tennessee", "Kentucky"], "bas": ["TVA"]},
    "FLA":  {"name": "Florida (FRCC)", "short": "Florida", "centroid": [-81.6, 28.0], "states": ["Florida"], "bas": ["FPL", "FPC", "TECO", "TEC", "JEA", "FMPA", "FMPP", "GVL", "SEC", "TAL", "HST"]},
    "CAR":  {"name": "Carolinas", "short": "Carolinas", "centroid": [-80.2, 34.8], "states": ["North Carolina", "South Carolina"], "bas": ["DUK", "CPLE", "CPLW", "SCEG", "SC", "YAD"]},
    "NW":   {"name": "Northwest", "short": "Northwest", "centroid": [-115.5, 44.5], "states": ["Washington", "Oregon", "Idaho", "Montana", "Wyoming", "Utah", "Nevada"], "bas": ["BPAT", "PACW", "PACE", "NWMT", "PSEI", "IPCO", "NEVP", "AVA", "GCPD", "DOPD", "CHPD", "TPWR", "SCL", "PGE", "WACM", "WAUW"]},
    "SW":   {"name": "Southwest", "short": "Southwest", "centroid": [-109.5, 35.2], "states": ["Arizona", "New Mexico", "Colorado"], "bas": ["AZPS", "SRP", "WALC", "PNM", "PSCO", "TEPC", "EPE", "DEAA", "GRMA", "HGMA", "IID", "LDWP"]},
}

BA_TO_REGION = {}
STATE_TO_REGION = {}
for reg_id, meta in REGION_META.items():
    for ba in meta["bas"]:
        BA_TO_REGION[ba] = reg_id
    for st in meta["states"]:
        STATE_TO_REGION[st] = reg_id



CROSS_BORDER_TIES = [
    {"id": "BPAT-BCHA", "us_ba": "BPAT", "us_ba_name": "Bonneville",         "us_region": "NW",   "foreign_ba": "BCHA", "foreign_name": "BC Hydro",        "country": "Canada"},
    {"id": "NWMT-AESO", "us_ba": "NWMT", "us_ba_name": "NorthWestern Energy","us_region": "NW",   "foreign_ba": "AESO", "foreign_name": "Alberta (AESO)",  "country": "Canada"},
    {"id": "SWPP-SPC",  "us_ba": "SWPP", "us_ba_name": "SPP",                "us_region": "SWPP", "foreign_ba": "SPC",  "foreign_name": "SaskPower",       "country": "Canada"},
    {"id": "MISO-MHEB", "us_ba": "MISO", "us_ba_name": "MISO",               "us_region": "MISO", "foreign_ba": "MHEB", "foreign_name": "Manitoba Hydro",  "country": "Canada"},
    {"id": "MISO-IESO", "us_ba": "MISO", "us_ba_name": "MISO",               "us_region": "MISO", "foreign_ba": "IESO", "foreign_name": "Ontario (IESO)",  "country": "Canada"},
    {"id": "NYIS-IESO", "us_ba": "NYIS", "us_ba_name": "NYISO",              "us_region": "NYIS", "foreign_ba": "IESO", "foreign_name": "Ontario (IESO)",  "country": "Canada"},
    {"id": "NYIS-HQT",  "us_ba": "NYIS", "us_ba_name": "NYISO",              "us_region": "NYIS", "foreign_ba": "HQT",  "foreign_name": "Hydro-Quebec",    "country": "Canada"},
    {"id": "ISNE-HQT",  "us_ba": "ISNE", "us_ba_name": "ISO-NE",             "us_region": "ISNE", "foreign_ba": "HQT",  "foreign_name": "Hydro-Quebec",    "country": "Canada"},
    {"id": "ISNE-NBSO", "us_ba": "ISNE", "us_ba_name": "ISO-NE",             "us_region": "ISNE", "foreign_ba": "NBSO", "foreign_name": "New Brunswick",   "country": "Canada"},
    {"id": "CISO-CEN",  "us_ba": "CISO", "us_ba_name": "CAISO",              "us_region": "CISO", "foreign_ba": "CEN",  "foreign_name": "CENACE (Mexico)", "country": "Mexico"},
    {"id": "ERCO-CEN",  "us_ba": "ERCO", "us_ba_name": "ERCOT",              "us_region": "ERCO", "foreign_ba": "CEN",  "foreign_name": "CENACE (Mexico)", "country": "Mexico"},
]
CROSS_BORDER_BY_PAIR = {(t["us_ba"], t["foreign_ba"]): t for t in CROSS_BORDER_TIES}
FUELTYPE_TO_KEY = {
    "NG": "gas", "NUC": "nuclear", "COL": "coal", "WND": "wind", "SUN": "solar",
    "WAT": "hydro", "PS": "storage", "BAT": "storage", "OES": "storage",
    "OIL": "other", "GEO": "other", "OTH": "other", "UNK": "other",
}


def fmt_ct(dt: datetime) -> str:
    return dt.astimezone(CT_TZ).strftime("%Y-%m-%d %I:%M %p CT")


def parse_float(val):
    """Parse the first number in val. Returns None (never 0.0) when nothing parses."""
    if val is None:
        return None
    s = str(val).strip().replace(",", "")
    if not s:
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except ValueError:
        return None


def num0(val) -> float:
    """Numeric value for accumulation; unparseable / missing counts as 0."""
    v = parse_float(val)
    return 0.0 if v is None else v


def flow_state_for(ic) -> str:
    if ic is None or ic == 0:
        return "Balanced"
    return "Exporting" if ic > 0 else "Importing"


def cross_border_list_for_ts(cb_map: dict, source: str) -> list:
    out = []
    for meta in CROSS_BORDER_TIES:
        val = cb_map.get(meta["id"])
        out.append({
            "id": meta["id"],
            "us_ba": meta["us_ba"],
            "us_ba_name": meta["us_ba_name"],
            "us_region": meta["us_region"],
            "foreign_ba": meta["foreign_ba"],
            "foreign_name": meta["foreign_name"],
            "country": meta["country"],
            "mw": round(val) if val is not None else None,
            "schematic": True,
            "source": source,
        })
    return out


def net_region_pair_flows(flows: dict) -> dict:
    """Net signed metered flow for each unordered region pair.
    EIA reports both directions with opposite signs, so equivalent observations are averaged
    (never differenced, which would double-count). Returns {(a, b): mw} with a < b and mw > 0 meaning a exports to b.
    """
    obs = defaultdict(list)
    for (a, b), mw in flows.items():
        if a == b:
            continue
        pair = (a, b) if a < b else (b, a)
        signed = mw if a == pair[0] else -mw
        obs[pair].append(signed)
    out = {}
    for pair, vals in obs.items():
        out[pair] = sum(vals) / len(vals)
    return out


def corridors_from_pair_flows(flows: dict, inferred: bool, source: str) -> list:
    corridors = []
    for (a, b), net_ab in net_region_pair_flows(flows).items():
        if abs(net_ab) < 50:
            continue
        if net_ab > 0:
            corridors.append({"from": a, "to": b, "mw": round(net_ab), "inferred": inferred, "source": source})
        else:
            corridors.append({"from": b, "to": a, "mw": round(-net_ab), "inferred": inferred, "source": source})
    corridors.sort(key=lambda x: x["mw"], reverse=True)
    return corridors[:24]


def neighbor_lists_from_pair_flows(flows: dict) -> dict:
    nbrs = defaultdict(list)
    for (a, b), net_ab in net_region_pair_flows(flows).items():
        if abs(net_ab) < 10:
            continue
        nbrs[a].append({"neighbor": b, "name": REGION_META[b]["short"], "mw": round(net_ab)})
        nbrs[b].append({"neighbor": a, "name": REGION_META[a]["short"], "mw": round(-net_ab)})
    for r in nbrs:
        nbrs[r].sort(key=lambda x: abs(x["mw"]), reverse=True)
    return nbrs



def _scrub_secret(text, key):
    """Remove the EIA key and any api_key query value from an error string."""
    text = "" if text is None else str(text)
    if key:
        for variant in {key, urllib.parse.quote(key, safe=""), urllib.parse.quote_plus(key)}:
            if variant:
                text = text.replace(variant, "[redacted]")
    text = re.sub(r"(?i)(api_key=)[^&\s]+", r"\1[redacted]", text)
    return text[:1200]


def _describe_request_error(exc, key):
    """Short, key-free description of why an EIA request failed."""
    bits = [type(exc).__name__]
    if isinstance(exc, urllib.error.HTTPError):
        bits.append(f"HTTP {exc.code}")
        server = exc.headers.get("Server") if exc.headers else None
        if server:
            bits.append(f"server {server}")
        try:
            raw = exc.read(2000).decode("utf-8", "replace")
        except Exception:
            raw = ""
        try:
            payload = json.loads(raw) if raw else None
        except Exception:
            payload = None
        err = payload.get("error") if isinstance(payload, dict) else None
        if isinstance(err, dict):
            if err.get("code"):
                bits.append(str(err.get("code")))
            if err.get("message"):
                bits.append(str(err.get("message")))
        elif isinstance(err, str) and err:
            bits.append(err)
        elif raw.strip():
            bits.append(raw.strip()[:900])
    else:
        reason = getattr(exc, "reason", None)
        detail = str(reason if reason is not None else exc).strip()
        if detail and detail != type(exc).__name__:
            bits.append(detail)
    return _scrub_secret("; ".join(b for b in bits if b), key)


def _eia_api_rows(route: str, key: str, start_utc: datetime, extra: list) -> list:
    """Page through an EIA API v2 hourly route. Never logs the key."""
    rows = []
    offset = 0
    page = 5000
    while True:
        params = [
            ("api_key", key),
            ("frequency", "hourly"),
            ("data[0]", "value"),
            ("start", start_utc.strftime("%Y-%m-%dT%H")),
            ("sort[0][column]", "period"),
            ("sort[0][direction]", "asc"),
            ("offset", str(offset)),
            ("length", str(page)),
        ] + extra
        url = f"https://api.eia.gov/v2/{route}/data/?" + urllib.parse.urlencode(params)
        try:
            payload = http_get_json(url, timeout=90)
        except Exception as e:
            raise RuntimeError(f"EIA API v2 {route} request failed ({_describe_request_error(e, key)})") from None
        if isinstance(payload, dict) and payload.get("error"):
            err = payload.get("error")
            if isinstance(err, dict):
                detail = "; ".join(str(err.get(k)) for k in ("code", "message") if err.get(k))
            else:
                detail = str(err)
            raise RuntimeError(_scrub_secret(f"EIA API v2 {route} returned an error ({detail})", key))
        data = ((payload or {}).get("response") or {}).get("data") or []
        rows.extend(data)
        if len(data) < page:
            break
        offset += len(data)
        if offset > 200000:
            raise RuntimeError(f"EIA API v2 {route} returned too many rows")
    return rows


def _period_to_iso(period: str):
    period = (period or "").strip()
    for fmt in ("%Y-%m-%dT%H", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H"):
        try:
            dt = datetime.strptime(period, fmt).replace(tzinfo=timezone.utc)
            return dt.strftime("%Y-%m-%dT%H:00:00Z"), dt
        except ValueError:
            continue
    return None, None


def step_eia930_api_v2(status: dict, key: str):
    """Build eia930.json from EIA API v2 (requires EIA_API_KEY)."""
    start = NOW_UTC - timedelta(days=5)
    # Request only the balancing authorities used by the map, in parallel.
    respondents = [("facets[respondent][]", ba) for ba in BA_TO_REGION]
    senders = dict.fromkeys(list(BA_TO_REGION) + [a for a, _ in CROSS_BORDER_BY_PAIR])
    requests_to_make = [
        ("electricity/rto/region-data", respondents),
        ("electricity/rto/fuel-type-data", respondents),
        ("electricity/rto/interchange-data", [("facets[fromba][]", ba) for ba in senders]),
    ]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        futures = [ex.submit(_eia_api_rows, route, key, start, filters)
                   for route, filters in requests_to_make]
        region_rows, fuel_rows, int_rows = [f.result() for f in futures]
    for route_name, rows in (("fuel-type-data", fuel_rows), ("interchange-data", int_rows)):
        if not rows:
            raise RuntimeError(f"EIA API v2 {route_name} returned no rows")
    if not region_rows:
        raise RuntimeError("EIA API v2 region-data returned no rows")

    rows_by_ts = defaultdict(lambda: defaultdict(lambda: {
        "demand": 0.0, "forecast": 0.0, "net_gen": 0.0, "interchange": 0.0,
        "gas": 0.0, "nuclear": 0.0, "coal": 0.0, "wind": 0.0, "solar": 0.0,
        "hydro": 0.0, "storage": 0.0, "other": 0.0
    }))
    type_field = {"D": "demand", "DF": "forecast", "NG": "net_gen", "TI": "interchange"}
    for row in region_rows:
        reg = BA_TO_REGION.get((row.get("respondent") or "").strip())
        field = type_field.get((row.get("type") or "").strip())
        iso_ts, _ = _period_to_iso(row.get("period"))
        if not reg or not field or not iso_ts:
            continue
        rows_by_ts[iso_ts][reg][field] += num0(row.get("value"))

    for row in fuel_rows:
        reg = BA_TO_REGION.get((row.get("respondent") or "").strip())
        fk = FUELTYPE_TO_KEY.get((row.get("fueltype") or "").strip().upper())
        iso_ts, _ = _period_to_iso(row.get("period"))
        if not reg or not fk or not iso_ts:
            continue
        rows_by_ts[iso_ts][reg][fk] += num0(row.get("value"))

    flows_by_ts = defaultdict(lambda: defaultdict(float))
    cb_by_ts = defaultdict(dict)
    max_int_utc = None
    pair_rows = defaultdict(list)
    cb_rows = defaultdict(list)
    for row in int_rows:
        ba1 = (row.get("fromba") or "").strip()
        ba2 = (row.get("toba") or "").strip()
        cb_meta = CROSS_BORDER_BY_PAIR.get((ba1, ba2))
        r1 = BA_TO_REGION.get(ba1)
        r2 = BA_TO_REGION.get(ba2)
        iso_ts, dt = _period_to_iso(row.get("period"))
        if not iso_ts:
            continue
        v = parse_float(row.get("value"))
        if v is None:
            continue
        if cb_meta:
            cb_rows[iso_ts].append((cb_meta["id"], v))
            continue
        if not r1 or not r2 or r1 == r2:
            continue
        pair_rows[iso_ts].append((r1, r2, v))
    # Keep only hours where interchange is broadly reported (>= 10 region pairs with nonzero flow)
    complete_flow_ts = sorted(t for t, lst in pair_rows.items() if sum(1 for x in lst if abs(x[2]) > 0) >= 10)

    all_ts = sorted(rows_by_ts.keys())
    valid_ts = [t for t in all_ts if sum(1 for r in rows_by_ts[t].values() if r["demand"] > 0) >= 10]
    if not valid_ts:
        raise RuntimeError("EIA API v2 returned no valid hourly demand frames")
    # Frames end at the latest hour with complete flows so displayed demand and flows share one hour.
    if complete_flow_ts:
        usable = [t for t in valid_ts if t <= complete_flow_ts[-1]]
    else:
        usable = valid_ts
    timeline_ts = usable[-72:]
    if not timeline_ts:
        raise RuntimeError("EIA API v2 returned no overlapping demand/flow frames")
    ts_set = set(timeline_ts)
    for t in timeline_ts:
        for r1, r2, v in pair_rows.get(t, []):
            flows_by_ts[t][(r1, r2)] += v
        for cid, v in cb_rows.get(t, []):
            cb_by_ts[t][cid] = cb_by_ts[t].get(cid, 0.0) + v
    if complete_flow_ts:
        max_int_utc = datetime.strptime(complete_flow_ts[-1], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)

    _assemble_eia930(status, rows_by_ts, flows_by_ts, timeline_ts, max_int_utc,
                     "EIA-930 Electric Grid Monitor (EIA API v2, hourly)", cb_by_ts)


def _assemble_eia930(status, rows_by_ts, flows_by_ts, timeline_ts, max_int_utc, source_label, cb_by_ts=None):
    cb_by_ts = cb_by_ts or defaultdict(dict)
    if not timeline_ts:
        raise RuntimeError("EIA-930 produced no timeline frames")
    latest_ts = timeline_ts[-1]
    latest_bal_dt = datetime.strptime(latest_ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)

    peak72 = {r: 1.0 for r in REGION_META}
    for t in timeline_ts:
        for r in REGION_META:
            d = rows_by_ts[t][r]["demand"]
            if d > peak72[r]:
                peak72[r] = d

    def classify_strain(demand, forecast, p72):
        ratio_fc = (demand / forecast) if forecast > 0 else 0.0
        ratio_pk = (demand / p72) if p72 > 0 else 0.0
        if ratio_fc >= 1.05 or ratio_pk >= 0.96:
            return "high"
        if ratio_fc >= 1.015 or ratio_pk >= 0.90:
            return "elevated"
        return "normal"

    frames = []
    for t in timeline_ts:
        dt = datetime.strptime(t, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        reg_snap = {}
        total_demand = 0.0
        total_interchange_abs = 0.0
        strain_count = 0
        for r in REGION_META:
            rec = rows_by_ts[t][r]
            dem = round(rec["demand"])
            fc = round(rec["forecast"])
            ic = round(rec["interchange"])
            ng = round(rec["net_gen"])
            strain = classify_strain(dem, fc, peak72[r])
            if strain in ("elevated", "high"):
                strain_count += 1
            total_demand += dem
            total_interchange_abs += abs(ic)
            fuel_vals = {
                "Natural Gas": max(0.0, rec["gas"]),
                "Nuclear": max(0.0, rec["nuclear"]),
                "Coal": max(0.0, rec["coal"]),
                "Wind": max(0.0, rec["wind"]),
                "Solar": max(0.0, rec["solar"]),
                "Hydro": max(0.0, rec["hydro"]),
                "Storage": max(0.0, rec["storage"]),
                "Other": max(0.0, rec["other"]),
            }
            ftot = sum(fuel_vals.values())
            fuel_pct = {k: round((v / ftot * 100.0), 1) if ftot > 0 else 0.0 for k, v in fuel_vals.items()}
            nbrs = list(neighbor_lists_from_pair_flows(flows_by_ts[t]).get(r, []))
            reg_snap[r] = {
                "demand_mw": dem,
                "forecast_mw": fc if fc > 0 else None,
                "peak72_mw": round(peak72[r]),
                "net_gen_mw": ng,
                "net_interchange_mw": ic,
                "flow_state": flow_state_for(ic),
                "vs_forecast_pct": round(((dem - fc) / fc * 100.0), 1) if fc > 0 else None,
                "pct_of_72h_peak": round((dem / peak72[r] * 100.0), 1) if peak72[r] > 0 else None,
                "spare_reserve_mw": None,
                "spare_reserve_note": "N/A (EIA-930 publishes demand & forecast, not real-time operating reserve capacity)",
                "strain": strain,
                "fuel_mix_pct": fuel_pct,
                "top_neighbors": nbrs[:3],
            }
        corridor_source = "EIA-930 API v2 interchange-data" if "API v2" in source_label else "EIA-930 interchange"
        corridors = corridors_from_pair_flows(flows_by_ts[t], False, corridor_source)
        frames.append({
            "ts_utc": t,
            "ts_ct": fmt_ct(dt),
            "ts_short_ct": dt.astimezone(CT_TZ).strftime("%b %d · %I %p CT"),
            "us_demand_mw": round(total_demand),
            "gross_interchange_mw": round(total_interchange_abs / 2),
            "strained_regions": strain_count,
            "regions": reg_snap,
            "corridors": corridors[:24],
            "cross_border_ties": cross_border_list_for_ts(cb_by_ts[t], corridor_source),
        })

    age_hours = (NOW_UTC - latest_bal_dt).total_seconds() / 3600.0
    flow_lag_hours = abs((latest_bal_dt - max_int_utc).total_seconds()) / 3600.0 if max_int_utc else 0.0
    is_lagged = age_hours > 6.0 or flow_lag_hours > 6.0
    out = {
        "source": source_label,
        "license": "Public Domain (U.S. Energy Information Administration)",
        "fetched_ct": fmt_ct(NOW_CT),
        "demand_timestamp_ct": frames[-1]["ts_ct"],
        "flows_timestamp_ct": fmt_ct(max_int_utc) if max_int_utc else frames[-1]["ts_ct"],
        "age_hours": round(age_hours, 1),
        "flow_lag_hours": round(flow_lag_hours, 1),
        "lagged": is_lagged,
        "lag_reason": f"EIA-930 frame is {round(age_hours, 1)} hrs behind live clock." if is_lagged else None,
        "regions_meta": {
            r: {"id": r, "name": m["name"], "short": m["short"], "centroid": m["centroid"], "states": m["states"]}
            for r, m in REGION_META.items()
        },
        "state_to_region": STATE_TO_REGION,
        "frames": frames,
    }
    atomic_write_text(DATA_DIR / "eia930.json", json.dumps(out, separators=(",", ":")))
    _record_eia_status(status, out)
    print(f"[EIA-930] {source_label}: {len(frames)} hourly frames. Latest frame: {out['demand_timestamp_ct']} (US Demand {frames[-1]['us_demand_mw']:,} MW, lagged={is_lagged}).")


def _record_eia_status(status: dict, d: dict):
    lf = d["frames"][-1]
    status["eia930"] = {
        "source": d["source"],
        "license": d["license"],
        "fetched_ct": d["fetched_ct"],
        "data_timestamp_ct": lf["ts_ct"],
        "flows_timestamp_ct": d["flows_timestamp_ct"],
        "regions": len(d["regions_meta"]),
        "hours": len(d["frames"]),
        "us_demand_mw": lf["us_demand_mw"],
        "strained_regions": lf["strained_regions"],
        "lagged": d["lagged"],
        "status": "ok",
    }


def annotate_default_frame() -> dict:
    """Pick the latest frame with broad regional interchange reporting and real corridors."""
    p = DATA_DIR / "eia930.json"
    d = json.loads(p.read_text(encoding="utf-8"))
    frames = d.get("frames") or []
    if not frames:
        raise RuntimeError("eia930.json has no frames")

    def reporting(f):
        return sum(1 for rd in (f.get("regions") or {}).values() if rd.get("net_interchange_mw") not in (None, 0))

    def real_corridors(f):
        cors = f.get("corridors") or []
        return [c for c in cors if not c.get("inferred")]

    counts = [reporting(f) for f in frames]
    real_counts = sorted(len(real_corridors(f)) for f in frames if real_corridors(f))
    median_real = real_counts[len(real_counts) // 2] if real_counts else 0
    # A trailing hour can contain only a few late-reporting ties; require a broadly reported corridor set.
    min_corridors = max(6, int(round(median_real * 0.5))) if median_real else 1
    def cb_count(f):
        return sum(1 for t in (f.get("cross_border_ties") or []) if t.get("mw") is not None)

    max_cb = max((cb_count(f) for f in frames), default=0)
    min_cb = max(9, max_cb - 1) if max_cb >= 9 else max_cb
    full_ok = [i for i, f in enumerate(frames) if counts[i] >= 10 and len(real_corridors(f)) >= min_corridors and cb_count(f) >= min_cb]
    real_ok = [i for i, f in enumerate(frames) if counts[i] >= 10 and len(real_corridors(f)) >= min_corridors]
    any_ok = [i for i, f in enumerate(frames) if counts[i] >= 10 and len(f.get("corridors") or []) > 0]
    if full_ok:
        idx = full_ok[-1]
        basis = "latest complete reporting hour with full regional interchange, domestic corridors, and cross-border ties"
    elif real_ok:
        idx = real_ok[-1]
        basis = "latest hour with at least 10 of 13 regions reporting non-zero net interchange and a broadly reported set of metered corridors"
    elif any_ok:
        idx = any_ok[-1]
        basis = "latest hour with at least 10 of 13 regions reporting non-zero net interchange and corridors"
    else:
        mx = max(counts) if counts else 0
        idx = max(i for i, c in enumerate(counts) if c == mx)
        basis = "latest hour with the maximum count of regions reporting non-zero net interchange"
    fr = frames[idx]
    n_cor = len(fr.get("corridors") or [])
    n_real = len(real_corridors(fr))
    d["default_frame_index"] = idx
    d["default_frame_reporting_regions"] = f"{counts[idx]}/13"
    d["default_frame_corridors"] = n_cor
    d["default_frame_real_corridors"] = n_real
    d["default_frame_timestamp_ct"] = fr.get("ts_ct")
    d["default_frame_note"] = (
        f"Default replay frame {idx} ({fr.get('ts_ct')}) is the {basis}: "
        f"{counts[idx]}/13 regions reporting, {n_cor} corridors ({n_real} metered)."
    )
    atomic_write_text(p, json.dumps(d, separators=(",", ":")))
    print(f"[EIA-930] default_frame_index={idx} {fr.get('ts_ct')} reporting={counts[idx]}/13 corridors={n_cor} real={n_real}")
    return d


def annotate_eia_carbon() -> dict:
    """Compute estimated direct combustion CO2 (g/kWh) from EIA-930 fuel_mix_pct for every region-hour."""
    p = DATA_DIR / "eia930.json"
    d = json.loads(p.read_text(encoding="utf-8"))
    ef_map = {
        "Coal": 1025.0,
        "Natural Gas": 440.0,
        "Other": 450.0,
        "Nuclear": 0.0,
        "Hydro": 0.0,
        "Wind": 0.0,
        "Solar": 0.0,
        "Storage": 0.0,
    }
    d["emission_factors_g_kwh"] = ef_map
    d["emission_factors_source"] = (
        "U.S. EIA direct combustion factors (Coal 1,025; Natural Gas 440; Oil/Petroleum 1,107; "
        "Other residual 450; Nuclear/Hydro/Wind/Solar/Storage 0 g CO2/kWh)"
    )
    for fr in d.get("frames") or []:
        for rid, rd in (fr.get("regions") or {}).items():
            mix = rd.get("fuel_mix_pct") or {}
            gen = rd.get("net_gen_mw")
            total_pct = sum(v for v in mix.values() if isinstance(v, (int, float)) and v > 0)
            if not mix or total_pct <= 0 or (gen is not None and gen <= 0):
                rd["carbon_g_kwh"] = None
                rd["carbon_by_fuel"] = []
                continue
            tot_co2 = 0.0
            by_fuel = []
            for f, pct in mix.items():
                if not isinstance(pct, (int, float)) or pct <= 0:
                    continue
                share = pct / total_pct
                ef = ef_map.get(f, 450.0)
                contrib = share * ef
                tot_co2 += contrib
                by_fuel.append({
                    "fuel": f,
                    "share_pct": round(pct, 1),
                    "mw": round(gen * share, 1) if isinstance(gen, (int, float)) and gen > 0 else None,
                    "ef_g_kwh": ef,
                    "co2_g_kwh": round(contrib, 1),
                })
            by_fuel.sort(key=lambda x: (-x["co2_g_kwh"], -x["share_pct"]))
            rd["carbon_g_kwh"] = round(tot_co2, 1)
            rd["carbon_by_fuel"] = by_fuel
    atomic_write_text(p, json.dumps(d, separators=(",", ":")))
    return d


def _make_context(key):
    """Create isolated state for one request; never read or write project files."""
    now = datetime.now(timezone.utc)
    deadline = time.monotonic() + 90
    memory = {}

    class MemoryFile:
        def __init__(self, name):
            self.name = str(name)

        def __truediv__(self, other):
            return MemoryFile(self.name + "/" + str(other))

        def read_text(self, encoding="utf-8"):
            return memory[self.name]

    class MemoryDir:
        def __truediv__(self, other):
            return MemoryFile("memory/" + str(other))

    def atomic_write_text(path, text):
        memory[path.name] = text

    def _x_params_request(url):
        """Move every query parameter except the EIA key into the X-Params header.

        EIA's edge was returning an Akamai 'Access Denied' page for the long
        facet query string from Vercel. EIA documents X-Params for that case,
        and says the key itself must stay in the URL.
        """
        parts = urllib.parse.urlsplit(url)
        pairs = urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
        key_pairs = [(k, v) for k, v in pairs if k == "api_key"]
        body = {}
        facets = {}
        sort_cols = {}
        for k, v in pairs:
            if k == "api_key":
                continue
            if k.startswith("facets[") and k.endswith("][]"):
                facets.setdefault(k[len("facets["):-3], []).append(v)
            elif k.startswith("data["):
                body.setdefault("data", []).append(v)
            elif k.startswith("sort["):
                idx = k[len("sort["):].split("]", 1)[0]
                field = "column" if k.endswith("[column]") else "direction" if k.endswith("[direction]") else None
                if field:
                    sort_cols.setdefault(idx, {})[field] = v
            elif k in ("offset", "length"):
                try:
                    body[k] = int(v)
                except ValueError:
                    body[k] = v
            else:
                body[k] = v
        if facets:
            body["facets"] = facets
        if sort_cols:
            body["sort"] = [sort_cols[i] for i in sorted(sort_cols, key=lambda x: int(x) if str(x).isdigit() else 0)]
        short = urllib.parse.urlunsplit((
            parts.scheme, parts.netloc, parts.path,
            urllib.parse.urlencode(key_pairs), "",
        ))
        headers = {
            "User-Agent": UA,
            "Accept": "application/json",
            "X-Params": json.dumps(body, separators=(",", ":")),
        }
        return short, headers

    def http_get_json(url, timeout=20):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("EIA request deadline exceeded")
        short, headers = _x_params_request(url)
        req = urllib.request.Request(short, headers=headers)
        # Do not use the refresh script's curl fallback: it would put the key in a command line.
        with urllib.request.urlopen(req, timeout=min(20, remaining)) as resp:
            return json.loads(resp.read().decode("utf-8"))

    env = dict(globals())
    env.update({
        "NOW_UTC": now,
        "NOW_CT": now.astimezone(CT_TZ),
        "DATA_DIR": MemoryDir(),
        "atomic_write_text": atomic_write_text,
        "http_get_json": http_get_json,
        "print": lambda *args, **kwargs: None,
    })
    for name, fn in _FUNCTIONS.items():
        env[name] = types.FunctionType(fn.__code__, env, name, fn.__defaults__, fn.__closure__)
    return env, memory, now



def parse_eia_utc(s: str):
    s = (s or "").strip()
    if not s:
        return None
    for fmt in ("%m/%d/%Y %I:%M:%S %p", "%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def _open_bulk_csv(url):
    """Open a public EIA-930 bulk CSV. Akamai rejects some user agents on www.eia.gov."""
    req = urllib.request.Request(url, headers={"User-Agent": "curl/8.5.0", "Accept": "*/*"})
    return urllib.request.urlopen(req, timeout=90)


def step_eia930_bulk(status: dict):
    """Build eia930 from the public six-month CSVs when API v2 is blocked."""
    y = NOW_UTC.year
    half = "Jan_Jun" if NOW_UTC.month <= 6 else "Jul_Dec"
    bal_url = f"https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_{y}_{half}.csv"
    int_url = f"https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_INTERCHANGE_{y}_{half}.csv"
    cutoff_parse = NOW_UTC - timedelta(days=10)
    rows_by_ts = defaultdict(lambda: defaultdict(lambda: {
        "demand": 0.0, "forecast": 0.0, "net_gen": 0.0, "interchange": 0.0,
        "gas": 0.0, "nuclear": 0.0, "coal": 0.0, "wind": 0.0, "solar": 0.0,
        "hydro": 0.0, "storage": 0.0, "other": 0.0
    }))
    with _open_bulk_csv(bal_url) as resp:
        reader = csv.DictReader(io.TextIOWrapper(resp, encoding="utf-8", errors="replace", newline=""))
        for row in reader:
            ba = (row.get("Balancing Authority") or "").strip()
            reg = BA_TO_REGION.get(ba)
            if not reg:
                continue
            ts = parse_eia_utc(row.get("UTC Time at End of Hour", ""))
            if not ts or ts < cutoff_parse:
                continue
            iso_ts = ts.strftime("%Y-%m-%dT%H:00:00Z")
            acc = rows_by_ts[iso_ts][reg]
            acc["demand"] += num0(row.get("Demand (MW) (Adjusted)") or row.get("Demand (MW)"))
            acc["forecast"] += num0(row.get("Demand Forecast (MW)"))
            acc["net_gen"] += num0(row.get("Net Generation (MW) (Adjusted)") or row.get("Net Generation (MW)"))
            acc["interchange"] += num0(row.get("Total Interchange (MW) (Adjusted)") or row.get("Total Interchange (MW)"))
            acc["gas"] += num0(row.get("Net Generation (MW) from Natural Gas (Adjusted)") or row.get("Net Generation (MW) from Natural Gas"))
            acc["nuclear"] += num0(row.get("Net Generation (MW) from Nuclear (Adjusted)") or row.get("Net Generation (MW) from Nuclear"))
            acc["coal"] += num0(row.get("Net Generation (MW) from Coal (Adjusted)") or row.get("Net Generation (MW) from Coal"))
            acc["wind"] += (
                num0(row.get("Net Generation (MW) from Wind without Integrated Battery Storage (Adjusted)") or row.get("Net Generation (MW) from Wind without Integrated Battery Storage"))
                + num0(row.get("Net Generation (MW) from Wind with Integrated Battery Storage (Adjusted)") or row.get("Net Generation (MW) from Wind with Integrated Battery Storage"))
            )
            acc["solar"] += (
                num0(row.get("Net Generation (MW) from Solar without Integrated Battery Storage (Adjusted)") or row.get("Net Generation (MW) from Solar without Integrated Battery Storage"))
                + num0(row.get("Net Generation (MW) from Solar with Integrated Battery Storage (Adjusted)") or row.get("Net Generation (MW) from Solar with Integrated Battery Storage"))
            )
            acc["hydro"] += num0(row.get("Net Generation (MW) from Hydropower Excluding Pumped Storage (Adjusted)") or row.get("Net Generation (MW) from Hydropower Excluding Pumped Storage"))
            acc["storage"] += (
                num0(row.get("Net Generation (MW) from Battery Storage (Adjusted)") or row.get("Net Generation (MW) from Battery Storage"))
                + num0(row.get("Net Generation (MW) from Pumped Storage  (Adjusted)") or row.get("Net Generation (MW) from Pumped Storage"))
                + num0(row.get("Net Generation (MW) from Other Energy Storage (Adjusted)") or row.get("Net Generation (MW) from Other Energy Storage"))
            )
            acc["other"] += (
                num0(row.get("Net Generation (MW) from All Petroleum Products (Adjusted)") or row.get("Net Generation (MW) from All Petroleum Products"))
                + num0(row.get("Net Generation (MW) from Geothermal (Adjusted)") or row.get("Net Generation (MW) from Geothermal"))
                + num0(row.get("Net Generation (MW) from Other Fuel Sources (Adjusted)") or row.get("Net Generation (MW) from Other Fuel Sources"))
            )

    all_ts = sorted(rows_by_ts.keys())
    valid_ts = [t for t in all_ts if sum(1 for r in rows_by_ts[t].values() if r["demand"] > 0) >= 10]
    timeline_ts = valid_ts[-72:]
    if not valid_ts or not timeline_ts:
        raise RuntimeError("EIA-930 bulk CSV returned no valid hourly demand frames")

    ts_set = set(timeline_ts)
    flows_by_ts = defaultdict(lambda: defaultdict(float))
    cb_by_ts = defaultdict(dict)
    max_int_utc = None
    with _open_bulk_csv(int_url) as resp:
        ireader = csv.DictReader(io.TextIOWrapper(resp, encoding="utf-8", errors="replace", newline=""))
        for row in ireader:
            ba1 = (row.get("Balancing Authority") or "").strip()
            ba2 = (row.get("Directly Interconnected Balancing Authority") or "").strip()
            cb_meta = CROSS_BORDER_BY_PAIR.get((ba1, ba2))
            r1 = BA_TO_REGION.get(ba1)
            r2 = BA_TO_REGION.get(ba2)
            if not cb_meta and (not r1 or not r2 or r1 == r2):
                continue
            ts = parse_eia_utc(row.get("UTC Time at End of Hour", ""))
            if not ts or ts < cutoff_parse:
                continue
            iso_ts = ts.strftime("%Y-%m-%dT%H:00:00Z")
            if iso_ts not in ts_set:
                continue
            if max_int_utc is None or ts > max_int_utc:
                max_int_utc = ts
            raw_val = parse_float(row.get("Interchange (MW)"))
            if cb_meta:
                if raw_val is not None:
                    cb_by_ts[iso_ts][cb_meta["id"]] = cb_by_ts[iso_ts].get(cb_meta["id"], 0.0) + raw_val
                continue
            flows_by_ts[iso_ts][(r1, r2)] += (raw_val if raw_val is not None else 0.0)

    _assemble_eia930(
        status, rows_by_ts, flows_by_ts, timeline_ts, max_int_utc,
        "EIA-930 Electric Grid Monitor (Public Six-Month Bulk CSV)", cb_by_ts,
    )


def fetch_eia930(key: str) -> dict:
    env, memory, now = _make_context(key)
    status = {}
    try:
        env["step_eia930_api_v2"](status, key)
    except Exception as api_exc:
        # api.eia.gov is fronted by Akamai, which returns an Access Denied page to Vercel.
        # The public six-month CSVs on www.eia.gov are the same EIA-930 data, a bit older.
        try:
            env["step_eia930_bulk"](status)
        except Exception as bulk_exc:
            api_detail = _scrub_secret(str(api_exc), key)
            bulk_detail = _scrub_secret(f"{type(bulk_exc).__name__}: {bulk_exc}", key)
            raise RuntimeError(f"{api_detail}; bulk CSV fallback failed ({bulk_detail})") from None
    env["annotate_eia_carbon"]()
    out = env["annotate_default_frame"]()
    has_fuel = any(
        sum((region.get("fuel_mix_pct") or {}).values()) > 0
        for frame in out["frames"] for region in frame["regions"].values()
    )
    if not has_fuel:
        raise RuntimeError("EIA API v2 returned no usable fuel mix")
    out["fetched_utc"] = now.isoformat()
    return out


_FUNCTIONS = {name: globals()[name] for name in ['fmt_ct', 'parse_float', 'num0', 'flow_state_for', 'cross_border_list_for_ts', 'net_region_pair_flows', 'corridors_from_pair_flows', 'neighbor_lists_from_pair_flows', '_eia_api_rows', '_period_to_iso', 'step_eia930_api_v2', 'parse_eia_utc', 'step_eia930_bulk', '_assemble_eia930', '_record_eia_status', 'annotate_default_frame', 'annotate_eia_carbon']}
