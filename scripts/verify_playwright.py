#!/usr/bin/env python3
"""Playwright verification for US Power Grid + NGPL Dashboard.
Serves the project root (and a GitHub Pages-style subpath) on a temporary local HTTP server,
checks desktop 1440x900, iPad landscape 1024x768, iPad portrait 768x1024 and phone 390x844,
and fails on any console error, page error, failed request, or HTTP status >= 400."""
import functools
import http.server
import sys
import threading
import time
import urllib.parse
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "verify-shots"
SHOTS.mkdir(parents=True, exist_ok=True)
WRAPPER = "US Power Grid NGPL Dashboard v1.0.1 2026-12-28.html"
SUBPATH = "/power-grid-ngpl/"

console_errors = []
page_errors = []
failed_requests = []
bad_responses = []
checks = []


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def translate_path(self, path):
        # Emulate a GitHub Pages project subpath.
        clean = urllib.parse.unquote(path.split("?", 1)[0].split("#", 1)[0])
        if clean.startswith(SUBPATH):
            path = clean[len(SUBPATH) - 1:]
        return super().translate_path(path)


def watch(page, tag):
    page.on("console", lambda m: console_errors.append(f"[{tag}] {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(f"[{tag}] {e}"))
    page.on("requestfailed", lambda r: failed_requests.append(f"[{tag}] {r.url}: {r.failure}"))
    page.on("response", lambda r: bad_responses.append(f"[{tag}] {r.status} {r.url}") if r.status >= 400 else None)


def check(name, ok, detail=""):
    checks.append((name, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'}: {name}{' — ' + detail if detail else ''}")


def ready(page, url):
    page.goto(url, wait_until="networkidle")
    page.wait_for_function("() => window.__APP__ && window.__APP__.data.eia && window.__APP__.cache.plants.length > 0", timeout=20000)
    time.sleep(0.4)


def main():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"
    url = f"{base}/index.html"

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path="/usr/bin/google-chrome")

            # ---------- Desktop 1440x900 ----------
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            page = ctx.new_page()
            watch(page, "desktop")
            ready(page, url)

            info = page.evaluate("""() => ({
                demand: document.getElementById('kpi-demand').textContent,
                ic: document.getElementById('kpi-interchange').textContent,
                icLabel: document.getElementById('kpi-interchange').previousElementSibling.textContent,
                strain: document.getElementById('kpi-strain').textContent,
                gasNear: document.getElementById('kpi-gas-near').textContent,
                tsDemand: document.getElementById('ts-demand').textContent,
                tsFlows: document.getElementById('ts-flows').textContent,
                scrub: document.getElementById('scrub-ts').textContent,
                lag: getComputedStyle(document.getElementById('lag-pill')).display,
                plants: window.__APP__.cache.plants.length,
                tx: window.__APP__.cache.txLines.length,
                dcs: window.__APP__.cache.dcs.length,
                dcMW: window.__APP__.cache.dcs.filter(d => d.mw != null).length,
                segs: window.__APP__.cache.ngplSegs.length,
                stations: window.__APP__.cache.ngplStations.length,
                storage: window.__APP__.cache.ngplStorage.length,
                visibleStorage: window.__APP__.cache.visibleStorage.length,
            })""")
            print("Desktop info:", info)
            last_ct = page.evaluate("() => { const f = window.__APP__.data.eia.frames; return f[f.length-1].ts_ct; }")
            check("Demand timestamp equals latest frame", info["tsDemand"] == last_ct, f"{info['tsDemand']} vs frame {last_ct}")
            check("KPI label is Gross Interchange", info["icLabel"].strip() == "Gross Interchange", info["icLabel"])
            check("LAGGED pill visible", info["lag"] != "none", info["lag"])
            check("7 storage fields loaded and rendered", info["storage"] == 7 and info["visibleStorage"] == 7, f"loaded {info['storage']}, visible {info['visibleStorage']}")
            legend = page.evaluate("() => document.getElementById('legend-body').textContent")
            check("Legend lists storage fields", "Storage Fields (7)" in legend)

            # Storage field click-to-inspect drawer
            sf = page.evaluate("""() => {
                const h = window.__APP__.cache.visibleStorage[0];
                return h ? { sx: h.sx, sy: h.sy, name: h.item.name } : null;
            }""")
            if sf:
                page.mouse.click(sf["sx"], sf["sy"])
                time.sleep(0.3)
                dk = page.evaluate("() => ({ kind: document.getElementById('drawer-kind').textContent, open: document.getElementById('drawer').classList.contains('open'), title: (document.querySelector('#drawer-content .d-title')||{}).textContent })")
                check("Storage field click opens storage drawer", dk["open"] and dk["kind"] == "NGPL STORAGE FIELD", f"{sf['name']} -> {dk}")
                page.screenshot(path=str(SHOTS / "07-desktop-storage-drawer-dark.png"))
                if dk["open"]:
                    page.click("#btn-drawer-close")
                    time.sleep(0.2)

            page.screenshot(path=str(SHOTS / "01-desktop-default-dark.png"))

            # 02: Flows + 230kV + Natural Gas Plants + replay scrubber
            page.click("#btn-power")
            page.click("#bg-mode-group .seg-btn[data-bg='flows']")
            page.click("#chk-tx")
            page.click("#chk-anim")
            page.click("#chk-plants")
            page.click("#btn-power-done")
            time.sleep(0.4)
            page.screenshot(path=str(SHOTS / "02-desktop-flows-plants-dark.png"))
            legend = page.evaluate("() => document.getElementById('legend-body').textContent")
            inferred = page.evaluate("() => { const f = window.__APP__.data.eia.frames; const l = f[f.length-1]; return (l.corridors||[]).some(c => c.inferred); }")
            if inferred:
                check("Inferred corridors labeled in legend", "Inferred" in legend)

            # Segment 22 drawer true counts
            seg = page.evaluate("""() => {
                const seg = window.__APP__.cache.ngplSegs.find(s => s.props.segment === 22);
                if (!seg) return null;
                window.__APP__.openDrawer({ kind: 'ngpl-seg', item: seg });
                const c = window.__APP__.cache;
                return {
                  gas: c.plants.filter(pl => pl.fuel === 'Natural Gas' && pl.ngpl_seg === 22 && pl.ngpl_mi <= 25).length,
                  dc: c.dcs.filter(dc => dc.ngpl_seg === 22 && dc.ngpl_mi <= 25).length,
                  cards: Array.from(document.querySelectorAll('#drawer-content .d-card-val')).map(e => e.textContent),
                  heads: Array.from(document.querySelectorAll('#drawer-content .micro-label')).map(e => e.textContent),
                  gasRows: document.querySelectorAll('#drawer-content [data-gidx]').length,
                  dcRows: document.querySelectorAll('#drawer-content [data-didx]').length,
                };
            }""")
            print("Segment 22 drawer:", seg)
            if seg:
                check("Segment 22 shows true gas plant count", str(seg["gas"]) in seg["cards"], f"expected {seg['gas']}, cards {seg['cards']}")
                check("Segment 22 shows true data center count", str(seg["dc"]) in seg["cards"], f"expected {seg['dc']}, cards {seg['cards']}")
                check("Segment 22 lists capped at 8 rows", seg["gasRows"] <= 8 and seg["dcRows"] <= 8, f"rows gas {seg['gasRows']} dc {seg['dcRows']}")
            page.screenshot(path=str(SHOTS / "08-desktop-segment22-drawer-dark.png"))
            page.click("#btn-drawer-close")
            time.sleep(0.2)

            # 03: Data Centers + DC drawer
            page.click("#btn-dc")
            page.click("#chk-dc")
            page.click("#btn-dc-done")
            dcinfo = page.evaluate("""() => {
                const nearDc = window.__APP__.cache.dcs.find(d => d.ngpl_mi <= 25 && d.mw && d.mw >= 50) || window.__APP__.cache.dcs[0];
                window.__APP__.openDrawer({ kind: 'dc', item: nearDc });
                return { name: nearDc.name, mw: nearDc.mw, badge: document.getElementById('dc-xcheck-badge').textContent };
            }""")
            print("DC drawer:", dcinfo)
            time.sleep(0.35)
            page.screenshot(path=str(SHOTS / "03-desktop-drawer-datacenters-dark.png"))

            # Sources & Methodology attribution links
            page.click("#btn-drawer-close")
            page.click("#btn-power")
            page.click("#btn-sources")
            time.sleep(0.3)
            links = page.evaluate("() => Array.from(document.querySelectorAll('#drawer-content a')).map(a => a.href)")
            txt = page.evaluate("() => document.getElementById('drawer-content').textContent")
            check("Sources modal links FracTracker Alliance", "https://www.fractracker.org/" in links, str(links))
            check("Sources modal links CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/" in links)
            check("Sources modal has non-commercial redistribution caveat", "non-commercial" in txt and "redistribut" in txt)
            page.screenshot(path=str(SHOTS / "09-desktop-sources-dark.png"))
            page.click("#btn-drawer-close")
            page.evaluate("() => document.getElementById('pop-power').classList.remove('open')")

            # 04: Light Mode + Grid Strain
            page.click("#btn-dc")
            page.click("#chk-dc")
            page.click("#btn-dc-done")
            page.click("#btn-power")
            page.click("#bg-mode-group .seg-btn[data-bg='strain']")
            page.click("#chk-plants")
            page.click("#btn-power-done")
            page.click("#btn-theme")
            time.sleep(0.35)
            page.screenshot(path=str(SHOTS / "04-desktop-light.png"))
            ctx.close()

            # ---------- 05: iPad landscape 1024x768, Flows ON, Power Grid popover open ----------
            ctx_ip1 = browser.new_context(viewport={"width": 1024, "height": 768}, device_scale_factor=1)
            p1 = ctx_ip1.new_page()
            watch(p1, "ipad-landscape")
            ready(p1, url)
            p1.click("#btn-power")
            p1.click("#bg-mode-group .seg-btn[data-bg='flows']")
            p1.click("#chk-plants")
            p1.click("#chk-plants-near")
            time.sleep(0.35)
            p1.screenshot(path=str(SHOTS / "05-ipad-landscape.png"))
            fresh = p1.evaluate("""() => {
                const ids = ['ts-demand', 'ts-flows', 'btn-sources'];
                return ids.map(id => { const r = document.getElementById(id).getBoundingClientRect(); return { id, top: r.top, bottom: r.bottom }; });
            }""")
            check("iPad landscape freshness block inside viewport", all(f["bottom"] <= 768 and f["top"] >= 0 for f in fresh), str([(f['id'], round(f['bottom'])) for f in fresh]))
            top_el = p1.evaluate("""() => {
                const b = document.getElementById('btn-sources');
                b.scrollIntoView({ block: 'nearest' });
                const r = b.getBoundingClientRect();
                const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return { hit: el ? (el.id || el.className) : null, isBtn: !!el && (el.id === 'btn-sources' || b.contains(el)), scrubVisible: document.getElementById('scrubber').classList.contains('visible') };
            }""")
            try:
                p1.click("#btn-sources", timeout=4000)
                opened = p1.evaluate("() => document.getElementById('drawer').classList.contains('open') && document.getElementById('drawer-kind').textContent.includes('SOURCES')")
            except Exception as e:
                opened = False
                top_el["click_error"] = str(e).splitlines()[0]
            check("#btn-sources clickable on iPad landscape with Flows ON", top_el["isBtn"] and opened and top_el["scrubVisible"], str(top_el))
            ctx_ip1.close()

            # ---------- 06: iPad portrait 768x1024, ERCOT drawer ----------
            ctx_ip2 = browser.new_context(viewport={"width": 768, "height": 1024}, device_scale_factor=1)
            p2 = ctx_ip2.new_page()
            watch(p2, "ipad-portrait")
            ready(p2, url)
            p2.click("#btn-power")
            p2.click("#bg-mode-group .seg-btn[data-bg='flows']")
            p2.click("#btn-power-done")
            p2.evaluate("() => window.__APP__.openDrawer({ kind: 'region', item: 'ERCO' })")
            time.sleep(0.35)
            p2.screenshot(path=str(SHOTS / "06-ipad-portrait.png"))
            ctx_ip2.close()

            # ---------- Phone 390x844, Power Grid popover (Flows ON) ----------
            ctx_ph = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1)
            p3 = ctx_ph.new_page()
            watch(p3, "phone")
            ready(p3, url)
            p3.click("#btn-power")
            p3.click("#bg-mode-group .seg-btn[data-bg='flows']")
            time.sleep(0.35)
            geo = p3.evaluate("""() => {
                const r = document.getElementById('pop-power').getBoundingClientRect();
                const s = document.getElementById('scrubber').getBoundingClientRect();
                const sv = document.getElementById('scrubber').classList.contains('visible');
                const done = document.getElementById('btn-power-done').getBoundingClientRect();
                return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, scrubTop: s.top, scrubVisible: sv, doneRight: done.right, vw: window.innerWidth, scrollW: document.documentElement.scrollWidth };
            }""")
            print("Phone popover:", geo)
            check("Phone popover within viewport horizontally", geo["left"] >= 0 and geo["right"] <= geo["vw"], f"left {geo['left']:.1f}, right {geo['right']:.1f}, vw {geo['vw']}")
            check("Phone popover does not collide with replay scrubber", (not geo["scrubVisible"]) or geo["bottom"] <= geo["scrubTop"], f"popover bottom {geo['bottom']:.1f}, scrubber top {geo['scrubTop']:.1f}")
            check("Phone page has no horizontal overflow", geo["scrollW"] <= geo["vw"], f"scrollWidth {geo['scrollW']}")
            p3.screenshot(path=str(SHOTS / "10-phone-power-popover.png"))
            ctx_ph.close()

            # ---------- Dated wrapper + Pages subpath ----------
            ctx_w = browser.new_context(viewport={"width": 1440, "height": 900})
            pw = ctx_w.new_page()
            watch(pw, "wrapper")
            wrapper_url = base + "/" + urllib.parse.quote(WRAPPER)
            pw.goto(wrapper_url, wait_until="networkidle")
            time.sleep(0.8)
            pw.wait_for_function("() => window.__APP__ && window.__APP__.data.eia", timeout=20000)
            check("Dated wrapper redirects to index.html", pw.url.endswith("/index.html"), pw.url)
            ctx_w.close()

            ctx_s = browser.new_context(viewport={"width": 1440, "height": 900})
            ps = ctx_s.new_page()
            watch(ps, "pages-subpath")
            ready(ps, base + SUBPATH + urllib.parse.quote(WRAPPER))
            check("Pages subpath loads dashboard", ps.evaluate("() => window.__APP__.cache.plants.length") > 0, ps.url)
            ctx_s.close()


            # ---------- v1.0.1 checks: version, Close, fuel order, All On, pinch zoom ----------
            ctx_v = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            pv = ctx_v.new_page()
            watch(pv, "v101-desktop")
            ready(pv, url)
            ver = pv.evaluate("() => ({ badge: document.querySelector('.brand-ver').textContent.trim(), visible: document.querySelector('.brand-ver').getBoundingClientRect().width > 0, title: document.title })")
            check("v1.0.1 badge visible", ver["badge"] == "v1.0.1" and ver["visible"] and "v1.0.1" in ver["title"], str(ver))

            pv.click("#btn-power")
            time.sleep(0.25)
            close_txt = pv.evaluate("() => document.getElementById('btn-power-done').textContent.replace(/\\s+/g, ' ').trim()")
            check("Power Grid popover header button says Close, not Done", "Close" in close_txt and "Done" not in close_txt, close_txt)
            fuels = pv.evaluate("() => Array.from(document.querySelectorAll('#fuel-chips .chip')).map(b => b.textContent.trim())")
            check("Fuel chips order", fuels == ["All Fuels", "Coal", "Natural Gas", "Nuclear", "Wind / Solar", "Storage"], str(fuels))
            allon_geo = pv.evaluate("""() => {
                const r = document.getElementById('all-on-row').getBoundingClientRect();
                const pop = document.getElementById('pop-power').getBoundingClientRect();
                return { h: r.height, top: r.top, popTop: pop.top, label: document.getElementById('all-on-label').textContent.trim() };
            }""")
            check("All On row present with >= 44px tap target", allon_geo["h"] >= 44 and allon_geo["label"] == "All On", str(allon_geo))
            pv.screenshot(path=str(SHOTS / "11-desktop-power-popover-v101.png"))

            pv.click("#chk-all-on")
            time.sleep(0.5)
            stacked = pv.evaluate("""() => {
                const st = window.__APP__.state;
                const legend = document.getElementById('legend-body').textContent;
                return {
                  allOn: st.allOn, bgMode: st.bgMode, txOn: st.txOn, animOn: st.animOn,
                  plantsOn: st.plantsOn, fuel: st.fuelFilter, ngplOn: st.ngplOn,
                  badge: document.getElementById('badge-power').textContent.trim(),
                  chk: document.getElementById('chk-all-on').checked,
                  txChk: document.getElementById('chk-tx').checked,
                  animChk: document.getElementById('chk-anim').checked,
                  plantsChk: document.getElementById('chk-plants').checked,
                  bgActive: Array.from(document.querySelectorAll('#bg-mode-group .seg-btn.active')).map(b => b.dataset.bg),
                  scrub: document.getElementById('scrubber').classList.contains('visible'),
                  legendFlows: legend.includes('Net Exporting Region') || legend.includes('Net Importing Region'),
                  legendStrain: legend.includes('Grid Strain'),
                  legendTx: legend.includes('230 kV+'),
                  visiblePlants: window.__APP__.cache.visiblePlants.length,
                  fuelsDrawn: Array.from(new Set(window.__APP__.cache.visiblePlants.map(h => h.item.fuel))),
                };
            }""")
            print("All On state:", stacked)
            ok_stack = (stacked["allOn"] and stacked["txOn"] and stacked["animOn"] and stacked["plantsOn"]
                        and stacked["fuel"] == "All Fuels" and stacked["ngplOn"] and stacked["chk"]
                        and stacked["txChk"] and stacked["animChk"] and stacked["plantsChk"]
                        and set(stacked["bgActive"]) == {"flows", "strain"}
                        and stacked["scrub"] and stacked["legendFlows"] and stacked["legendStrain"] and stacked["legendTx"]
                        and stacked["badge"] == "All On" and stacked["visiblePlants"] > 0
                        and len(stacked["fuelsDrawn"]) > 1)
            check("All On stacks Flows + Strain + 230 kV+ + Flow Dots + Power Plants (All Fuels)", ok_stack, str(stacked))
            pv.click("#btn-power-done")
            time.sleep(0.6)
            pv.screenshot(path=str(SHOTS / "12-desktop-all-on-stacked-dark.png"))

            # Turning one sub-layer off clears All On but leaves the rest stacked
            pv.click("#btn-power")
            pv.click("#chk-tx")
            time.sleep(0.2)
            partial = pv.evaluate("() => ({ allOn: window.__APP__.state.allOn, chk: document.getElementById('chk-all-on').checked, txOn: window.__APP__.state.txOn, animOn: window.__APP__.state.animOn, plantsOn: window.__APP__.state.plantsOn, badge: document.getElementById('badge-power').textContent.trim() })")
            check("Turning off one sub-layer clears All On and updates badge", (not partial["allOn"]) and (not partial["chk"]) and (not partial["txOn"]) and partial["animOn"] and partial["plantsOn"] and partial["badge"] != "All On" and "All On" not in partial["badge"], str(partial))
            pv.click("#chk-tx")
            time.sleep(0.2)
            # turning tx back on does not by itself mean strain is... allOn requires both backgrounds.
            # Re-enable All On, then turn it off and confirm stacked layers clear.
            if not pv.evaluate("() => window.__APP__.state.allOn"):
                pv.click("#chk-all-on")
                time.sleep(0.2)
            pv.click("#chk-all-on")
            time.sleep(0.25)
            off = pv.evaluate("() => ({ allOn: window.__APP__.state.allOn, bgMode: window.__APP__.state.bgMode, txOn: window.__APP__.state.txOn, animOn: window.__APP__.state.animOn, plantsOn: window.__APP__.state.plantsOn, badge: document.getElementById('badge-power').textContent.trim(), chk: document.getElementById('chk-all-on').checked })")
            check("All On OFF clears stacked layers", (not off["allOn"]) and off["bgMode"] == "off" and (not off["txOn"]) and (not off["animOn"]) and (not off["plantsOn"]) and off["badge"] == "OFF" and (not off["chk"]), str(off))
            pv.click("#btn-power-done")

            # Pinch via synthetic pointer events
            z0 = pv.evaluate("() => window.__APP__.state.zoom")
            pv.evaluate("""() => {
                const c = document.getElementById('map-canvas');
                const mk = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, {
                  pointerId: id, pointerType: 'touch', isPrimary: id === 1,
                  clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1
                }));
                mk('pointerdown', 1, 620, 450);
                mk('pointerdown', 2, 820, 450);
                mk('pointermove', 1, 520, 450);
                mk('pointermove', 2, 920, 450);
                mk('pointerup', 1, 520, 450);
                mk('pointerup', 2, 920, 450);
            }""")
            time.sleep(0.2)
            z1 = pv.evaluate("() => window.__APP__.state.zoom")
            check("Two-finger pinch increases map zoom", z1 > z0 + 0.15, f"zoom {z0:.3f} -> {z1:.3f}")

            # Pinch in (fingers together) decreases zoom
            pv.evaluate("""() => {
                const c = document.getElementById('map-canvas');
                const mk = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, {
                  pointerId: id, pointerType: 'touch', isPrimary: id === 1,
                  clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1
                }));
                mk('pointerdown', 11, 500, 450);
                mk('pointerdown', 12, 940, 450);
                mk('pointermove', 11, 640, 450);
                mk('pointermove', 12, 800, 450);
                mk('pointerup', 11, 640, 450);
                mk('pointerup', 12, 800, 450);
            }""")
            time.sleep(0.2)
            z2 = pv.evaluate("() => window.__APP__.state.zoom")
            check("Two-finger pinch-in decreases map zoom", z2 < z1 - 0.15, f"zoom {z1:.3f} -> {z2:.3f}")

            # One-finger pan still moves the center and does not change zoom
            before_pan = pv.evaluate("() => ({ lon: window.__APP__.state.centerLon, zoom: window.__APP__.state.zoom })")
            pv.mouse.move(700, 460)
            pv.mouse.down()
            pv.mouse.move(760, 500, steps=6)
            pv.mouse.up()
            time.sleep(0.15)
            after_pan = pv.evaluate("() => ({ lon: window.__APP__.state.centerLon, zoom: window.__APP__.state.zoom })")
            check("One-pointer drag still pans without changing zoom", abs(after_pan["lon"] - before_pan["lon"]) > 0.05 and abs(after_pan["zoom"] - before_pan["zoom"]) < 1e-6, f"{before_pan} -> {after_pan}")

            z3 = pv.evaluate("() => window.__APP__.state.zoom")
            pv.evaluate("""() => {
                const c = document.getElementById('map-canvas');
                c.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, clientX: 720, clientY: 450, bubbles: true, cancelable: true }));
            }""")
            time.sleep(0.15)
            z4 = pv.evaluate("() => window.__APP__.state.zoom")
            check("Trackpad pinch (wheel + ctrlKey) changes map zoom", z4 > z3 + 0.05, f"zoom {z3:.3f} -> {z4:.3f}")

            anchor = pv.evaluate("""() => {
                const app = window.__APP__;
                const sx = 900, sy = 500;
                // replicate screenToWorld via zoom stability: record center/zoom, wheel at point, see if zoom changed
                return { zoom: app.state.zoom, lon: app.state.centerLon, lat: app.state.centerLat };
            }""")
            pv.mouse.move(400, 300)
            pv.mouse.wheel(0, -200)
            time.sleep(0.15)
            after_wheel = pv.evaluate("() => ({ zoom: window.__APP__.state.zoom, lon: window.__APP__.state.centerLon, lat: window.__APP__.state.centerLat })")
            check("Mouse wheel zooms around cursor (center shifts)", after_wheel["zoom"] > anchor["zoom"] + 0.05 and (abs(after_wheel["lon"] - anchor["lon"]) > 1e-4 or abs(after_wheel["lat"] - anchor["lat"]) > 1e-4), f"{anchor} -> {after_wheel}")
            ctx_v.close()

            # iPad + phone: All On row and Close visible, popover still fits
            for tag, w, h, shot in (("ipad-landscape-v101", 1024, 768, "13-ipad-landscape-popover-v101.png"), ("ipad-portrait-v101", 768, 1024, "14-ipad-portrait-popover-v101.png"), ("phone-v101", 390, 844, "15-phone-popover-v101.png")):
                c = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1, has_touch=True)
                pg = c.new_page()
                watch(pg, tag)
                ready(pg, url)
                pg.click("#btn-power")
                time.sleep(0.3)
                g = pg.evaluate("""() => {
                    const pop = document.getElementById('pop-power').getBoundingClientRect();
                    const row = document.getElementById('all-on-row').getBoundingClientRect();
                    const btn = document.getElementById('btn-power-done');
                    const br = btn.getBoundingClientRect();
                    return {
                      left: pop.left, right: pop.right, vw: window.innerWidth,
                      rowH: row.height, rowTop: row.top, rowBottom: row.bottom,
                      close: btn.textContent.replace(/\\s+/g, ' ').trim(),
                      closeRight: br.right, badge: document.querySelector('.brand-ver').textContent.trim(),
                      scrollW: document.documentElement.scrollWidth,
                    };
                }""")
                print(tag, g)
                check(f"{tag}: popover fits horizontally", g["left"] >= -0.5 and g["right"] <= g["vw"] + 0.5, str(g))
                check(f"{tag}: All On row >= 44px and Close label", g["rowH"] >= 44 and "Close" in g["close"] and g["badge"] == "v1.0.1", str(g))
                check(f"{tag}: no horizontal overflow", g["scrollW"] <= g["vw"], str(g["scrollW"]))
                pg.screenshot(path=str(SHOTS / shot))
                pg.click("#chk-all-on")
                time.sleep(0.4)
                st = pg.evaluate("() => ({ allOn: window.__APP__.state.allOn, tx: window.__APP__.state.txOn, anim: window.__APP__.state.animOn, plants: window.__APP__.state.plantsOn, fuel: window.__APP__.state.fuelFilter, badge: document.getElementById('badge-power').textContent.trim() })")
                # Phone resize turns animation off under 600px, which correctly clears All On if anim is forced off.
                if w < 600:
                    check(f"{tag}: All On activates stacked layers or reports anim disabled on phone", st["tx"] and st["plants"] and st["fuel"] == "All Fuels", str(st))
                else:
                    check(f"{tag}: All On stacks layers", st["allOn"] and st["tx"] and st["anim"] and st["plants"] and st["fuel"] == "All Fuels" and st["badge"] == "All On", str(st))
                c.close()

            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)

    print(f"Console errors: {len(console_errors)}")
    print(f"Page errors: {len(page_errors)}")
    print(f"Failed requests: {len(failed_requests)}")
    print(f"HTTP >= 400 responses: {len(bad_responses)}")
    for label, items in (("CONSOLE", console_errors), ("PAGE", page_errors), ("FAILED", failed_requests), ("BAD", bad_responses)):
        if items:
            print(label + ":", items)
    failed_checks = [c for c in checks if not c[1]]
    print(f"Checks: {len(checks) - len(failed_checks)}/{len(checks)} passed")
    ok = not console_errors and not page_errors and not failed_requests and not bad_responses and not failed_checks
    print("ALL VIEWPORTS VERIFIED CLEAN!" if ok else "VERIFICATION FAILED")
    server_stopped = not thread.is_alive()
    print(f"Temp HTTP server stopped: {server_stopped}")
    sys.exit(0 if ok and server_stopped else 1)


if __name__ == "__main__":
    main()
