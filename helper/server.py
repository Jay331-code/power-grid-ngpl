#!/usr/bin/env python3
"""
On-Demand Live Data Helper for US Power Grid + NGPL Dashboard v1.3.0.

STRICT REFRESH POLICY:
  - Runs ZERO background threads, ZERO scheduled jobs, ZERO server-side polling.
  - Fetches live gridstatus / Bank of Canada FX / EIA data ONLY when an open page
    explicitly calls GET /api/live (on page open, on REFRESH tap, or on optional 30-min
    client-side timer while the tab is open).
  - Never caches across requests with stale responses; every /api/live call returns
    fresh upstream data with Cache-Control: no-store.
  - Reads optional API keys ONLY from environment variables (EIA_API_KEY, PJM_API_KEY,
    AESO_API_KEY). Never prints, logs, or returns any key value.

Usage:
  /workspace/power-grid-ngpl/helper/venv/bin/python helper/server.py --port 8787
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

HELPER_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = HELPER_DIR.parent
if str(HELPER_DIR) not in sys.path:
    sys.path.insert(0, str(HELPER_DIR))

from live_fetch import fetch_helper_live as fetch_all_live  # noqa: E402


class OnDemandHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PROJECT_ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(HTTPStatus.NO_CONTENT)
        self.end_headers()

    def _send_json(self, code: int, obj: dict):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/health":
            self._send_json(HTTPStatus.OK, {
                "status": "ok",
                "version": "1.3.0",
                "mode": "on-demand-only",
                "background_polling": False,
                "eia_api_key_configured": bool(os.environ.get("EIA_API_KEY")),
                "pjm_api_key_configured": bool(os.environ.get("PJM_API_KEY")),
                "aeso_api_key_configured": bool(os.environ.get("AESO_API_KEY")),
            })
            return

        if parsed.path == "/api/live":
            try:
                payload = fetch_all_live()
                self._send_json(HTTPStatus.OK, payload)
            except Exception as e:
                self._send_json(HTTPStatus.BAD_GATEWAY, {
                    "status": "error",
                    "error": f"Live fetch failed: {type(e).__name__}: {e}",
                })
            return

        # Static dashboard assets (index.html, app.js, styles.css, data/*)
        super().do_GET()

    def log_message(self, format, *args):
        # Quiet request log without ever printing secrets or query tokens
        sys.stderr.write("[helper] %s\n" % (format % args))


def main():
    ap = argparse.ArgumentParser(description="On-demand Power Grid live data helper")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8787)
    args = ap.parse_args()
    srv = ThreadingHTTPServer((args.host, args.port), OnDemandHandler)
    print(f"Power Grid on-demand helper listening on http://{args.host}:{args.port} (no background polling)", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
