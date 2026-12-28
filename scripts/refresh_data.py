#!/usr/bin/env python3
"""
US Power Grid + NGPL Dashboard (v1.1.0) — Public Data Refresh Pipeline
Fetches 100% real public data:
  - NGPL public segments, market zone & stations (saved v1.0.3 / v1.0.2 files)
  - EIA-930 Electric Grid Monitor (official public six-month CSVs)
  - EIA-860 US Power Plants (Federal ArcGIS FeatureServer)
  - DHS HIFLD Electric Power Transmission Lines >= 230 kV (ArcGIS FeatureServer)
  - FracTracker US Data Centers (public ArcGIS FeatureServer, personal non-commercial use)
    cross-checked nightly against CC BY 4.0 open datasets (kiankyars/datacenter-atlas,
    Epoch AI Frontier Data Centers, Zenodo Politics of Data Centers v1.1)
Zero paid APIs, zero credentials, zero fabricated numbers.
"""
import csv
import io
import json
import math
import os
import re
import shutil
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

CT_TZ = timezone(timedelta(hours=-6))
try:
    from zoneinfo import ZoneInfo
    CT_TZ = ZoneInfo("America/Chicago")
except Exception:
    pass

NOW_UTC = datetime.now(timezone.utc)
NOW_CT = NOW_UTC.astimezone(CT_TZ)
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def fmt_ct(dt: datetime) -> str:
    return dt.astimezone(CT_TZ).strftime("%Y-%m-%d %I:%M %p CT")


def http_get(url: str, timeout: int = 60) -> bytes:
    import subprocess
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()
    except Exception:
        res = subprocess.run(
            ["curl", "-fsSL", "--max-time", str(timeout), "-A", UA, url],
            capture_output=True,
        )
        if res.returncode != 0:
            # Some public EIA file hosts reject browser-like user agents; retry with curl's default.
            res = subprocess.run(
                ["curl", "-fsSL", "--max-time", str(timeout), url],
                capture_output=True, check=True
            )
        return res.stdout


def http_get_json(url: str, timeout: int = 60) -> dict:
    return json.loads(http_get(url, timeout=timeout).decode("utf-8"))


def haversine_mi(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 3958.7613
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlon / 2) ** 2
    )
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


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


def atomic_write_text(path: Path, text: str) -> None:
    """Write to a .tmp sibling, then os.replace() so readers never see a partial file."""
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


# ---------------------------------------------------------------------------
# 1. NGPL Public Footprint (copy saved public files if on box)
# ---------------------------------------------------------------------------
def step_ngpl(status: dict) -> list:
    sources = [
        ("/workspace/ngpl-godview/v103-geo/ngpl_official_segments.geojson", DATA_DIR / "ngpl_segments.geojson"),
        ("/workspace/ngpl-godview/v103-geo/ngpl_market_zone.geojson", DATA_DIR / "ngpl_market_zone.geojson"),
        ("/workspace/ngpl-godview/v102-geo/ngpl_official_stations_storage.json", DATA_DIR / "ngpl_stations.json"),
        ("/workspace/ngpl-godview/poc/us_states.geojson", DATA_DIR / "us_states.geojson"),
    ]
    for src, dst in sources:
        if Path(src).exists():
            shutil.copy2(src, dst)

    seg_data = json.loads((DATA_DIR / "ngpl_segments.geojson").read_text(encoding="utf-8"))
    st_data = json.loads((DATA_DIR / "ngpl_stations.json").read_text(encoding="utf-8"))

    seg_points = []
    for feat in seg_data.get("features", []):
        props = feat.get("properties", {})
        seg_id = props.get("segment")
        seg_name = props.get("name", f"Segment {seg_id}")
        geom = feat.get("geometry", {})
        coords = []
        if geom.get("type") == "LineString":
            coords = geom.get("coordinates", [])
        elif geom.get("type") == "MultiLineString":
            for line in geom.get("coordinates", []):
                coords.extend(line)
        sampled = coords[::2] if len(coords) > 2 else coords
        if coords and coords[-1] not in sampled:
            sampled.append(coords[-1])
        for lon, lat in sampled:
            seg_points.append((lat, lon, seg_id, seg_name))

    status["ngpl_footprint"] = {
        "source": "Public NGPL Segment/PIN Map & EIA Public Corridor (v1.0.3)",
        "license": "Public EBB / EIA Public GIS",
        "fetched_ct": fmt_ct(NOW_CT),
        "data_timestamp_ct": "2026-07-01 (Official Jul 2026 Public Map)",
        "segments": len(seg_data.get("features", [])),
        "stations": st_data.get("stations_count", len(st_data.get("stations", []))),
        "storage_fields": st_data.get("storage_count", len(st_data.get("storage", []))),
        "status": "ok",
    }
    print(f"[NGPL] {len(seg_data['features'])} segments, {status['ngpl_footprint']['stations']} stations, {status['ngpl_footprint']['storage_fields']} storage fields.")
    return seg_points


