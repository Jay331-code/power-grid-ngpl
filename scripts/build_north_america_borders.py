#!/usr/bin/env python3
"""
Build /workspace/power-grid-ngpl/data/north_america_borders.json from
Natural Earth 10m Admin-1 States & Provinces (public domain), topology-deduplicated
and Douglas-Peucker simplified for crisp, fast North America rendering.

Produces:
  - us_states: 50 states + DC (including Alaska & Hawaii; Puerto Rico excluded)
  - canada_provinces: 13 provinces & territories
  - mexico_states: 32 states
  - subnational_borders: deduplicated shared edges + coastlines (each segment stroked ONCE)
  - country_borders: deduplicated US-Canada and US-Mexico borders (stroked above state borders)
"""

import json
import math
import urllib.request
from collections import defaultdict
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
NE_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson"

ROUND_DP = 3
DP_TOL = 0.03  # degrees (~3 km at mid-latitudes) — crisp at NA scale, compact JSON
MIN_RING_BBOX = 0.04  # drop sub-pixel rocky islets in Arctic/BC/AK


def round_pt(pt):
    return (round(float(pt[0]), ROUND_DP), round(float(pt[1]), ROUND_DP))


def clean_ring(ring):
    out = []
    for pt in ring:
        rp = round_pt(pt)
        if not out or out[-1] != rp:
            out.append(rp)
    if len(out) >= 2 and out[0] != out[-1]:
        out.append(out[0])
    return out


def ring_bbox_span(ring):
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return max(max(xs) - min(xs), max(ys) - min(ys))


def pt_seg_dist(p, a, b):
    dx = b[0] - a[0]
    dy = b[1] - a[1]
    if dx == 0.0 and dy == 0.0:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))


def dp_simplify(pts, tol):
    if len(pts) <= 2:
        return pts
    # Iterative Douglas-Peucker so deep rings never hit recursion limits
    keep = [False] * len(pts)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        s, e = stack.pop()
        if e - s <= 1:
            continue
        a, b = pts[s], pts[e]
        max_d = -1.0
        idx = -1
        for i in range(s + 1, e):
            d = pt_seg_dist(pts[i], a, b)
            if d > max_d:
                max_d = d
                idx = i
        if max_d > tol and idx != -1:
            keep[idx] = True
            stack.append((s, idx))
            stack.append((idx, e))
    return [pts[i] for i, k in enumerate(keep) if k]


def simplify_ring(ring, tol):
    if len(ring) <= 5:
        return ring
    # Split closed ring at farthest point from ring[0] so DP preserves shape
    p0 = ring[0]
    far_i = max(range(1, len(ring) - 1), key=lambda i: (ring[i][0] - p0[0]) ** 2 + (ring[i][1] - p0[1]) ** 2)
    h1 = dp_simplify(ring[: far_i + 1], tol)
    h2 = dp_simplify(ring[far_i:], tol)
    merged = h1[:-1] + h2
    if len(merged) < 4:
        return ring
    return merged


def extract_polygons(geom):
    gtype = geom.get("type")
    coords = geom.get("coordinates", [])
    polys = []
    raw_polys = [coords] if gtype == "Polygon" else (coords if gtype == "MultiPolygon" else [])
    for poly in raw_polys:
        if not poly:
            continue
        outer = clean_ring(poly[0])
        if len(outer) < 4:
            continue
        if ring_bbox_span(outer) < MIN_RING_BBOX:
            continue
        rings = [outer]
        for hole in poly[1:]:
            hr = clean_ring(hole)
            if len(hr) >= 4 and ring_bbox_span(hr) >= MIN_RING_BBOX:
                rings.append(hr)
        polys.append(rings)
    return polys


