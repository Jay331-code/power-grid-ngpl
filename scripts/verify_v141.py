#!/usr/bin/env python3
"""
US Power Grid + NGPL Dashboard v1.4.1 Verification Suite (v1.4.0 regression + v1.4.1 design checks)
- v1.3.1 regression checks (run with ?eiaFallback=1 so the first-launch key prompt does not block clicks)
- Data's browser EIA pull test list, with api.eia.gov mocked by Playwright route interception
  (no real EIA key is used; keys are dummy strings MOCK-VALID-KEY-12345 and INVALID-TEST-KEY)
- 4 viewports (1440x900, 1024x768, 768x1024, 390x844) x dark & light
"""
import os, sys, json, threading, datetime as dt
from urllib.parse import urlparse, parse_qs
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

ROOT = "/workspace/power-grid-ngpl"
SHOTS = os.path.join(ROOT, "screenshots")
os.makedirs(SHOTS, exist_ok=True)

class QuietHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)
    def log_message(self, fmt, *args):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
port = server.server_address[1]
threading.Thread(target=server.serve_forever, daemon=True).start()
PAGE = f"http://127.0.0.1:{port}/preview-v141/index.html"
FALLBACK_PAGE = PAGE + "?eiaFallback=1"

VALID_KEY = "MOCK-VALID-KEY-12345"
BAD_KEY = "INVALID-TEST-KEY"
FALLBACK_LABEL = "EIA: bulk fallback, ~24 h behind"


import copy, urllib.request, argparse
_ap = argparse.ArgumentParser()
_ap.add_argument("--live-url", default="https://power-grid-ngpl-amjh.vercel.app/api/live")
_ap.add_argument("--live-file", default="")
_ap.add_argument("--base-url", default="", help="Test a deployed preview, e.g. https://jay331-code.github.io/power-grid-ngpl/preview-v141/")
_args, _ = _ap.parse_known_args()
if _args.base_url:
    PAGE = _args.base_url.rstrip("/") + "/index.html"
    FALLBACK_PAGE = PAGE + "?eiaFallback=1"

LANE_B_IDS = ["ERCO", "CISO", "MISO", "SWPP", "NYIS", "ISNE"]
PJM_DELAY_NEEDLE = "EIA-930 · about 1–2 h behind (fuel mix up to about 1 day)"

def load_real_live_payload():
    if _args.live_file and os.path.exists(_args.live_file):
        raw = open(_args.live_file, "rb").read()
        return json.loads(raw.decode("utf-8")), len(raw), 0.0
    t0 = dt.datetime.now(dt.timezone.utc)
    req = urllib.request.Request(_args.live_url, headers={"Accept": "application/json", "User-Agent": "verify_v140/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = resp.read()
    elapsed = (dt.datetime.now(dt.timezone.utc) - t0).total_seconds()
    return json.loads(raw.decode("utf-8")), len(raw), round(elapsed, 2)

results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""), flush=True)

# ---------------------------------------------------------------- mock EIA API
FB = json.load(open(os.path.join(ROOT, "preview-v141", "data", "eia930.json")))
FB_FRAMES = FB["frames"]
FB_NEWEST = FB_FRAMES[-1]["ts_utc"]
REG_BA = {"ERCO": "ERCO", "MISO": "MISO", "PJM": "PJM", "SWPP": "SWPP", "CISO": "CISO", "NYIS": "NYIS",
          "ISNE": "ISNE", "SOCO": "SOCO", "TVA": "TVA", "FLA": "FPL", "CAR": "DUK", "NW": "BPAT", "SW": "AZPS"}
FUEL_CODE = {"Natural Gas": "NG", "Nuclear": "NUC", "Coal": "COL", "Wind": "WND", "Solar": "SUN",
             "Hydro": "WAT", "Storage": "BAT", "Other": "OTH"}

def parse_ts(s):
    return dt.datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)

def build_mock():
    """Rebuild EIA API rows from the bundled fallback frames (so overlapping hours should match),
    then append newer hours (copies of the fully reported default frame) up to the current hour."""
    hours = [(f["ts_utc"], f) for f in FB_FRAMES]
    donor = FB_FRAMES[FB.get("default_frame_index", 47)]
    t = parse_ts(FB_NEWEST) + dt.timedelta(hours=1)
    now_h = dt.datetime.now(dt.timezone.utc).replace(minute=0, second=0, microsecond=0)
    while t <= now_h:
        hours.append((t.strftime("%Y-%m-%dT%H:%M:%SZ"), donor))
        t += dt.timedelta(hours=1)
    peak_demand = {rid: max(f["regions"][rid]["demand_mw"] for f in FB_FRAMES) for rid in FB_FRAMES[0]["regions"]}
    region, fuel, inter = [], [], []
    fb_ts = {f["ts_utc"] for f in FB_FRAMES}
    for ts, f in hours:
        period = ts[:13]
        newer = ts not in fb_ts
        for rid, rd in f["regions"].items():
            ba = REG_BA[rid]
            for typ, fld in (("D", "demand_mw"), ("DF", "forecast_mw"), ("NG", "net_gen_mw"), ("TI", "net_interchange_mw")):
                v = rd.get(fld)
                if v is None:
                    continue
                if newer and typ == "D":
                    v = peak_demand[rid]
                region.append({"period": period, "respondent": ba, "type": typ, "value": str(v)})
            mix = rd.get("fuel_mix_pct") or {}
            for fname, code in FUEL_CODE.items():
                pct = mix.get(fname) or 0
                fuel.append({"period": period, "respondent": ba, "fueltype": code, "value": str(pct)})
        for c in f.get("corridors") or []:
            if c.get("from") in REG_BA and c.get("to") in REG_BA:
                inter.append({"period": period, "fromba": REG_BA[c["from"]], "toba": REG_BA[c["to"]], "value": str(c["mw"])})
        for cb in f.get("cross_border_ties") or []:
            if cb.get("mw") is None:
                continue
            inter.append({"period": period, "fromba": cb["us_ba"], "toba": cb["foreign_ba"], "value": str(cb["mw"])})
    newest = hours[-1][0]
    return {"region-data": region, "fuel-type-data": fuel, "interchange-data": inter}, newest, len(hours)

MOCK, MOCK_NEWEST, MOCK_HOURS = build_mock()
mock_stats = {"requests": 0, "paged_routes": set(), "routes": set(), "max_offset": {}, "bad_key_hits": 0,
              "non_get": 0, "custom_header": 0, "keys_seen": set()}

CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "*", "Content-Type": "application/json"}

def eia_handler(route, request):
    url = request.url
    q = parse_qs(urlparse(url).query)
    mock_stats["requests"] += 1
    if request.method == "OPTIONS":
        route.fulfill(status=204, headers=CORS, body="")
        return
    if request.method != "GET":
        mock_stats["non_get"] += 1
    hdrs = {k.lower() for k in request.headers.keys()}
    if "x-params" in hdrs:
        mock_stats["custom_header"] += 1
    key = (q.get("api_key") or [""])[0]
    mock_stats["keys_seen"].add("valid" if key == VALID_KEY else ("bad" if key == BAD_KEY else "other"))
    if key != VALID_KEY:
        mock_stats["bad_key_hits"] += 1
        route.fulfill(status=403, headers=CORS, body=json.dumps({"error": {"code": "API_KEY_INVALID", "message": "The API key is invalid."}}))
        return
    path = urlparse(url).path
    rname = next((r for r in MOCK if f"/{r}/" in path), None)
    if rname is None:
        route.fulfill(status=404, headers=CORS, body=json.dumps({"error": "unknown route"}))
        return
    mock_stats["routes"].add(rname)
    rows = MOCK[rname]
    start = (q.get("start") or [""])[0]
    if start:
        rows = [r for r in rows if r["period"] >= start[:13]]
    offset = int((q.get("offset") or ["0"])[0])
    length = int((q.get("length") or ["5000"])[0])
    if offset > 0:
        mock_stats["paged_routes"].add(rname)
    mock_stats["max_offset"][rname] = max(mock_stats["max_offset"].get(rname, 0), offset)
    page_rows = rows[offset: offset + length]
    body = {"response": {"total": str(len(rows)), "data": page_rows}}
    route.fulfill(status=200, headers=CORS, body=json.dumps(body))


import urllib.request
HELPER_URL = "https://power-grid-ngpl-amjh.vercel.app/api/live"
try:
    _req = urllib.request.Request(HELPER_URL, headers={"Origin": "https://jay331-code.github.io", "User-Agent": "Mozilla/5.0"})
    HELPER_BODY = urllib.request.urlopen(_req, timeout=60).read()
    HELPER_OK = True
except Exception as _e:
    HELPER_BODY = b"{}"
    HELPER_OK = False
print("Helper proxy:", HELPER_OK, len(HELPER_BODY), "bytes", flush=True)