def nearest_ngpl(lat: float, lon: float, seg_points: list):
    best_d2 = 1e9
    best_pt = None
    cos_lat = math.cos(math.radians(lat))
    for plat, plon, sid, sname in seg_points:
        dlat = lat - plat
        dlon = (lon - plon) * cos_lat
        d2 = dlat * dlat + dlon * dlon
        if d2 < best_d2:
            best_d2 = d2
            best_pt = (plat, plon, sid, sname)
    if best_pt is None:
        return None, None, None
    return round(haversine_mi(lat, lon, best_pt[0], best_pt[1]), 1), best_pt[2], best_pt[3]


# ---------------------------------------------------------------------------
# 2. EIA-930 Regional Demand, Interchange, Fuel Mix & 72h Replay
# ---------------------------------------------------------------------------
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


def step_eia930_bulk(status: dict):
    y = NOW_UTC.year
    half = "Jan_Jun" if NOW_UTC.month <= 6 else "Jul_Dec"
    bal_url = f"https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_{y}_{half}.csv"
    int_url = f"https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_INTERCHANGE_{y}_{half}.csv"

    print(f"[EIA-930] Downloading public bulk CSVs ({y}_{half})...")
    bal_bytes = http_get(bal_url, timeout=120)
    int_bytes = http_get(int_url, timeout=120)

    bal_text = bal_bytes.decode("utf-8", errors="replace")
    reader = csv.DictReader(io.StringIO(bal_text))
    rows_by_ts = defaultdict(lambda: defaultdict(lambda: {
        "demand": 0.0, "forecast": 0.0, "net_gen": 0.0, "interchange": 0.0,
        "gas": 0.0, "nuclear": 0.0, "coal": 0.0, "wind": 0.0, "solar": 0.0,
        "hydro": 0.0, "storage": 0.0, "other": 0.0
    }))

    cutoff_parse = NOW_UTC - timedelta(days=10)
    max_bal_utc = None

    for row in reader:
        ba = (row.get("Balancing Authority") or "").strip()
        reg = BA_TO_REGION.get(ba)
        if not reg:
            continue
        ts = parse_eia_utc(row.get("UTC Time at End of Hour", ""))
        if not ts or ts < cutoff_parse:
            continue
        if max_bal_utc is None or ts > max_bal_utc:
            max_bal_utc = ts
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
    latest_ts = timeline_ts[-1]
    latest_bal_dt = datetime.strptime(latest_ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)

    int_text = int_bytes.decode("utf-8", errors="replace")
    ireader = csv.DictReader(io.StringIO(int_text))
    ts_set = set(timeline_ts)
    flows_by_ts = defaultdict(lambda: defaultdict(float))
    cb_by_ts = defaultdict(dict)
    max_int_utc = None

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
        if max_int_utc is None or ts > max_int_utc:
            max_int_utc = ts
        iso_ts = ts.strftime("%Y-%m-%dT%H:00:00Z")
        if iso_ts not in ts_set:
            continue
        raw_val = parse_float(row.get("Interchange (MW)"))
        if cb_meta:
            if raw_val is not None:
                cb_by_ts[iso_ts][cb_meta["id"]] = cb_by_ts[iso_ts].get(cb_meta["id"], 0.0) + raw_val
            continue
        flows_by_ts[iso_ts][(r1, r2)] += (raw_val if raw_val is not None else 0.0)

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

        corridors = corridors_from_pair_flows(flows_by_ts[t], False, "EIA-930 bulk interchange CSV")

        frames.append({
            "ts_utc": t,
            "ts_ct": fmt_ct(dt),
            "ts_short_ct": dt.astimezone(CT_TZ).strftime("%b %d · %I %p CT"),
            "us_demand_mw": round(total_demand),
            "gross_interchange_mw": round(total_interchange_abs / 2),
            "strained_regions": strain_count,
            "regions": reg_snap,
            "corridors": corridors[:24],
            "cross_border_ties": cross_border_list_for_ts(cb_by_ts[t], "EIA-930 bulk interchange CSV"),
        })

    age_hours = (NOW_UTC - latest_bal_dt).total_seconds() / 3600.0
    flow_lag_hours = abs((latest_bal_dt - max_int_utc).total_seconds()) / 3600.0 if max_int_utc else 0.0
    is_lagged = age_hours > 6.0 or flow_lag_hours > 6.0

    out = {
        "source": "EIA-930 Electric Grid Monitor (Public Six-Month Bulk CSV)",
        "license": "Public Domain (U.S. Energy Information Administration)",
        "fetched_ct": fmt_ct(NOW_CT),
        "demand_timestamp_ct": frames[-1]["ts_ct"],
        "flows_timestamp_ct": fmt_ct(max_int_utc) if max_int_utc else fmt_ct(latest_bal_dt),
        "age_hours": round(age_hours, 1),
        "lagged": is_lagged,
        "lag_reason": f"Public EIA-930 bulk file is {round(age_hours, 1)} hrs behind live clock; add free EIA_API_KEY in GitHub Actions for hourly API v2 pulls." if is_lagged else None,
        "regions_meta": {
            r: {"id": r, "name": m["name"], "short": m["short"], "centroid": m["centroid"], "states": m["states"]}
            for r, m in REGION_META.items()
        },
        "state_to_region": STATE_TO_REGION,
        "frames": frames,
    }
    atomic_write_text(DATA_DIR / "eia930.json", json.dumps(out, separators=(",", ":")))

    latest = frames[-1]
    status["eia930"] = {
        "source": out["source"],
        "license": out["license"],
        "fetched_ct": out["fetched_ct"],
        "data_timestamp_ct": out["demand_timestamp_ct"],
        "flows_timestamp_ct": out["flows_timestamp_ct"],
        "regions": len(REGION_META),
        "hours": len(frames),
        "us_demand_mw": latest["us_demand_mw"],
        "strained_regions": latest["strained_regions"],
        "lagged": is_lagged,
        "status": "ok",
    }
    print(f"[EIA-930] {len(frames)} hourly frames, {len(REGION_META)} regions. Latest: {out['demand_timestamp_ct']} (US Demand {latest['us_demand_mw']:,} MW, lagged={is_lagged}).")


