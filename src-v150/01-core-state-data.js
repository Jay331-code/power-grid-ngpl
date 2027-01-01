(() => {
  "use strict";

  const DEG = Math.PI / 180;
  const REDUCED_MOTION = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // =========================================================================
  // 1. ALBERS EQUAL-AREA CONIC PROJECTION (North America: 20N, 60N, 96W)
  // =========================================================================
  function makeAlbers(lon0Deg, lat0Deg, lat1Deg, lat2Deg) {
    const lon0 = lon0Deg * DEG;
    const phi0 = lat0Deg * DEG;
    const phi1 = lat1Deg * DEG;
    const phi2 = lat2Deg * DEG;
    const n = 0.5 * (Math.sin(phi1) + Math.sin(phi2));
    const C = Math.cos(phi1) * Math.cos(phi1) + 2 * n * Math.sin(phi1);
    const rho0 = Math.sqrt(Math.max(0, C - 2 * n * Math.sin(phi0))) / n;

    function project(lonDeg, latDeg) {
      const lam = lonDeg * DEG;
      const phi = Math.max(-85, Math.min(85, latDeg)) * DEG;
      const theta = n * (lam - lon0);
      const rad = Math.max(0, C - 2 * n * Math.sin(phi));
      const rho = Math.sqrt(rad) / n;
      const x = rho * Math.sin(theta);
      const y = -(rho0 - rho * Math.cos(theta)); // Canvas Y grows downward (north = negative)
      return [x, y];
    }

    function unproject(x, y) {
      const yn = -y;
      const dx = x;
      const dy = rho0 - yn;
      const rho = Math.hypot(dx, dy);
      const theta = Math.atan2(dx, dy);
      const lon = (lon0 + theta / n) / DEG;
      const sinPhi = Math.max(-1, Math.min(1, (C - (rho * n) * (rho * n)) / (2 * n)));
      const lat = Math.asin(sinPhi) / DEG;
      return [lon, lat];
    }

    return { project, unproject };
  }

  const NA_PROJ = makeAlbers(-96, 40, 20, 60);
  const AK_PROJ = makeAlbers(-154, 63, 55, 65);
  const HI_PROJ = makeAlbers(-157.5, 20.6, 18, 23);

  function projectRing(coords, proj) {
    const p = proj || NA_PROJ;
    const out = [];
    for (let i = 0; i < coords.length; i++) {
      const c0 = coords[i];
      const xy0 = p.project(c0[0], c0[1]);
      out.push(xy0[0], xy0[1]);
      if (i + 1 < coords.length) {
        const c1 = coords[i + 1];
        const dist = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]);
        if (dist > 0.4) {
          const steps = Math.min(64, Math.ceil(dist / 0.4));
          for (let s = 1; s < steps; s++) {
            const t = s / steps;
            const xy = p.project(c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t);
            out.push(xy[0], xy[1]);
          }
        }
      }
    }
    return new Float64Array(out);
  }

  // =========================================================================
  // 2. CROSS-BORDER SCHEMATIC TIE GEOMETRY (11 EIA-930 International Pairs)
  // =========================================================================
  const FOREIGN_BA_ANCHORS = {
    BCHA: [-122.8, 52.4],
    AESO: [-113.8, 53.0],
    SPC:  [-105.6, 52.2],
    MHEB: [-97.2,  52.2],
    IESO: [-81.6,  48.2],
    HQT:  [-72.0,  49.2],
    NBSO: [-66.0,  46.8],
    CEN:  [-106.5, 27.2],
  };

  // Non-overlapping quadratic paths: [usAnchor, borderCrossingPoint, foreignAnchor]
  // Control point is solved so the curve passes EXACTLY through borderCrossingPoint at t=0.5!
  const CROSS_BORDER_GEO = {
    "BPAT-BCHA": { us: [-120.4, 45.9], cross: [-122.2, 49.0], foreign: FOREIGN_BA_ANCHORS.BCHA },
    "NWMT-AESO": { us: [-111.4, 46.6], cross: [-112.4, 49.0], foreign: FOREIGN_BA_ANCHORS.AESO },
    "SWPP-SPC":  { us: [-101.6, 45.8], cross: [-103.5, 49.0], foreign: FOREIGN_BA_ANCHORS.SPC  },
    "MISO-MHEB": { us: [-95.6,  45.8], cross: [-97.1,  49.0], foreign: FOREIGN_BA_ANCHORS.MHEB },
    "MISO-IESO": { us: [-88.2,  44.8], cross: [-84.8,  46.6], foreign: FOREIGN_BA_ANCHORS.IESO },
    "NYIS-IESO": { us: [-76.2,  43.0], cross: [-79.1,  43.4], foreign: FOREIGN_BA_ANCHORS.IESO },
    "NYIS-HQT":  { us: [-74.8,  43.2], cross: [-74.1,  45.0], foreign: FOREIGN_BA_ANCHORS.HQT  },
    "ISNE-HQT":  { us: [-71.4,  43.2], cross: [-71.8,  45.0], foreign: FOREIGN_BA_ANCHORS.HQT  },
    "ISNE-NBSO": { us: [-69.6,  44.4], cross: [-67.8,  45.9], foreign: FOREIGN_BA_ANCHORS.NBSO },
    "CISO-CEN":  { us: [-118.4, 35.6], cross: [-115.6, 32.6], foreign: FOREIGN_BA_ANCHORS.CEN  },
    "ERCO-CEN":  { us: [-99.4,  31.4], cross: [-100.8, 28.9], foreign: FOREIGN_BA_ANCHORS.CEN  },
  };

  // =========================================================================
  // 2B. v1.3.0 DESIGN SPEC v1.1 PALETTES, BANDS & CONSTANTS
  // =========================================================================
  const FUEL_ORDER = ["Hydro", "Storage", "Natural Gas", "Other", "Wind", "Nuclear", "Solar", "Coal"];
  const FUEL_COLORS = {
    "Hydro":       { dark: "#3B82F6", light: "#1D4ED8", shape: "circle" },
    "Storage":     { dark: "#E879F9", light: "#C026D3", shape: "square" },
    "Natural Gas": { dark: "#FF8A3D", light: "#C2410C", shape: "circle" },
    "Other":       { dark: "#F5F5F5", light: "#334155", shape: "triangle" },
    "Wind":        { dark: "#4ADE80", light: "#15803D", shape: "triangle" },
    "Nuclear":     { dark: "#A78BFA", light: "#6D28D9", shape: "square" },
    "Solar":       { dark: "#FFF59D", light: "#A16207", shape: "square" },
    "Coal":        { dark: "#C2855A", light: "#78350F", shape: "circle" },
  };

  // Spec v1.2 flat opaque ramps
  // v1.4.1 Troi Design Revisions Spec v1.2: PRICE dark green -> light green -> yellow -> orange -> red
  const PRICE_BANDS = [
    { min: 0,   max: 25,       darkHex: "#145C36", lightHex: "#1D6B40", label: "0",    kwhLabel: "0.0" },
    { min: 25,  max: 50,       darkHex: "#4FA866", lightHex: "#72BE80", label: "25",   kwhLabel: "2.5" },
    { min: 50,  max: 100,      darkHex: "#F5E642", lightHex: "#F8EA50", label: "50",   kwhLabel: "5.0" },
    { min: 100, max: 200,      darkHex: "#ED7B20", lightHex: "#E96B35", label: "100",  kwhLabel: "10.0" },
    { min: 200, max: Infinity, darkHex: "#E52318", lightHex: "#A91024", label: "200+", kwhLabel: "20.0+" },
  ];

  // v1.4.1 Troi Design Revisions Spec v1.2: CARBON muted olive -> olive brown -> warm brown -> brown -> dark brown
  const CARBON_BANDS = [
    { min: 0,   max: 100,      darkHex: "#8E875D", lightHex: "#9D956C", label: "0" },
    { min: 100, max: 250,      darkHex: "#7C6B46", lightHex: "#8A7852", label: "100" },
    { min: 250, max: 450,      darkHex: "#6B5435", lightHex: "#7A6140", label: "250" },
    { min: 450, max: 650,      darkHex: "#5D4226", lightHex: "#6E4F30", label: "450" },
    { min: 650, max: Infinity, darkHex: "#55351F", lightHex: "#604027", label: "650+" },
  ];

  // Spec v1.2 7-step Net Flow magnitude ramp (strongest import -> balanced -> strongest export)
  const NET_FLOW_BANDS = [
    { id: "imp3", cls: "IMPORTING", label: ">30",   row: 0, darkHex: "#E87570", lightHex: "#D94B55" },
    { id: "imp2", cls: "IMPORTING", label: "15–30", row: 1, darkHex: "#B94348", lightHex: "#EF918B" },
    { id: "imp1", cls: "IMPORTING", label: ">5–15", row: 0, darkHex: "#802F3B", lightHex: "#F8C4C0" },
    { id: "bal",  cls: "BALANCED",  label: "±5",    row: 1, darkHex: "#394451", lightHex: "#C9D0D9" },
    { id: "exp1", cls: "EXPORTING", label: ">5–15", row: 0, darkHex: "#23458C", lightHex: "#BED3FA" },
    { id: "exp2", cls: "EXPORTING", label: "15–30", row: 1, darkHex: "#3266C8", lightHex: "#80A8F2" },
    { id: "exp3", cls: "EXPORTING", label: ">30",   row: 0, darkHex: "#5B8DF0", lightHex: "#3F6FDC" },
  ];

  const LANE_B_ORDER = ["ERCO", "CISO", "MISO", "SWPP", "NYIS", "ISNE"];
  const LANE_B_OPERATORS = new Set(LANE_B_ORDER);
  const LANE_B_NAMES = { ERCO: "ERCOT", CISO: "CAISO", MISO: "MISO", SWPP: "SPP", NYIS: "NYISO", ISNE: "ISO-NE" };
  const OPERATOR_CARBON_ALLOWED = new Set(LANE_B_ORDER);
  const STALE_THRESH_OP_FEED_MIN = 30;
  const LS_KEY_OP_LAST_GOOD = "pg_ngpl_v140_op_last_good";
  const PJM_DELAY_LABEL = "EIA-930 · about 1–2 h behind (fuel mix up to about 1 day)";
  const CANADIAN_PRICE_PROVS = {
    "Ontario": { id: "IESO", name: "IESO (Ontario)", centroid: [-85.0, 50.0] },
    "Alberta": { id: "AESO", name: "AESO (Alberta)", centroid: [-115.0, 54.5] },
  };

  const LS_KEY_LIVE = "pg_ngpl_v130_last_good_live";
  const LS_KEY_EIA = "pg_ngpl_v130_last_good_eia";
  const SS_KEY_LEG_COL = "pg_ngpl_v130_leg_collapsed";
  const SS_KEY_LEG_OVR = "pg_ngpl_v130_leg_overlays_open";
  const SS_KEY_LEG_PLT = "pg_ngpl_v130_leg_plants_open";
  const SS_KEY_PRICE_UNIT = "pg_ngpl_v131_price_unit";

  const STALE_THRESH_LIVE_MIN = 15;
  const STALE_THRESH_EIA_DEMAND_HR = 3;
  const STALE_THRESH_EIA_OTHER_HR = 48;
  const AUTO_REFRESH_MS = 30 * 60 * 1000;

  function resolveHelperUrl() {
    try {
      const qs = new URLSearchParams(window.location.search);
      const qh = qs.get("helper");
      if (qh) return qh;
    } catch (_) {}
    if (window.POWER_GRID_HELPER_URL) return window.POWER_GRID_HELPER_URL;
    return "https://power-grid-ngpl-amjh.vercel.app/api/live";
  }

  // =========================================================================
  // 3. STATE & DATA CACHES
  // =========================================================================
  function defaultLegendCollapsed() { return window.innerWidth <= 900; }
  function readSessionBool(key, fallback) {
    try {
      const v = sessionStorage.getItem(key);
      if (v === "1") return true;
      if (v === "0") return false;
    } catch (_) {}
    return fallback;
  }
  function writeSessionBool(key, val) {
    try { sessionStorage.setItem(key, val ? "1" : "0"); } catch (_) {}
  }

  const state = {
    theme: "dark",
    fillMode: "net_flow",  // net_flow | carbon | price | strain | off
    ngplOn: true,
    meteredOn: true,
    estimatedOn: false,
    allOn: false,
    txOn: false,
    animOn: !REDUCED_MOTION,
    priceUnit: (function() { try { const v = sessionStorage.getItem(SS_KEY_PRICE_UNIT); return v === "kwh" ? "kwh" : "mwh"; } catch(_) { return "mwh"; } })(),
    justClosedInsetUntil: 0,
    plantsOn: false,       // Spec: Plants OFF at first load
    plantsEverEnabled: false,
    selectedFuels: new Set(FUEL_ORDER), // All 8 selected on first enable
    plantsNearNgpl: false,
    dcOn: false,
    dcStatus: "All",
    dcNearNgpl: false,
    frameIdx: 0,
    isReplay: false,
    playing: false,
    playTimer: null,
    selectedNgplSeg: null,
    selectedFlow: null,
    hoveredFlow: null,
    drawerHistory: [],
    drawerOpenerEl: null,
    centerX: 0,
    centerY: 0,
    zoom: 1.6,
    fitZoom: 1.6,
    insetsHiddenByZoom: false,
    expandedInset: null,   // { which: "ak"|"hi", zoom: 1, panX: 0, panY: 0, inspected: null, openerEl: null }
    legendCollapsed: readSessionBool(SS_KEY_LEG_COL, defaultLegendCollapsed()),
    legendSavedBeforeDrawer: null,
    legOverlaysOpen: readSessionBool(SS_KEY_LEG_OVR, window.innerWidth > 1180),
    legPlantsOpen: readSessionBool(SS_KEY_LEG_PLT, !(window.innerWidth <= 1180 && window.innerWidth >= 901)),
    autoRefreshOn: false,  // Strictly OFF by default
    autoRefreshTimer: null,
    updating: false,
    liveFetchFailed: false,
    liveFetchError: null,
    eiaFetchFailed: false,
    eiaFetchError: null,
    eiaSourceMode: "bulk_fallback", // "browser_api" | "bulk_fallback"
    eiaKeyStatus: "no_key",         // "no_key" | "checking" | "saved" | "bad_key" | "unreachable"
    liveFetchCount: 0,
    eiaFetchCount: 0,
    animStartMs: performance.now(),
    animElapsedSec: 0,
    loaded: false,
  };

  const data = {
    borders: null,
    ngplSegments: null,
    ngplMarketZone: null,
    ngplStations: null,
    eia: null,
    live: null,
    estimatedFlows: null,
    plants: null,
    tx: null,
    dcs: null,
    refreshStatus: null,
    mismatchLog: null,
  };

  const cache = {
    usStates: [],
    akState: null,
    hiState: null,
    canadaProvinces: [],
    mexicoStates: [],
    subnationalBorders: [],
    countryBorders: [],
    akBorders: [],
    hiBorders: [],
    akTxLines: [],
    hiTxLines: [],
    akPlants: [],
    hiPlants: [],
    marketZone: [],
    ngplSegs: [],
    ngplStations: [],
    ngplStorage: [],
    txLines: [],
    corridorWires: {},
    corridorWireCount: 0,
    corridorWirePairs: 0,
    visibleCorridors: [],
    visibleTies: [],
    plants: [],
    dcs: [],
    visiblePlants: [],
    visibleDcs: [],
    visibleStations: [],
    visibleStorage: [],
    expandedVisiblePlants: [],
    noDataPatternDark: null,
    noDataPatternLight: null,
    negPatternDark: null,
    negPatternLight: null,
  };

  const canvas = document.getElementById("map-canvas");
  const ctx = canvas.getContext("2d");
  const akCanvas = document.getElementById("inset-ak");
  const akCtx = akCanvas.getContext("2d");
  const hiCanvas = document.getElementById("inset-hi");
  const hiCtx = hiCanvas.getContext("2d");
  const expCanvas = document.getElementById("inset-modal-canvas");
  const expCtx = expCanvas.getContext("2d");

  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  const BASE_SCALE = 340;
  const ZOOM_MIN = 0.25;
  const ZOOM_MAX = 6.2;

  function worldScale() { return BASE_SCALE * Math.pow(2, state.zoom); }
  function magnification() { return Math.pow(2, state.zoom - state.fitZoom); }
  function worldToScreen(mx, my) {
    const sc = worldScale();
    return [(mx - state.centerX) * sc + viewW * 0.5, (my - state.centerY) * sc + viewH * 0.5];
  }
  function screenToWorld(sx, sy) {
    const sc = worldScale();
    return [(sx - viewW * 0.5) / sc + state.centerX, (sy - viewH * 0.5) / sc + state.centerY];
  }
  function clampZoom(z) { return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)); }

  function updateInsetZoomVisibility(forceReset) {
    const mag = magnification();
    if (forceReset) {
      state.insetsHiddenByZoom = false;
    } else if (!state.insetsHiddenByZoom && mag >= 1.5) {
      state.insetsHiddenByZoom = true;
    } else if (state.insetsHiddenByZoom && mag <= 1.25) {
      state.insetsHiddenByZoom = false;
    }
    const stack = document.getElementById("inset-stack");
    if (stack) {
      stack.classList.toggle("zoom-hidden", state.insetsHiddenByZoom);
      stack.querySelectorAll(".inset-card").forEach(el => {
        el.tabIndex = state.insetsHiddenByZoom ? -1 : 0;
        el.setAttribute("aria-hidden", state.insetsHiddenByZoom ? "true" : "false");
      });
    }
    const showBtn = document.getElementById("btn-show-insets");
    if (showBtn) showBtn.hidden = !state.insetsHiddenByZoom;  // v1.4.1 item 8: restore tabs follow zoom hiding; manual hide state is preserved
    if (window.__applyInsetManualState) window.__applyInsetManualState();
  }

  function updateMobileUiOcclusion() {
    const stack = document.getElementById("inset-stack");
    const ctrls = document.getElementById("map-controls");
    const sheetOpen = !document.getElementById("fill-sheet").hidden;
    const popOpen = document.getElementById("pop-power").classList.contains("open") ||
                    document.getElementById("pop-dc").classList.contains("open");
    const legOpenMobile = viewW <= 600 && !state.legendCollapsed;
    const hide = viewW <= 600 && (sheetOpen || popOpen || legOpenMobile);
    if (stack) stack.classList.toggle("ui-hidden", hide);
    if (ctrls) ctrls.classList.toggle("ui-hidden", hide);
  }

  // v1.4.1 item 9: on iPhone and iPad portrait the AK/HI insets form one row at the bottom left.
  function narrowInsetRowActive() {
    return viewW <= 600 || (viewW <= 900 && viewH > viewW);
  }

  function layoutNarrowInsetRow() {
    const stack = document.getElementById("inset-stack");
    if (!stack) return;
    if (!narrowInsetRowActive()) { stack.style.bottom = ""; return; }
    const left = viewW <= 600 ? 12 : 24;
    let highestTop = Infinity;
    for (const id of ["map-controls", "btn-legend-reopen", "scrubber"]) {
      const el = document.getElementById(id);
      if (!el || el.hidden) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      // only elements that occupy the bottom-left horizontal area
      if (r.left > left + 240) continue;
      if (r.top < highestTop) highestTop = r.top;
    }
    if (!isFinite(highestTop)) highestTop = viewH - 12;
    stack.style.bottom = Math.max(8, viewH - highestTop + 12) + "px";
  }

  function fitNorthAmerica() {
    layoutNarrowInsetRow();

    const samplePts = [
      [-142, 68], [-96, 72], [-53, 52], [-66, 44],
      [-125, 49], [-118, 32], [-96, 14.5], [-86, 21], [-105, 20],
    ];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const pt of samplePts) {
      const xy = NA_PROJ.project(pt[0], pt[1]);
      if (xy[0] < minX) minX = xy[0];
      if (xy[0] > maxX) maxX = xy[0];
      if (xy[1] < minY) minY = xy[1];
      if (xy[1] > maxY) maxY = xy[1];
    }
    const hudEl = document.getElementById("hud-top");
    const hudH = hudEl ? hudEl.getBoundingClientRect().height : 100;
    const edge = viewW <= 600 ? 12 : 24;
    const topPad = hudH + edge + 10;
    let botPad = viewW <= 600 ? 96 : 86;
    if (narrowInsetRowActive()) {
      const stack = document.getElementById("inset-stack");
      if (stack) {
        const r = stack.getBoundingClientRect();
        if (r.height > 2) botPad = Math.max(botPad, viewH - r.top + 12);
      }
    }
    const availW = Math.max(200, viewW - edge * 2);
    const availH = Math.max(200, viewH - topPad - botPad);

    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const targetScale = Math.min(availW / spanX, availH / spanY) * 0.96;
    state.zoom = clampZoom(Math.log2(targetScale / BASE_SCALE));
    state.fitZoom = state.zoom;
    state.centerX = (minX + maxX) * 0.5;
    const verticalOffsetPx = (topPad - botPad) * 0.5;
    state.centerY = (minY + maxY) * 0.5 - verticalOffsetPx / worldScale();
    updateInsetZoomVisibility(true);
  }

  function zoomAround(sx, sy, newZoom, tx, ty) {
    if (state.expandedInset) return; // Underlying map cannot zoom while expanded panel is open
    const z = clampZoom(newZoom);
    const wx = screenToWorld(sx, sy);
    state.zoom = z;
    const sc = worldScale();
    const targetX = tx == null ? sx : tx;
    const targetY = ty == null ? sy : ty;
    state.centerX = wx[0] - (targetX - viewW * 0.5) / sc;
    state.centerY = wx[1] - (targetY - viewH * 0.5) / sc;
    updateInsetZoomVisibility(false);
    if (state.plantsOn) updateLegend();
    render();
  }

  function resize() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    canvas.style.width = viewW + "px";
    canvas.style.height = viewH + "px";

    const shortNote = viewW <= 600 ? "No live flow feed" : "No EIA-930 live flow feed.";
    const noteAk = document.getElementById("inset-note-ak");
    const noteHi = document.getElementById("inset-note-hi");
    if (noteAk) noteAk.textContent = shortNote;
    if (noteHi) noteHi.textContent = shortNote;

    // Keep Animate Flow Dots user-controlled on all viewports including iPhone
    if (!state.loaded) {
      fitNorthAmerica();
    }
    applyLegendCollapseDOM();
    updateMobileUiOcclusion();
    layoutNarrowInsetRow();
    if (window.__applyInsetManualState) window.__applyInsetManualState();
    render();
    if (state.expandedInset) renderExpandedInset();
  }

  // =========================================================================
  // 4. HELPERS & DATA MODEL (v1.3.0)
  // =========================================================================
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
    ));
  }
  function fmtNum(n) { return n == null || isNaN(n) ? "—" : Math.round(n).toLocaleString("en-US"); }
  function fmtGW(mw) { return mw == null || isNaN(mw) ? "—" : (mw / 1000).toFixed(1) + " GW"; }
  function fmtSignedMW(mw) {
    if (mw == null || isNaN(mw)) return "—";
    const sign = mw > 0 ? "+" : (mw < 0 ? "−" : "");
    return sign + Math.round(Math.abs(mw)).toLocaleString("en-US") + " MW";
  }
  function fmtPriceMwh(p) {
    if (p == null || isNaN(p)) return "—";
    const rounded = Math.round(p * 100) / 100;
    if (rounded === 0) return "$0.00";
    const sign = rounded < 0 ? "−" : "";
    const absStr = Math.abs(rounded).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return sign + "$" + absStr;
  }
  function fmtPriceKwh(p) {
    if (p == null || isNaN(p)) return "—";
    const v = p * 0.1;
    const rounded = Math.round(v * 1000) / 1000;
    if (rounded === 0) return "0.000¢";
    const sign = rounded < 0 ? "−" : "";
    return sign + Math.abs(rounded).toFixed(3) + "¢";
  }
  function fmtPriceUSD(p) { return fmtPriceMwh(p); }
  function fmtPrice(p) {
    return state.priceUnit === "kwh" ? fmtPriceKwh(p) : fmtPriceMwh(p);
  }
  function priceUnitLabel() {
    return state.priceUnit === "kwh" ? "¢/kWh" : "$/MWh";
  }
  function fmtPriceBoth(p) {
    if (state.priceUnit === "kwh") {
      return { primary: fmtPriceKwh(p) + "/kWh", secondary: fmtPriceMwh(p) + "/MWh" };
    }
    return { primary: fmtPriceMwh(p) + "/MWh", secondary: fmtPriceKwh(p) + "/kWh" };
  }

  // Spec v1.2 Section 5: Per-region WCAG contrast selection (#F1F5F9 vs #08090A) with opposite 95% halo
  function hexLuminance(hex) {
    if (!hex || typeof hex !== "string" || hex[0] !== "#" || hex.length < 7) return 0.1;
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const lin = c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }
  function adaptiveLabelColors(fillHex) {
    const L = hexLuminance(fillHex);
    const Llight = hexLuminance("#F1F5F9");
    const Ldark = hexLuminance("#08090A");
    const cLight = (Math.max(L, Llight) + 0.05) / (Math.min(L, Llight) + 0.05);
    const cDark = (Math.max(L, Ldark) + 0.05) / (Math.min(L, Ldark) + 0.05);
    if (cLight >= cDark) {
      return { text: "#F1F5F9", halo: "rgba(8, 9, 10, 0.95)" };
    }
    return { text: "#08090A", halo: "rgba(255, 255, 255, 0.95)" };
  }

  // Spec v1.2 Section 4: 7-step Net Flow magnitude classification (classify before rounding)
  function netFlowBand(rd) {
    if (!rd || rd.net_interchange_mw == null || rd.demand_mw == null || rd.demand_mw <= 0) return null;
    const pctSigned = (rd.net_interchange_mw / rd.demand_mw) * 100;
    const pctAbs = Math.abs(pctSigned);
    let idx = 3; // balanced (<= 5% inclusive)
    if (pctAbs > 5) {
      if (pctSigned < 0) {
        if (pctAbs > 30) idx = 0;
        else if (pctAbs >= 15) idx = 1;
        else idx = 2;
      } else {
        if (pctAbs > 30) idx = 6;
        else if (pctAbs >= 15) idx = 5;
        else idx = 4;
      }
    }
    return { band: NET_FLOW_BANDS[idx], pctAbs, pctSigned };
  }
  function fmtCTFromISO(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    try {
      const s = d.toLocaleString("en-US", {
        timeZone: "America/Chicago",
        month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
      });
      return s + " CT";
    } catch (_) {
      return iso;
    }
  }
  function fmtCTTimeFromISO(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    try {
      const s = d.toLocaleString("en-US", {
        timeZone: "America/Chicago",
        hour: "numeric", minute: "2-digit", hour12: true,
      });
      return s + " CT";
    } catch (_) {
      return fmtCTFromISO(iso);
    }
  }
  function fmtAgeShort(iso) {
    const mins = ageMinutes(iso);
    if (!isFinite(mins)) return null;
    if (mins < 1) return "<1m old";
    if (mins < 60) return Math.round(mins) + "m old";
    const hrs = mins / 60;
    if (hrs < 48) {
      const h = Math.floor(hrs);
      const m = Math.round(mins - h * 60);
      return m > 0 ? (h + "h " + m + "m old") : (h + "h old");
    }
    return Math.round(hrs / 24) + "d old";
  }
  function pjmDelayInfo(frame) {
    const tsUtc = frame && frame.ts_utc ? frame.ts_utc : null;
    const measuredAge = fmtAgeShort(tsUtc);
    const tsCt = fmtCTFromISO(tsUtc) || (frame && frame.ts_ct) || "";
    return {
      label: PJM_DELAY_LABEL,
      measuredAge: measuredAge || "",
      tsCt,
      fullText: PJM_DELAY_LABEL + (measuredAge ? (" · measured " + measuredAge) : ""),
    };
  }
  function parseEIAFrameDate(fr) {
    if (!fr || !fr.ts_utc) return null;
    const d = new Date(fr.ts_utc);
    return isNaN(d.getTime()) ? null : d;
  }

  // Spec Item 5 & Decision 1: Balanced = net interchange within 5% of demand
  function netFlowClass(rd) {
    if (!rd || rd.net_interchange_mw == null || rd.demand_mw == null || rd.demand_mw <= 0) return null;
    const ratio = rd.net_interchange_mw / rd.demand_mw;
    if (ratio > 0.05) return "EXPORTING";
    if (ratio < -0.05) return "IMPORTING";
    return "BALANCED";
  }
  function flowStateOf(rd) {
    const cls = netFlowClass(rd);
    if (!cls) return "No Data";
    return cls === "EXPORTING" ? "Exporting" : (cls === "IMPORTING" ? "Importing" : "Balanced");
  }

  function meteredShown() { return state.meteredOn; }
  function estimatedShown() { return state.estimatedOn && !!data.estimatedFlows; }
  function strainShown() { return state.fillMode === "strain"; }

  function currentFrame() {
    if (!data.eia || !data.eia.frames || !data.eia.frames.length) return null;
    return data.eia.frames[Math.min(state.frameIdx, data.eia.frames.length - 1)];
  }

  // Per-region last-good operator cache (Lane B Condition 4: isolated per-feed fallback)
  let opLastGood = (function() {
    try {
      const raw = localStorage.getItem(LS_KEY_OP_LAST_GOOD);
      return raw ? JSON.parse(raw) : {};
    } catch (_) { return {}; }
  })();

  function recordOpLastGood(live) {
    if (!live || !live.markets) return;
    let changed = false;
    for (const rid of LANE_B_ORDER) {
      const m = live.markets[rid];
      if (!m) continue;
      if (!opLastGood[rid]) opLastGood[rid] = {};
      if (m.load_mw != null && m.load_mw > 0 && m.load_ts_utc && m.load_status !== "error" && ageMinutes(m.load_ts_utc) <= STALE_THRESH_OP_FEED_MIN) {
        opLastGood[rid].load = {
          load_mw: m.load_mw,
          load_ts_utc: m.load_ts_utc,
          load_ts_ct: m.load_ts_ct || fmtCTFromISO(m.load_ts_utc),
          load_ts_ct_time: m.load_ts_ct_time || fmtCTTimeFromISO(m.load_ts_utc),
          name: m.name || LANE_B_NAMES[rid] || rid,
          interval_label: m.interval_label || "5-min",
          source: m.source || ("gridstatus · " + (m.name || rid)),
        };
        changed = true;
      }
      if (m.carbon && m.carbon.carbon_g_kwh != null && m.fuel_ts_utc && m.fuel_status !== "error" && ageMinutes(m.fuel_ts_utc) <= STALE_THRESH_OP_FEED_MIN) {
        opLastGood[rid].fuel = {
          carbon: m.carbon,
          fuel_ts_utc: m.fuel_ts_utc,
          fuel_ts_ct: m.fuel_ts_ct || fmtCTFromISO(m.fuel_ts_utc),
          fuel_ts_ct_time: m.fuel_ts_ct_time || fmtCTTimeFromISO(m.fuel_ts_utc),
          name: m.name || LANE_B_NAMES[rid] || rid,
          interval_label: m.interval_label || "5-min",
          source: m.source || ("gridstatus · " + (m.name || rid)),
        };
        changed = true;
      }
    }
    if (changed) {
      try { localStorage.setItem(LS_KEY_OP_LAST_GOOD, JSON.stringify(opLastGood)); } catch (_) {}
    }
  }

  function classifyLiveStrain(demand, forecast, p72) {
    const ratioFc = forecast > 0 ? (demand / forecast) : 0.0;
    const ratioPk = p72 > 0 ? (demand / p72) : 0.0;
    if (ratioFc >= 1.05 || ratioPk >= 0.96) return "high";
    if (ratioFc >= 1.015 || ratioPk >= 0.90) return "elevated";
    return "normal";
  }

  function region72hPeak(rid) {
    let peak = 0;
    const frames = (data.eia && data.eia.frames) || [];
    for (let i = 0; i < frames.length; i++) {
      const r = frames[i] && frames[i].regions && frames[i].regions[rid];
      if (r && r.demand_mw > peak) peak = r.demand_mw;
    }
    return peak;
  }

  // Plan v2.1: Demand & Strain per region (Lane B 6 operators 5-min for "now", Lane A PJM via EIA-930, replay stays hourly EIA)
  function getRegionDemandAndStrain(rid, frame) {
    const rd = frame && frame.regions ? frame.regions[rid] : null;
    if (!state.isReplay && LANE_B_OPERATORS.has(rid)) {
      const m = data.live && data.live.markets ? data.live.markets[rid] : null;
      const opName = (m && m.name) || LANE_B_NAMES[rid] || rid;
      const loadAge = m && m.load_ts_utc ? ageMinutes(m.load_ts_utc) : Infinity;
      const loadFresh = !!(m && m.load_mw != null && m.load_mw > 0 && m.load_ts_utc && m.load_status !== "error" && loadAge <= STALE_THRESH_OP_FEED_MIN);
      if (loadFresh) {
        const fc = rd && rd.forecast_mw > 0 ? rd.forecast_mw : 0;
        const p72 = Math.max(region72hPeak(rid), m.load_mw);
        const vsFc = fc > 0 ? Math.round(((m.load_mw - fc) / fc) * 1000) / 10 : null;
        const pctPk = p72 > 0 ? Math.round((m.load_mw / p72) * 1000) / 10 : null;
        const tsTime = m.load_ts_ct_time || fmtCTTimeFromISO(m.load_ts_utc);
        return {
          demand_mw: m.load_mw,
          forecast_mw: fc || null,
          vs_forecast_pct: vsFc,
          pct_of_72h_peak: pctPk,
          strain: classifyLiveStrain(m.load_mw, fc, p72),
          source: opName,
          intervalLabel: m.interval_label || "5-min",
          sourceLabel: opName + " · " + (m.interval_label || "5-min") + " · " + (tsTime || ""),
          isOperator: true,
          isStale: false,
          fallbackKind: null,
          statusTag: "LIVE",
          tsUtc: m.load_ts_utc,
          tsCt: tsTime,
          tsCtFull: m.load_ts_ct || fmtCTFromISO(m.load_ts_utc),
          ageMin: Math.round(loadAge * 10) / 10,
          ageText: fmtAgeShort(m.load_ts_utc),
          pjmDelayLabel: null,
          reason: null,
        };
      }
      // Per-feed fallback: last-good operator data first, then EIA-930 (both labeled amber STALE)
      const lg = opLastGood[rid] && opLastGood[rid].load;
      if (lg && lg.load_mw > 0) {
        const fc = rd && rd.forecast_mw > 0 ? rd.forecast_mw : 0;
        const p72 = Math.max(region72hPeak(rid), lg.load_mw);
        const vsFc = fc > 0 ? Math.round(((lg.load_mw - fc) / fc) * 1000) / 10 : null;
        const pctPk = p72 > 0 ? Math.round((lg.load_mw / p72) * 1000) / 10 : null;
        const tsTime = lg.load_ts_ct_time || fmtCTTimeFromISO(lg.load_ts_utc);
        return {
          demand_mw: lg.load_mw,
          forecast_mw: fc || null,
          vs_forecast_pct: vsFc,
          pct_of_72h_peak: pctPk,
          strain: classifyLiveStrain(lg.load_mw, fc, p72),
          source: opName,
          intervalLabel: lg.interval_label || "5-min",
          sourceLabel: opName + " · STALE · " + (tsTime || ""),
          isOperator: true,
          isStale: true,
          fallbackKind: "last_good",
          statusTag: "STALE",
          tsUtc: lg.load_ts_utc,
          tsCt: tsTime,
          tsCtFull: lg.load_ts_ct || fmtCTFromISO(lg.load_ts_utc),
          ageMin: Math.round(ageMinutes(lg.load_ts_utc) * 10) / 10,
          ageText: fmtAgeShort(lg.load_ts_utc),
          pjmDelayLabel: null,
          reason: (m && (m.feed_reason || m.reason)) || (loadAge > STALE_THRESH_OP_FEED_MIN && isFinite(loadAge) ? ("Feed " + Math.round(loadAge) + "m old") : "Operator feed unavailable"),
        };
      }
      if (rd) {
        const tsCtFull = (frame && (fmtCTFromISO(frame.ts_utc) || frame.ts_ct)) || "";
        return {
          demand_mw: rd.demand_mw,
          forecast_mw: rd.forecast_mw,
          vs_forecast_pct: rd.vs_forecast_pct,
          pct_of_72h_peak: rd.pct_of_72h_peak,
          strain: rd.strain,
          source: "EIA-930",
          intervalLabel: "hourly",
          sourceLabel: opName + " · STALE · EIA fallback · " + tsCtFull,
          isOperator: false,
          isStale: true,
          fallbackKind: "eia_fallback",
          statusTag: "STALE · EIA",
          tsUtc: frame ? frame.ts_utc : null,
          tsCt: tsCtFull,
          tsCtFull,
          ageMin: frame ? Math.round(ageMinutes(frame.ts_utc) * 10) / 10 : null,
          ageText: frame ? fmtAgeShort(frame.ts_utc) : null,
          pjmDelayLabel: null,
          reason: (m && (m.feed_reason || m.reason)) || (loadAge > STALE_THRESH_OP_FEED_MIN && isFinite(loadAge) ? ("Feed " + Math.round(loadAge) + "m old") : "Operator feed unavailable"),
        };
      }
      return null;
    }
    if (!rd) return null;
    const tsCtFull = (frame && (fmtCTFromISO(frame.ts_utc) || frame.ts_ct)) || "";
    const isPjm = rid === "PJM";
    const pjm = isPjm ? pjmDelayInfo(frame) : null;
    return {
      demand_mw: rd.demand_mw,
      forecast_mw: rd.forecast_mw,
      vs_forecast_pct: rd.vs_forecast_pct,
      pct_of_72h_peak: rd.pct_of_72h_peak,
      strain: rd.strain,
      source: "EIA-930",
      intervalLabel: "hourly",
      sourceLabel: isPjm ? ("PJM · " + pjm.fullText) : ("EIA-930 · " + tsCtFull),
      isOperator: false,
      isStale: false,
      fallbackKind: null,
      statusTag: state.isReplay ? "REPLAY" : "EIA-930",
      tsUtc: frame ? frame.ts_utc : null,
      tsCt: tsCtFull,
      tsCtFull,
      ageMin: frame ? Math.round(ageMinutes(frame.ts_utc) * 10) / 10 : null,
      ageText: frame ? fmtAgeShort(frame.ts_utc) : null,
      pjmDelayLabel: pjm ? pjm.label : null,
      reason: null,
    };
  }

  // Plan v2.1: Carbon & Fuel Mix per region (Lane B 6 operators 5-min for "now", Lane A PJM via EIA-930, replay stays hourly EIA)
  function getRegionCarbon(rid, frame) {
    const rd = frame && frame.regions ? frame.regions[rid] : null;
    if (!state.isReplay && LANE_B_OPERATORS.has(rid)) {
      const m = data.live && data.live.markets ? data.live.markets[rid] : null;
      const opName = (m && m.name) || LANE_B_NAMES[rid] || rid;
      const fuelAge = m && m.fuel_ts_utc ? ageMinutes(m.fuel_ts_utc) : Infinity;
      const fuelFresh = !!(m && m.carbon && m.carbon.carbon_g_kwh != null && m.fuel_ts_utc && m.fuel_status !== "error" && fuelAge <= STALE_THRESH_OP_FEED_MIN);
      if (fuelFresh) {
        const tsTime = m.fuel_ts_ct_time || fmtCTTimeFromISO(m.fuel_ts_utc);
        return {
          value: m.carbon.carbon_g_kwh,
          byFuel: m.carbon.by_fuel || [],
          fuelMixPct: m.carbon.fuel_mix_pct || null,
          source: opName + " · " + (m.interval_label || "5-min"),
          sourceLabel: opName + " · " + (m.interval_label || "5-min") + " · " + (tsTime || ""),
          isOperator: true,
          isStale: false,
          fallbackKind: null,
          statusTag: "LIVE",
          tsUtc: m.fuel_ts_utc,
          tsCt: tsTime,
          tsCtFull: m.fuel_ts_ct || fmtCTFromISO(m.fuel_ts_utc),
          ageMin: Math.round(fuelAge * 10) / 10,
          ageText: fmtAgeShort(m.fuel_ts_utc),
          fallbackNote: null,
          pjmDelayLabel: null,
        };
      }
      // Per-feed fallback: last-good operator fuel mix first, then EIA-930 (both labeled amber STALE)
      const lg = opLastGood[rid] && opLastGood[rid].fuel;
      if (lg && lg.carbon && lg.carbon.carbon_g_kwh != null) {
        const tsTime = lg.fuel_ts_ct_time || fmtCTTimeFromISO(lg.fuel_ts_utc);
        return {
          value: lg.carbon.carbon_g_kwh,
          byFuel: lg.carbon.by_fuel || [],
          fuelMixPct: lg.carbon.fuel_mix_pct || null,
          source: opName + " · STALE",
          sourceLabel: opName + " · STALE · " + (tsTime || ""),
          isOperator: true,
          isStale: true,
          fallbackKind: "last_good",
          statusTag: "STALE",
          tsUtc: lg.fuel_ts_utc,
          tsCt: tsTime,
          tsCtFull: lg.fuel_ts_ct || fmtCTFromISO(lg.fuel_ts_utc),
          ageMin: Math.round(ageMinutes(lg.fuel_ts_utc) * 10) / 10,
          ageText: fmtAgeShort(lg.fuel_ts_utc),
          fallbackNote: "STALE (last good)",
          pjmDelayLabel: null,
        };
      }
      if (rd && rd.carbon_g_kwh != null) {
        const tsCtFull = fmtCTFromISO(frame.ts_utc) || frame.ts_ct;
        return {
          value: rd.carbon_g_kwh,
          byFuel: rd.carbon_by_fuel || [],
          fuelMixPct: rd.fuel_mix_pct || null,
          source: "EIA-930",
          sourceLabel: opName + " · STALE · EIA fallback · " + tsCtFull,
          isOperator: false,
          isStale: true,
          fallbackKind: "eia_fallback",
          statusTag: "STALE · EIA",
          tsUtc: frame.ts_utc,
          tsCt: tsCtFull,
          tsCtFull,
          ageMin: Math.round(ageMinutes(frame.ts_utc) * 10) / 10,
          ageText: fmtAgeShort(frame.ts_utc),
          fallbackNote: "STALE · EIA fallback",
          pjmDelayLabel: null,
        };
      }
      return null;
    }
    if (rd && rd.carbon_g_kwh != null) {
      const tsCtFull = fmtCTFromISO(frame.ts_utc) || frame.ts_ct;
      const isPjm = rid === "PJM";
      const pjm = isPjm ? pjmDelayInfo(frame) : null;
      return {
        value: rd.carbon_g_kwh,
        byFuel: rd.carbon_by_fuel || [],
        fuelMixPct: rd.fuel_mix_pct || null,
        source: "EIA-930",
        sourceLabel: isPjm ? ("PJM · " + pjm.fullText) : ("EIA-930 · " + tsCtFull),
        isOperator: false,
        isStale: false,
        fallbackKind: null,
        statusTag: state.isReplay ? "REPLAY" : "EIA-930",
        tsUtc: frame.ts_utc,
        tsCt: tsCtFull,
        tsCtFull,
        ageMin: Math.round(ageMinutes(frame.ts_utc) * 10) / 10,
        ageText: fmtAgeShort(frame.ts_utc),
        fallbackNote: null,
        pjmDelayLabel: pjm ? pjm.label : null,
      };
    }
    return null;
  }

  function getRegionFeedHealth(rid, mode, frame) {
    const info = mode === "carbon" ? getRegionCarbon(rid, frame) : getRegionDemandAndStrain(rid, frame);
    const name = LANE_B_NAMES[rid] || (rid === "PJM" ? "PJM" : rid);
    if (!info) return { rid, name, status: "stale", badge: "NO DATA", text: "Unavailable", isStale: true };
    if (rid === "PJM") {
      const pjm = pjmDelayInfo(frame);
      return { rid, name: "PJM", status: "eia", badge: "EIA-930", text: pjm.fullText, isStale: false };
    }
    if (info.isOperator && !info.isStale) {
      return { rid, name, status: "ok", badge: "5-min", text: (info.tsCt || "") + (info.ageText ? (" · " + info.ageText) : ""), isStale: false };
    }
    return {
      rid,
      name,
      status: "stale",
      badge: info.fallbackKind === "eia_fallback" ? "STALE · EIA" : "STALE",
      text: info.fallbackKind === "eia_fallback" ? "EIA fallback" : (info.tsCt || "last good"),
      isStale: true,
    };
  }

  // Spec Item A: Wholesale price per region (USD/MWh; CAD converted via Bank of Canada FXCADUSD)
  function getRegionPrice(rid) {
    if (state.isReplay) return null; // No historical 5-min price archive for replay hours
    if (!data.live || !data.live.markets) return null;
    const m = data.live.markets[rid];
    if (!m || m.price_usd_mwh == null) return null;
    return m;
  }

  function ageMinutes(iso) {
    if (!iso) return Infinity;
    const t = new Date(iso).getTime();
    if (isNaN(t)) return Infinity;
    return (Date.now() - t) / 60000;
  }

  function getLiveFreshness() {
    if (!data.live) {
      return state.liveFetchFailed
        ? { tag: "STALE", cls: "tag-stale", time: "", stale: true, unavailable: true }
        : { tag: "LOADING", cls: "tag-eia", time: "", stale: false, unavailable: false };
    }
    const ms = Object.values(data.live.markets || {}).filter(m => m && m.price_ts_utc);
    let newest = null, oldest = null;
    for (const m of ms) {
      const t = new Date(m.price_ts_utc).getTime();
      if (isNaN(t)) continue;
      if (newest == null || t > newest) newest = t;
      if (oldest == null || t < oldest) oldest = t;
    }
    const newestIso = newest ? new Date(newest).toISOString() : data.live.fetched_utc;
    const ageMin = ageMinutes(newestIso);
    const isStale = state.liveFetchFailed || ageMin > STALE_THRESH_LIVE_MIN;
    return {
      tag: isStale ? "STALE" : "LIVE",
      cls: isStale ? "tag-stale" : "tag-live",
      time: fmtCTFromISO(newestIso) || data.live.fetched_ct || "",
      oldestTime: oldest ? fmtCTFromISO(new Date(oldest).toISOString()) : null,
      stale: isStale,
      unavailable: false,
    };
  }

  function getEiaFreshness(kind) {
    const fr = currentFrame();
    if (!data.eia || !fr) {
      return state.eiaFetchFailed
        ? { tag: "STALE · EIA", cls: "tag-stale", time: "", stale: true, unavailable: true, isFallback: false }
        : { tag: "LOADING", cls: "tag-eia", time: "", stale: false, unavailable: false, isFallback: false };
    }
    const isFallback = state.eiaSourceMode !== "browser_api";
    if (isFallback) {
      const isStale = state.eiaFetchFailed;
      return {
        tag: isStale ? "STALE · EIA" : "EIA",
        cls: isStale ? "tag-stale" : "tag-eia tag-fallback",
        time: isStale ? (fmtCTFromISO(fr.ts_utc) || fr.ts_ct || "") : ": bulk fallback, ~24 h behind",
        fullFallbackText: "EIA: bulk fallback, ~24 h behind",
        isFallback: !isStale,
        stale: isStale,
        unavailable: false,
      };
    }
    const tsIso = fr.ts_utc;
    const ageHr = ageMinutes(tsIso) / 60;
    const thresh = kind === "demand" ? STALE_THRESH_EIA_DEMAND_HR : STALE_THRESH_EIA_OTHER_HR;
    const isStale = state.eiaFetchFailed || ageHr > thresh;
    return {
      tag: isStale ? "STALE · EIA" : "EIA HOURLY",
      cls: isStale ? "tag-stale" : "tag-live",
      time: fmtCTFromISO(tsIso) || fr.ts_ct || "",
      isFallback: false,
      stale: isStale,
      unavailable: false,
    };
  }

  function getActiveFillFreshness() {
    if (!state.loaded) return { tag: "LOADING", cls: "tag-eia", time: "", stale: false };
    if (state.fillMode === "off") return { tag: "STATIC", cls: "tag-eia", time: "No region fill", stale: false };
    if (state.isReplay) {
      const fr = currentFrame();
      return { tag: "REPLAY", cls: "tag-replay", time: fr ? (fmtCTFromISO(fr.ts_utc) || fr.ts_ct) : "", stale: false };
    }
    if (state.fillMode === "price") return getLiveFreshness();
    if (state.fillMode === "carbon" || state.fillMode === "strain") {
      const fr = currentFrame();
      const eiaF = getEiaFreshness(state.fillMode === "strain" ? "demand" : "other");
      const liveCount = LANE_B_ORDER.filter(r => {
        const h = getRegionFeedHealth(r, state.fillMode, fr);
        return h.status === "ok";
      }).length;
      if (liveCount > 0 && data.eia) {
        const eiaPart = eiaF.isFallback ? "EIA: bulk fallback, ~24 h behind" : ("EIA " + eiaF.time);
        return {
          tag: "MIXED SOURCES",
          cls: "tag-mixed",
          time: liveCount + "/6 ISOs 5-min · PJM & 6 regions " + eiaPart,
          stale: false,
        };
      }
      return eiaF;
    }
    // net_flow -> EIA-930
    return getEiaFreshness("other");
  }

  function pairKey(a, b) { return a < b ? a + "|" + b : b + "|" + a; }

  function pointInLonLatRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi + 1e-12) + xi)) inside = !inside;
    }
    return inside;
  }

  function buildStateIndexFromBorders(usStates) {
    const out = [];
    for (const st of usStates) {
      if (st.name === "Alaska" || st.name === "Hawaii") continue;
      let minLon = 180, maxLon = -180, minLat = 90, maxLat = -90;
      const rings = [];
      for (const poly of st.polygons) {
        const outer = poly[0];
        if (!outer || outer.length < 3) continue;
        rings.push(outer);
        for (const pt of outer) {
          if (pt[0] < minLon) minLon = pt[0];
          if (pt[0] > maxLon) maxLon = pt[0];
          if (pt[1] < minLat) minLat = pt[1];
          if (pt[1] > maxLat) maxLat = pt[1];
        }
      }
      out.push({ name: st.name, minLon, maxLon, minLat, maxLat, rings });
    }
    return out;
  }

  function regionAt(lon, lat, stateIndex, stateToRegion) {
    for (const st of stateIndex) {
      if (lon < st.minLon || lon > st.maxLon || lat < st.minLat || lat > st.maxLat) continue;
      for (const ring of st.rings) {
        if (pointInLonLatRing(lon, lat, ring)) return stateToRegion[st.name] || null;
      }
    }
    return null;
  }

  function lineLengthDeg(coords) {
    let sum = 0;
    for (let i = 1; i < coords.length; i++) {
      sum += Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
    }
    return sum;
  }

  function clipToCorridorBand(coords, regs, a, b) {
    let crossIdx = -1;
    for (let i = 0; i < regs.length - 1; i++) {
      if ((regs[i] === a && regs[i + 1] === b) || (regs[i] === b && regs[i + 1] === a)) {
        crossIdx = i;
        break;
      }
    }
    if (crossIdx < 0) return { coords, regs };
    let lo = crossIdx, hi = crossIdx + 1;
    let dLo = 0, dHi = 0;
    const maxReach = 3.2;
    while (lo > 0 && (regs[lo - 1] === a || regs[lo - 1] === b)) {
      const step = Math.hypot(coords[lo][0] - coords[lo - 1][0], coords[lo][1] - coords[lo - 1][1]);
      if (dLo + step > maxReach) break;
      dLo += step;
      lo -= 1;
    }
    while (hi < coords.length - 1 && (regs[hi + 1] === a || regs[hi + 1] === b)) {
      const step = Math.hypot(coords[hi + 1][0] - coords[hi][0], coords[hi + 1][1] - coords[hi][1]);
      if (dHi + step > maxReach) break;
      dHi += step;
      hi += 1;
    }
    return { coords: coords.slice(lo, hi + 1), regs: regs.slice(lo, hi + 1) };
  }

  function orientCoords(coords, regs, startRegion) {
    const firstA = regs.indexOf(startRegion);
    const lastA = regs.lastIndexOf(startRegion);
    if (firstA < 0) return coords;
    const firstOther = regs.findIndex(r => r && r !== startRegion);
    if (firstOther >= 0 && firstOther < firstA && lastA > firstOther) return coords.slice().reverse();
    return coords;
  }

  function buildCorridorWires(txGeo, usStates, stateToRegion) {
    const stateIndex = buildStateIndexFromBorders(usStates);
    const byPair = {};
    for (const f of txGeo.features) {
      const v = Number((f.properties && f.properties.v) || 230);
      const geom = f.geometry;
      if (!geom) continue;
      const parts = geom.type === "LineString" ? [geom.coordinates]
        : (geom.type === "MultiLineString" ? geom.coordinates : []);
      for (const coords of parts) {
        if (!coords || coords.length < 2) continue;
        // Skip Alaska/Hawaii lines for Lower-48 corridor wires
        if (coords[0][1] > 50 || coords[0][1] < 24 || coords[0][0] < -126) continue;
        const regs = coords.map(pt => regionAt(pt[0], pt[1], stateIndex, stateToRegion));
        const seen = [];
        for (const r of regs) if (r && seen.indexOf(r) < 0) seen.push(r);
        if (seen.length < 2) continue;
        for (let i = 0; i < seen.length; i++) {
          for (let j = i + 1; j < seen.length; j++) {
            const a = seen[i], b = seen[j];
            let crosses = false;
            for (let k = 0; k < regs.length - 1; k++) {
              if ((regs[k] === a && regs[k + 1] === b) || (regs[k] === b && regs[k + 1] === a)) {
                crosses = true;
                break;
              }
            }
            if (!crosses) continue;
            const clipped = clipToCorridorBand(coords, regs, a, b);
            if (clipped.coords.length < 2) continue;
            const len = lineLengthDeg(clipped.coords);
            if (len < 0.08) continue;
            const key = pairKey(a, b);
            const firstReg = a < b ? a : b;
            const oriented = orientCoords(clipped.coords, clipped.regs, firstReg);
            const path = projectRing(oriented, NA_PROJ);
            const mid = oriented[Math.floor(oriented.length / 2)];
            (byPair[key] = byPair[key] || []).push({
              path, v, len, startRegion: firstReg, midLon: mid[0], midLat: mid[1],
            });
          }
        }
      }
    }
    const kept = {};
    let totalWires = 0;
    for (const key of Object.keys(byPair)) {
      const list = byPair[key].sort((x, y) => (y.v - x.v) || (y.len - x.len));
      const picked = [];
      for (const w of list) {
        if (picked.length >= 5) break;
        const tooClose = picked.some(p => Math.hypot(p.midLon - w.midLon, p.midLat - w.midLat) < 0.45);
        if (tooClose && picked.length >= 2) continue;
        picked.push(w);
      }
      if (picked.length) {
        kept[key] = picked;
        totalWires += picked.length;
      }
    }
    // Snap SW|SWPP to real 230 kV+ transmission lines along the NM/TX/OK border if split across features
    if (!kept["SW|SWPP"] || !kept["SW|SWPP"].length) {
      const borderCands = [];
      for (const f of txGeo.features) {
        const g = f.geometry;
        if (!g) continue;
        const lines = g.type === "LineString" ? [g.coordinates] : (g.type === "MultiLineString" ? g.coordinates : []);
        for (const coords of lines) {
          if (!coords || coords.length < 2) continue;
          const p0 = coords[0], p1c = coords[coords.length - 1];
          const midLon = (p0[0] + p1c[0]) * 0.5, midLat = (p0[1] + p1c[1]) * 0.5;
          if (midLon >= -106.5 && midLon <= -101.0 && midLat >= 31.0 && midLat <= 38.0) {
            const len = lineLengthDeg(coords);
            if (len >= 0.25) {
              const ordered = p0[0] <= p1c[0] ? coords : coords.slice().reverse();
              borderCands.push({ path: projectRing(ordered, NA_PROJ), v: Number((f.properties && f.properties.VOLTAGE) || 230), len, startRegion: "SW", midLon, midLat });
            }
          }
        }
      }
      borderCands.sort((a, b) => (b.v - a.v) || (b.len - a.len));
      if (borderCands.length) {
        kept["SW|SWPP"] = borderCands.slice(0, 3);
        totalWires += kept["SW|SWPP"].length;
      }
    }
    cache.corridorWires = kept;
    cache.corridorWireCount = totalWires;
    cache.corridorWirePairs = Object.keys(kept).length;
  }

  function reversePath(path) {
    const out = new Float64Array(path.length);
    for (let i = 0, j = path.length - 2; i < path.length; i += 2, j -= 2) {
      out[i] = path[j];
      out[i + 1] = path[j + 1];
    }
    return out;
  }

  function pointAlongPath(path, t) {
    const n = path.length / 2;
    if (n <= 1) return [path[0] || 0, path[1] || 0];
    let total = 0;
    const cum = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      total += Math.hypot(path[i * 2] - path[(i - 1) * 2], path[i * 2 + 1] - path[(i - 1) * 2 + 1]);
      cum[i] = total;
    }
    if (total === 0) return [path[0], path[1]];
    const target = t * total;
    for (let i = 1; i < n; i++) {
      if (cum[i] >= target) {
        const seg = cum[i] - cum[i - 1] || 1;
        const f = (target - cum[i - 1]) / seg;
        return [
          path[(i - 1) * 2] + (path[i * 2] - path[(i - 1) * 2]) * f,
          path[(i - 1) * 2 + 1] + (path[i * 2 + 1] - path[(i - 1) * 2 + 1]) * f,
        ];
      }
    }
    return [path[path.length - 2], path[path.length - 1]];
  }


  // =========================================================================
  // 5. ON-DEMAND DATA LOADING, CACHE-BUSTING & STALE PERSISTENCE
  // =========================================================================
  function fetchFreshJSON(url) {
    const sep = url.includes("?") ? "&" : "?";
    return fetch(url + sep + "_t=" + Date.now(), { cache: "no-store" }).then(r => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function loadSavedJSON(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }
  function saveJSON(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (_) {}
  }

  async function pullLiveFeed(opts) {
    const helperUrl = resolveHelperUrl();
    state.liveFetchCount += 1;
    try {
      const live = await fetchFreshJSON(helperUrl);
      if (!live || !live.markets) throw new Error("Malformed live payload");
      data.live = live;
      recordOpLastGood(live);
      state.liveFetchFailed = false;
      state.liveFetchError = null;
      saveJSON(LS_KEY_LIVE, live);
      return true;
    } catch (err) {
      // If default same-origin /api/live is absent on static host (404) and we have no localStorage yet,
      // try bundled snapshot data/live_markets.json unless explicitly forced to fail via ?helper=
      const hasCustomHelper = !!(new URLSearchParams(window.location.search).get("helper") || window.POWER_GRID_HELPER_URL);
      const saved = data.live || loadSavedJSON(LS_KEY_LIVE);
      if (!saved && !hasCustomHelper && String(err.message || "").includes("404")) {
        try {
          const snap = await fetchFreshJSON("data/live_markets.json");
          if (snap && snap.markets) {
            data.live = snap;
            state.liveFetchFailed = false;
            state.liveFetchError = null;
            saveJSON(LS_KEY_LIVE, snap);
            return true;
          }
        } catch (_) {}
      }
      if (saved) data.live = saved;
      state.liveFetchFailed = true;
      state.liveFetchError = err.message || "Helper unreachable";
      return false;
    }
  }

  async function pullEiaFeed() {
    state.eiaFetchCount += 1;
    try {
      const eia = await fetchFreshJSON("data/eia930.json");
      if (!eia || !eia.frames) throw new Error("Malformed EIA payload");
      data.eia = eia;
      state.eiaFetchFailed = false;
      state.eiaFetchError = null;
      saveJSON(LS_KEY_EIA, { fetched_ct: eia.fetched_ct, default_frame_index: eia.default_frame_index, frames: [eia.frames[eia.default_frame_index || 0]], regions_meta: eia.regions_meta, state_to_region: eia.state_to_region });
      return true;
    } catch (err) {
      const saved = data.eia || loadSavedJSON(LS_KEY_EIA);
      if (saved) data.eia = saved;
      state.eiaFetchFailed = true;
      state.eiaFetchError = err.message || "EIA feed unreachable";
      return false;
    }
  }

  let dropBrowserEiaData = function() {};
  if (window.installPowerGridEiaMerge) {
    ({ pullLiveFeed, pullEiaFeed, saveJSON, dropBrowserData: dropBrowserEiaData } = window.installPowerGridEiaMerge({
      data, state, saveJSON, pullLiveFeed, pullEiaFeed, LS_KEY_LIVE, LS_KEY_EIA
    }));
  }

  async function refreshLiveData() {
    if (state.updating) return;
    state.updating = true;
    const btnRef = document.getElementById("btn-refresh");
    if (btnRef) btnRef.classList.add("spinning");
    updateFreshnessUI();

    await Promise.all([pullLiveFeed(), pullEiaFeed()]);

    state.updating = false;
    if (btnRef) btnRef.classList.remove("spinning");
    if (!state.isReplay && data.eia && data.eia.default_frame_index != null) {
      state.frameIdx = Math.min(data.eia.default_frame_index, data.eia.frames.length - 1);
      const sr = document.getElementById("scrub-range");
      if (sr) { sr.max = String(data.eia.frames.length - 1); sr.value = String(state.frameIdx); }
    }
    updateKPIs();
    updatePills();
    updateFreshnessUI();
    updateLegend();
    render();
    if (state.expandedInset) renderExpandedInset();
  }

  // v1.4.1 item 11: remove needle-thin simplification spikes (near-zero turn angle with a short base)
  // without touching real bays, channels, or island tips. Applied identically to land polygons and border lines.
  function isSpikeVertex(a, b, c) {
    const v1x = a[0] - b[0], v1y = a[1] - b[1];
    const v2x = c[0] - b[0], v2y = c[1] - b[1];
    const n1 = Math.hypot(v1x, v1y), n2 = Math.hypot(v2x, v2y);
    if (n1 === 0 || n2 === 0) return true;
    const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (n1 * n2)));
    const ang = Math.acos(cos) * 180 / Math.PI;
    if (ang >= 8) return false;
    const base = Math.hypot(a[0] - c[0], a[1] - c[1]);
    return base < 0.12 && Math.max(n1, n2) < 0.6;
  }

  function despikeRing(ring) {
    if (!ring || ring.length < 6) return ring;
    const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
    let pts = closed ? ring.slice(0, -1) : ring.slice();
    let changed = true, guard = 0;
    while (changed && guard++ < 6) {
      changed = false;
      const out = [];
      const m = pts.length;
      for (let i = 0; i < m; i++) {
        if (!closed && (i === 0 || i === m - 1)) { out.push(pts[i]); continue; }
        const a = pts[(i - 1 + m) % m], b = pts[i], c = pts[(i + 1) % m];
        if (m - out.length > 4 && isSpikeVertex(a, b, c)) { changed = true; continue; }
        out.push(b);
      }
      pts = out;
      if (pts.length < 6) break;
    }
    if (closed) pts.push(pts[0]);
    return pts;
  }

  function despikeLine(line) {
    if (!line || line.length < 3) return line;
    let pts = line.slice();
    let changed = true, guard = 0;
    while (changed && guard++ < 6) {
      changed = false;
      const out = [pts[0]];
      for (let i = 1; i < pts.length - 1; i++) {
        if (isSpikeVertex(pts[i - 1], pts[i], pts[i + 1]) && pts.length - 1 > 2) { changed = true; continue; }
        out.push(pts[i]);
      }
      out.push(pts[pts.length - 1]);
      pts = out;
    }
    return pts;
  }

  function despikeBorders(borders) {
    for (const grp of ["us_states", "canada_provinces", "mexico_states"]) {
      for (const st of borders[grp] || []) {
        st.polygons = st.polygons.map(poly => poly.map(ring => despikeRing(ring)));
      }
    }
    borders.subnational_borders = (borders.subnational_borders || []).map(l => despikeLine(l));
    borders.country_borders = (borders.country_borders || []).map(l => despikeLine(l));
  }

  async function loadAll() {
    // Restore any last-good live data so first paint can fall back cleanly if helper fails
    const savedLive = loadSavedJSON(LS_KEY_LIVE);
    if (savedLive) data.live = savedLive;

    const [borders, ngplSegs, ngplMZ, ngplSta, eiaOk, liveOk, plants, tx, dcs, rstat, mlog, lakes] = await Promise.all([
      fetchFreshJSON("data/north_america_borders.json"),
      fetchFreshJSON("data/ngpl_segments.geojson"),
      fetchFreshJSON("data/ngpl_market_zone.geojson"),
      fetchFreshJSON("data/ngpl_stations.json"),
      pullEiaFeed(),
      pullLiveFeed(),
      fetchFreshJSON("data/power_plants.geojson"),
      fetchFreshJSON("data/transmission_230kv.geojson"),
      fetchFreshJSON("data/data_centers.geojson"),
      fetchFreshJSON("data/refresh-status.json"),
      fetchFreshJSON("data/mismatch-log.json"),
      fetchFreshJSON("data/lakes.json").catch(() => null),
    ]);

    despikeBorders(borders);
    data.borders = borders;
    data.lakes = lakes;
    cache.greatLakes = [];
    cache.otherLakes = [];
    if (lakes) {
      const pack = (rec) => ({
        name: rec.name,
        bbox: rec.bbox,
        rings: rec.polygons.flat().map(ring => projectRing(ring, NA_PROJ)),
      });
      for (const rec of lakes.great_lakes || []) cache.greatLakes.push(pack(rec));
      for (const rec of lakes.other_lakes || []) cache.otherLakes.push(pack(rec));
    }
    data.ngplSegments = ngplSegs;
    data.ngplMarketZone = ngplMZ;
    data.ngplStations = ngplSta;
    data.plants = plants;
    data.tx = tx;
    data.dcs = dcs;
    data.refreshStatus = rstat;
    data.mismatchLog = mlog;

    const eia = data.eia || { state_to_region: {}, regions_meta: {}, frames: [] };

    for (const st of borders.us_states) {
      if (st.name === "Alaska") {
        const rings = [];
        for (const poly of st.polygons) rings.push(projectRing(poly[0], AK_PROJ));
        cache.akState = { name: st.name, rings };
        continue;
      }
      if (st.name === "Hawaii") {
        const rings = [];
        for (const poly of st.polygons) rings.push(projectRing(poly[0], HI_PROJ));
        cache.hiState = { name: st.name, rings };
        continue;
      }
      const rings = [];
      for (const poly of st.polygons) rings.push(projectRing(poly[0], NA_PROJ));
      cache.usStates.push({ name: st.name, regionId: eia.state_to_region[st.name] || null, rings });
    }

    for (const prov of borders.canada_provinces) {
      const rings = [];
      for (const poly of prov.polygons) rings.push(projectRing(poly[0], NA_PROJ));
      const cp = CANADIAN_PRICE_PROVS[prov.name];
      cache.canadaProvinces.push({ name: prov.name, marketId: cp ? cp.id : null, rings });
    }
    for (const mst of borders.mexico_states) {
      const rings = [];
      for (const poly of mst.polygons) rings.push(projectRing(poly[0], NA_PROJ));
      cache.mexicoStates.push({ name: mst.name, rings });
    }

    for (const line of borders.subnational_borders) {
      if (!line.length) continue;
      const p0 = line[0];
      const inAK = (p0[1] >= 51.0 && p0[0] <= -140.9) || (p0[1] >= 54.5 && p0[1] <= 60.5 && p0[0] <= -130.0 && p0[0] >= -141.0 && line.every(q => q[0] <= -130.0));
      const inHI = p0[1] >= 18.0 && p0[1] <= 23.0 && p0[0] <= -154.0 && p0[0] >= -161.5;
      if (inAK) cache.akBorders.push(projectRing(line, AK_PROJ));
      else if (inHI) cache.hiBorders.push(projectRing(line, HI_PROJ));
      else cache.subnationalBorders.push(projectRing(line, NA_PROJ));
    }
    for (const line of borders.country_borders) {
      if (!line.length) continue;
      const p0 = line[0];
      if (p0[1] >= 54.0 && p0[0] <= -129.0) cache.akBorders.push(projectRing(line, AK_PROJ));
      else cache.countryBorders.push(projectRing(line, NA_PROJ));
    }

    for (const f of ngplMZ.features) {
      const g = f.geometry;
      const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
      for (const poly of polys) cache.marketZone.push(projectRing(poly[0], NA_PROJ));
    }
    for (const f of ngplSegs.features) {
      const g = f.geometry;
      const lines = g.type === "LineString" ? [g.coordinates] : g.coordinates;
      cache.ngplSegs.push({ props: f.properties, lines: lines.map(l => projectRing(l, NA_PROJ)) });
    }
    for (const s of ngplSta.stations) {
      const xy = NA_PROJ.project(s.lon, s.lat);
      cache.ngplStations.push({ ...s, mx: xy[0], my: xy[1] });
    }
    for (const s of (ngplSta.storage_fields || ngplSta.storage || [])) {
      const xy = NA_PROJ.project(s.lon, s.lat);
      cache.ngplStorage.push({ ...s, mx: xy[0], my: xy[1] });
    }

    for (const f of tx.features) {
      const g = f.geometry;
      const lines = g.type === "LineString" ? [g.coordinates] : g.coordinates;
      const p0 = lines[0] && lines[0][0];
      if (p0 && p0[1] >= 52 && p0[0] <= -130) {
        cache.akTxLines.push({ props: f.properties, lines: lines.map(l => projectRing(l, AK_PROJ)) });
      } else if (p0 && p0[1] >= 18 && p0[1] <= 23 && p0[0] <= -154 && p0[0] >= -162) {
        cache.hiTxLines.push({ props: f.properties, lines: lines.map(l => projectRing(l, HI_PROJ)) });
      } else {
        cache.txLines.push({ props: f.properties, lines: lines.map(l => projectRing(l, NA_PROJ)) });
      }
    }

    buildCorridorWires(tx, borders.us_states, eia.state_to_region || {});

    for (const f of plants.features) {
      const c = f.geometry.coordinates;
      const p = f.properties;
      if (p.mw == null || isNaN(p.mw) || p.mw <= 0) continue; // Spec: Hide plants with missing capacity
      if (p.state === "Alaska") {
        const xy = AK_PROJ.project(c[0], c[1]);
        cache.akPlants.push({ ...p, lon: c[0], lat: c[1], mx: xy[0], my: xy[1] });
      } else if (p.state === "Hawaii") {
        const xy = HI_PROJ.project(c[0], c[1]);
        cache.hiPlants.push({ ...p, lon: c[0], lat: c[1], mx: xy[0], my: xy[1] });
      } else {
        const xy = NA_PROJ.project(c[0], c[1]);
        cache.plants.push({ ...p, lon: c[0], lat: c[1], mx: xy[0], my: xy[1] });
      }
    }

    for (const f of dcs.features) {
      const c = f.geometry.coordinates;
      const xy = NA_PROJ.project(c[0], c[1]);
      cache.dcs.push({ ...f.properties, lon: c[0], lat: c[1], mx: xy[0], my: xy[1] });
    }

    const defIdx = (eia.default_frame_index != null && eia.default_frame_index < eia.frames.length)
      ? eia.default_frame_index : Math.max(0, eia.frames.length - 1);
    state.frameIdx = defIdx;
    state.isReplay = false;
    const scrub = document.getElementById("scrub-range");
    if (scrub && eia.frames.length) {
      scrub.max = String(eia.frames.length - 1);
      scrub.value = String(defIdx);
    }

    const dcMeta = rstat.data_centers || {};
    const tsFt = document.getElementById("ts-ft");
    const dcBadge = document.getElementById("dc-xcheck-badge");
    if (tsFt) tsFt.textContent = dcMeta.data_timestamp_ct || "—";
    if (dcBadge) dcBadge.textContent = (dcMeta.mismatch_flagged || 0) + " flags";

    state.loaded = true;
    fitNorthAmerica();
    syncLayerControls();
    renderFuelChips();
    updateKPIs();
    updatePills();
    updateFreshnessUI();
    updateLegend();
    applyLegendCollapseDOM();
    updateMobileUiOcclusion();
    render();
    // v1.4.1 item 9: refit once after layout settles so the continental map clears the narrow inset row
    requestAnimationFrame(() => { layoutNarrowInsetRow(); fitNorthAmerica(); render(); });
    requestAnimationFrame(animTick);
  }
