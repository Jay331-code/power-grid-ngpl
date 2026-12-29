# Power Grid on-demand helper for Vercel

Serves `GET /api/live` with the same JSON as the local Power Grid helper. It fetches grid operator prices and the Bank of Canada exchange rate only when a request needs fresh data. There are no cron jobs, background polling, or scheduled tasks.

## Deploy

1. Sign up for Vercel's free Hobby plan using GitHub.
2. In Vercel, choose **New Project** and import `Jay331-code/power-grid-ngpl`.
3. Set the root directory to **vercel-helper**.
4. Optionally add environment variables, then select **Deploy**.
5. Check `https://<your-production-domain>/api/live`.

An alternative without Git is to upload only this folder while signed in at [vercel.com/drop](https://vercel.com/drop).

## Environment variables

Add these yourself in the Vercel project's **Environment Variables** sidebar, then redeploy. Never put key values in these files.

- `EIA_API_KEY`: optional. The existing helper reports only whether this is configured; it does not fetch EIA-930 data.
- `PJM_API_KEY`: optional; enables PJM.
- `AESO_API_KEY`: optional; enables Alberta (AESO).

## Access and caching

- CORS allows browsers on `https://jay331-code.github.io`. Other browser origins are rejected. Direct requests without an Origin header are allowed so the endpoint can be checked.
- Each instance keeps a successful result in memory for 60 seconds, preserving the original data timestamps. Concurrent requests on the same instance share one pull.
- Failures are kept for 15 seconds. Each instance allows 120 GET requests per minute.
- These limits are per instance and reset when Vercel starts a new instance. They reduce repeated upstream calls but are not authentication.

## Maintenance

`live_fetch.py` is a copy of `../helper/live_fetch.py`, so this folder deploys independently. Copy it again if the original fetcher changes. Dependencies are pinned to the versions tested on Python 3.12. gridstatus is BSD-3 licensed; see `GRIDSTATUS-LICENSE`.

Measured with a clean Python 3.12 install: 222.24 MB before bytecode and 301.93 MB with all bytecode compiled, including Vercel's Python runtime. Vercel's Python limit is 500 MB uncompressed ([limits](https://vercel.com/docs/functions/limitations)).

## Connect the map

After deployment, open the map with `?helper=https://<your-production-domain>/api/live`, or set `window.POWER_GRID_HELPER_URL` to that address.