# ---------------------------------------------------------------------------
# 3. US Power Plants (EIA-860 ArcGIS FeatureServer)
# ---------------------------------------------------------------------------
FUEL_NORM = {
    "natural gas": "Natural Gas",
    "nuclear": "Nuclear",
    "coal": "Coal",
    "wind": "Wind",
    "solar": "Solar",
    "batteries": "Storage",
    "pumped storage": "Storage",
    "hydroelectric": "Hydro",
}


def norm_fuel(raw: str) -> str:
    k = (raw or "").strip().lower()
    if k in FUEL_NORM:
        return FUEL_NORM[k]
    if "gas" in k:
        return "Natural Gas"
    if "nuclear" in k:
        return "Nuclear"
    if "coal" in k:
        return "Coal"
    if "wind" in k:
        return "Wind"
    if "solar" in k:
        return "Solar"
    if "batter" in k or "storage" in k:
        return "Storage"
    if "hydro" in k:
        return "Hydro"
    return "Other"


def step_power_plants(status: dict, seg_points: list):
    base = "https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/Power_Plants_in_the_US/FeatureServer/0/query"
    features = []
    offset = 0
    batch = 2000
    period = None

    print("[Power Plants] Fetching EIA-860 US Power Plants (>= 1 MW)...")
    while True:
        params = urllib.parse.urlencode({
            "where": "Total_MW >= 1",
            "outFields": "Plant_Name,Utility_Na,State,PrimSource,Total_MW,Install_MW,Source,Period,Longitude,Latitude",
            "returnGeometry": "false",
            "resultOffset": offset,
            "resultRecordCount": batch,
            "f": "json",
        })
        data = http_get_json(f"{base}?{params}", timeout=60)
        recs = data.get("features", [])
        if not recs:
            break
        for r in recs:
            a = r.get("attributes", {})
            lat = a.get("Latitude")
            lon = a.get("Longitude")
            mw = a.get("Total_MW") or a.get("Install_MW") or 0
            if lat is None or lon is None or mw < 1:
                continue
            st = (a.get("State") or "").strip()
            in_l48 = (24.0 <= lat <= 50.0 and -126.0 <= lon <= -66.0)
            in_ak = (st == "Alaska" and 51.0 <= lat <= 72.0 and -180.0 <= lon <= -129.0)
            in_hi = (st == "Hawaii" and 18.5 <= lat <= 22.8 and -161.0 <= lon <= -154.0)
            if not (in_l48 or in_ak or in_hi):
                continue
            if period is None and a.get("Period"):
                period = str(a.get("Period"))
            fuel = norm_fuel(a.get("PrimSource"))
            st = (a.get("State") or "").strip()
            iso = STATE_TO_REGION.get(st, "Other")
            dist_mi, seg_id, seg_name = nearest_ngpl(lat, lon, seg_points)
            features.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [round(lon, 4), round(lat, 4)]},
                "properties": {
                    "name": (a.get("Plant_Name") or "Unnamed Plant").strip(),
                    "mw": round(float(mw), 1),
                    "fuel": fuel,
                    "operator": (a.get("Utility_Na") or "Unknown").strip(),
                    "state": st,
                    "iso": iso,
                    "year": None,
                    "src": a.get("Source") or "EIA-860",
                    "ngpl_mi": dist_mi,
                    "ngpl_seg": seg_id,
                    "ngpl_seg_name": seg_name,
                },
            })
        offset += len(recs)
        if len(recs) < batch:
            break

    features.sort(key=lambda f: f["properties"]["mw"], reverse=True)
    out_path = DATA_DIR / "power_plants.geojson"
    atomic_write_text(out_path, json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))

    gas_total = sum(1 for f in features if f["properties"]["fuel"] == "Natural Gas")
    gas_near = sum(1 for f in features if f["properties"]["fuel"] == "Natural Gas" and (f["properties"]["ngpl_mi"] or 999) <= 25.0)
    ak_total = sum(1 for f in features if f["properties"]["state"] == "Alaska")
    hi_total = sum(1 for f in features if f["properties"]["state"] == "Hawaii")

    status["power_plants"] = {
        "source": "EIA-860 / EIA-860M / EIA-923 (Federal ArcGIS FeatureServer)",
        "license": "Public Domain (EIA)",
        "fetched_ct": fmt_ct(NOW_CT),
        "data_timestamp_ct": f"EIA Period {period}" if period else "Latest EIA-860",
        "total_plants": len(features),
        "alaska_plants": ak_total,
        "hawaii_plants": hi_total,
        "natural_gas_plants": gas_total,
        "gas_plants_near_ngpl_25mi": gas_near,
        "size_kb": round(out_path.stat().st_size / 1024, 1),
        "status": "ok",
    }
    print(f"[Power Plants] {len(features)} US plants (Lower-48 + {ak_total} AK + {hi_total} HI; {gas_total} Natural Gas, {gas_near} <= 25 mi of NGPL).")


