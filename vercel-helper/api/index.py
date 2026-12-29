"""Vercel entrypoint for the on-demand Power Grid live-data helper.
Only incoming requests trigger work. No background threads, timers, or scheduled jobs.
"""
from __future__ import annotations

import json
import logging
import os
import sys
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import quote, quote_plus, urlparse

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from live_fetch import fetch_helper_live as fetch_all_live  # noqa: E402

ALLOWED_ORIGIN = "https://jay331-code.github.io"
CACHE_SECONDS = 60
ERROR_CACHE_SECONDS = 15
MAX_REQUESTS_PER_MINUTE = 120
KEY_NAMES = ("EIA_API_KEY", "PJM_API_KEY", "AESO_API_KEY")

_fetch_lock = threading.Lock()
_rate_lock = threading.Lock()
_requests = deque()
_cached_body = None
_cached_status = 200
_cached_at = 0.0
_cached_ttl = 0


def _redact(value):
    """Remove configured key values if an upstream error message contains one."""
    secrets = []
    for name in KEY_NAMES:
        secret = os.environ.get(name)
        if secret:
            secrets.extend([secret, quote(secret, safe=""), quote_plus(secret)])
    secrets = sorted(set(secrets), key=len, reverse=True)

    def clean(item):
        if isinstance(item, str):
            for secret in secrets:
                item = item.replace(secret, "[redacted]")
            return item
        if isinstance(item, dict):
            return {clean(k): clean(v) for k, v in item.items()}
        if isinstance(item, (list, tuple)):
            return [clean(v) for v in item]
        return item

    return clean(value) if secrets else value



# gridstatus logs request details, including PJM's API-key header. Redact all
# formatted log output, including tracebacks, before it reaches Vercel's logs.
_original_log_format = logging.Formatter.format

def _safe_log_format(self, record):
    return _redact(_original_log_format(self, record))

logging.Formatter.format = _safe_log_format


class _QuietGridLogs(logging.Filter):
    def filter(self, record):
        return record.levelno >= logging.WARNING

logging.getLogger("gridstatus").addFilter(_QuietGridLogs())

def _allow_request():
    now = time.monotonic()
    with _rate_lock:
        while _requests and now - _requests[0] >= 60:
            _requests.popleft()
        if len(_requests) >= MAX_REQUESTS_PER_MINUTE:
            return False
        _requests.append(now)
        return True


def get_live():
    """Return cached data or fetch once. Concurrent callers share one pull."""
    global _cached_body, _cached_status, _cached_at, _cached_ttl
    with _fetch_lock:
        if _cached_body is not None:
            age = time.monotonic() - _cached_at
            if age < _cached_ttl:
                return _cached_status, _cached_body, "HIT", age

        try:
            payload = fetch_all_live()
            body = json.dumps(_redact(payload), separators=(",", ":")).encode("utf-8")
            if len(body) > 4_000_000 and "eia930" in payload:
                payload = dict(payload)
                payload.pop("eia930")
                payload["eia930_error"] = "EIA-930 data exceeded the response size limit"
                body = json.dumps(_redact(payload), separators=(",", ":")).encode("utf-8")
            status = 200
            usable = any(
                isinstance(m, dict) and m.get("status") in ("ok", "partial")
                for m in (payload.get("markets") or {}).values()
            )
            ttl = CACHE_SECONDS if usable and not payload.get("eia930_error") else ERROR_CACHE_SECONDS
        except Exception as exc:
            sys.stderr.write("[helper] live fetch failed: %s\n" % type(exc).__name__)
            body = json.dumps({
                "status": "error",
                "error": "Live fetch failed: %s" % type(exc).__name__,
            }).encode("utf-8")
            status = 502
            ttl = ERROR_CACHE_SECONDS

        _cached_body, _cached_status = body, status
        _cached_at, _cached_ttl = time.monotonic(), ttl
        return status, body, "MISS", 0.0