def chain_segments(seg_set):
    """Chain undirected 2-point segments into maximal continuous polylines."""
    adj = defaultdict(list)
    for a, b in seg_set:
        adj[a].append(b)
        adj[b].append(a)

    visited = set()
    lines = []

    def edge_key(u, v):
        return (u, v) if u < v else (v, u)

    # First start from degree != 2 vertices (endpoints / junctions)
    for node, nbrs in list(adj.items()):
        if len(nbrs) != 2:
            for nxt in nbrs:
                ek = edge_key(node, nxt)
                if ek in visited:
                    continue
                visited.add(ek)
                path = [node, nxt]
                curr = nxt
                while len(adj[curr]) == 2:
                    n0, n1 = adj[curr]
                    cand = n1 if n0 == path[-2] else n0
                    ek2 = edge_key(curr, cand)
                    if ek2 in visited:
                        break
                    visited.add(ek2)
                    path.append(cand)
                    curr = cand
                simp = dp_simplify(path, DP_TOL)
                if len(simp) >= 2:
                    lines.append([[p[0], p[1]] for p in simp])

    # Remaining edges are pure closed loops (degree 2 everywhere)
    for a, b in seg_set:
        ek = edge_key(a, b)
        if ek in visited:
            continue
        visited.add(ek)
        path = [a, b]
        curr = b
        while True:
            nbrs = adj[curr]
            nxt = None
            for cand in nbrs:
                ek2 = edge_key(curr, cand)
                if ek2 not in visited:
                    nxt = cand
                    break
            if nxt is None:
                break
            visited.add(edge_key(curr, nxt))
            path.append(nxt)
            curr = nxt
        simp = simplify_ring(path, DP_TOL)
        if len(simp) >= 3:
            lines.append([[p[0], p[1]] for p in simp])

    return lines


def main():
    print(f"[Borders] Downloading Natural Earth 10m Admin-1 from {NE_URL} ...")
    req = urllib.request.Request(NE_URL, headers={"User-Agent": "NGPL-Dashboard/1.2"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        raw = json.loads(resp.read().decode("utf-8"))

    us_states = []
    canada_provinces = []
    mexico_states = []

    edge_countries = defaultdict(set)

    for feat in raw.get("features", []):
        props = feat.get("properties", {})
        admin = (props.get("admin") or "").strip()
        iso_a2 = (props.get("iso_a2") or "").strip()
        name = (props.get("name") or props.get("name_en") or "").strip()

        if admin == "United States of America" or iso_a2 == "US":
            if name in ("Puerto Rico", "United States Virgin Islands", "Guam", "American Samoa", "Northern Mariana Islands"):
                continue
            country = "US"
        elif admin == "Canada" or iso_a2 == "CA":
            country = "CA"
        elif admin == "Mexico" or iso_a2 == "MX":
            country = "MX"
        else:
            continue

        polys = extract_polygons(feat.get("geometry") or {})
        if not polys:
            continue

        # Record exact unsimplified edges for exact topology deduplication
        for poly in polys:
            for ring in poly:
                for i in range(len(ring) - 1):
                    a, b = ring[i], ring[i + 1]
                    if a == b:
                        continue
                    ek = (a, b) if a < b else (b, a)
                    edge_countries[ek].add(country)

        # Simplify polygons for land/region fills
        simp_polys = []
        for poly in polys:
            srings = [simplify_ring(r, DP_TOL) for r in poly]
            simp_polys.append([[[p[0], p[1]] for p in r] for r in srings])

        rec = {"name": name, "code": (props.get("postal") or "").strip(), "polygons": simp_polys}
        if country == "US":
            us_states.append(rec)
        elif country == "CA":
            canada_provinces.append(rec)
        elif country == "MX":
            mexico_states.append(rec)

    country_segs = set()
    subnational_segs = set()
    for ek, countries in edge_countries.items():
        if len(countries) >= 2:
            country_segs.add(ek)
        else:
            subnational_segs.add(ek)

    country_lines = chain_segments(country_segs)
    subnational_lines = chain_segments(subnational_segs)

    # Verify US-Mexico and US-Canada country border coverage
    mx_lines = [l for l in country_lines if any(p[1] < 35 for p in l)]
    ca_lines = [l for l in country_lines if any(p[1] >= 40 for p in l)]

    out = {
        "source": "Natural Earth 10m Admin-1 States & Provinces (Public Domain, simplified)",
        "us_states": sorted(us_states, key=lambda x: x["name"]),
        "canada_provinces": sorted(canada_provinces, key=lambda x: x["name"]),
        "mexico_states": sorted(mexico_states, key=lambda x: x["name"]),
        "subnational_borders": subnational_lines,
        "country_borders": country_lines,
    }

    out_path = DATA_DIR / "north_america_borders.json"
    out_path.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    size_kb = round(out_path.stat().st_size / 1024, 1)
    print(
        f"[Borders] Wrote {out_path} ({size_kb} KB): "
        f"US={len(us_states)}, CA={len(canada_provinces)}, MX={len(mexico_states)}, "
        f"subnational_lines={len(subnational_lines)}, country_lines={len(country_lines)} "
        f"(US-CA={len(ca_lines)}, US-MX={len(mx_lines)})"
    )


if __name__ == "__main__":
    main()