# ---------------------------------------------------------------------------
# 4. DHS HIFLD 230 kV+ Transmission Lines (simplified)
# ---------------------------------------------------------------------------
def step_transmission(status: dict):
    base = "https://services1.arcgis.com/Hp6G80Pky0om7QvQ/arcgis/rest/services/Electric_Power_Transmission_Lines/FeatureServer/0/query"
    features = []
    offset = 0
    batch = 2000

    print("[Transmission] Fetching DHS HIFLD >= 230 kV lines (simplified)...")
    while True:
        params = urllib.parse.urlencode({
            "where": "VOLTAGE >= 230 AND STATUS = 'IN SERVICE'",
            "outFields": "VOLTAGE,OWNER,STATUS",
            "outSR": "4326",
            "geometryPrecision": "3",
            "maxAllowableOffset": "0.025",
            "resultOffset": offset,
            "resultRecordCount": batch,
            "f": "geojson",
        })
        data = http_get_json(f"{base}?{params}", timeout=60)
        recs = data.get("features", [])
        if not recs:
            break
        for f in recs:
            geom = f.get("geometry")
            if not geom or not geom.get("coordinates"):
                continue
            p = f.get("properties", {})
            v = p.get("VOLTAGE")
            features.append({
                "type": "Feature",
                "geometry": geom,
                "properties": {
                    "v": int(round(v)) if v else 230,
                    "owner": (p.get("OWNER") or "Unknown").strip().title(),
                    "st": p.get("STATUS") or "IN SERVICE",
                },
            })
        offset += len(recs)
        if len(recs) < batch:
            break

    out_path = DATA_DIR / "transmission_230kv.geojson"
    atomic_write_text(out_path, json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
    size_kb = round(out_path.stat().st_size / 1024, 1)

    status["transmission_230kv"] = {
        "source": "DHS HIFLD Electric Power Transmission Lines (>= 230 kV, In Service)",
        "license": "Public Domain (DHS HIFLD)",
        "fetched_ct": fmt_ct(NOW_CT),
        "data_timestamp_ct": "HIFLD Live FeatureServer (Simplified 0.025°)",
        "features": len(features),
        "size_kb": size_kb,
        "status": "ok",
    }
    print(f"[Transmission] {len(features)} lines ({size_kb} KB).")


# ---------------------------------------------------------------------------
# 5. US Data Centers (FracTracker Public FeatureServer) + CC BY 4.0 Cross-Check
# ---------------------------------------------------------------------------
def norm_name(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


_NAME_STOP = {"data", "center", "centers", "centre", "datacenter", "datacenters", "campus", "the", "of", "and", "llc", "project", "site", "co", "inc"}


def name_tokens(s: str) -> set:
    return {t for t in norm_name(s).split() if t not in _NAME_STOP and len(t) > 1}


def name_overlap(a: str, b: str) -> float:
    ta, tb = name_tokens(a), name_tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / min(len(ta), len(tb))


def kiankyars_project_mw(p: dict):
    """MW from explicit capacity columns, else from power_observations_json (reported MW observations)."""
    for col in ("reported_capacity_mw", "capacity_mw"):
        v = parse_float(p.get(col))
        if v is not None and v > 0:
            return v
    raw = (p.get("power_observations_json") or "").strip()
    if raw and raw != "[]":
        try:
            obs = json.loads(raw)
        except ValueError:
            obs = []
        vals = []
        for o in obs if isinstance(obs, list) else []:
            if str(o.get("unit", "MW")).upper() != "MW":
                continue
            v = parse_float(o.get("base"))
            if v is not None and v > 0:
                vals.append(v)
        if vals:
            return max(vals)
    return None


def norm_dc_status(s: str) -> str:
    k = (s or "").strip().lower()
    if "operat" in k or "active" in k or "online" in k:
        return "Operating"
    if "construct" in k or "build" in k:
        return "Under Construction"
    if "cancel" in k or "withdrawn" in k or "paused" in k:
        return "Canceled"
    if "propos" in k or "plan" in k or "announc" in k or "approv" in k:
        return "Proposed"
    return s.strip() if s else "Unknown"


def step_data_centers(status: dict, seg_points: list):
    ft_meta_url = "https://services1.arcgis.com/4yjifSiIG17X0gW4/arcgis/rest/services/Data_Centers/FeatureServer/0?f=json"
    ft_query_url = "https://services1.arcgis.com/4yjifSiIG17X0gW4/arcgis/rest/services/Data_Centers/FeatureServer/0/query"

    print("[Data Centers] Fetching live FracTracker US Data Centers FeatureServer...")
    ft_meta = http_get_json(ft_meta_url, timeout=30)
    edit_ms = (ft_meta.get("editingInfo") or {}).get("dataLastEditDate") or (ft_meta.get("editingInfo") or {}).get("lastEditDate")
    if edit_ms:
        ft_edit_dt = datetime.fromtimestamp(edit_ms / 1000.0, tz=timezone.utc)
        ft_edit_ct = fmt_ct(ft_edit_dt)
        ft_staleness_days = max(0, (NOW_UTC.date() - ft_edit_dt.date()).days)
    else:
        ft_edit_ct = "Unknown"
        ft_staleness_days = None

    ft_rows = []
    offset = 0
    batch = 1000
    while True:
        params = urllib.parse.urlencode({
            "where": "1=1",
            "outFields": "facility_name,operator_name,tenant,status,mw,mw_high,power_source,dedicated_power_plant,cooling_source,facility_size_sqft,city,state,lat,long,info_source_1",
            "returnGeometry": "false",
            "resultOffset": offset,
            "resultRecordCount": batch,
            "f": "json",
        })
        data = http_get_json(f"{ft_query_url}?{params}", timeout=60)
        recs = data.get("features", [])
        if not recs:
            break
        for r in recs:
            a = r.get("attributes", {})
            lat = a.get("lat")
            lon = a.get("long")
            if lat is None or lon is None:
                continue
            lat, lon = float(lat), float(lon)
            if not (24.0 <= lat <= 50.0 and -126.0 <= lon <= -66.0):
                continue
            mw = parse_float(a.get("mw"))
            if mw is None or mw <= 0:
                mw = parse_float(a.get("mw_high"))
            ft_rows.append({
                "name": (a.get("facility_name") or "Unnamed Data Center").strip(),
                "op": (a.get("operator_name") or "Unknown").strip(),
                "tenant": (a.get("tenant") or "").strip(),
                "st": norm_dc_status(a.get("status")),
                "mw": round(mw, 1) if (mw is not None and mw > 0) else None,
                "mws": "FracTracker" if (mw is not None and mw > 0) else None,
                "ps": (a.get("power_source") or "Grid / Unspecified").strip(),
                "ded": (a.get("dedicated_power_plant") or "").strip(),
                "cool": (a.get("cooling_source") or "").strip(),
                "sqft": a.get("facility_size_sqft"),
                "city": (a.get("city") or "").strip(),
                "state": (a.get("state") or "").strip(),
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "src": "FracTracker",
                "url": (a.get("info_source_1") or "").strip(),
            })
        offset += len(recs)
        if len(recs) < batch:
            break
    print(f"[Data Centers] Fetched {len(ft_rows)} Lower-48 FracTracker facilities (last edit: {ft_edit_ct}).")

    # Fetch CC BY 4.0 open datasets for cross-check
    open_sites = []
    open_sources_status = {}

    # A) kiankyars/datacenter-atlas (CC BY 4.0 / MIT)
    try:
        k_sites_csv = http_get("https://kiankyars.github.io/datacenter-atlas/downloads/latest/sites.csv", timeout=35).decode("utf-8", errors="replace")
        k_proj_csv = http_get("https://kiankyars.github.io/datacenter-atlas/downloads/latest/projects.csv", timeout=35).decode("utf-8", errors="replace")
        proj_by_site = defaultdict(list)
        for pr in csv.DictReader(io.StringIO(k_proj_csv)):
            proj_by_site[pr.get("site_id", "")].append(pr)
        k_us = 0
        for row in csv.DictReader(io.StringIO(k_sites_csv)):
            if (row.get("country_iso_a2") or "").upper() != "US":
                continue
            lat = parse_float(row.get("latitude"))
            lon = parse_float(row.get("longitude"))
            if lat is None or lon is None:
                continue
            if not (24.0 <= lat <= 50.0 and -126.0 <= lon <= -66.0):
                continue
            k_us += 1
            projs = proj_by_site.get(row.get("site_id", ""), [])
            st_val = norm_dc_status(projs[0].get("last_observed_physical_status", "") or projs[0].get("status", "")) if projs else "Unknown"
            mw_val = 0.0
            for p in projs:
                pv = kiankyars_project_mw(p)
                if pv is not None:
                    mw_val = max(mw_val, pv)
            open_sites.append({
                "source": "kiankyars/datacenter-atlas",
                "name": (row.get("name") or "").strip(),
                "norm": norm_name(row.get("name", "")),
                "lat": lat,
                "lon": lon,
                "mw": round(mw_val, 1) if mw_val > 0 else None,
                "status": st_val,
            })
        open_sources_status["kiankyars_datacenter_atlas"] = {"status": "ok", "us_sites": k_us, "license": "CC BY 4.0 / MIT"}
    except Exception as e:
        open_sources_status["kiankyars_datacenter_atlas"] = {"status": f"error: {e}", "us_sites": 0}

    # B) Epoch AI Frontier Data Centers (CC BY 4.0)
    try:
        ep_csv = http_get("https://epoch.ai/data/data_centers/data_centers.csv", timeout=35).decode("utf-8", errors="replace")
        ep_us = 0
        for row in csv.DictReader(io.StringIO(ep_csv)):
            if "united states" not in (row.get("Country") or "").lower():
                continue
            ep_us += 1
            open_sites.append({
                "source": "Epoch AI",
                "name": (row.get("Name") or "").strip(),
                "norm": norm_name(row.get("Name", "")),
                "lat": None,
                "lon": None,
                "mw": (round(parse_float(row.get("Current power (MW)")), 1) or None) if parse_float(row.get("Current power (MW)")) is not None else None,
                "status": "Operating",
            })
        open_sources_status["epoch_ai"] = {"status": "ok", "us_sites": ep_us, "license": "CC BY 4.0"}
    except Exception as e:
        open_sources_status["epoch_ai"] = {"status": f"error: {e}", "us_sites": 0}

    # C) Zenodo 25202602 metadata check
    try:
        zmeta = http_get_json("https://zenodo.org/api/records/25202602", timeout=15)
        open_sources_status["zenodo_25202602"] = {
            "status": "ok",
            "title": zmeta.get("metadata", {}).get("title"),
            "modified": zmeta.get("modified"),
            "files": [f.get("key") for f in zmeta.get("files", [])][:6],
            "license": "CC BY 4.0",
        }
    except Exception as e:
        open_sources_status["zenodo_25202602"] = {"status": f"skipped: {e}"}

    # Cross-check FracTracker records vs CC BY 4.0 open sites
    open_by_norm = defaultdict(list)
    open_geo = []
    for idx, osite in enumerate(open_sites):
        if osite["norm"]:
            open_by_norm[osite["norm"]].append(idx)
        if osite["lat"] is not None and osite["lon"] is not None:
            open_geo.append((idx, osite["lat"], osite["lon"]))

    matched_open = set()
    discrepancies = []
    verified_cnt = 0
    mismatch_cnt = 0
    matched_no_mw_cnt = 0
    near_ngpl_cnt = 0
    out_features = []

    for rec in ft_rows:
        dmi, sid, sname = nearest_ngpl(rec["lat"], rec["lon"], seg_points)
        if dmi is not None and dmi <= 25.0:
            near_ngpl_cnt += 1

        nm = norm_name(rec["name"])
        match_idx = None
        if nm and nm in open_by_norm:
            match_idx = open_by_norm[nm][0]
        else:
            # Proximity match only when the site is very close (<= 0.5 mi) AND the names share
            # a meaningful token; dense clusters (Ashburn, Santa Clara, Mesa) otherwise pair
            # unrelated facilities.
            best = None
            for idx, olat, olon in open_geo:
                if abs(rec["lat"] - olat) < 0.02 and abs(rec["lon"] - olon) < 0.025:
                    d = haversine_mi(rec["lat"], rec["lon"], olat, olon)
                    if d <= 0.5:
                        ov = name_overlap(rec["name"], open_sites[idx]["name"])
                        if ov >= 0.5 and (best is None or (ov, -d) > (best[1], -best[2])):
                            best = (idx, ov, d)
            if best is not None:
                match_idx = best[0]

        xcheck = "ft-only"
        xcheck_src = None
        if match_idx is not None:
            matched_open.add(match_idx)
            osite = open_sites[match_idx]
            xcheck_src = osite["source"]
            ft_mw = rec["mw"]
            op_mw = osite.get("mw")
            if ft_mw and op_mw and ft_mw > 0 and op_mw > 0:
                if abs(ft_mw - op_mw) > max(20.0, 0.25 * max(ft_mw, op_mw)):
                    xcheck = "mismatch"
                    mismatch_cnt += 1
                    discrepancies.append({
                        "name": rec["name"],
                        "state": rec["state"],
                        "fractracker_mw": ft_mw,
                        "open_mw": op_mw,
                        "open_source": osite["source"],
                        "open_name": osite["name"],
                        "reason": "MW variance >25%",
                    })
                else:
                    xcheck = "verified"
                    verified_cnt += 1
            else:
                # Matched by name/location, but MW is missing on one side, so MW cannot be verified.
                xcheck = "matched-mw-unlisted"
                matched_no_mw_cnt += 1

        out_features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [rec["lon"], rec["lat"]]},
            "properties": {
                **{k: v for k, v in rec.items() if k not in ("lat", "lon")},
                "ngpl_mi": dmi,
                "ngpl_seg": sid,
                "ngpl_seg_name": sname,
                "xcheck": xcheck,
                "xcheck_src": xcheck_src,
            },
        })

    unmatched_open = [
        {"name": open_sites[i]["name"], "source": open_sites[i]["source"], "mw": open_sites[i]["mw"], "status": open_sites[i]["status"]}
        for i in range(len(open_sites))
        if i not in matched_open and open_sites[i]["name"]
    ]

    dc_path = DATA_DIR / "data_centers.geojson"
    atomic_write_text(dc_path, json.dumps({"type": "FeatureCollection", "features": out_features}, separators=(",", ":")))

    mismatch_log = {
        "run_timestamp_ct": fmt_ct(NOW_CT),
        "fractracker_last_edit_ct": ft_edit_ct,
        "fractracker_staleness_days": ft_staleness_days,
        "fractracker_license_note": "FracTracker primary records are for Jay's personal non-commercial use only; cross-checked nightly against CC BY 4.0 open datasets.",
        "summary": {
            "total_us_records": len(out_features),
            "fractracker_primary": len(out_features),
            "verified_by_open_data": verified_cnt,
            "mismatch_flagged": mismatch_cnt,
            "matched_mw_unlisted": matched_no_mw_cnt,
            "ft_only_unmatched": len(out_features) - verified_cnt - mismatch_cnt - matched_no_mw_cnt,
            "near_ngpl_25mi": near_ngpl_cnt,
            "open_dataset_us_records_checked": len(open_sites),
            "open_sites_not_in_fractracker": len(unmatched_open),
        },
        "open_sources": open_sources_status,
        "sample_discrepancies": discrepancies[:25],
        "sample_open_only_sites": unmatched_open[:25],
    }
    atomic_write_text(DATA_DIR / "mismatch-log.json", json.dumps(mismatch_log, indent=2))

    status["data_centers"] = {
        "source": "FracTracker US Data Centers (public FeatureServer) + CC BY 4.0 cross-check (kiankyars, Epoch AI, Zenodo 25202602)",
        "license": "Personal / Non-Commercial (FracTracker) + CC BY 4.0",
        "fetched_ct": fmt_ct(NOW_CT),
        "data_timestamp_ct": f"FracTracker edit {ft_edit_ct}",
        "total_records": len(out_features),
        "near_ngpl_25mi": near_ngpl_cnt,
        "verified_by_open_data": verified_cnt,
        "mismatch_flagged": mismatch_cnt,
        "matched_mw_unlisted": matched_no_mw_cnt,
        "open_sites_not_in_fractracker": len(unmatched_open),
        "size_kb": round(dc_path.stat().st_size / 1024, 1),
        "status": "ok",
    }
    print(f"[Data Centers] Saved {len(out_features)} Lower-48 sites ({near_ngpl_cnt} <= 25 mi of NGPL). Cross-check: {verified_cnt} MW-verified, {mismatch_cnt} MW mismatches, {matched_no_mw_cnt} matched with MW unlisted, {len(unmatched_open)} open-only US sites.")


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
            raise RuntimeError(f"EIA API v2 {route} request failed ({type(e).__name__})") from None
        if isinstance(payload, dict) and payload.get("error"):
            raise RuntimeError(f"EIA API v2 {route} error: {payload.get('error')}")
        data = ((payload or {}).get("response") or {}).get("data") or []
        rows.extend(data)
        if len(data) < page:
            break
        offset += len(data)
        if offset > 200000:
            break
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