class handler(BaseHTTPRequestHandler):
    def _send(self, status, body=b"", extra=None):
        self.send_response(status)
        origin = self.headers.get("Origin")
        if origin == ALLOWED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Expose-Headers", "Retry-After, X-Helper-Cache, X-Helper-Cache-Age")
            self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("X-Content-Type-Options", "nosniff")
        if status != 204:
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
        for key, value in (extra or {}).items():
            self.send_header(key, str(value))
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def _error(self, status, message, extra=None):
        self._send(status, json.dumps({"status": "error", "error": message}).encode("utf-8"), extra)

    def _check_access(self):
        origin = self.headers.get("Origin")
        # Direct visits (for example, opening the URL to check deployment) have no Origin.
        if origin is not None and origin != ALLOWED_ORIGIN:
            self._error(403, "Origin not allowed")
            return False
        path = urlparse(self.path).path
        if path.rstrip("/") not in ("/api/live", "/api/index", ""):
            self._error(404, "Not found")
            return False
        return True

    def do_GET(self):
        if not self._check_access():
            return
        if not _allow_request():
            self._error(429, "Too many requests. Try again shortly.", {"Retry-After": 60})
            return
        status, body, cache_state, age = get_live()
        self._send(status, body, {
            "X-Helper-Cache": cache_state,
            "X-Helper-Cache-Age": str(int(age)),
        })

    def do_HEAD(self):
        if self._check_access():
            self._send(405, extra={"Allow": "GET, OPTIONS"})

    def do_OPTIONS(self):
        if not self._check_access():
            return
        requested = self.headers.get("Access-Control-Request-Method")
        if requested and requested.upper() not in ("GET", "OPTIONS"):
            self._error(405, "Method not allowed", {"Allow": "GET, OPTIONS"})
            return
        self._send(204)

    def _method_not_allowed(self):
        self.close_connection = True
        self._error(405, "Method not allowed", {"Allow": "GET, OPTIONS"})

    do_POST = _method_not_allowed
    do_PUT = _method_not_allowed
    do_PATCH = _method_not_allowed
    do_DELETE = _method_not_allowed

    def log_message(self, format, *args):
        # Do not log URLs, query strings, headers, or environment values.
        pass


# WSGI entrypoint: newer Vercel Python builders look for a top-level `app`.
def app(environ, start_response):
    path = (environ.get("PATH_INFO") or "/").rstrip("/")
    method = environ.get("REQUEST_METHOD", "GET").upper()
    origin = environ.get("HTTP_ORIGIN")
    headers = [("Vary", "Origin"), ("Cache-Control", "no-store, max-age=0"),
               ("X-Content-Type-Options", "nosniff")]
    if origin == ALLOWED_ORIGIN:
        headers += [("Access-Control-Allow-Origin", ALLOWED_ORIGIN),
                    ("Access-Control-Allow-Methods", "GET, OPTIONS"),
                    ("Access-Control-Allow-Headers", "Content-Type"),
                    ("Access-Control-Expose-Headers", "Retry-After, X-Helper-Cache, X-Helper-Cache-Age"),
                    ("Access-Control-Max-Age", "600")]

    def reply(status, body=b"", extra=()):
        h = list(headers) + list(extra)
        if body:
            h += [("Content-Type", "application/json; charset=utf-8"), ("Content-Length", str(len(body)))]
        start_response(status, h)
        return [body] if body and method != "HEAD" else [b""]

    def err(status, msg, extra=()):
        return reply(status, json.dumps({"status": "error", "error": msg}).encode("utf-8"), extra)

    if origin is not None and origin != ALLOWED_ORIGIN:
        return err("403 Forbidden", "Origin not allowed")
    if path not in ("/api/live", "/api/index", ""):
        return err("404 Not Found", "Not found")
    if method == "OPTIONS":
        return reply("204 No Content")
    if method != "GET":
        return err("405 Method Not Allowed", "Method not allowed", [("Allow", "GET, OPTIONS")])
    if not _allow_request():
        return err("429 Too Many Requests", "Too many requests. Try again shortly.", [("Retry-After", "60")])
    status, body, cache_state, age = get_live()
    phrase = {200: "200 OK", 502: "502 Bad Gateway", 503: "503 Service Unavailable"}.get(status, f"{status} Status")
    return reply(phrase, body, [("X-Helper-Cache", cache_state), ("X-Helper-Cache-Age", str(int(age)))])
