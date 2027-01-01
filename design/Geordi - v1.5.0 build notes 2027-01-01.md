# Geordi - v1.5.0 build notes 2027-01-01

## Build
Lighter Power Grid Night Refresh, section 7 of "Power Grid NGPL Night Refresh Design Scope v1.0 2027-01-01.md", based on preview-v141.
- Preview: https://jay331-code.github.io/power-grid-ngpl/preview-v150/
- Source: src-v150/, assembled with python3 scripts/build_v150.py into preview-v150/app.js.
- Wrapper: US Power Grid NGPL Dashboard v1.5.0 2027-01-01.html
- Dark water #08090A and land #121A24; light water #B6CCE0 and land #FFFFFF, including insets.
- Title, headline numbers, and freshness line have no boxes in either theme; working panels keep their cards.
- Header gradient protects the header text. Quiet credits open Sources & Methodology.
- Existing 200 ms fades use cubic-bezier(0.22, 1, 0.36, 1); reduced motion remains disabled.
- Locked colors, data, layout, queries, EIA key flow, and live feeds unchanged. Deferred features not built.

## Tests
- Initial local full run of scripts/verify_v150.py: 296/299 passed.
- One failure was the overlap comparison: the bundled fallback data is older than the dashboard's latest 72 hours. The test now runs that comparison in a separate browser context with an earlier clock. The restored seven checks passed 7/7.
- Two failures remain: 768x1024 strain labels overlap in dark and light themes with current live data. The unchanged v1.4.1 preview shows exactly the same overlapping labels with the same data. Left unchanged.
- After a one-line credit-placement measurement fix, the new v1.5.0 checks passed 89/89 locally.

## WCAG contrast
Order is the order of the price and carbon ramps from low to high.
| Base | Price | Carbon | Flow direct | Flow over underlay |
|---|---|---|---|---|
| Dark water #08090A | 2.48, 6.76, 15.45, 7.07, 4.35 | 5.48, 3.84, 2.79, 2.16, 1.82 | 11.26 | 11.26 |
| Dark land #121A24 | 2.18, 5.94, 13.58, 6.22, 3.82 | 4.82, 3.38, 2.46, 1.90, 1.60 | 9.89 | 11.10 |
| Light water #B6CCE0 | 3.93, 1.35, 1.33, 1.92, 4.56 | 1.83, 2.60, 3.52, 4.50, 5.62 | 5.36 | 8.66 |
| Light land #FFFFFF | 6.50, 2.24, 1.24, 3.17, 7.54 | 3.02, 4.30, 5.81, 7.44, 9.29 | 8.87 | 8.87 |

## Other notes
- On iPad portrait, the credit is hidden when the open legend leaves insufficient room, as the spec allows.
- Light-theme amber strain headline number has 2.75:1 contrast over the zoomed header. Locked accent color unchanged.
- Screenshots for later review are saved locally as screenshots/v150-*.
- Pre-existing uncommitted changes were left alone.
- Review order: Jay first, then Troi, then Data.