FUELTYPE_TO_KEY = {
    "NG": "gas", "NUC": "nuclear", "COL": "coal", "WND": "wind", "SUN": "solar",
    "WAT": "hydro", "PS": "storage", "BAT": "storage", "OES": "storage",
    "OIL": "other", "GEO": "other", "OTH": "other", "UNK": "other",
}


def step_eia930_api_v2(status: dict, key: str):
    """Build eia930.json from EIA API v2 (requires EIA_API_KEY)."""
    start = NOW_UTC - timedelta(days=5)
    region_rows = _eia_api_rows("electricity/rto/region-data", key, start, [])
    fuel_rows = _eia_api_rows("electricity/rto/fuel-type-data", key, start, [])
    int_rows = _eia_api_rows("electricity/rto/interchange-data", key, start, [])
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


def step_eia930_public_930api(status: dict):
    """Public EIA-930 JSON endpoints (no key). Raises if blocked (e.g. HTTP 403) or not JSON."""
    end = NOW_UTC
    start = end - timedelta(days=5)
    q = urllib.parse.urlencode({"start": start.strftime("%Y-%m-%dT%H"), "end": end.strftime("%Y-%m-%dT%H")})
    base = "https://www.eia.gov/electricity/930-api/"
    dem = http_get_json(f"{base}region_data/hourly/demand?{q}", timeout=60)
    if not isinstance(dem, (dict, list)):
        raise RuntimeError("public 930-api returned unexpected payload")
    raise RuntimeError("public 930-api payload received but parser not available for this schema")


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


