#!/usr/bin/env python3
"""v1.1.0 Option A checks against http://127.0.0.1:8765."""
import sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)
BASE = "http://127.0.0.1:8765"

console_errors, page_errors, failed, bad = [], [], [], []
checks = []

def watch(page, tag):
    page.on("console", lambda m: console_errors.append(f"[{tag}] {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(f"[{tag}] {e}"))
    page.on("requestfailed", lambda r: failed.append(f"[{tag}] {r.url}: {r.failure}"))
    page.on("response", lambda r: bad.append(f"[{tag}] {r.status} {r.url}") if r.status >= 400 else None)

def check(name, ok, detail=""):
    checks.append((name, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'}: {name}{' — ' + detail if detail else ''}")

def ready(page):
    page.goto(BASE + "/index.html", wait_until="networkidle")
    page.wait_for_function("() => window.__APP__ && window.__APP__.data.eia && window.__APP__.cache.plants.length > 0", timeout=20000)
    time.sleep(0.4)

def canvas_hash(page):
    return page.evaluate("() => document.getElementById('map-canvas').toDataURL()")

def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path="/usr/bin/google-chrome")
        for tag, w, h, shot in (
            ("desktop", 1440, 900, "v110-desktop-flows.png"),
            ("ipad-landscape", 1180, 820, "v110-ipad-landscape-flows.png"),
            ("ipad-portrait", 820, 1180, None),
        ):
            ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1)
            page = ctx.new_page()
            watch(page, tag)
            ready(page)
            info = page.evaluate("""() => {
                const e = window.__APP__.data.eia;
                const st = window.__APP__.flowStats();
                const note = document.getElementById('scrub-default-note');
                return {
                  frame: window.__APP__.state.frameIdx,
                  dfi: e.default_frame_index,
                  reporting: e.default_frame_reporting_regions,
                  ts: e.default_frame_timestamp_ct,
                  badge: document.querySelector('.brand-ver').textContent.trim(),
                  noteHidden: note.hidden,
                  noteText: note.textContent.trim(),
                  lag: getComputedStyle(document.getElementById('lag-pill')).display,
                  stats: st,
                };
            }""")
            print(tag, {k: info[k] for k in info if k != 'stats'})
            print(tag, "stats", {k: info['stats'][k] for k in info['stats'] if k != 'pairs'})
            check(f"{tag}: default_frame_index loaded", info["frame"] == info["dfi"] and isinstance(info["dfi"], int), f"frame {info['frame']} default {info['dfi']} {info['ts']} {info['reporting']}")
            check(f"{tag}: version badge v1.1.0", info["badge"] == "v1.1.0", info["badge"])
            check(f"{tag}: complete-hour indicator visible", (not info["noteHidden"]) and "complete" in info["noteText"].lower(), info["noteText"])
            check(f"{tag}: LAGGED remains visible", info["lag"] != "none", info["lag"])

            page.click("#btn-power")
            page.click("#bg-mode-group .seg-btn[data-bg='flows']")
            time.sleep(0.3)
            close_txt = page.evaluate("() => document.getElementById('btn-power-done').textContent.replace(/\\s+/g,' ').trim()")
            check(f"{tag}: Close × label", "Close" in close_txt and "Done" not in close_txt, close_txt)
            fuels = page.evaluate("() => Array.from(document.querySelectorAll('#fuel-chips .chip')).map(b => b.textContent.trim())")
            check(f"{tag}: fuel chip order", fuels == ["All Fuels", "Coal", "Natural Gas", "Nuclear", "Wind / Solar", "Storage"], str(fuels))
            pop = page.evaluate("""() => {
                const r = document.getElementById('pop-power').getBoundingClientRect();
                const done = document.getElementById('btn-power-done').getBoundingClientRect();
                return {top:r.top, bottom:r.bottom, left:r.left, right:r.right, vh: innerHeight, vw: innerWidth, closeBottom: done.bottom, scrollH: document.getElementById('pop-power').scrollHeight, clientH: document.getElementById('pop-power').clientHeight};
            }""")
            fits = pop["left"] >= -1 and pop["right"] <= pop["vw"] + 1 and pop["top"] >= -1 and pop["bottom"] <= pop["vh"] + 1 and pop["closeBottom"] <= pop["vh"] + 1
            check(f"{tag}: power popover not clipped", fits, str({k: round(pop[k],1) if isinstance(pop[k], float) else pop[k] for k in pop}))
            page.click("#btn-power-done")
            time.sleep(0.3)

            st = page.evaluate("() => window.__APP__.flowStats()")
            regions = sorted({p['from'] for p in st['pairs']} | {p['to'] for p in st['pairs']})
            check(f"{tag}: active corridors > 5", st["corridors"] > 5, f"{st['corridors']} corridors; regions {regions}")
            check(f"{tag}: real HIFLD wire segments matched", st["activeWireSegments"] > 0 and st["matchedCorridors"] > 0, f"matched corridors {st['matchedCorridors']}, wire segments {st['activeWireSegments']}, fallback {st['fallbackCorridors']}")
            check(f"{tag}: animation on for Flows", st["animOn"], str(st["animOn"]))

            h1 = canvas_hash(page)
            phase1 = page.evaluate("() => window.__APP__.state.animPhase")
            page.evaluate("() => new Promise(res => requestAnimationFrame(() => requestAnimationFrame(() => res())))")
            time.sleep(0.25)
            h2 = canvas_hash(page)
            phase2 = page.evaluate("() => window.__APP__.state.animPhase")
            check(f"{tag}: flow dots move between animation frames", h1 != h2 and phase2 != phase1, f"phase {phase1:.4f} -> {phase2:.4f}, canvas changed {h1 != h2}")

            # toggle stops motion
            page.click("#btn-power")
            page.click("#chk-anim")
            page.click("#btn-power-done")
            time.sleep(0.2)
            off1 = page.evaluate("() => ({anim: window.__APP__.state.animOn, phase: window.__APP__.state.animPhase, img: document.getElementById('map-canvas').toDataURL()})")
            time.sleep(0.35)
            off2 = page.evaluate("() => ({anim: window.__APP__.state.animOn, phase: window.__APP__.state.animPhase, img: document.getElementById('map-canvas').toDataURL()})")
            check(f"{tag}: Animate Flow Dots toggle stops motion", (not off1["anim"]) and off1["phase"] == off2["phase"] and off1["img"] == off2["img"], f"anim {off1['anim']} phase {off1['phase']} -> {off2['phase']}")
            page.click("#btn-power")
            page.click("#chk-anim")
            page.click("#btn-power-done")
            time.sleep(0.2)

            if shot:
                page.screenshot(path=str(SHOTS / shot))

            if tag == "desktop":
                page.click("#btn-power")
                page.click("#chk-all-on")
                page.click("#btn-power-done")
                time.sleep(0.5)
                stacked = page.evaluate("() => ({allOn: window.__APP__.state.allOn, tx: window.__APP__.state.txOn, anim: window.__APP__.state.animOn, plants: window.__APP__.state.plantsOn, fuel: window.__APP__.state.fuelFilter, badge: document.getElementById('badge-power').textContent.trim(), ngpl: window.__APP__.state.ngplOn})")
                check("desktop: All On stacked", stacked["allOn"] and stacked["tx"] and stacked["anim"] and stacked["plants"] and stacked["fuel"] == "All Fuels" and stacked["badge"] == "All On" and stacked["ngpl"], str(stacked))
                page.screenshot(path=str(SHOTS / "v110-desktop-all-on.png"))

            # pinch
            z0 = page.evaluate("() => window.__APP__.state.zoom")
            page.evaluate("""() => {
                const c = document.getElementById('map-canvas');
                const mk = (type, id, x, y) => c.dispatchEvent(new PointerEvent(type, {
                  pointerId: id, pointerType: 'touch', isPrimary: id === 1,
                  clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === 'pointerup' ? 0 : 1
                }));
                mk('pointerdown', 1, 420, 400);
                mk('pointerdown', 2, 620, 400);
                mk('pointermove', 1, 340, 400);
                mk('pointermove', 2, 700, 400);
                mk('pointerup', 1, 340, 400);
                mk('pointerup', 2, 700, 400);
            }""")
            time.sleep(0.2)
            z1 = page.evaluate("() => window.__APP__.state.zoom")
            check(f"{tag}: two-finger pinch increases zoom", z1 > z0 + 0.1, f"{z0:.3f} -> {z1:.3f}")
            page.evaluate("""() => {
                const c = document.getElementById('map-canvas');
                c.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, clientX: 500, clientY: 400, bubbles: true, cancelable: true }));
            }""")
            time.sleep(0.15)
            z2 = page.evaluate("() => window.__APP__.state.zoom")
            check(f"{tag}: trackpad ctrl+wheel pinch changes zoom", z2 > z1 + 0.02, f"{z1:.3f} -> {z2:.3f}")
            ctx.close()
        browser.close()

    print(f"Console errors: {len(console_errors)}")
    print(f"Page errors: {len(page_errors)}")
    print(f"Failed requests: {len(failed)}")
    print(f"HTTP >= 400 responses: {len(bad)}")
    for label, items in (("CONSOLE", console_errors), ("PAGE", page_errors), ("FAILED", failed), ("BAD", bad)):
        if items:
            print(label, items)
    failed_checks = [c for c in checks if not c[1]]
    print(f"Checks: {len(checks)-len(failed_checks)}/{len(checks)} passed")
    ok = not console_errors and not page_errors and not failed and not bad and not failed_checks
    print("V110 VERIFIED" if ok else "V110 FAILED")
    sys.exit(0 if ok else 1)

if __name__ == "__main__":
    main()