def helper_handler(route, request):
    if request.method == "OPTIONS":
        route.fulfill(status=204, headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "*"}, body="")
        return
    route.fulfill(status=200 if HELPER_OK else 502, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"}, body=HELPER_BODY)

def attach_errors(page, bucket):
    page.on("console", lambda m: bucket.append("console: " + m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: bucket.append("pageerror: " + str(e)))

def new_page(browser, w, h, mobile=False, mock=True, scheme="dark"):
    kw = {"viewport": {"width": w, "height": h}, "device_scale_factor": 2, "color_scheme": scheme}
    if mobile:
        kw.update({"has_touch": True, "is_mobile": True})
    ctx = browser.new_context(**kw)
    ctx.route("https://power-grid-ngpl-amjh.vercel.app/**", helper_handler)
    if mock:
        ctx.route("https://api.eia.gov/**", eia_handler)
    page = ctx.new_page()
    errs = []
    attach_errors(page, errs)
    return ctx, page, errs

def wait_app(page):
    page.wait_for_function("window.__APP__ && window.__APP__.data && window.__APP__.data.eia && window.__APP__.data.eia.frames.length > 0", timeout=30000)
    page.wait_for_timeout(600)

def wait_modal(page):
    try:
        page.wait_for_function("document.getElementById('pop-eia-key').classList.contains('open')", timeout=15000)
    except Exception:
        pass
    page.wait_for_timeout(300)

def fallback_label_state(page):
    return page.evaluate("""() => {
      const link = document.getElementById('fill-fresh-fallback-link');
      const line = document.getElementById('fill-freshness-line');
      const vis = link && !link.hidden && link.getBoundingClientRect().width > 0;
      return { mode: window.__APP__.state.eiaSourceMode, linkVisible: !!vis,
               linkText: link ? link.textContent.replace(/\\s+/g, ' ').trim() : null,
               lineText: line ? line.textContent.replace(/\\s+/g, ' ').trim() : null,
               bodyHas: document.body.innerText.includes('bulk fallback, ~24 h behind') };
    }""")

def label_ok(s):
    return s["mode"] == "bulk_fallback" and s["linkVisible"] and "bulk fallback, ~24 h behind" in (s["linkText"] or "")

def modal_state(page):
    return page.evaluate("""() => {
      const p = document.getElementById('pop-eia-key');
      const bd = document.getElementById('eia-key-backdrop');
      const cancel = document.getElementById('btn-eia-key-cancel');
      const r = p.getBoundingClientRect();
      const btns = Array.from(p.querySelectorAll('button')).filter(b => b.offsetParent !== null && !b.hidden).map(b => b.textContent.trim());
      const txt = p.innerText;
      return { open: p.classList.contains('open'), blocking: p.classList.contains('is-blocking'),
               backdrop: bd && !bd.hidden, cancelVisible: cancel && !cancel.hidden && cancel.offsetParent !== null,
               visibleButtons: btns, hasNotNow: /not now|skip|later/i.test(txt),
               rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom) },
               vh: window.innerHeight, vw: window.innerWidth };
    }""")

def submit_key(page, key):
    page.fill("#eia-key-input", key)
    page.click("#btn-eia-key-save")

def key_leak(page, key, console_msgs):
    dom = page.evaluate("""(k) => {
      const html = document.documentElement.outerHTML;
      let store = '';
      try { for (let i = 0; i < localStorage.length; i++) { const kk = localStorage.key(i); store += kk + '=' + localStorage.getItem(kk) + ';'; } } catch (e) {}
      let sess = '';
      try { for (let i = 0; i < sessionStorage.length; i++) { const kk = sessionStorage.key(i); sess += kk + '=' + sessionStorage.getItem(kk) + ';'; } } catch (e) {}
      const inputs = Array.from(document.querySelectorAll('input')).map(i => i.value).join('|');
      return { dom: html.includes(k), inputs: inputs.includes(k), url: location.href.includes(k),
               storageHasKey: (localStorage.getItem('pgngpl.eiaKey') || '') === k,
               cacheHasKey: store.replace('pgngpl.eiaKey=' + k, '').includes(k) || sess.includes(k) };
    }""", key)
    in_console = any(key in m for m in console_msgs)
    return dom, in_console

def shot(page, name):
    p = os.path.join(SHOTS, f"v141-{name}.png")
    page.screenshot(path=p)
    return p

def set_theme(page, light):
    is_light = page.evaluate("document.body.classList.contains('light') || document.documentElement.classList.contains('light') || document.documentElement.getAttribute('data-theme') === 'light'")
    if light != is_light:
        page.evaluate("document.getElementById('btn-theme').click()")
        page.wait_for_timeout(300)

print(f"Mock EIA: {MOCK_HOURS} hours, newest {MOCK_NEWEST}; fallback newest {FB_NEWEST}; "
      f"rows region={len(MOCK['region-data'])} fuel={len(MOCK['fuel-type-data'])} interchange={len(MOCK['interchange-data'])}", flush=True)

with sync_playwright() as p:
    browser = p.chromium.launch()

    # =====================================================================
    # A. FIRST LAUNCH: blocking key modal, no skip (desktop dark + iPhone)
    # =====================================================================
    ctx, page, errs = new_page(browser, 1440, 900)
    all_console = []
    page.on("console", lambda m: all_console.append(m.text))
    page.goto(PAGE, wait_until="domcontentloaded")
    wait_app(page)
    wait_modal(page)
    ms = modal_state(page)
    check("First launch (1440 dark): blocking key modal opens", ms["open"] and ms["blocking"] and ms["backdrop"], str(ms))
    check("First launch: no skip / NOT NOW / CLOSE button visible", (not ms["cancelVisible"]) and (not ms["hasNotNow"]), f"buttons={ms['visibleButtons']}")
    page.keyboard.press("Escape")
    page.mouse.click(20, 880)
    page.wait_for_timeout(300)
    ms2 = modal_state(page)
    check("First launch: Escape and outside click do not dismiss the modal", ms2["open"] and ms2["blocking"], str({k: ms2[k] for k in ('open', 'blocking')}))
    shot(page, "desktop-first-launch-blocking-dark")
    set_theme(page, True)
    shot(page, "desktop-first-launch-blocking-light")
    set_theme(page, False)

    # Save the dummy valid key -> mocked API pull
    submit_key(page, VALID_KEY)
    page.wait_for_function("window.__APP__.state.eiaSourceMode === 'browser_api'", timeout=30000)
    page.wait_for_timeout(800)
    ms3 = modal_state(page)
    check("After saving a valid key the modal closes", not ms3["open"], str({k: ms3[k] for k in ('open', 'blocking')}))
    api = page.evaluate("""() => {
      const e = window.__APP__.data.eia;
      return { mode: window.__APP__.state.eiaSourceMode, n: e.frames.length, newest: e.frames[e.frames.length - 1].ts_utc,
               srcMode: e.source_mode, keyState: document.getElementById('btn-eia-key').dataset.keyState,
               status: window.__APP__.state.eiaKeyStatus, defIdx: e.default_frame_index };
    }""")
    check("Mocked keyed API: source mode is browser_api", api["mode"] == "browser_api" and api["srcMode"] == "browser_api", str(api))
    check("Mocked keyed API: replay has 72 frames", api["n"] == 72, f"frames={api['n']}")
    check("Mocked keyed API: newest hour fresher than fallback's", api["newest"] > FB_NEWEST, f"api={api['newest']} fallback={FB_NEWEST}")
    check("Mocked keyed API: key button shows saved state", api["keyState"] == "saved", f"keyState={api['keyState']}")
    check("Mocked keyed API: all three routes requested", mock_stats["routes"] == {"region-data", "fuel-type-data", "interchange-data"}, str(sorted(mock_stats["routes"])))
    check("Mocked keyed API: paging past 5,000 rows (offset >= 5000)", any(v >= 5000 for v in mock_stats["max_offset"].values()),
          f"max offsets={mock_stats['max_offset']}, fuel rows={len(MOCK['fuel-type-data'])}")
    check("Mocked keyed API: plain GET only, no X-Params header", mock_stats["non_get"] == 0 and mock_stats["custom_header"] == 0,
          f"non_get={mock_stats['non_get']} x_params={mock_stats['custom_header']}")
    fl = fallback_label_state(page)
    check("Mocked keyed API: fallback label NOT shown", not fl["linkVisible"], str(fl))
    shot(page, "desktop-key-saved-api-dark")

    leak, in_console = key_leak(page, VALID_KEY, all_console)
    check("Key string absent from DOM, inputs and URL after save", (not leak["dom"]) and (not leak["inputs"]) and (not leak["url"]), str(leak))
    check("Key string absent from console after save", not in_console, f"console msgs={len(all_console)}")
    check("Key stored only under pgngpl.eiaKey (not in caches)", leak["storageHasKey"] and not leak["cacheHasKey"], str(leak))

    # Open saved-state panel
    page.click("#btn-eia-key")
    page.wait_for_timeout(300)
    saved_view = page.evaluate("!document.getElementById('eia-key-view-saved').hidden")
    check("Key button opens saved-state panel ('Key saved on this device')", saved_view and page.evaluate("document.getElementById('pop-eia-key').innerText.includes('Key saved on this device')"))
    leak2, _ = key_leak(page, VALID_KEY, all_console)
    check("Saved-state panel does not reveal the key", not leak2["dom"] and not leak2["inputs"], str(leak2))
    shot(page, "desktop-key-panel-saved-dark")
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)

    API_FRAMES = page.evaluate("window.__APP__.data.eia.frames")
    check("Desktop keyed run: zero console errors", len(errs) == 0, str(errs[:4]))
    ctx.close()

    # =====================================================================
    # B. NO KEY via ?eiaFallback=1 -> fallback label; v1.3.1 regression (desktop)
    # =====================================================================
    ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
    ctx.route("https://power-grid-ngpl-amjh.vercel.app/**", helper_handler)
    ctx.route("https://api.eia.gov/**", eia_handler)
    page = ctx.new_page()
    console_errors = []
    page.on("console", lambda m: console_errors.append(m.text) if (m.type == "error" and "404 (File not found)" not in m.text) else None)
    page.on("response", lambda r: console_errors.append(f"HTTP {r.status}: {r.url}") if (r.status >= 400 and "estimated_flows.json" not in r.url and "/api/live" not in r.url) else None)
    page.on("pageerror", lambda e: console_errors.append(str(e)))

    page.goto(FALLBACK_PAGE, wait_until="networkidle")
    wait_app(page)
    ms = modal_state(page)
    check("?eiaFallback=1: no blocking key modal", not ms["open"], str({k: ms[k] for k in ('open', 'blocking')}))
    fl = fallback_label_state(page)
    check("No key (?eiaFallback=1): shows 'EIA: bulk fallback, ~24 h behind'", label_ok(fl), str(fl))
    shot(page, "desktop-fallback-label-dark")

    ver = page.evaluate("window.__APP__.version")
    check("Version is 1.4.1", ver == "1.4.1", f"version={ver}")
    merge_ok = page.evaluate("typeof window.installPowerGridEiaMerge === 'function' && window.__APP__.data.eia.frames.length >= 24")
    check("eia-live-merge wired & static fallback works without key", merge_ok)

    cor_info = page.evaluate("""() => {
      const f = window.__APP__.data.eia.frames[window.__APP__.data.eia.default_frame_index || 0];
      const cw = window.__APP__.cache.corridorWires || {};
      const pairs = new Set();
      let matched = 0, total = 0;
      const missing = [];
      for (const c of (f.corridors || [])) {
        const k = c.from < c.to ? c.from + '|' + c.to : c.to + '|' + c.from;
        if (pairs.has(k)) continue;
        pairs.add(k);
        total++;
        if (cw[k] && cw[k].length > 0) matched++;
        else missing.push(k);
      }
      return { total, matched, missing, wireCount: window.__APP__.cache.corridorWireCount };
    }""")
    check("Fix 1: domestic corridors follow 230 kV+ transmission line geometry",
          cor_info["total"] > 0 and cor_info["matched"] == cor_info["total"],
          f"{cor_info['matched']}/{cor_info['total']} matched, {cor_info['wireCount']} wires, missing={cor_info['missing']}")

    dens = page.evaluate("""() => {
      const stMap = {};
      for (const st of window.__APP__.cache.usStates) {
        if (['Washington','Idaho','Montana','North Dakota'].includes(st.name)) {
          stMap[st.name] = st.rings.reduce((s, r) => s + r.length / 2, 0);
        }
      }
      const cbPts = window.__APP__.cache.countryBorders.reduce((s, a) => s + a.length / 2, 0);
      return { stMap, cbPts };
    }""")
    check("Fix 5: WA/ID/MT/ND polygons & country border densified along curved 49N",
          dens["stMap"].get("Montana", 0) >= 60 and dens["cbPts"] >= 100,
          f"MT_pts={dens['stMap'].get('Montana')}, country_pts={dens['cbPts']}")

    nf_leg = page.evaluate("""() => {
      const blocks = document.querySelectorAll('#legend-body .leg-nf-bar > div').length;
      const txt = document.getElementById('legend-body').textContent;
      return { blocks, hasImp: txt.includes('IMPORTING'), hasBal: txt.includes('BALANCED'), hasExp: txt.includes('EXPORTING'), hasNote: txt.includes('Share of demand, %. Balanced: within 5%.') };
    }""")
    check("Spec v1.2 Sec 4: 7-step Net Flow legend bar & note",
          nf_leg["blocks"] == 7 and nf_leg["hasImp"] and nf_leg["hasBal"] and nf_leg["hasExp"] and nf_leg["hasNote"],
          str(nf_leg))
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-netflow-dark.png"))

    page.click("#btn-power")
    page.wait_for_timeout(150)
    page.click("#chk-plants")
    page.wait_for_timeout(150)
    before_fuels = page.evaluate("Array.from(window.__APP__.state.selectedFuels)")
    page.click('#fuel-chips .fuel-chip[data-fuel="Coal"]')
    page.wait_for_timeout(150)
    pop_open_after = page.evaluate("document.getElementById('pop-power').classList.contains('open')")
    after_fuels = page.evaluate("Array.from(window.__APP__.state.selectedFuels)")
    check("Fix 2: Fuel chip toggles only Coal and keeps Power Grid popover open",
          pop_open_after and ("Coal" in before_fuels) and ("Coal" not in after_fuels) and len(after_fuels) == len(before_fuels) - 1,
          f"popOpen={pop_open_after}, before={len(before_fuels)}, after={len(after_fuels)}")

    est_info = page.evaluate("""() => {
      const chk = document.getElementById('chk-estimated');
      const popTxt = document.getElementById('pop-power').textContent;
      return { disabled: chk.disabled, checked: chk.checked, hasNote: popTxt.includes('No estimated data yet') };
    }""")
    check("Fix 3: Estimated state flows off & disabled with honest 'No estimated data yet'",
          est_info["disabled"] and (not est_info["checked"]) and est_info["hasNote"],
          str(est_info))

    page.click("#chk-tx")
    page.wait_for_timeout(150)
    page.click("#chk-plants")
    page.click("#btn-power")
    page.wait_for_timeout(200)
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-flows-on-lines.png"))
    page.click("#btn-power"); page.click("#chk-tx"); page.click("#btn-power")

    page.click("#inset-card-ak")
    page.wait_for_timeout(250)
    ak_foot = page.evaluate("document.getElementById('inset-modal-foot').textContent")
    check("Fix 4a: Alaska expanded modal shows honest EIA-930 isolated-grid note",
          "no EIA-930 live flow feed" in ak_foot and "EIA-860" in ak_foot, ak_foot)
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-ak-open.png"))

    page.click("#btn-inset-close")
    page.wait_for_timeout(250)
    insets_vis = page.evaluate("""() => {
      const st = document.getElementById('inset-stack');
      const ak = document.getElementById('inset-card-ak').getBoundingClientRect();
      const hi = document.getElementById('inset-card-hi').getBoundingClientRect();
      return { zoomHidden: st.classList.contains('zoom-hidden'), uiHidden: st.classList.contains('ui-hidden'), akW: ak.width, hiW: hi.width };
    }""")
    check("Fix 4b: Closing Alaska keeps both AK & HI insets visible",
          (not insets_vis["zoomHidden"]) and (not insets_vis["uiHidden"]) and insets_vis["akW"] > 100 and insets_vis["hiW"] > 100,
          str(insets_vis))
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-ak-closed.png"))

    page.click("#btn-zoom-in"); page.click("#btn-zoom-in"); page.click("#btn-zoom-in")
    page.wait_for_timeout(200)
    zoom_btn = page.evaluate("({ hidden: document.getElementById('inset-stack').classList.contains('zoom-hidden'), restoreVisible: !document.getElementById('btn-show-insets').hidden })")
    page.click("#btn-show-insets")
    page.wait_for_timeout(200)
    restored = page.evaluate("!document.getElementById('inset-stack').classList.contains('zoom-hidden')")
    check("Fix 4c: Insets hide on zoom & AK/HI button restores them",
          zoom_btn["hidden"] and zoom_btn["restoreVisible"] and restored, f"{zoom_btn}, restored={restored}")

    page.click('.seg-btn[data-fill="price"]')
    page.wait_for_timeout(300)
    pr_mwh = page.evaluate("""() => {
      const leg = document.getElementById('legend-body').textContent;
      const seg = document.getElementById('leg-price-unit');
      const rect = seg ? seg.getBoundingClientRect() : null;
      return { hasHead: leg.includes('WHOLESALE PRICE'), hasUnitCtl: !!seg, h: rect ? Math.round(rect.height) : 0, hasFoot: leg.includes('Real-time hub/system prices, US dollars.'), hasNeg: leg.includes('NEGATIVE: below 0 $/MWh'), fmt: window.__APP__.fmtPrice(1234.56) };
    }""")
    check("Spec v1.2 Sec 1: PRICE $/MWh inline legend control (28px) & formatting",
          pr_mwh["hasHead"] and pr_mwh["hasUnitCtl"] and 26 <= pr_mwh["h"] <= 30 and pr_mwh["hasFoot"] and pr_mwh["hasNeg"] and pr_mwh["fmt"] == "$1,234.56",
          str(pr_mwh))
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-price-mwh-dark.png"))

    page.click('#leg-price-unit .unit-btn[data-unit="kwh"]')
    page.wait_for_timeout(250)
    pr_kwh = page.evaluate("""() => {
      const leg = document.getElementById('legend-body').textContent;
      return { unit: window.__APP__.state.priceUnit, has25: leg.includes('2.5') && leg.includes('20.0+'), hasNeg: leg.includes('NEGATIVE: below 0 ¢/kWh'), fmt: window.__APP__.fmtPrice(42.15), negZero: window.__APP__.fmtPrice(-0.0001), stored: sessionStorage.getItem('pg_ngpl_v131_price_unit') };
    }""")
    check("Fix 11 & Spec v1.2 Sec 1: PRICE ¢/kWh toggle (3 decimals, neg zero, sessionStorage)",
          pr_kwh["unit"] == "kwh" and pr_kwh["has25"] and pr_kwh["hasNeg"] and pr_kwh["fmt"] == "4.215¢" and pr_kwh["negZero"] == "0.000¢" and pr_kwh["stored"] == "kwh",
          str(pr_kwh))
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-price-kwh-dark.png"))

    page.reload(wait_until="networkidle")
    wait_app(page)
    reloaded_unit = page.evaluate("window.__APP__.state.priceUnit")
    check("Spec v1.2 Sec 1: ¢/kWh persists across reload in same tab session", reloaded_unit == "kwh", f"unit={reloaded_unit}")
    page.evaluate("window.__APP__.setPriceUnit('mwh')")

    page.click('.seg-btn[data-fill="carbon"]')
    page.wait_for_timeout(300)
    carb_ok = page.evaluate("""() => {
      const txt = document.getElementById('legend-body').textContent;
      return txt.includes('LOW CARBON') && txt.includes('HIGH CARBON');
    }""")
    check("Spec v1.2 Sec 2: CARBON legend has LOW CARBON / HIGH CARBON endpoints", carb_ok)
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-carbon-dark.png"))

    page.click('.seg-btn[data-fill="strain"]')
    page.wait_for_timeout(300)
    strain_ok = page.evaluate("""() => {
      const body = document.getElementById('legend-body');
      return body.textContent.includes('ELEVATED') && body.textContent.includes('HIGH') && !!body.querySelector('.leg-swatch-strain-high');
    }""")
    check("Spec v1.2 Sec 3: STRAIN legend has ELEVATED and HIGH dotted swatches", strain_ok)
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-strain-dark.png"))

    page.click('.seg-btn[data-fill="net_flow"]')
    page.click("#btn-theme")
    page.wait_for_timeout(300)
    light_bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    check("Spec v1.2 Sec 5: Light theme page background is #DCE5EE", light_bg == "rgb(220, 229, 238)", f"bg={light_bg}")
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-light.png"))
    fl = fallback_label_state(page)
    check("No key, light theme: fallback label shown", label_ok(fl), str(fl))
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-fallback-label-light.png"))

    page.click('.seg-btn[data-fill="price"]')
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(SHOTS, "v141-desktop-price-light.png"))

    FB_FRAMES_RUN = page.evaluate("window.__APP__.data.eia.frames")
    check("Desktop fallback regression: zero console/page errors", len(console_errors) == 0, str(console_errors[:3]))
    ctx.close()

    # =====================================================================
    # C. Carbon / Net Flow / Strain match for an overlapping hour
    # =====================================================================
    fb_by_ts = {f["ts_utc"]: f for f in FB_FRAMES}
    api_by_ts = {f["ts_utc"]: f for f in API_FRAMES}
    overlap = sorted(set(fb_by_ts) & set(api_by_ts))
    # prefer the fallback default frame hour if it overlaps
    pref = FB_FRAMES[FB.get("default_frame_index", 47)]["ts_utc"]
    target = pref if pref in overlap else (overlap[len(overlap) // 2] if overlap else None)
    check("Mocked API and fallback share overlapping hours", len(overlap) > 0, f"overlap={len(overlap)} target={target}")
    if target:
        a, b = api_by_ts[target], fb_by_ts[target]
        diffs = {"carbon": [], "net_flow": [], "strain": []}
        for rid in b["regions"]:
            ra, rb = a["regions"].get(rid, {}), b["regions"][rid]
            if ra.get("carbon_g_kwh") != rb.get("carbon_g_kwh"):
                diffs["carbon"].append((rid, ra.get("carbon_g_kwh"), rb.get("carbon_g_kwh")))
            if ra.get("net_interchange_mw") != rb.get("net_interchange_mw") or ra.get("flow_state") != rb.get("flow_state"):
                diffs["net_flow"].append((rid, ra.get("net_interchange_mw"), rb.get("net_interchange_mw")))
            if ra.get("strain") != rb.get("strain"):
                diffs["strain"].append((rid, ra.get("strain"), rb.get("strain")))
        check(f"Carbon matches API vs fallback at {target} (13 regions)", not diffs["carbon"], str(diffs["carbon"][:5]))
        check(f"Net Flow matches API vs fallback at {target} (13 regions)", not diffs["net_flow"], str(diffs["net_flow"][:5]))
        check(f"Strain matches API vs fallback at {target} (13 regions)", not diffs["strain"] and a.get("strained_regions") == b.get("strained_regions"),
              f"{diffs['strain'][:5]} strained a={a.get('strained_regions')} b={b.get('strained_regions')}")
        # all overlapping hours, for information
        mism = 0
        mc = mn = ms_ = 0
        mc_big = 0
        mc_max = 0
        for ts in overlap:
            for rid in fb_by_ts[ts]["regions"]:
                ra, rb = api_by_ts[ts]["regions"].get(rid, {}), fb_by_ts[ts]["regions"][rid]
                ca, cb = ra.get("carbon_g_kwh"), rb.get("carbon_g_kwh")
                if ca != cb:
                    mc += 1
                    if ca is None or cb is None or abs(ca - cb) > 0.3 + 1e-9:
                        mc_big += 1
                    mc_max = max(mc_max, abs((ca or 0) - (cb or 0)))
                mn += ra.get("net_interchange_mw") != rb.get("net_interchange_mw")
                ms_ += ra.get("strain") != rb.get("strain") or ra.get("peak72_mw") != rb.get("peak72_mw")
        check(f"Carbon matches across all {len(overlap)} overlapping hours within 0.3 g/kWh (mock fuel MW rebuilt from 1-decimal %)",
              mc_big == 0, f"region-hours differing={mc}, beyond 0.3={mc_big}, max diff={round(mc_max, 2)} g/kWh")
        check(f"Net Flow matches across all {len(overlap)} overlapping hours", mn == 0, f"mismatching region-hours={mn}")
        check(f"Strain (and 72 h peak) matches across all {len(overlap)} overlapping hours", ms_ == 0, f"mismatching region-hours={ms_}")

    # =====================================================================
    # D. BAD KEY
    # =====================================================================
    ctx, page, errs = new_page(browser, 1440, 900)
    bad_console = []
    page.on("console", lambda m: bad_console.append(m.text))
    page.goto(PAGE, wait_until="domcontentloaded")
    wait_app(page)
    wait_modal(page)
    submit_key(page, BAD_KEY)
    page.wait_for_function("window.__APP__.state.eiaKeyStatus === 'bad_key'", timeout=20000)
    page.wait_for_timeout(800)
    bk = page.evaluate("""() => ({
      status: window.__APP__.state.eiaKeyStatus,
      btn: document.getElementById('btn-eia-key').dataset.keyState,
      errVisible: !document.getElementById('eia-key-error').hidden,
      errText: document.getElementById('eia-key-error').textContent,
      saved: localStorage.getItem('pgngpl.eiaKey'),
      mode: window.__APP__.state.eiaSourceMode })""")
    check("Bad key INVALID-TEST-KEY: bad-key state shown with error message",
          bk["status"] == "bad_key" and bk["btn"] == "bad_key" and bk["errVisible"] and "didn't accept" in bk["errText"], str(bk))
    check("Bad key: key not saved on device", not bk["saved"], f"saved={'yes' if bk['saved'] else 'no'}")
    fl = fallback_label_state(page)
    check("Bad key: fallback label 'EIA: bulk fallback, ~24 h behind' shown", label_ok(fl), str(fl))
    shot(page, "desktop-bad-key-dark")
    leak, in_console = key_leak(page, BAD_KEY, bad_console)
    check("Bad key string absent from console and error text", (not in_console) and BAD_KEY not in bk["errText"], f"in_console={in_console}")
    app_errs = [e for e in errs if "403 (Forbidden)" not in e]
    check("Bad key run: zero app console errors (browser's own '403 Forbidden' resource log from the mocked rejection listed separately)",
          len(app_errs) == 0, f"app={app_errs[:4]} browser403={len(errs) - len(app_errs)}")
    ctx.close()

    # Saved bad key on reload (e.g. key revoked later): seed storage with bad key, reload
    ctx, page, errs = new_page(browser, 1440, 900)
    page.goto(FALLBACK_PAGE, wait_until="domcontentloaded")
    wait_app(page)
    page.evaluate(f"localStorage.setItem('pgngpl.eiaKey', '{BAD_KEY}')")
    page.goto(PAGE, wait_until="domcontentloaded")
    wait_app(page)
    page.wait_for_timeout(1500)
    bk2 = page.evaluate("({status: window.__APP__.state.eiaKeyStatus, btn: document.getElementById('btn-eia-key').dataset.keyState, mode: window.__APP__.state.eiaSourceMode})")
    fl = fallback_label_state(page)
    check("Saved bad key on reload: bad-key state + fallback label", bk2["status"] == "bad_key" and label_ok(fl), f"{bk2} {fl}")
    app_errs = [e for e in errs if "403 (Forbidden)" not in e]
    check("Saved bad key reload: zero app console errors (browser's own '403 Forbidden' resource logs listed separately)",
          len(app_errs) == 0, f"app={app_errs[:4]} browser403={len(errs) - len(app_errs)}")
    ctx.close()

    # =====================================================================
    # E. VIEWPORTS x THEMES: first-launch modal, keyed API, fallback
    # =====================================================================
    for vp_name, w, h in [("desktop-1440", 1440, 900), ("tablet-1024", 1024, 768), ("ipad-768", 768, 1024), ("iphone-390", 390, 844)]:
        mobile = w <= 600
        for theme in ("dark", "light"):
            light = theme == "light"
            # first launch modal
            ctx, page, errs = new_page(browser, w, h, mobile=mobile)
            page.goto(PAGE, wait_until="domcontentloaded")
            wait_app(page)
            wait_modal(page)
            set_theme(page, light)
            ms = modal_state(page)
            inside = ms["rect"]["x"] >= -1 and ms["rect"]["y"] >= -1 and ms["rect"]["x"] + ms["rect"]["w"] <= ms["vw"] + 1 and ms["rect"]["bottom"] <= ms["vh"] + 1
            check(f"{vp_name} {theme}: first-launch blocking modal, no skip, fits viewport",
                  ms["open"] and ms["blocking"] and (not ms["cancelVisible"]) and (not ms["hasNotNow"]) and inside, str(ms))
            if not (vp_name == "desktop-1440"):
                shot(page, f"{vp_name}-first-launch-{theme}")
            if vp_name == "iphone-390" and theme == "dark":
                scr_top = page.evaluate("document.getElementById('scrubber').getBoundingClientRect().top")
                gap = round(scr_top - ms["rect"]["bottom"])
                bottom = abs(ms["rect"]["x"] - 12) <= 1 and abs(ms["rect"]["w"] - (ms["vw"] - 24)) <= 2 and 8 <= gap <= 24 and ms["rect"]["bottom"] > ms["vh"] / 2
                check("iPhone: first-launch key panel is a bottom sheet (12 px side insets, ~16 px above replay bar)", bottom,
                      str(ms["rect"]) + f" vh={ms['vh']} vw={ms['vw']} gapAboveReplay={gap}")
                shot(page, "iphone-bottom-sheet-first-launch")
            # enter dummy key
            submit_key(page, VALID_KEY)
            try:
                page.wait_for_function("window.__APP__.state.eiaSourceMode === 'browser_api'", timeout=30000)
            except Exception:
                pass
            page.wait_for_timeout(700)
            st = page.evaluate("({mode: window.__APP__.state.eiaSourceMode, n: window.__APP__.data.eia.frames.length, ks: document.getElementById('btn-eia-key').dataset.keyState, open: document.getElementById('pop-eia-key').classList.contains('open')})")
            check(f"{vp_name} {theme}: keyed mock API loads 72 frames, modal closed, key saved",
                  st["mode"] == "browser_api" and st["n"] == 72 and st["ks"] == "saved" and not st["open"], str(st))
            shot(page, f"{vp_name}-keyed-api-{theme}")
            if vp_name == "iphone-390":
                page.click("#btn-eia-key")
                page.wait_for_timeout(350)
                shot(page, f"iphone-bottom-sheet-saved-{theme}")
                page.keyboard.press("Escape")
            check(f"{vp_name} {theme}: keyed run zero console errors", len(errs) == 0, str(errs[:4]))
            ctx.close()

            # fallback
            ctx, page, errs = new_page(browser, w, h, mobile=mobile)
            page.goto(FALLBACK_PAGE, wait_until="domcontentloaded")
            wait_app(page)
            set_theme(page, light)
            fl = fallback_label_state(page)
            mfm = page.evaluate("document.getElementById('mfm-fresh') ? document.getElementById('mfm-fresh').textContent.trim() : ''")
            ok = label_ok(fl) or (mobile and "bulk fallback, ~24 h behind" in mfm)
            check(f"{vp_name} {theme}: no key (?eiaFallback=1) shows fallback label", ok, f"{fl} mfm={mfm}")
            if vp_name == "iphone-390":
                anim = page.evaluate("window.__APP__.state.animOn")
                if theme == "dark":
                    check("Fix 9: Flow pulse animation ON by default on iPhone", anim is True, f"animOn={anim}")
                    geo_m = page.evaluate("""() => {
                      const tab = document.getElementById('btn-legend-reopen').getBoundingClientRect();
                      const scr = document.getElementById('scrubber').getBoundingClientRect();
                      return { gap: Math.round(scr.top - tab.bottom), tabH: Math.round(tab.height) };
                    }""")
                    check("Fix 10: iPhone legend tab >= 12px above replay bar", geo_m["gap"] >= 12 and geo_m["tabH"] >= 44, str(geo_m))
                    page.screenshot(path=os.path.join(SHOTS, "v141-iphone-legend-tab.png"))
                    page.click("#inset-card-ak")
                    page.wait_for_timeout(250)
                    page.click("#btn-inset-close")
                    page.wait_for_timeout(250)
                    m_insets = page.evaluate("!document.getElementById('inset-stack').classList.contains('zoom-hidden') && !document.getElementById('inset-stack').classList.contains('ui-hidden')")
                    check("Fix 4d: iPhone opening & closing Alaska keeps insets visible", m_insets)
                    page.click("#btn-map-fill-mobile")
                    page.wait_for_timeout(200)
                    page.click('#fill-sheet-list .fill-sheet-opt[data-fill="price"]')
                    page.wait_for_timeout(250)
                    page.click("#btn-map-fill-mobile")
                    page.wait_for_timeout(200)
                    sheet_unit_vis = page.evaluate("!document.getElementById('sheet-price-unit-wrap').hidden && document.getElementById('sheet-price-unit').getBoundingClientRect().height >= 44")
                    check("Spec v1.2 Sec 1: iPhone MAP FILL sheet shows synchronized >=44px unit control in PRICE mode", sheet_unit_vis)
                    page.click("#btn-fill-sheet-close")
                    page.wait_for_timeout(150)
                    page.click("#btn-legend-reopen")
                    page.wait_for_timeout(250)
                    leg_m_h = page.evaluate("Math.round(document.getElementById('leg-price-unit').getBoundingClientRect().height)")
                    page.click('#leg-price-unit .unit-btn[data-unit="kwh"]')
                    page.wait_for_timeout(250)
                    check("Spec v1.2 Sec 1: iPhone PRICE legend unit control >=44px tall", leg_m_h >= 44, f"height={leg_m_h}px")
                    page.screenshot(path=os.path.join(SHOTS, "v141-iphone-price-kwh.png"))
                    # key button opens bottom sheet (non-blocking) on iPhone
                    page.click("#btn-eia-key")
                    page.wait_for_timeout(350)
                    ms = modal_state(page)
                    shot(page, "iphone-bottom-sheet-entry")
                    check("iPhone: EIA KEY button opens entry panel", ms["open"], str(ms["rect"]))
            shot(page, f"{vp_name}-fallback-{theme}")
            check(f"{vp_name} {theme}: fallback run zero console errors", len(errs) == 0, str(errs[:4]))
            ctx.close()


    # =====================================================================
    # F. v1.4.0 LANE B (6 OPERATOR 5-MIN FEEDS) & LANE A (PJM EIA-930)
    # =====================================================================
    live_payload, live_bytes, live_fetch_s = load_real_live_payload()
    check("v1.4.0 live helper schema_version is 1.4.0", live_payload.get("schema_version") == "1.4.0",
          f"schema={live_payload.get('schema_version')} bytes={live_bytes} fetch_s={live_fetch_s} elapsed_s={live_payload.get('elapsed_s')}")

    print("\n=== LIVE PER-FEED TABLE (v1.4.0) ===", flush=True)
    for rid in LANE_B_IDS:
        m = (live_payload.get("markets") or {}).get(rid) or {}
        l_ok = m.get("load_status") == "ok" and (m.get("load_mw") or 0) > 0
        f_ok = m.get("fuel_status") == "ok" and bool(m.get("fuel_mix")) and bool(m.get("carbon"))
        age_l = m.get("load_age_min")
        age_f = m.get("fuel_age_min")
        print(f"  {rid:4s} | feed={m.get('feed_status')} | load={m.get('load_mw')} MW ({m.get('load_ts_ct_time')}, {age_l}m) | fuel_n={len(m.get('fuel_mix') or {})} ({m.get('fuel_ts_ct_time')}, {age_f}m) | carbon={(m.get('carbon') or {}).get('carbon_g_kwh')} g/kWh | reason={m.get('feed_reason')}", flush=True)
        check(f"Live feed {rid}: load & fuel mix ok and <= 30m old",
              m.get("feed_status") == "ok" and l_ok and f_ok and (age_l is not None and age_l <= 30) and (age_f is not None and age_f <= 30),
              f"feed={m.get('feed_status')} load={m.get('load_mw')}({age_l}m) fuel={len(m.get('fuel_mix') or {})}({age_f}m)")

    pjm_m = (live_payload.get("markets") or {}).get("PJM") or {}
    check("Live feed PJM: Lane A eia_only (no PJM key used)", pjm_m.get("feed_status") == "eia_only", f"pjm={pjm_m.get('feed_status')}")

    def mount_live_route(page_obj, payload_obj):
        body = json.dumps(payload_obj)
        page_obj.route("**/api/live*", lambda route: route.fulfill(status=200, headers=CORS, body=body))

    # F1. Live Strain & Carbon rendering + PJM delay label + Replay isolation + Dark/Light screenshots
    for theme in ("dark", "light"):
        ctx, page, errs = new_page(browser, 1440, 900)
        mount_live_route(page, live_payload)
        page.goto(FALLBACK_PAGE, wait_until="domcontentloaded")
        wait_app(page)
        set_theme(page, theme == "light")
        # Strain mode
        page.evaluate("window.__APP__.setFillMode('strain')")
        page.wait_for_timeout(350)
        strain_info = page.evaluate("""() => {
          const app = window.__APP__;
          const fr = app.data.eia.frames[app.state.frameIdx];
          const ops = {};
          for (const rid of app.LANE_B_ORDER) {
            const d = app.getRegionDemandAndStrain(rid, fr);
            ops[rid] = { isOp: d && d.isOperator, stale: d && d.isStale, mw: d && d.demand_mw, lbl: d && d.sourceLabel };
          }
          const pjm = app.getRegionDemandAndStrain('PJM', fr);
          const legTxt = document.getElementById('leg-feed-health') ? document.getElementById('leg-feed-health').innerText : '';
          return { ops, pjmLbl: pjm && pjm.sourceLabel, pjmDelay: pjm && pjm.pjmDelayLabel, legTxt };
        }""")
        all_ops_live_strain = all(v["isOp"] and not v["stale"] and (v["mw"] or 0) > 0 for v in strain_info["ops"].values())
        check(f"v1.4.0 STRAIN ({theme}): all 6 Lane B operators live 5-min", all_ops_live_strain, str({k: v["lbl"] for k, v in strain_info["ops"].items()}))
        check(f"v1.4.0 STRAIN ({theme}): PJM delay label shown in legend & region data",
              PJM_DELAY_NEEDLE in (strain_info["legTxt"] or "") and PJM_DELAY_NEEDLE in (strain_info["pjmDelay"] or ""),
              f"pjmLbl={strain_info['pjmLbl']}")
        shot(page, f"desktop-1440-strain-{theme}")

        # Carbon mode
        page.evaluate("window.__APP__.setFillMode('carbon')")
        page.wait_for_timeout(350)
        carb_info = page.evaluate("""() => {
          const app = window.__APP__;
          const fr = app.data.eia.frames[app.state.frameIdx];
          const ops = {};
          for (const rid of app.LANE_B_ORDER) {
            const c = app.getRegionCarbon(rid, fr);
            ops[rid] = { isOp: c && c.isOperator, stale: c && c.isStale, val: c && c.value, lbl: c && c.sourceLabel };
          }
          const pjm = app.getRegionCarbon('PJM', fr);
          const legTxt = document.getElementById('leg-feed-health') ? document.getElementById('leg-feed-health').innerText : '';
          return { ops, pjmLbl: pjm && pjm.sourceLabel, legTxt };
        }""")
        all_ops_live_carb = all(v["isOp"] and not v["stale"] and (v["val"] or 0) >= 0 for v in carb_info["ops"].values())
        check(f"v1.4.0 CARBON ({theme}): all 6 Lane B operators live 5-min", all_ops_live_carb, str({k: v["lbl"] for k, v in carb_info["ops"].items()}))
        check(f"v1.4.0 CARBON ({theme}): PJM delay label shown in legend",
              PJM_DELAY_NEEDLE in (carb_info["legTxt"] or ""), f"pjmLbl={carb_info['pjmLbl']}")
        shot(page, f"desktop-1440-carbon-{theme}")

        if theme == "dark":
            # Open PJM region drawer and confirm PJM delay label appears
            page.evaluate("window.__APP__.openDrawer({type:'region', regionId:'PJM'})")
            page.wait_for_timeout(250)
            pjm_drawer = page.evaluate("document.getElementById('drawer-content').innerText")
            check("v1.4.0 PJM region drawer shows EIA-930 delay label & measured age",
                  PJM_DELAY_NEEDLE in pjm_drawer and "measured" in pjm_drawer, pjm_drawer[-220:])
            page.evaluate("window.__APP__.closeDrawer()")

            # Replay isolation check: live 5-min values never mixed into replay hours
            page.evaluate("window.__APP__.state.isReplay = true; window.__APP__.state.frameIdx = 10; window.__APP__.updateLegend(); window.__APP__.render();")
            page.wait_for_timeout(200)
            rep_info = page.evaluate("""() => {
              const app = window.__APP__;
              const fr = app.data.eia.frames[app.state.frameIdx];
              return app.LANE_B_ORDER.map(rid => ({
                rid,
                sOp: app.getRegionDemandAndStrain(rid, fr).isOperator,
                cOp: app.getRegionCarbon(rid, fr).isOperator,
              }));
            }""")
            check("v1.4.0 Replay isolation: zero live 5-min values mixed into replay hours",
                  all((not r["sOp"]) and (not r["cOp"]) for r in rep_info), str(rep_info))

        check(f"v1.4.0 live Strain/Carbon ({theme}): zero console errors", len(errs) == 0, str(errs[:4]))
        ctx.close()

    # F2. Forced failure per feed (one at a time for all 6 Lane B operators)
    for failed_rid in LANE_B_IDS:
        broken = copy.deepcopy(live_payload)
        broken["markets"][failed_rid]["status"] = "error"
        broken["markets"][failed_rid]["feed_status"] = "error"
        broken["markets"][failed_rid]["load_status"] = "error"
        broken["markets"][failed_rid]["fuel_status"] = "error"
        broken["markets"][failed_rid]["load_mw"] = None
        broken["markets"][failed_rid]["load_ts_utc"] = None
        broken["markets"][failed_rid]["fuel_mix"] = None
        broken["markets"][failed_rid]["fuel_ts_utc"] = None
        broken["markets"][failed_rid]["carbon"] = None
        broken["markets"][failed_rid]["feed_reason"] = "Forced test failure"

        ctx, page, errs = new_page(browser, 1440, 900)
        mount_live_route(page, broken)
        page.goto(FALLBACK_PAGE, wait_until="domcontentloaded")
        wait_app(page)
        page.evaluate("window.__APP__.setFillMode('strain')")
        page.wait_for_timeout(250)
        res_s = page.evaluate("""(failedRid) => {
          const app = window.__APP__;
          const fr = app.data.eia.frames[app.state.frameIdx];
          const statuses = {};
          for (const rid of app.LANE_B_ORDER) {
            const d = app.getRegionDemandAndStrain(rid, fr);
            const c = app.getRegionCarbon(rid, fr);
            const chip = document.querySelector('#leg-feed-health [data-feed-rid="' + rid + '"]');
            statuses[rid] = {
              sStale: d && d.isStale, sTag: d && d.statusTag, sOp: d && d.isOperator,
              cStale: c && c.isStale, cTag: c && c.statusTag, cOp: c && c.isOperator,
              chipStatus: chip ? chip.dataset.feedStatus : null,
              chipText: chip ? chip.innerText : null,
            };
          }
          return statuses;
        }""", failed_rid)
        f_st = res_s[failed_rid]
        others_ok = all(
            (not res_s[r]["sStale"]) and res_s[r]["sOp"] and (not res_s[r]["cStale"]) and res_s[r]["cOp"] and res_s[r]["chipStatus"] == "ok"
            for r in LANE_B_IDS if r != failed_rid
        )
        failed_isolated = (
            f_st["sStale"] and ("STALE" in (f_st["sTag"] or "")) and
            f_st["cStale"] and ("STALE" in (f_st["cTag"] or "")) and
            f_st["chipStatus"] == "stale"
        )
        check(f"Forced failure {failed_rid}: only {failed_rid} falls back with STALE/EIA label; other 5 stay live",
              failed_isolated and others_ok and len(errs) == 0,
              f"failed={f_st} others_ok={others_ok} errs={len(errs)}")
        if failed_rid == "ERCO":
            shot(page, "forced-failure-ERCO-dark")
        ctx.close()


    # =====================================================================
    # G. v1.4.1 DESIGN REVISIONS (Troi spec v1.2)
    # =====================================================================
    print("\n=== v1.4.1 DESIGN CHECKS ===", flush=True)

    def hexrgb(h):
        h = h.lstrip("#")
        return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

    def lum(c):
        def f(v):
            v = v / 255
            return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])

    def contrast(a, b):
        la, lb = lum(a), lum(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)

    def blend(top, alpha, bottom):
        return tuple(top[i] * alpha + bottom[i] * (1 - alpha) for i in range(3))

    EXP_PRICE = {"dark": ["#145C36", "#4FA866", "#F5E642", "#ED7B20", "#E52318"],
                 "light": ["#1D6B40", "#72BE80", "#F8EA50", "#E96B35", "#A91024"]}
    EXP_CARBON = {"dark": ["#8E875D", "#7C6B46", "#6B5435", "#5D4226", "#55351F"],
                  "light": ["#9D956C", "#8A7852", "#7A6140", "#6E4F30", "#604027"]}

    PIX_JS = """([lon, lat]) => { const A = window.__APP__; const c = document.getElementById('map-canvas');
        const dpr = c.width / window.innerWidth; const g = c.getContext('2d');
        const xy = A.albers.project(lon, lat); const sc = 340 * Math.pow(2, A.state.zoom);
        const x = (xy[0] - A.state.centerX) * sc + window.innerWidth / 2;
        const y = (xy[1] - A.state.centerY) * sc + window.innerHeight / 2;
        const d = g.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data; return [d[0], d[1], d[2]]; }"""

    def legend_swatches(page):
        return page.evaluate("""() => Array.from(document.querySelectorAll('#legend-body .leg-seq-bar .leg-seq-swatch')).map(e => getComputedStyle(e).backgroundColor)""")

    def rgb_str(h):
        r, g, b = hexrgb(h)
        return f"rgb({r}, {g}, {b})"

    ctx, page, errs = new_page(browser, 1440, 900)
    page.goto(FALLBACK_PAGE, wait_until="domcontentloaded")
    wait_app(page)
    page.wait_for_timeout(1200)

    bands = page.evaluate("() => ({p: window.__APP__.PRICE_BANDS, c: window.__APP__.CARBON_BANDS})")
    for theme in ("dark", "light"):
        key = "darkHex" if theme == "dark" else "lightHex"
        got_p = [b[key].upper() for b in bands["p"]]
        got_c = [b[key].upper() for b in bands["c"]]
        check(f"v1.4.1 PRICE bands ({theme}) match spec v1.2", got_p == EXP_PRICE[theme], str(got_p))
        check(f"v1.4.1 CARBON bands ({theme}) match spec v1.2 olive ramp", got_c == EXP_CARBON[theme], str(got_c))

    for theme, light in (("dark", False), ("light", True)):
        set_theme(page, light)
        for mode, exp in (("price", EXP_PRICE[theme]), ("carbon", EXP_CARBON[theme])):
            page.evaluate(f"window.__APP__.setFillMode('{mode}')")
            page.wait_for_timeout(500)
            sw = legend_swatches(page)
            check(f"v1.4.1 {mode.upper()} legend swatches ({theme}) show new colors", sw == [rgb_str(h) for h in exp], str(sw))
            outline = page.evaluate("() => { const e = document.querySelector('#legend-body .leg-seq-bar .leg-seq-swatch'); return e ? getComputedStyle(e).boxShadow : ''; }")
            want = "139, 150, 163" if theme == "dark" else "100, 116, 139"
            check(f"v1.4.1 {mode.upper()} legend swatches ({theme}) have 1 px outline", want in outline and "inset" in outline, outline)
        ends = page.evaluate("() => { window.__APP__.setFillMode('price'); return null; }")
        page.wait_for_timeout(300)
        txt = page.evaluate("() => (document.querySelector('#legend-body .leg-price-ends') || {}).textContent || ''")
        check(f"v1.4.1 PRICE legend ({theme}) shows LOWER PRICE / HIGHER PRICE", "LOWER PRICE" in txt and "HIGHER PRICE" in txt, txt)
        shot(page, f"1440x900-price-{theme}")

        # canvas fill pixels: carbon per region vs band of displayed value
        page.evaluate("window.__APP__.setFillMode('carbon')")
        page.wait_for_timeout(500)
        res = page.evaluate("""() => { const A = window.__APP__; const fr = A.state; const out = [];
            for (const [rid, meta] of Object.entries(A.data.eia.regions_meta)) out.push([rid, meta.centroid]); return out; }""")
        shot(page, f"1440x900-carbon-{theme}")

        # Great Lakes pixel
        water = (8, 14, 23) if theme == "dark" else (182, 204, 224)
        lm = tuple(page.evaluate(PIX_JS, [-87.0, 43.5]))
        # the exact center pixel can sit on a flow line / label crossing the lake; accept the center or a pixel within 4 px
        near = page.evaluate("""([lon, lat]) => { const A = window.__APP__; const c = document.getElementById('map-canvas');
            const dpr = c.width / window.innerWidth; const g = c.getContext('2d');
            const xy = A.albers.project(lon, lat); const sc = 340 * Math.pow(2, A.state.zoom);
            const x = (xy[0] - A.state.centerX) * sc + window.innerWidth / 2;
            const y = (xy[1] - A.state.centerY) * sc + window.innerHeight / 2; const out = [];
            for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) { const d = g.getImageData(Math.round(x * dpr) + dx, Math.round(y * dpr) + dy, 1, 1).data; out.push([d[0], d[1], d[2]]); }
            return out; }""", [-87.0, 43.5])
        hits = [q for q in near if max(abs(q[i] - water[i]) for i in range(3)) <= 6]
        check(f"v1.4.1 Great Lakes ({theme}): Lake Michigan center is water color", len(hits) > 0, f"center pixel={lm} water={water} water pixels within 4 px={len(hits)}/{len(near)}")

        # freshness labels
        page.evaluate("window.__APP__.setFillMode('strain')")
        page.wait_for_timeout(500)
        labs = page.evaluate("() => window.__APP__.cache.labelBoxes")
        kinds = {l["rid"]: l["kind"] for l in labs}
        live_ops = [r for r in LANE_B_IDS if kinds.get(r) == "live"]
        eia_regs = [r for r in ("PJM", "SOCO", "TVA", "FLA", "CAR", "NW", "SW") if kinds.get(r) == "eia"]
        check(f"v1.4.1 freshness ({theme}) STRAIN: Lane B operators labeled LIVE 5-MIN when live", len(live_ops) >= 1, str(kinds))
        check(f"v1.4.1 freshness ({theme}) STRAIN: PJM and EIA regions labeled EIA-930", "PJM" in eia_regs and len(eia_regs) >= 5, str(kinds))
        # badge overlap: no badge box intersects another region's label box
        overlaps = []
        for a in labs:
            bb = a.get("badgeBox")
            if not bb:
                continue
            for b in labs:
                if b["rid"] == a["rid"]:
                    continue
                if bb["x"] < b["x"] + b["w"] and bb["x"] + bb["w"] > b["x"] and bb["y"] < b["y"] + b["h"] and bb["y"] + bb["h"] > b["y"]:
                    overlaps.append((a["rid"], b["rid"]))
        check(f"v1.4.1 desktop STRAIN ({theme}): no label overlapped by a strain badge", not overlaps, str(overlaps))
        badges = [l["rid"] for l in labs if l.get("badge")]
        check(f"v1.4.1 desktop STRAIN ({theme}): strain badges drawn", len(badges) >= 1, str(badges))
        shot(page, f"1440x900-strain-{theme}")

    # stale labels: force helper failure is hard; use fallback EIA stale flag by checking function output after marking fetch failed
    stale_kinds = page.evaluate("""() => { const A = window.__APP__; A.state.eiaFetchFailed = true; A.render();
        const out = {}; for (const rid of Object.keys(A.data.eia.regions_meta)) out[rid] = A.getRegionLabelFreshness(rid, A.data.eia.frames[A.state.frameIdx]).kind;
        A.state.eiaFetchFailed = false; A.render(); return out; }""")
    check("v1.4.1 freshness: failed EIA refresh marks EIA regions STALE", stale_kinds.get("PJM") == "stale" and stale_kinds.get("SOCO") == "stale", str(stale_kinds))

    replay_kinds = page.evaluate("""() => { const A = window.__APP__; A.state.isReplay = true; A.state.frameIdx = 10; A.render();
        const out = {}; for (const rid of Object.keys(A.data.eia.regions_meta)) out[rid] = A.getRegionLabelFreshness(rid, A.data.eia.frames[10]).kind;
        const boxes = (A.cache.labelBoxes || []).map(b => b.kind);
        A.state.isReplay = false; A.render(); return {out, boxes}; }""")
    check("v1.4.1 freshness: replay labels every region REPLAY", all(k == "replay" for k in replay_kinds["out"].values()) and all(k == "replay" for k in replay_kinds["boxes"]), str(replay_kinds))

    # light-mode controls and replay bar
    set_theme(page, True)
    page.mouse.move(700, 300)  # keep the pointer off controls so hover colors do not apply
    page.evaluate("window.__APP__.setFillMode('net_flow')")
    page.wait_for_timeout(800)
    css = page.evaluate("""() => { const g = (sel, props) => { const e = document.querySelector(sel); if (!e) return null; const cs = getComputedStyle(e); const o = {}; for (const p of props) o[p] = cs[p]; return o; };
        return { segActive: g('#map-fill-seg .seg-btn.active', ['backgroundColor', 'color']), segIdle: g('#map-fill-seg .seg-btn:not(.active)', ['backgroundColor', 'color']),
                 pillOn: g('#btn-power', ['backgroundColor', 'borderTopColor']), ngplOn: g('#btn-ngpl', ['backgroundColor', 'borderTopColor']),
                 scrub: g('#scrubber', ['backgroundColor', 'color']), play: g('#btn-play', ['backgroundColor', 'color']), latest: g('#btn-scrub-latest', ['backgroundColor', 'color']) }; }""")
    check("v1.4.1 light MAP FILL selected #123E72 / white", css["segActive"] == {"backgroundColor": "rgb(18, 62, 114)", "color": "rgb(255, 255, 255)"}, str(css["segActive"]))
    check("v1.4.1 light MAP FILL unselected white / #243447", css["segIdle"] == {"backgroundColor": "rgb(255, 255, 255)", "color": "rgb(36, 52, 71)"}, str(css["segIdle"]))
    check("v1.4.1 light Power Grid pill on #EAF2FC / border #24558A", css["pillOn"] == {"backgroundColor": "rgb(234, 242, 252)", "borderTopColor": "rgb(36, 85, 138)"}, str(css["pillOn"]))
    check("v1.4.1 light NGPL pill on #FFF8E6 / border #9A7225", css["ngplOn"] == {"backgroundColor": "rgb(255, 248, 230)", "borderTopColor": "rgb(154, 114, 37)"}, str(css["ngplOn"]))
    check("v1.4.1 light replay bar white with #0F172A text", css["scrub"] == {"backgroundColor": "rgb(255, 255, 255)", "color": "rgb(15, 23, 42)"}, str(css["scrub"]))
    check("v1.4.1 light replay play button #EAF2FC / #024E79", css["play"] == {"backgroundColor": "rgb(234, 242, 252)", "color": "rgb(2, 78, 121)"}, str(css["play"]))
    check("v1.4.1 light replay LATEST button white / #0F172A", css["latest"] == {"backgroundColor": "rgb(255, 255, 255)", "color": "rgb(15, 23, 42)"}, str(css["latest"]))
    shot(page, "1440x900-netflow-light")
    set_theme(page, False)

    # negative price hatch colors (source check)
    src = page.evaluate("() => fetch('app.js').then(r => r.text())")
    check("v1.4.1 negative-price hatch is neutral grey at 75%", "rgba(200, 204, 208, 0.75)" in src and "rgba(75, 85, 99, 0.75)" in src and "196, 181, 253" not in src, "")

    # inset hide / restore / persistence
    page.evaluate("() => localStorage.removeItem('pg_ngpl_v141_inset_hidden')")
    page.reload(wait_until="domcontentloaded"); wait_app(page); page.wait_for_timeout(800)
    page.click("#inset-hide-ak")
    page.wait_for_timeout(400)
    st1 = page.evaluate("() => ({akHidden: document.getElementById('inset-card-ak').classList.contains('manual-hidden'), akTab: !document.getElementById('inset-restore-ak').hidden, hiShown: !document.getElementById('inset-card-hi').classList.contains('manual-hidden'), expanded: !!window.__APP__.state.expandedInset})")
    check("v1.4.1 inset hide: clicking hide on Alaska hides it and shows AK tab, Hawaii stays, no expand", st1["akHidden"] and st1["akTab"] and st1["hiShown"] and not st1["expanded"], str(st1))
    shot(page, "1440x900-inset-hidden-dark")
    page.reload(wait_until="domcontentloaded"); wait_app(page); page.wait_for_timeout(800)
    st2 = page.evaluate("() => ({akHidden: document.getElementById('inset-card-ak').classList.contains('manual-hidden'), akTab: !document.getElementById('inset-restore-ak').hidden})")
    check("v1.4.1 inset hide persists across reload", st2["akHidden"] and st2["akTab"], str(st2))
    page.click("#inset-restore-ak")
    page.wait_for_timeout(400)
    st3 = page.evaluate("() => ({akHidden: document.getElementById('inset-card-ak').classList.contains('manual-hidden'), akTab: !document.getElementById('inset-restore-ak').hidden, ls: localStorage.getItem('pg_ngpl_v141_inset_hidden')})")
    check("v1.4.1 inset restore: AK tab brings Alaska back and clears saved hide", (not st3["akHidden"]) and (not st3["akTab"]) and '"ak":false' in (st3["ls"] or ""), str(st3))
    # Power Grid panel rows
    page.click("#btn-power")
    page.wait_for_timeout(300)
    page.click("#btn-toggle-inset-hi")
    page.wait_for_timeout(300)
    st4 = page.evaluate("() => ({hiHidden: document.getElementById('inset-card-hi').classList.contains('manual-hidden'), hiTab: !document.getElementById('inset-restore-hi').hidden, row: document.getElementById('inset-toggle-hi-state').textContent})")
    check("v1.4.1 Power Grid panel Hawaii row hides the Hawaii inset", st4["hiHidden"] and st4["hiTab"] and st4["row"] == "HIDDEN", str(st4))
    page.click("#btn-toggle-inset-hi")
    page.wait_for_timeout(300)
    page.keyboard.press("Escape")
    st5 = page.evaluate("() => document.getElementById('inset-card-hi').classList.contains('manual-hidden')")
    check("v1.4.1 Power Grid panel Hawaii row shows it again", not st5, str(st5))
    # swipe left hides (mouse drag)
    box = page.locator("#inset-card-hi").bounding_box()
    page.mouse.move(box["x"] + box["width"] * 0.8, box["y"] + box["height"] * 0.5)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * 0.2, box["y"] + box["height"] * 0.5, steps=8)
    page.mouse.up()
    page.wait_for_timeout(400)
    st6 = page.evaluate("() => ({hiHidden: document.getElementById('inset-card-hi').classList.contains('manual-hidden'), expanded: !!window.__APP__.state.expandedInset})")
    check("v1.4.1 swipe left past 35% hides Hawaii without expanding", st6["hiHidden"] and not st6["expanded"], str(st6))
    page.evaluate("() => localStorage.removeItem('pg_ngpl_v141_inset_hidden')")
    check("v1.4.1 desktop design checks: zero console errors", len([e for e in errs if "CORS" not in e]) == 0, str(errs[:4]))
    ctx.close()

    # zoomed Great Lakes shot + other lakes
    ctx, page, errs = new_page(browser, 1440, 900)
    page.goto(FALLBACK_PAGE, wait_until="domcontentloaded"); wait_app(page); page.wait_for_timeout(1000)
    page.evaluate("""() => { const A = window.__APP__; const xy = A.albers.project(-85.5, 44.8); A.state.centerX = xy[0]; A.state.centerY = xy[1]; A.state.zoom = A.state.fitZoom + 1.6; A.render(); }""")
    page.wait_for_timeout(500)
    shot(page, "1440x900-greatlakes-zoom-dark")
    set_theme(page, True); page.wait_for_timeout(300)
    shot(page, "1440x900-greatlakes-zoom-light")
    ctx.close()

    # other viewports, both themes, Price / Carbon / Strain
    for (w, h) in ((1024, 768), (768, 1024), (390, 844)):
        for theme, light in (("dark", False), ("light", True)):
            ctx, page, errs = new_page(browser, w, h, mobile=(w <= 900))
            page.goto(FALLBACK_PAGE, wait_until="domcontentloaded"); wait_app(page); page.wait_for_timeout(1200)
            set_theme(page, light)
            for mode in ("price", "carbon", "strain"):
                page.evaluate(f"window.__APP__.setFillMode('{mode}')")
                page.wait_for_timeout(500)
                shot(page, f"{w}x{h}-{mode}-{theme}")
            if w <= 900 and h > w or w <= 600:
                rr = page.evaluate("""() => { const g = id => { const r = document.getElementById(id).getBoundingClientRect(); return {l: r.left, t: r.top, r: r.right, b: r.bottom}; };
                    return { ak: g('inset-card-ak'), hi: g('inset-card-hi'), ctrls: g('map-controls'), labels: (window.__APP__.cache.labelBoxes || []).filter(l => ['CISO', 'NW', 'SW'].includes(l.rid)) }; }""")
                row_ok = abs(rr["ak"]["b"] - rr["hi"]["b"]) < 3 and rr["hi"]["l"] >= rr["ak"]["r"] and rr["ak"]["b"] <= rr["ctrls"]["t"] - 8
                hit = []
                for ins in ("ak", "hi"):
                    a = rr[ins]
                    for l in rr["labels"]:
                        if a["l"] < l["x"] + l["w"] and a["r"] > l["x"] and a["t"] < l["y"] + l["h"] and a["b"] > l["y"]:
                            hit.append((ins, l["rid"]))
                check(f"v1.4.1 {w}x{h} ({theme}): AK/HI insets in one bottom-left row above zoom controls", row_ok, str({k: rr[k] for k in ('ak', 'hi', 'ctrls')}))
                check(f"v1.4.1 {w}x{h} ({theme}): insets do not overlap West Coast labels", not hit, str(hit))
            real_errs = [e for e in errs if "CORS" not in e and "ERR_FAILED" not in e]
            check(f"v1.4.1 {w}x{h} ({theme}): zero console errors", len(real_errs) == 0, str(real_errs[:4]))
            ctx.close()

    # label groups must not overlap each other (spec: never allow another overlay to cover part of a label)
    for (w, h) in ((1440, 900), (1024, 768), (768, 1024), (390, 844)):
        for theme, light in (("dark", False), ("light", True)):
            ctx, page, errs = new_page(browser, w, h, mobile=(w <= 900))
            page.goto(FALLBACK_PAGE, wait_until="domcontentloaded"); wait_app(page); page.wait_for_timeout(1200)
            set_theme(page, light)
            for mode in ("net_flow", "price", "carbon", "strain"):
                page.evaluate(f"window.__APP__.setFillMode('{mode}')")
                page.wait_for_timeout(500)
                labs = page.evaluate("() => window.__APP__.cache.labelBoxes || []")
                pairs = []
                for i, a in enumerate(labs):
                    for b in labs[i + 1:]:
                        if a["x"] < b["x"] + b["w"] and a["x"] + a["w"] > b["x"] and a["y"] < b["y"] + b["h"] and a["y"] + a["h"] > b["y"]:
                            pairs.append((a["rid"], b["rid"]))
                check(f"v1.4.1 {w}x{h} {mode} ({theme}): no region label group overlaps another", not pairs, str(pairs))
            ctx.close()

    # cyan flow contrast over carbon fills, line over its underlay
    for theme in ("dark", "light"):
        line = hexrgb("#00D4FF") if theme == "dark" else hexrgb("#024E79")
        under = hexrgb("#08090A") if theme == "dark" else hexrgb("#FFFFFF")
        alpha = 0.85 if theme == "dark" else 0.95
        ratios = []
        for hx in EXP_CARBON[theme]:
            u = blend(under, alpha, hexrgb(hx))
            ratios.append(round(contrast(line, u), 2))
        check(f"v1.4.1 cyan flow over underlay vs CARBON fills ({theme}) all >= 8:1", min(ratios) >= 8.0, "ratios " + ", ".join(f"{h} {r}:1" for h, r in zip(EXP_CARBON[theme], ratios)))
        pratios = [round(contrast(line, blend(under, alpha, hexrgb(hx))), 2) for hx in EXP_PRICE[theme]]
        check(f"v1.4.1 cyan flow over underlay vs PRICE fills ({theme}) all >= 8:1", min(pratios) >= 8.0, "ratios " + ", ".join(f"{h} {r}:1" for h, r in zip(EXP_PRICE[theme], pratios)))

    browser.close()

server.shutdown()
passed = sum(1 for _, ok, _ in results if ok)
total = len(results)
print(f"\n=== VERIFY v1.4.1 SUMMARY: {passed}/{total} PASSED ===")
for n, ok, d in results:
    if not ok:
        print("  FAILED:", n, "—", d)
sys.exit(0 if passed == total else 1)