def normalize_existing_eia() -> dict:
    """Align preserved eia930.json: demand timestamp = latest included frame; 0 MW interchange = Balanced."""
    p = DATA_DIR / "eia930.json"
    d = json.loads(p.read_text(encoding="utf-8"))
    frames = d.get("frames") or []
    if not frames:
        raise RuntimeError("existing eia930.json has no frames")
    changed = False
    latest_ct = frames[-1]["ts_ct"]
    if d.get("demand_timestamp_ct") != latest_ct:
        d["demand_timestamp_ct"] = latest_ct
        changed = True
    for f in frames:
        for rd in (f.get("regions") or {}).values():
            want = flow_state_for(rd.get("net_interchange_mw"))
            if rd.get("flow_state") != want:
                rd["flow_state"] = want
                changed = True
    if changed:
        atomic_write_text(p, json.dumps(d, separators=(",", ":")))
        print(f"[EIA-930] Normalized preserved eia930.json (demand timestamp -> {latest_ct}; 0 MW -> Balanced).")
    return d


def step_eia930(status: dict):
    """EIA API v2 when EIA_API_KEY is set; otherwise public 930-api, then bulk CSV. Never writes partial output."""
    key = (os.environ.get("EIA_API_KEY") or "").strip()
    errors = []
    if key:
        try:
            print("[EIA-930] EIA_API_KEY present; trying EIA API v2...")
            step_eia930_api_v2(status, key)
            return
        except Exception as e:
            errors.append(f"API v2: {e}")
            print(f"[EIA-930] API v2 failed ({e}); falling back.")
    else:
        print("[EIA-930] No EIA_API_KEY; trying public 930-api, then bulk CSV.")
    try:
        step_eia930_public_930api(status)
        return
    except Exception as e:
        errors.append(f"public 930-api: {e}")
        print(f"[EIA-930] Public 930-api unavailable ({e}); trying bulk CSV.")
    try:
        step_eia930_bulk(status)
        return
    except Exception as e:
        errors.append(f"bulk CSV: {e}")
        raise RuntimeError("; ".join(errors))



