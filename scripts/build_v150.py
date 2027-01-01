#!/usr/bin/env python3
"""Assemble preview-v150/app.js from src-v150, in the same order as v1.4.1."""
from pathlib import Path
root = Path(__file__).resolve().parents[1]
order = ["eia-browser-fetch.js", "eia-key-ui.js", "eia-live-merge.js",
         "01-core-state-data.js", "02-ui-legend-render.js",
         "03-insets-tooltips-drawers.js", "04-events-bootstrap.js"]
(root / "preview-v150/app.js").write_bytes(b"".join((root / "src-v150" / n).read_bytes() for n in order))
