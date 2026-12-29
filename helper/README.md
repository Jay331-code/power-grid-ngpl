# Power Grid NGPL v1.3.0 — On-Demand Live Data Helper

Runs **strictly on demand** when the open dashboard requests `GET /api/live`:
- Fresh pull on page open
- Manual **REFRESH** button
- Optional **AUTO-REFRESH 30 MIN** toggle (off by default, stops when tab closes)
- **Zero background polling, zero scheduled jobs, zero GitHub Actions workflows.**

## Environment Variables (set on your host, never committed)
- `EIA_API_KEY` (optional): free EIA Open Data API v2 key. When set, the HTTP endpoint adds `eia930` with demand, interchange, fuel mix, and estimated CO2. Without it, the response is unchanged.
- `PJM_API_KEY` (optional): free PJM Data Miner 2 subscription key for PJM live prices/load/fuel
- `AESO_API_KEY` (optional): free AESO API portal key for Alberta live pool price

## Local Run
```bash
/workspace/power-grid-ngpl/helper/venv/bin/python /workspace/power-grid-ngpl/helper/server.py --port 8787
```
Then open `http://127.0.0.1:8787/`.
To point a separately hosted page (e.g. GitHub Pages or Grok Build) at a helper URL, open with `?helper=https://your-helper-host/api/live` or set `window.POWER_GRID_HELPER_URL`.