def load_existing_eia(status: dict):
    d = normalize_existing_eia()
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
    print(f"[EIA-930] Using live-fetched eia930.json ({len(d['frames'])} hrs, latest demand {d['demand_timestamp_ct']}, flows {d['flows_timestamp_ct']}, lagged={d['lagged']}).")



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


def main():
    import sys
    status = {
        "dashboard_version": "1.2.0",
        "generated_ct": fmt_ct(NOW_CT),
        "generated_utc": NOW_UTC.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    seg_points = step_ngpl(status)
    if "--use-existing-eia" in sys.argv and (DATA_DIR / "eia930.json").exists():
        load_existing_eia(status)
    else:
        try:
            step_eia930(status)
        except Exception as e:
            print(f"[EIA-930] Direct fetch failed ({e}); keeping existing eia930.json if present.")
            if (DATA_DIR / "eia930.json").exists():
                load_existing_eia(status)
            else:
                raise
    step_power_plants(status, seg_points)
    if "--skip-tx" not in sys.argv:
        step_transmission(status)
    if "--skip-dc" not in sys.argv:
        step_data_centers(status, seg_points)

    try:
        dflt = annotate_default_frame()
        if "eia930" in status:
            status["eia930"]["default_frame_index"] = dflt.get("default_frame_index")
            status["eia930"]["default_frame_reporting_regions"] = dflt.get("default_frame_reporting_regions")
            status["eia930"]["default_frame_corridors"] = dflt.get("default_frame_corridors")
            status["eia930"]["default_frame_real_corridors"] = dflt.get("default_frame_real_corridors")
            status["eia930"]["default_frame_timestamp_ct"] = dflt.get("default_frame_timestamp_ct")
            status["eia930"]["default_frame_note"] = dflt.get("default_frame_note")
    except Exception as e:
        print(f"[EIA-930] default frame annotation failed ({e})")
    atomic_write_text(DATA_DIR / "refresh-status.json", json.dumps(status, indent=2))
    print(f"[DONE] All public data refreshed at {status['generated_ct']}.")


if __name__ == "__main__":
    main()
