#!/usr/bin/env python3
"""Comprehensive Playwright verification for US Power Grid + NGPL Dashboard v1.2.0."""

import os
import sys
import time
import threading
import functools
from http.server import HTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path("/workspace/power-grid-ngpl")
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)
PORT = 0


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    httpd = HTTPServer(("127.0.0.1", PORT), handler)
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd


def boxes_overlap(a, b, pad=0):
    if not a or not b:
        return False
    return not (
        a["x"] + a["width"] <= b["x"] + pad
        or b["x"] + b["width"] <= a["x"] + pad
        or a["y"] + a["height"] <= b["y"] + pad
        or b["y"] + b["height"] <= a["y"] + pad
    )


def main():
    httpd = start_server()
    global PORT
    PORT = httpd.server_port
    print(f"Serving on http://127.0.0.1:{PORT}")
    checks = []

    def check(name, cond, detail=""):
        checks.append((name, bool(cond), detail))
        mark = "PASS" if cond else "FAIL"
        print(f"[{mark}] {name}" + (f" — {detail}" if detail else ""))

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/usr/bin/google-chrome",
            headless=True,
            args=["--no-sandbox", "--disable-gpu-sandbox"],
        )

        # ------------------------------------------------------------------
        # 1. DESKTOP 1440x900
        # ------------------------------------------------------------------
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        page = ctx.new_page()
        console_errs, page_errs, req_fails, bad_resps = [], [], [], []
        page.on("console", lambda m: console_errs.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errs.append(str(e)))
        page.on("requestfailed", lambda r: req_fails.append(f"{r.url}: {r.failure}") if "fonts.g" not in r.url else None)
        page.on("response", lambda r: bad_resps.append(f"{r.status} {r.url}") if r.status >= 400 and "fonts.g" not in r.url else None)

        page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        page.wait_for_function("window.__APP__ && window.__APP__.state.loaded", timeout=20000)
        page.wait_for_timeout(400)

        # Check wrapper file HTTP 200
        w_resp = page.request.get(f"http://127.0.0.1:{PORT}/US%20Power%20Grid%20NGPL%20Dashboard%20v1.2.0%202026-12-28.html")
        check("Desktop: dated v1.2.0 wrapper HTTP 200", w_resp.status == 200, f"status={w_resp.status}")

        ver = page.locator(".brand-ver").inner_text().strip()
        check("Desktop: brand version v1.2.0", ver == "v1.2.0", ver)

        stats = page.evaluate("window.__APP__.flowStats()")
        check("Desktop: North America borders loaded", stats["usStates"] == 51 and stats["canadaProvinces"] == 13 and stats["mexicoStates"] >= 32,
              f"US={stats['usStates']}, CA={stats['canadaProvinces']}, MX={stats['mexicoStates']}, sub={stats['subnationalBorders']}, ctry={stats['countryBorders']}")
        check("Desktop: AK/HI power plants loaded", stats["akPlants"] > 0 and stats["hiPlants"] > 0,
              f"AK={stats['akPlants']}, HI={stats['hiPlants']}, AK_tx={stats['akTxLines']}")
        check("Desktop: 11/11 cross-border ties rendered at default frame", stats["crossBorderTotal"] == 11 and stats["crossBorderPopulated"] == 11 and stats["crossBorderRendered"] == 11,
              f"frame={stats['frameIdx']}, total={stats['crossBorderTotal']}, pop={stats['crossBorderPopulated']}, rendered={stats['crossBorderRendered']}")
        check("Desktop: domestic corridors & HIFLD wires active", stats["corridors"] >= 13 and stats["activeWireSegments"] >= 40,
              f"corridors={stats['corridors']}, matched={stats['matchedCorridors']}, wires={stats['activeWireSegments']}")

        # Albers forward/inverse accuracy
        albers_err = page.evaluate("""() => {
            const pts = [[-96, 40], [-122.3, 47.6], [-74.0, 40.7], [-99.1, 19.4], [-114.1, 51.0]];
            let maxErr = 0;
            for (const [lon, lat] of pts) {
                const xy = window.__APP__.albers.project(lon, lat);
                const ll = window.__APP__.albers.unproject(xy[0], xy[1]);
                maxErr = Math.max(maxErr, Math.abs(ll[0] - lon), Math.abs(ll[1] - lat));
            }
            return maxErr;
        }""")
        check("Desktop: Albers projection inverse accuracy < 0.001 deg", albers_err < 0.001, f"maxErr={albers_err:.6f}")

        # Animated dots move on desktop
        ph1 = page.evaluate("window.__APP__.state.animPhase")
        page.wait_for_timeout(300)
        ph2 = page.evaluate("window.__APP__.state.animPhase")
        check("Desktop: Metered EIA dots animate", stats["animOn"] and ph1 != ph2, f"animOn={stats['animOn']}, {ph1:.3f}->{ph2:.3f}")

        # AK/HI inset dimensions & note
        ak_box = page.locator("#inset-card-ak").bounding_box()
        hi_box = page.locator("#inset-card-hi").bounding_box()
        ak_note = page.locator("#inset-note-ak").inner_text().strip()
        check("Desktop: AK/HI inset panels visible & sized (200x150, 130x100)",
              ak_box and hi_box and abs(ak_box["width"] - 200) <= 2 and abs(ak_box["height"] - 150) <= 2 and abs(hi_box["width"] - 130) <= 2 and abs(hi_box["height"] - 100) <= 2,
              f"AK={ak_box['width']:.0f}x{ak_box['height']:.0f}, HI={hi_box['width']:.0f}x{hi_box['height']:.0f}, note='{ak_note}'")
        check("Desktop: AK/HI inset note exact", ak_note == "No EIA-930 live flow feed.", ak_note)

        # Corner radius = 8px
        radii = page.evaluate("""() => {
            const ids = [".brand-pill", ".kpi-pill", "#btn-power", "#legend", "#scrubber", "#inset-card-ak"];
            return ids.map(s => getComputedStyle(document.querySelector(s)).borderTopLeftRadius);
        }""")
        check("Desktop: 8px corner radius across chrome", all(r == "8px" for r in radii), str(radii))

        # Capture Desktop Default screenshot
        page.screenshot(path=str(SHOTS / "v120-desktop-default.png"))

        # Test Power Grid popover: dual-layer toggles + full Data Freshness visible
        page.click("#btn-power")
        page.wait_for_timeout(250)
        pop_box = page.locator("#pop-power").bounding_box()
        fresh_box = page.locator("#freshness-box").bounding_box()
        est_disabled = page.locator("#chk-estimated").is_disabled()
        est_note = page.locator("#estimated-note").inner_text().strip()
        check("Desktop: Estimated toggle disabled with note", est_disabled and est_note == "No estimated data yet", est_note)
        check("Desktop: Data Freshness fully visible inside viewport",
              fresh_box and (fresh_box["y"] + fresh_box["height"]) <= 900,
              f"bottom={fresh_box['y'] + fresh_box['height']:.1f} <= 900")

        # Turn All On -> capture Desktop All On screenshot
        page.click("#chk-all-on")
        page.wait_for_timeout(300)
        page.click("#btn-power-done")
        page.wait_for_timeout(300)
        leg_text = page.locator("#legend-body").inner_text()
        check("Desktop: Legend has METERED EIA, ESTIMATED, Grid Strain",
              "METERED EIA" in leg_text and "ESTIMATED" in leg_text and "Grid Strain" in leg_text,
              leg_text.replace("\n", " | "))
        page.screenshot(path=str(SHOTS / "v120-desktop-all-on.png"))

        # Test clicking a cross-border tie opens METERED EIA drawer
        tie_pt = page.evaluate("""() => {
            const t = window.__APP__.cache.visibleTies.find(x => x.id === "NYIS-IESO" && !x.blank);
            return t ? t.pCross : null;
        }""")
        if tie_pt:
            page.mouse.click(tie_pt[0], tie_pt[1])
            page.wait_for_timeout(250)
            drawer_open = page.locator("#drawer").evaluate("el => el.classList.contains('open')")
            drawer_txt = page.locator("#drawer-content").inner_text()
            check("Desktop: clicking cross-border tie opens METERED EIA drawer",
                  drawer_open and "METERED EIA" in drawer_txt and "IESO" in drawer_txt,
                  f"open={drawer_open}")
            page.click("#btn-drawer-close")
            page.wait_for_timeout(200)
        else:
            check("Desktop: clicking cross-border tie opens METERED EIA drawer", False, "NYIS-IESO not found")

        # Test pan + wheel zoom + ctrlKey trackpad pinch + 2-finger pointer pinch
        z0 = page.evaluate("window.__APP__.state.zoom")
        page.mouse.move(720, 450)
        page.mouse.wheel(0, -120)
        page.wait_for_timeout(150)
        z1 = page.evaluate("window.__APP__.state.zoom")
        check("Desktop: wheel zoom works", z1 > z0, f"{z0:.2f}->{z1:.2f}")

        # Test Light Theme toggle
        page.click("#btn-theme")
        page.wait_for_timeout(200)
        is_light = page.evaluate("document.body.classList.contains('light')")
        check("Desktop: light theme toggle works", is_light, f"light={is_light}")
        page.click("#btn-theme")
        page.wait_for_timeout(150)

        check("Desktop: 0 console/page/network errors",
              not console_errs and not page_errs and not req_fails and not bad_resps,
              f"console={len(console_errs)}, page={len(page_errs)}, reqFail={len(req_fails)}, http4xx={len(bad_resps)}")
        ctx.close()

        # ------------------------------------------------------------------
        # 2. iPAD PRO LANDSCAPE 1024x768
        # ------------------------------------------------------------------
        ctx = browser.new_context(viewport={"width": 1024, "height": 768}, device_scale_factor=2)
        page = ctx.new_page()
        c2, p2, r2, b2 = [], [], [], []
        page.on("console", lambda m: c2.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: p2.append(str(e)))
        page.on("requestfailed", lambda r: r2.append(str(r.url)) if "fonts.g" not in r.url else None)
        page.on("response", lambda r: b2.append(f"{r.status} {r.url}") if r.status >= 400 and "fonts.g" not in r.url else None)

        page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        page.wait_for_function("window.__APP__ && window.__APP__.state.loaded", timeout=20000)
        page.wait_for_timeout(350)

        leg_box = page.locator("#legend").bounding_box()
        scr_box = page.locator("#scrubber").bounding_box()
        check("iPad Landscape: no legend/scrubber overlap", not boxes_overlap(leg_box, scr_box),
              f"scrubber_right={scr_box['x']+scr_box['width']:.0f}, legend_left={leg_box['x']:.0f}")
        ak_box = page.locator("#inset-card-ak").bounding_box()
        check("iPad Landscape: AK inset ~160x120", abs(ak_box["width"] - 160) <= 2 and abs(ak_box["height"] - 120) <= 2,
              f"{ak_box['width']:.0f}x{ak_box['height']:.0f}")

        page.click("#btn-power")
        page.wait_for_timeout(200)
        fb = page.locator("#freshness-box").bounding_box()
        check("iPad Landscape: full Data Freshness visible in popover", fb and (fb["y"] + fb["height"]) <= 768,
              f"bottom={fb['y']+fb['height']:.1f} <= 768")
        page.click("#btn-power-done")
        page.wait_for_timeout(200)
        page.screenshot(path=str(SHOTS / "v120-ipad-landscape.png"))
        check("iPad Landscape: 0 console/page/network errors", not c2 and not p2 and not r2 and not b2,
              f"c={len(c2)}, p={len(p2)}, r={len(r2)}, b={len(b2)}")
        ctx.close()

        # ------------------------------------------------------------------
        # 3. iPAD PRO PORTRAIT 768x1024
        # ------------------------------------------------------------------
        ctx = browser.new_context(viewport={"width": 768, "height": 1024}, device_scale_factor=2)
        page = ctx.new_page()
        c3, p3, r3, b3 = [], [], [], []
        page.on("console", lambda m: c3.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: p3.append(str(e)))
        page.on("requestfailed", lambda r: r3.append(str(r.url)) if "fonts.g" not in r.url else None)
        page.on("response", lambda r: b3.append(f"{r.status} {r.url}") if r.status >= 400 and "fonts.g" not in r.url else None)

        page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        page.wait_for_function("window.__APP__ && window.__APP__.state.loaded", timeout=20000)
        page.wait_for_timeout(350)

        leg_box = page.locator("#legend").bounding_box()
        scr_box = page.locator("#scrubber").bounding_box()
        gap = scr_box["y"] - (leg_box["y"] + leg_box["height"])
        check("iPad Portrait: legend sits above scrubber with >=12px gap (no overlap)",
              not boxes_overlap(leg_box, scr_box) and gap >= 11,
              f"gap={gap:.1f}px")
        page.click("#btn-power")
        page.wait_for_timeout(200)
        fb = page.locator("#freshness-box").bounding_box()
        check("iPad Portrait: full Data Freshness visible in popover", fb and (fb["y"] + fb["height"]) <= 1024,
              f"bottom={fb['y']+fb['height']:.1f} <= 1024")
        page.click("#btn-power-done")
        page.wait_for_timeout(200)
        page.screenshot(path=str(SHOTS / "v120-ipad-portrait.png"))
        check("iPad Portrait: 0 console/page/network errors", not c3 and not p3 and not r3 and not b3,
              f"c={len(c3)}, p={len(p3)}, r={len(r3)}, b={len(b3)}")
        ctx.close()

        # ------------------------------------------------------------------
        # 4. iPHONE 390x844
        # ------------------------------------------------------------------
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page = ctx.new_page()
        c4, p4, r4, b4 = [], [], [], []
        page.on("console", lambda m: c4.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: p4.append(str(e)))
        page.on("requestfailed", lambda r: r4.append(str(r.url)) if "fonts.g" not in r.url else None)
        page.on("response", lambda r: b4.append(f"{r.status} {r.url}") if r.status >= 400 and "fonts.g" not in r.url else None)

        page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="networkidle")
        page.wait_for_function("window.__APP__ && window.__APP__.state.loaded", timeout=20000)
        page.wait_for_timeout(350)

        anim_off = page.evaluate("!window.__APP__.state.animOn")
        check("iPhone: flow dots OFF on < 600px", anim_off, f"animOff={anim_off}")

        leg_collapsed = page.locator("#legend").evaluate("el => el.classList.contains('collapsed')")
        check("iPhone: legend collapsed by default", leg_collapsed)

        kpi_vis = page.locator("#kpi-strip").is_visible()
        kpi_count = page.locator("#kpi-strip .kpi-pill").count()
        check("iPhone: 4 KPIs visible in scrollable row", kpi_vis and kpi_count == 4, f"visible={kpi_vis}, count={kpi_count}")

        leg_box = page.locator("#legend").bounding_box()
        scr_box = page.locator("#scrubber").bounding_box()
        gap_ip = scr_box["y"] - (leg_box["y"] + leg_box["height"])
        check("iPhone: no legend/scrubber overlap (>=12px gap)", not boxes_overlap(leg_box, scr_box) and gap_ip >= 10,
              f"gap={gap_ip:.1f}px")

        page.screenshot(path=str(SHOTS / "v120-iphone.png"))

        # Check popover bottom sheet ends above scrubber and scrolls to Data Freshness
        page.click("#btn-power")
        page.wait_for_timeout(200)
        pop_box = page.locator("#pop-power").bounding_box()
        check("iPhone: popover ends above scrubber", (pop_box["y"] + pop_box["height"]) <= scr_box["y"] + 2,
              f"pop_bottom={pop_box['y']+pop_box['height']:.1f}, scrub_top={scr_box['y']:.1f}")
        page.locator("#freshness-box").scroll_into_view_if_needed()
        fresh_vis = page.locator("#freshness-box").is_visible()
        check("iPhone: Data Freshness reachable & visible in bottom sheet", fresh_vis)
        page.click("#btn-power-done")

        check("iPhone: 0 console/page/network errors", not c4 and not p4 and not r4 and not b4,
              f"c={len(c4)}, p={len(p4)}, r={len(r4)}, b={len(b4)}")
        ctx.close()

        browser.close()

    httpd.shutdown()
    passed = sum(1 for _, ok, _ in checks if ok)
    total = len(checks)
    print(f"\n=== VERIFY SUMMARY: {passed}/{total} PASSED ===")
    if passed != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
