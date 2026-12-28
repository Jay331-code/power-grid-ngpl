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
    const arr = new Float64Array(coords.length * 2);
    for (let i = 0; i < coords.length; i++) {
      const xy = p.project(coords[i][0], coords[i][1]);
      arr[i * 2] = xy[0];
      arr[i * 2 + 1] = xy[1];
    }
    return arr;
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

  const FUEL_COLORS = {
    "Natural Gas": { dark: "#FB923C", light: "#EA580C" },
    "Nuclear":     { dark: "#A78BFA", light: "#7C3AED" },
    "Coal":        { dark: "#94A3B8", light: "#475569" },
    "Wind":        { dark: "#38BDF8", light: "#0284C7" },
    "Solar":       { dark: "#FACC15", light: "#CA8A04" },
    "Storage":     { dark: "#34D399", light: "#059669" },
    "Hydro":       { dark: "#60A5FA", light: "#2563EB" },
    "Other":       { dark: "#CBD5E1", light: "#64748B" },
  };

  // =========================================================================
  // 3. STATE & DATA CACHES
  // =========================================================================
  const state = {
    theme: "dark",
    ngplOn: true,
    meteredOn: true,       // Jay-approved default #2: Metered EIA ON at first load
    estimatedOn: false,    // OFF & disabled until dataset exists
    strainOn: false,
    allOn: false,
    txOn: false,
    animOn: !REDUCED_MOTION && window.innerWidth >= 600,
    plantsOn: false,
    fuelFilter: "Natural Gas",
    plantsNearNgpl: false,
    dcOn: false,
    dcStatus: "All",
    dcNearNgpl: false,
    frameIdx: 0,
    playing: false,
    playTimer: null,
    selectedNgplSeg: null,
    selectedFlow: null,    // { kind: "corridor" | "tie" | "estimated", id: string }
    hoveredFlow: null,     // { kind: "corridor" | "tie" | "estimated", id: string }
    drawerHistory: [],
    centerX: 0,
    centerY: 0,
    zoom: 1.6,
    animPhase: 0,
    loaded: false,
  };

  const data = {
    borders: null,
    ngplSegments: null,
    ngplMarketZone: null,
    ngplStations: null,
    eia: null,
    estimatedFlows: null, // Reserved for future modeled state-to-state dataset
    plants: null,
    tx: null,
    dcs: null,
    refreshStatus: null,
    mismatchLog: null,
  };

  const cache = {
    usStates: [],         // mainland US states (excluding AK, HI)
    akState: null,        // Alaska polygons (in AK_PROJ)
    hiState: null,        // Hawaii polygons (in HI_PROJ)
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
    visibleCorridors: [], // screen-space paths for hover/click hit-testing
    visibleTies: [],      // screen-space cross-border tie curves for hover/click hit-testing
    plants: [],
    dcs: [],
    visiblePlants: [],
    visibleDcs: [],
    visibleStations: [],
    visibleStorage: [],
  };

  const canvas = document.getElementById("map-canvas");
  const ctx = canvas.getContext("2d");
  const akCanvas = document.getElementById("inset-ak");
  const akCtx = akCanvas.getContext("2d");
  const hiCanvas = document.getElementById("inset-hi");
  const hiCtx = hiCanvas.getContext("2d");

  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  const BASE_SCALE = 340;
  const ZOOM_MIN = 0.25;
  const ZOOM_MAX = 6.2;

  function worldScale() { return BASE_SCALE * Math.pow(2, state.zoom); }
  function worldToScreen(mx, my) {
    const sc = worldScale();
    return [(mx - state.centerX) * sc + viewW * 0.5, (my - state.centerY) * sc + viewH * 0.5];
  }
  function screenToWorld(sx, sy) {
    const sc = worldScale();
    return [(sx - viewW * 0.5) / sc + state.centerX, (sy - viewH * 0.5) / sc + state.centerY];
  }
  function clampZoom(z) { return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)); }

  function fitNorthAmerica() {
    // Fit mainland North America (~148W to 52W, 14N to 72N) with margin below HUD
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
    const botPad = viewW <= 600 ? 96 : 86;
    const availW = Math.max(200, viewW - edge * 2);
    const availH = Math.max(200, viewH - topPad - botPad);

    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const targetScale = Math.min(availW / spanX, availH / spanY) * 0.96;
    state.zoom = clampZoom(Math.log2(targetScale / BASE_SCALE));
    state.centerX = (minX + maxX) * 0.5;
    // Shift center slightly north so map sits centered between HUD and scrubber
    const verticalOffsetPx = (topPad - botPad) * 0.5;
    state.centerY = (minY + maxY) * 0.5 - verticalOffsetPx / worldScale();
  }

  function zoomAround(sx, sy, newZoom, tx, ty) {
    const z = clampZoom(newZoom);
    const wx = screenToWorld(sx, sy);
    state.zoom = z;
    const sc = worldScale();
    const targetX = tx == null ? sx : tx;
    const targetY = ty == null ? sy : ty;
    state.centerX = wx[0] - (targetX - viewW * 0.5) / sc;
    state.centerY = wx[1] - (targetY - viewH * 0.5) / sc;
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

    // Update inset note text on iPhone if needed
    const shortNote = viewW <= 600 ? "No live flow feed" : "No EIA-930 live flow feed.";
    const noteAk = document.getElementById("inset-note-ak");
    const noteHi = document.getElementById("inset-note-hi");
    if (noteAk) noteAk.textContent = shortNote;
    if (noteHi) noteHi.textContent = shortNote;

    if (viewW < 600) {
      document.getElementById("legend").classList.add("collapsed");
      state.animOn = false;
      const chkAnim = document.getElementById("chk-anim");
      if (chkAnim) chkAnim.checked = false;
    }
    if (!state.loaded) {
      fitNorthAmerica();
    }
    render();
  }

  // =========================================================================
  // 4. HELPERS
  // =========================================================================
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtNum(n) { return n == null || isNaN(n) ? "—" : Math.round(n).toLocaleString("en-US"); }
  function fmtGW(mw) { return mw == null || isNaN(mw) ? "—" : (mw / 1000).toFixed(1) + " GW"; }
  function fmtSignedMW(mw) {
    if (mw == null || isNaN(mw)) return "No data";
    const s = mw > 0 ? "+" : (mw < 0 ? "−" : "");
    return s + Math.abs(Math.round(mw)).toLocaleString("en-US") + " MW";
  }

  function flowStateOf(rd) {
    const ic = rd ? rd.net_interchange_mw : null;
    if (ic == null || ic === 0) return "Balanced";
    return ic > 0 ? "Exporting" : "Importing";
  }

  function meteredShown() { return state.allOn || state.meteredOn; }
  function estimatedShown() { return (state.allOn || state.estimatedOn) && !!data.estimatedFlows; }
  function strainShown() { return state.allOn || state.strainOn; }
  function gridBgShown() { return meteredShown() || strainShown(); }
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

  function currentFrame() {
    if (!data.eia || !data.eia.frames.length) return null;
    return data.eia.frames[Math.max(0, Math.min(state.frameIdx, data.eia.frames.length - 1))];
  }

  // =========================================================================
  // 5. DATA LOADING & PRE-PROJECTION
  // =========================================================================
  async function loadAll() {
    const [borders, ngplSegs, ngplMZ, ngplSta, eia, plants, tx, dcs, rstat, mlog] = await Promise.all([
      fetch("data/north_america_borders.json").then(r => r.json()),
      fetch("data/ngpl_segments.geojson").then(r => r.json()),
      fetch("data/ngpl_market_zone.geojson").then(r => r.json()),
      fetch("data/ngpl_stations.json").then(r => r.json()),
      fetch("data/eia930.json").then(r => r.json()),
      fetch("data/power_plants.geojson").then(r => r.json()),
      fetch("data/transmission_230kv.geojson").then(r => r.json()),
      fetch("data/data_centers.geojson").then(r => r.json()),
      fetch("data/refresh-status.json").then(r => r.json()),
      fetch("data/mismatch-log.json").then(r => r.json()),
    ]);

    data.borders = borders;
    data.ngplSegments = ngplSegs;
    data.ngplMarketZone = ngplMZ;
    data.ngplStations = ngplSta;
    data.eia = eia;
    data.plants = plants;
    data.tx = tx;
    data.dcs = dcs;
    data.refreshStatus = rstat;
    data.mismatchLog = mlog;

    // Project US states (mainland + AK/HI insets)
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
      for (const poly of st.polygons) {
        rings.push(projectRing(poly[0], NA_PROJ));
      }
      cache.usStates.push({
        name: st.name,
        regionId: eia.state_to_region[st.name] || null,
        rings,
      });
    }

    // Project Canada provinces & Mexico states
    for (const prov of borders.canada_provinces) {
      const rings = [];
      for (const poly of prov.polygons) rings.push(projectRing(poly[0], NA_PROJ));
      cache.canadaProvinces.push({ name: prov.name, rings });
    }
    for (const mst of borders.mexico_states) {
      const rings = [];
      for (const poly of mst.polygons) rings.push(projectRing(poly[0], NA_PROJ));
      cache.mexicoStates.push({ name: mst.name, rings });
    }

    // Deduplicated borders: split out AK/HI for insets, keep mainland NA for main map
    for (const line of borders.subnational_borders) {
      if (!line.length) continue;
      const p0 = line[0];
      const inAK = (p0[1] >= 51.0 && p0[0] <= -140.9) || (p0[1] >= 54.5 && p0[1] <= 60.5 && p0[0] <= -130.0 && p0[0] >= -141.0 && line.every(q => q[0] <= -130.0));
      const inHI = p0[1] >= 18.0 && p0[1] <= 23.0 && p0[0] <= -154.0 && p0[0] >= -161.5;
      if (inAK) {
        cache.akBorders.push(projectRing(line, AK_PROJ));
      } else if (inHI) {
        cache.hiBorders.push(projectRing(line, HI_PROJ));
      } else {
        cache.subnationalBorders.push(projectRing(line, NA_PROJ));
      }
    }
    for (const line of borders.country_borders) {
      if (!line.length) continue;
      const p0 = line[0];
      const inAK = p0[1] >= 54.0 && p0[0] <= -129.0;
      if (inAK) {
        cache.akBorders.push(projectRing(line, AK_PROJ));
      } else {
        cache.countryBorders.push(projectRing(line, NA_PROJ));
      }
    }

    // NGPL Market Zone & Segments
    for (const f of ngplMZ.features) {
      const g = f.geometry;
      const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
      for (const poly of polys) cache.marketZone.push(projectRing(poly[0], NA_PROJ));
    }
    for (const f of ngplSegs.features) {
      const g = f.geometry;
      const lines = g.type === "LineString" ? [g.coordinates] : g.coordinates;
      cache.ngplSegs.push({
        props: f.properties,
        lines: lines.map(l => projectRing(l, NA_PROJ)),
      });
    }
    for (const s of ngplSta.stations) {
      const xy = NA_PROJ.project(s.lon, s.lat);
      cache.ngplStations.push({ ...s, mx: xy[0], my: xy[1] });
    }
    for (const st of ngplSta.storage_fields) {
      const xy = NA_PROJ.project(st.lon, st.lat);
      cache.ngplStorage.push({ ...st, mx: xy[0], my: xy[1] });
    }

    // Transmission lines (mainland + AK/HI)
    for (const f of tx.features) {
      const g = f.geometry;
      if (!g) continue;
      const lines = g.type === "LineString" ? [g.coordinates] : g.coordinates;
      const firstPt = lines[0] && lines[0][0];
      if (!firstPt) continue;
      const inAK = firstPt[1] >= 51.0 && firstPt[0] <= -129.0;
      const inHI = firstPt[1] >= 18.0 && firstPt[1] <= 23.0 && firstPt[0] <= -154.0 && firstPt[0] >= -161.5;
      if (inAK) {
        cache.akTxLines.push({ v: f.properties.v, lines: lines.map(l => projectRing(l, AK_PROJ)) });
      } else if (inHI) {
        cache.hiTxLines.push({ v: f.properties.v, lines: lines.map(l => projectRing(l, HI_PROJ)) });
      } else {
        cache.txLines.push({ v: f.properties.v, lines: lines.map(l => projectRing(l, NA_PROJ)) });
      }
    }

    buildCorridorWires(tx, borders.us_states, eia.state_to_region);

    // Power plants (mainland + AK/HI)
    for (const f of plants.features) {
      const c = f.geometry.coordinates;
      const p = f.properties;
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

    // Data centers
    for (const f of dcs.features) {
      const c = f.geometry.coordinates;
      const xy = NA_PROJ.project(c[0], c[1]);
      cache.dcs.push({ ...f.properties, lon: c[0], lat: c[1], mx: xy[0], my: xy[1] });
    }

    // Default replay frame = latest complete reporting hour (13/13 regions + 11/11 cross-border ties)
    const dflt = Number.isInteger(eia.default_frame_index)
      ? Math.max(0, Math.min(eia.frames.length - 1, eia.default_frame_index))
      : (eia.frames.length - 1);
    state.frameIdx = dflt;
    const scrub = document.getElementById("scrub-range");
    scrub.max = String(eia.frames.length - 1);
    scrub.value = String(state.frameIdx);

    // Hide LOADING pill, populate Data Freshness
    const loadingPill = document.getElementById("loading-pill");
    if (loadingPill) loadingPill.style.display = "none";
    document.getElementById("ts-demand").textContent = eia.demand_timestamp_ct;
    document.getElementById("ts-flows").textContent = eia.flows_timestamp_ct;
    if (eia.lagged) document.getElementById("lag-pill").style.display = "inline-block";

    const dcStat = rstat.data_centers || {};
    document.getElementById("ts-ft").textContent = dcStat.fractracker_latest_edit || "—";
    document.getElementById("dc-xcheck-badge").textContent =
      (dcStat.cross_checked_records || 0) + " matched";

    // Default view: Metered EIA ON, Estimated OFF (disabled), NGPL ON
    state.loaded = true;
    fitNorthAmerica();
    syncLayerControls();
    updateKPIs();
    updatePills();
    updateLegend();
    render();
    requestAnimationFrame(animTick);
  }

  // =========================================================================
  // 6. HUD, KPIs, PILLS & LEGEND
  // =========================================================================
  function updateKPIs() {
    const fr = currentFrame();
    if (!fr) return;
    document.getElementById("kpi-demand").textContent = fmtGW(fr.us_demand_mw);
    document.getElementById("kpi-interchange").textContent = fmtGW(fr.gross_interchange_mw);
    document.getElementById("kpi-strain").textContent = fr.strained_regions + " / 13";
    const gasNear = data.refreshStatus && data.refreshStatus.power_plants
      ? data.refreshStatus.power_plants.gas_plants_near_ngpl_25mi : null;
    document.getElementById("kpi-gas-near").textContent = fmtNum(gasNear);
    document.getElementById("scrub-ts").textContent = fr.ts_short_ct;
    const note = document.getElementById("scrub-default-note");
    if (note && data.eia) {
      const isDef = Number.isInteger(data.eia.default_frame_index) && state.frameIdx === data.eia.default_frame_index;
      note.hidden = !isDef;
    }
  }

  function updatePills() {
    const btnNgpl = document.getElementById("btn-ngpl");
    btnNgpl.classList.toggle("ngpl-active", state.ngplOn);
    document.getElementById("badge-ngpl").textContent = state.ngplOn ? "ON" : "OFF";

    const powerActive = meteredShown() || estimatedShown() || strainShown() || state.txOn || state.plantsOn;
    const btnPow = document.getElementById("btn-power");
    btnPow.classList.toggle("active", powerActive);
    const activeParts = [];
    if (state.allOn) {
      activeParts.push("ALL ON");
    } else {
      if (meteredShown()) activeParts.push("Metered");
      if (estimatedShown()) activeParts.push("Est");
      if (strainShown()) activeParts.push("Strain");
      if (state.txOn) activeParts.push("230kV");
      if (state.plantsOn) activeParts.push("Plants");
    }
    document.getElementById("badge-power").textContent = activeParts.length ? activeParts.join(" · ") : "OFF";

    const btnDc = document.getElementById("btn-dc");
    btnDc.classList.toggle("active", state.dcOn);
    document.getElementById("badge-dc").textContent = state.dcOn ? "ON" : "OFF";

    // Replay scrubber shown ONLY when Metered EIA is ON (Estimated does not drive scrubber)
    document.getElementById("scrubber").classList.toggle("visible", meteredShown());
  }

  function updateLegend() {
    const body = document.getElementById("legend-body");
    const isLight = state.theme === "light";
    const parts = [];

    if (state.ngplOn) {
      parts.push(
        '<div class="leg-sec">' +
          '<span class="micro-label">NGPL Footprint (Top Layer)</span>' +
          '<div class="leg-row"><span class="leg-line" style="background:' + (isLight ? "#0369A1" : "#38BDF8") + ';"></span>NGPL Mainline Segments</div>' +
          '<div class="leg-row"><span class="leg-swatch" style="background:rgba(250,204,21,0.16);border:1px dashed var(--ngpl-gold);"></span>Market Delivery Zone</div>' +
          '<div class="leg-row"><span class="pill-dot" style="background:var(--ngpl-gold);"></span>Compressor &amp; Storage</div>' +
        '</div>'
      );
    }

    const powerActive = meteredShown() || estimatedShown() || strainShown() || state.txOn || state.plantsOn;
    if (powerActive) {
      let rows = "";
      if (meteredShown()) {
        rows += '<div class="leg-row leg-caps"><span class="leg-line" style="background:var(--metered);height:2.5px;"></span>METERED EIA</div>';
        rows += '<div class="leg-row leg-caps" style="opacity:0.72;"><span class="leg-line-dashed"></span>ESTIMATED</div>';
        rows += '<div class="leg-row"><span class="leg-swatch" style="background:' + (isLight ? "rgba(2,132,199,0.14)" : "rgba(56,189,248,0.14)") + ';"></span>Net Exporting Region</div>';
        rows += '<div class="leg-row"><span class="leg-swatch" style="background:' + (isLight ? "rgba(220,38,38,0.14)" : "rgba(248,113,113,0.14)") + ';"></span>Net Importing Region</div>';
      }
      if (strainShown()) {
        // Part 4 §5: amber fill swatch at 18% with NO border!
        rows += '<div class="leg-row"><span class="leg-swatch" style="background:' + (isLight ? "rgba(217,119,6,0.18)" : "rgba(243,178,103,0.18)") + ';"></span>Grid Strain</div>';
      }
      if (state.txOn) {
        rows += '<div class="leg-row"><span class="leg-line" style="background:' + (isLight ? "rgba(71,85,105,0.55)" : "rgba(148,163,184,0.55)") + ';height:1.5px;"></span>230 kV+ Transmission Lines</div>';
      }
      if (state.plantsOn) {
        rows += '<div class="leg-row"><span class="leg-hex"></span>Natural Gas Plant</div>';
        if (state.fuelFilter !== "Natural Gas") {
          rows += '<div class="leg-row"><span class="pill-dot" style="background:#A78BFA;"></span>Other Fuels (sized by MW)</div>';
        }
      }
      parts.push('<div class="leg-sec"><span class="micro-label">Power Grid</span>' + rows + '</div>');
    }

    if (state.dcOn) {
      parts.push(
        '<div class="leg-sec">' +
          '<span class="micro-label">Data Centers</span>' +
          '<div class="leg-row"><span class="leg-diamond" style="background:var(--dc-op);"></span>Operating Data Center</div>' +
          '<div class="leg-row"><span class="leg-diamond" style="background:var(--dc-prop);"></span>Proposed / Under Construction</div>' +
        '</div>'
      );
    }

    body.innerHTML = parts.length ? parts.join("") : '<div class="leg-row">No layers active</div>';
  }

  // =========================================================================
  // 7. CANVAS DRAWING PRIMITIVES
  // =========================================================================
  function drawPolyRings(targetCtx, rings, sc, cx, cy, halfW, halfH) {
    targetCtx.beginPath();
    for (const arr of rings) {
      for (let i = 0; i < arr.length; i += 2) {
        const sx = (arr[i] - cx) * sc + halfW;
        const sy = (arr[i + 1] - cy) * sc + halfH;
        if (i === 0) targetCtx.moveTo(sx, sy);
        else targetCtx.lineTo(sx, sy);
      }
      targetCtx.closePath();
    }
  }

  function drawLineArray(targetCtx, arr, sc, cx, cy, halfW, halfH) {
    for (let i = 0; i < arr.length; i += 2) {
      const sx = (arr[i] - cx) * sc + halfW;
      const sy = (arr[i + 1] - cy) * sc + halfH;
      if (i === 0) targetCtx.moveTo(sx, sy);
      else targetCtx.lineTo(sx, sy);
    }
  }

  function drawHexagon(targetCtx, sx, sy, r) {
    targetCtx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 6;
      const px = sx + r * Math.cos(a);
      const py = sy + r * Math.sin(a);
      if (i === 0) targetCtx.moveTo(px, py);
      else targetCtx.lineTo(px, py);
    }
    targetCtx.closePath();
  }

  function plantMinMW() {
    if (state.fuelFilter === "Natural Gas") {
      if (state.zoom >= 3.0) return 1;
      if (state.zoom >= 2.0) return 25;
      return 100;
    }
    if (state.zoom >= 3.0) return 10;
    if (state.zoom >= 2.0) return 50;
    return 150;
  }

  function plantRadius(mw) {
    return Math.max(3.2, Math.min(11, 2.2 + Math.log10(Math.max(10, mw)) * 2.15));
  }

  function quadPoint(p1, cp, p2, t) {
    const u = 1 - t;
    return [
      u * u * p1[0] + 2 * u * t * cp[0] + t * t * p2[0],
      u * u * p1[1] + 2 * u * t * cp[1] + t * t * p2[1],
    ];
  }

  function sampleQuadScreen(p1, cp, p2, steps) {
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      pts.push(quadPoint(p1, cp, p2, i / steps));
    }
    return pts;
  }

  // =========================================================================
  // 8. MAIN MAP RENDER (Strict Part 4 Layer Order)
  // =========================================================================
  function render() {
    ctx.save();
    ctx.scale(dpr, dpr);

    const isLight = state.theme === "light";
    const sc = worldScale();
    const cx = state.centerX;
    const cy = state.centerY;
    const hw = viewW * 0.5;
    const hh = viewH * 0.5;
    const frame = currentFrame();

    const waterCol = isLight ? "#DCE6F2" : "#0B111B";
    const landCol = isLight ? "#F1F4F8" : "#121B28";
    const stateBorderCol = isLight ? "#CBD5E1" : "#2A2E33";
    const countryBorderCol = isLight ? "#94A3B8" : "#3A3F45";
    const meteredCol = isLight ? "#0369A1" : "#00D4FF";
    const meteredHoverCol = isLight ? "#0284C7" : "#33DEFF";
    const meteredGlowCol = isLight ? "rgba(3, 105, 161, 0.40)" : "rgba(0, 212, 255, 0.40)";
    const estCol = isLight ? "#4B5563" : "#5A6570";
    const estHoverCol = isLight ? "#64748B" : "#7A8490";
    const haloCol = isLight ? "rgba(255, 255, 255, 0.90)" : "rgba(8, 9, 10, 0.85)";

    // LAYER 1: BASEMAP (Water + North America Land — same fill for US, Canada, Mexico)
    ctx.fillStyle = waterCol;
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.fillStyle = landCol;
    for (const prov of cache.canadaProvinces) {
      drawPolyRings(ctx, prov.rings, sc, cx, cy, hw, hh);
      ctx.fill();
    }
    for (const mst of cache.mexicoStates) {
      drawPolyRings(ctx, mst.rings, sc, cx, cy, hw, hh);
      ctx.fill();
    }
    for (const st of cache.usStates) {
      drawPolyRings(ctx, st.rings, sc, cx, cy, hw, hh);
      ctx.fill();
    }

    // LAYER 2: REGION FILL OR STRAIN TINT (FILL ONLY — ZERO OUTLINE STROKES!)
    if (gridBgShown() && frame) {
      if (meteredShown()) {
        for (const st of cache.usStates) {
          if (!st.regionId) continue;
          const rdata = frame.regions[st.regionId];
          if (!rdata) continue;
          let fill = null;
          if (rdata.net_interchange_mw > 0) {
            fill = isLight ? "rgba(2, 132, 199, 0.14)" : "rgba(56, 189, 248, 0.14)";
          } else if (rdata.net_interchange_mw < 0) {
            fill = isLight ? "rgba(220, 38, 38, 0.14)" : "rgba(248, 113, 113, 0.14)";
          }
          if (fill) {
            drawPolyRings(ctx, st.rings, sc, cx, cy, hw, hh);
            ctx.fillStyle = fill;
            ctx.fill();
          }
        }
      }
      if (strainShown()) {
        for (const st of cache.usStates) {
          if (!st.regionId) continue;
          const rdata = frame.regions[st.regionId];
          if (!rdata) continue;
          if (rdata.strain === "high" || rdata.strain === "elevated") {
            drawPolyRings(ctx, st.rings, sc, cx, cy, hw, hh);
            ctx.fillStyle = isLight ? "rgba(217, 119, 6, 0.18)" : "rgba(243, 178, 103, 0.18)";
            ctx.fill();
          }
        }
      }
    }

    // LAYER 3: DEDUPLICATED STATE, PROVINCE, MEXICAN STATE BORDERS & COASTLINES (#2A2E33, 1 px)
    ctx.beginPath();
    for (const arr of cache.subnationalBorders) {
      drawLineArray(ctx, arr, sc, cx, cy, hw, hh);
    }
    ctx.strokeStyle = stateBorderCol;
    ctx.lineWidth = 1.0;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();

    // LAYER 4: DEDUPLICATED COUNTRY BORDERS (US-Canada, US-Mexico: #3A3F45, 1.5 px, ABOVE state borders)
    ctx.beginPath();
    for (const arr of cache.countryBorders) {
      drawLineArray(ctx, arr, sc, cx, cy, hw, hh);
    }
    ctx.strokeStyle = countryBorderCol;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();

    // LAYER 5: 230 kV+ TRANSMISSION LINES
    if (state.txOn) {
      ctx.beginPath();
      for (const item of cache.txLines) {
        for (const arr of item.lines) drawLineArray(ctx, arr, sc, cx, cy, hw, hh);
      }
      ctx.strokeStyle = isLight ? "rgba(71, 85, 105, 0.24)" : "rgba(148, 163, 184, 0.24)";
      ctx.lineWidth = state.zoom >= 3.2 ? 1.3 : 1.0;
      ctx.stroke();
    }

    // LAYER 6: ESTIMATED FLOWS (dashed #5A6570, 1.5 px, 6 px dash / 4 px gap, butt caps — BELOW Metered)
    if (estimatedShown() && data.estimatedFlows && data.estimatedFlows.length) {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.lineCap = "butt";
      for (const ef of data.estimatedFlows) {
        const isSel = state.selectedFlow && state.selectedFlow.kind === "estimated" && state.selectedFlow.id === ef.id;
        const isHov = state.hoveredFlow && state.hoveredFlow.kind === "estimated" && state.hoveredFlow.id === ef.id;
        ctx.beginPath();
        drawLineArray(ctx, ef.path, sc, cx, cy, hw, hh);
        if (isSel) {
          ctx.strokeStyle = isLight ? "rgba(75, 85, 99, 0.40)" : "rgba(90, 101, 112, 0.40)";
          ctx.lineWidth = 3.5;
          ctx.stroke();
        }
        ctx.strokeStyle = (isSel || isHov) ? estHoverCol : estCol;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }

    // LAYER 7: METERED EIA FLOWS (solid #00D4FF, 2.5 px, round caps — ABOVE Estimated)
    cache.visibleCorridors = [];
    cache.visibleTies = [];
    if (meteredShown() && frame) {
      const drawDots = [];

      // 7A. Domestic Metered Corridors
      for (const cor of (frame.corridors || [])) {
        const key = pairKey(cor.from, cor.to);
        const corId = cor.from + "->" + cor.to;
        const isSel = state.selectedFlow && state.selectedFlow.kind === "corridor" && state.selectedFlow.id === corId;
        const isHov = state.hoveredFlow && state.hoveredFlow.kind === "corridor" && state.hoveredFlow.id === corId;
        const wires = cache.corridorWires[key] || [];
        const mag = Math.max(0, cor.mw || 0);
        const speed = 0.55 + Math.min(1.6, mag / 2800);
        const dotsPer = mag >= 2000 ? 4 : (mag >= 800 ? 3 : 2);
        const hitPaths = [];

        if (wires.length) {
          for (const wire of wires) {
            const path = wire.startRegion === cor.from ? wire.path : reversePath(wire.path);
            const screenPts = [];
            ctx.beginPath();
            for (let i = 0; i < path.length; i += 2) {
              const sx = (path[i] - cx) * sc + hw;
              const sy = (path[i + 1] - cy) * sc + hh;
              screenPts.push([sx, sy]);
              if (i === 0) ctx.moveTo(sx, sy);
              else ctx.lineTo(sx, sy);
            }
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            if (isSel) {
              ctx.strokeStyle = meteredGlowCol;
              ctx.lineWidth = 4.5; // 1 px outer glow on each side of 2.5 px line
              ctx.stroke();
            }
            ctx.strokeStyle = (isSel || isHov) ? meteredHoverCol : meteredCol;
            ctx.lineWidth = 2.5;
            ctx.stroke();
            hitPaths.push(screenPts);

            if (state.animOn && mag > 0) {
              for (let d = 0; d < dotsPer; d++) {
                const t = (state.animPhase * speed + d / dotsPer) % 1;
                const pt = pointAlongPath(path, t);
                drawDots.push([(pt[0] - cx) * sc + hw, (pt[1] - cy) * sc + hh]);
              }
            }
          }
        } else {
          const mA = data.eia.regions_meta[cor.from];
          const mB = data.eia.regions_meta[cor.to];
          if (!mA || !mB) continue;
          const xy1 = NA_PROJ.project(mA.centroid[0], mA.centroid[1]);
          const xy2 = NA_PROJ.project(mB.centroid[0], mB.centroid[1]);
          const p1 = worldToScreen(xy1[0], xy1[1]);
          const p2 = worldToScreen(xy2[0], xy2[1]);
          const mx = (p1[0] + p2[0]) * 0.5;
          const my = (p1[1] + p2[1]) * 0.5;
          const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
          const cp = [mx - dy * 0.16, my + dx * 0.16];
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.quadraticCurveTo(cp[0], cp[1], p2[0], p2[1]);
          ctx.lineCap = "round";
          if (isSel) {
            ctx.strokeStyle = meteredGlowCol;
            ctx.lineWidth = 4.5;
            ctx.stroke();
          }
          ctx.strokeStyle = (isSel || isHov) ? meteredHoverCol : meteredCol;
          ctx.lineWidth = 2.5;
          ctx.stroke();
          hitPaths.push(sampleQuadScreen(p1, cp, p2, 16));

          if (state.animOn && mag > 0) {
            for (let d = 0; d < dotsPer; d++) {
              const t = (state.animPhase * speed + d / dotsPer) % 1;
              drawDots.push(quadPoint(p1, cp, p2, t));
            }
          }
        }
        cache.visibleCorridors.push({ id: corId, cor, hitPaths });
      }

      // 7B. 11 Cross-Border Metered EIA Ties (Schematic Curves + 5 px Crossing Markers)
      const ties = frame.cross_border_ties || [];
      for (const tie of ties) {
        const geo = CROSS_BORDER_GEO[tie.id];
        if (!geo) continue;
        const pUs = worldToScreen(...NA_PROJ.project(geo.us[0], geo.us[1]));
        const pCross = worldToScreen(...NA_PROJ.project(geo.cross[0], geo.cross[1]));
        const pFor = worldToScreen(...NA_PROJ.project(geo.foreign[0], geo.foreign[1]));
        // Solve quadratic Bezier control point so B(0.5) === pCross exactly!
        const cp = [
          2 * pCross[0] - 0.5 * (pUs[0] + pFor[0]),
          2 * pCross[1] - 0.5 * (pUs[1] + pFor[1]),
        ];

        const isSel = state.selectedFlow && state.selectedFlow.kind === "tie" && state.selectedFlow.id === tie.id;
        const isHov = state.hoveredFlow && state.hoveredFlow.kind === "tie" && state.hoveredFlow.id === tie.id;

        if (tie.mw == null) {
          // Blank hour: draw NO line; keep tiny crossing hit zone so tooltip reports "No data for this hour"
          cache.visibleTies.push({ id: tie.id, tie, pCross, pts: [pCross], blank: true });
          continue;
        }

        ctx.beginPath();
        ctx.moveTo(pUs[0], pUs[1]);
        ctx.quadraticCurveTo(cp[0], cp[1], pFor[0], pFor[1]);
        ctx.lineCap = "round";
        if (isSel) {
          ctx.strokeStyle = meteredGlowCol;
          ctx.lineWidth = 4.5;
          ctx.stroke();
        }
        ctx.strokeStyle = (isSel || isHov) ? meteredHoverCol : meteredCol;
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // 5 px round border-crossing marker (r = 2.5 px) in #00D4FF with 1 px #08090A ring
        ctx.beginPath();
        ctx.arc(pCross[0], pCross[1], 2.5, 0, Math.PI * 2);
        ctx.fillStyle = (isSel || isHov) ? meteredHoverCol : meteredCol;
        ctx.fill();
        ctx.lineWidth = 1.0;
        ctx.strokeStyle = isLight ? "#FFFFFF" : "#08090A";
        ctx.stroke();

        // Animated flow dots toward receiving side (negative MW = inflow into US; 0 MW = no dots!)
        const absMw = Math.abs(tie.mw);
        if (state.animOn && absMw > 0) {
          const speed = 0.50 + Math.min(1.3, absMw / 1800);
          const dotsPer = absMw >= 700 ? 3 : 2;
          const intoUS = tie.mw < 0;
          for (let d = 0; d < dotsPer; d++) {
            const rawT = (state.animPhase * speed + d / dotsPer) % 1;
            const t = intoUS ? (1 - rawT) : rawT; // 0=US, 1=Foreign => intoUS goes 1->0
            drawDots.push(quadPoint(pUs, cp, pFor, t));
          }
        }

        cache.visibleTies.push({
          id: tie.id,
          tie,
          pCross,
          pts: sampleQuadScreen(pUs, cp, pFor, 16),
          blank: false,
        });
      }

      // Crisp Metered EIA flow dots — #00D4FF, NO HALO!
      if (drawDots.length) {
        ctx.fillStyle = meteredCol;
        for (const dot of drawDots) {
          ctx.beginPath();
          ctx.arc(dot[0], dot[1], 3.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // LAYER 8A: POWER PLANTS (Zoom-Gated; Natural Gas Hexagon Hero)
    cache.visiblePlants = [];
    if (state.plantsOn) {
      const minMW = plantMinMW();
      const allMode = state.fuelFilter === "All Fuels";
      const casing = isLight ? "#FFFFFF" : "#08090A";
      const drawList = [];
      for (const p of cache.plants) {
        if (p.mw < minMW) continue;
        if (state.plantsNearNgpl && (p.ngpl_mi == null || p.ngpl_mi > 25)) continue;
        if (!allMode) {
          if (state.fuelFilter === "Wind / Solar") {
            if (p.fuel !== "Wind" && p.fuel !== "Solar") continue;
          } else if (p.fuel !== state.fuelFilter) continue;
        }
        const sx = (p.mx - cx) * sc + hw;
        const sy = (p.my - cy) * sc + hh;
        if (sx < -20 || sx > viewW + 20 || sy < -20 || sy > viewH + 20) continue;
        drawList.push({ item: p, sx, sy, r: plantRadius(p.mw) });
      }
      for (const pass of [0, 1]) {
        for (const h of drawList) {
          const isGas = h.item.fuel === "Natural Gas";
          if ((pass === 0 && isGas) || (pass === 1 && !isGas)) continue;
          const colObj = FUEL_COLORS[h.item.fuel] || FUEL_COLORS.Other;
          const fill = isLight ? colObj.light : colObj.dark;
          ctx.globalAlpha = isGas ? 0.85 : ((!isGas && allMode) ? 0.78 : 1.0);
          if (isGas) {
            drawHexagon(ctx, h.sx, h.sy, h.r);
            ctx.fillStyle = fill;
            ctx.fill();
            ctx.lineWidth = 1.0;
            ctx.strokeStyle = casing;
            ctx.stroke();
          } else {
            ctx.beginPath();
            ctx.arc(h.sx, h.sy, h.r * 0.85, 0, Math.PI * 2);
            ctx.fillStyle = fill;
            ctx.fill();
            ctx.lineWidth = 1.1;
            ctx.strokeStyle = casing;
            ctx.stroke();
          }
          cache.visiblePlants.push(h);
        }
      }
      ctx.globalAlpha = 1.0;
    }

    // LAYER 8B: DATA CENTERS (Diamond tokens)
    cache.visibleDcs = [];
    if (state.dcOn) {
      const casing = isLight ? "#FFFFFF" : "#08090A";
      for (const dc of cache.dcs) {
        if (state.dcNearNgpl && (dc.ngpl_mi == null || dc.ngpl_mi > 25)) continue;
        if (state.dcStatus === "Operating" && dc.st !== "Operating") continue;
        if (state.dcStatus === "Proposed & UC" && dc.st !== "Proposed" && dc.st !== "Under Construction") continue;
        const sx = (dc.mx - cx) * sc + hw;
        const sy = (dc.my - cy) * sc + hh;
        if (sx < -16 || sx > viewW + 16 || sy < -16 || sy > viewH + 16) continue;
        const r = dc.mw ? Math.max(4.5, Math.min(9.5, 4 + Math.log10(Math.max(10, dc.mw)) * 1.8)) : 4.5;
        const fill = dc.st === "Operating"
          ? (isLight ? "#0891B2" : "#22D3EE")
          : (dc.st === "Canceled" ? "#94A3B8" : (isLight ? "#D97706" : "#F59E0B"));
        ctx.beginPath();
        ctx.moveTo(sx, sy - r);
        ctx.lineTo(sx + r, sy);
        ctx.lineTo(sx, sy + r);
        ctx.lineTo(sx - r, sy);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = casing;
        ctx.stroke();
        cache.visibleDcs.push({ item: dc, sx, sy, r: r + 2 });
      }
    }

    // LAYER 9: REGION LABELS, GRID STRAIN BADGES & 8 FOREIGN BA LABELS (2.5 px halo)
    if (gridBgShown() && frame) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;

      for (const entry of Object.entries(data.eia.regions_meta)) {
        const rid = entry[0], meta = entry[1];
        const rdata = frame.regions[rid];
        if (!rdata) continue;
        const xy = NA_PROJ.project(meta.centroid[0], meta.centroid[1]);
        const pt = worldToScreen(xy[0], xy[1]);
        const sx = pt[0], sy = pt[1];
        if (sx < -40 || sx > viewW + 40 || sy < -40 || sy > viewH + 40) continue;

        const valTxt = meteredShown()
          ? ((rdata.net_interchange_mw >= 0 ? "+" : "−") + (Math.abs(rdata.net_interchange_mw) / 1000).toFixed(1) + "GW")
          : ((rdata.demand_mw / 1000).toFixed(1) + "GW");
        const name = meta.short.toUpperCase();

        ctx.font = "700 11px 'Roboto Mono', ui-monospace, monospace";
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = haloCol;
        ctx.strokeText(name, sx, sy - 6);
        ctx.fillStyle = isLight ? "rgba(15,23,42,0.88)" : "rgba(241,245,249,0.92)";
        ctx.fillText(name, sx, sy - 6);

        ctx.font = "500 10px 'Roboto Mono', ui-monospace, monospace";
        ctx.strokeStyle = haloCol;
        ctx.strokeText(valTxt, sx, sy + 7);
        ctx.fillStyle = isLight ? "#475569" : "#8B929A";
        ctx.fillText(valTxt, sx, sy + 7);

        // Grid Strain badge ("ELEVATED" or "HIGH"): 11 px all-caps, amber text on dark chip, 1 px amber 50% border
        if (strainShown() && (rdata.strain === "high" || rdata.strain === "elevated")) {
          const badgeTxt = rdata.strain === "high" ? "HIGH" : "ELEVATED";
          ctx.font = "700 10px 'Roboto Mono', ui-monospace, monospace";
          const nameW = ctx.measureText(name).width;
          const bW = ctx.measureText(badgeTxt).width + 10;
          const bH = 16;
          const bx = rid === "NYIS" ? (sx - bW * 0.5) : (sx + nameW * 0.5 + 6);
          const by = rid === "NYIS" ? (sy + 14) : (sy - 6 - bH * 0.5);
          ctx.beginPath();
          ctx.roundRect(bx, by, bW, bH, 4);
          ctx.fillStyle = isLight ? "rgba(255, 255, 255, 0.92)" : "rgba(8, 9, 10, 0.92)";
          ctx.fill();
          ctx.lineWidth = 1.0;
          ctx.strokeStyle = isLight ? "rgba(217, 119, 6, 0.55)" : "rgba(243, 178, 103, 0.50)";
          ctx.stroke();
          ctx.fillStyle = isLight ? "#B45309" : "#F3B267";
          ctx.fillText(badgeTxt, bx + bW * 0.5, by + bH * 0.5 + 0.5);
        }
      }

      // 8 Foreign BA code labels (11 px, all caps, #8B929A, 2.5 px halo)
      if (meteredShown()) {
        ctx.font = "700 11px 'Roboto Mono', ui-monospace, monospace";
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = haloCol;
        ctx.fillStyle = isLight ? "#475569" : "#8B929A";
        for (const [code, lonlat] of Object.entries(FOREIGN_BA_ANCHORS)) {
          const pt = worldToScreen(...NA_PROJ.project(lonlat[0], lonlat[1]));
          if (pt[0] < -30 || pt[0] > viewW + 30 || pt[1] < -20 || pt[1] > viewH + 20) continue;
          ctx.strokeText(code, pt[0], pt[1] - 9);
          ctx.fillText(code, pt[0], pt[1] - 9);
        }
      }
    }

    // LAYER 10: NGPL FOOTPRINT — ALWAYS ON TOP AT 100% CLARITY
    cache.visibleStations = [];
    cache.visibleStorage = [];
    if (state.ngplOn) {
      for (const ring of cache.marketZone) {
        drawPolyRings(ctx, [ring], sc, cx, cy, hw, hh);
        ctx.fillStyle = isLight ? "rgba(217, 119, 6, 0.10)" : "rgba(250, 204, 21, 0.10)";
        ctx.fill();
        ctx.strokeStyle = isLight ? "rgba(180, 83, 9, 0.72)" : "rgba(250, 204, 21, 0.78)";
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      for (const seg of cache.ngplSegs) {
        const isSel = state.selectedNgplSeg != null && seg.props.segment === state.selectedNgplSeg;
        ctx.beginPath();
        for (const arr of seg.lines) drawLineArray(ctx, arr, sc, cx, cy, hw, hh);
        ctx.strokeStyle = isLight ? "rgba(255,255,255,0.9)" : "rgba(8,9,10,0.92)";
        ctx.lineWidth = isSel ? 7.5 : 4.8;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();

        ctx.strokeStyle = isSel ? "#FACC15" : (isLight ? "#0369A1" : (seg.props.pdf_color || "#38BDF8"));
        ctx.lineWidth = isSel ? 4.5 : 2.6;
        ctx.stroke();
      }

      if (state.zoom >= 1.4) {
        for (const st of cache.ngplStations) {
          const sx = (st.mx - cx) * sc + hw;
          const sy = (st.my - cy) * sc + hh;
          if (sx < -12 || sx > viewW + 12 || sy < -12 || sy > viewH + 12) continue;
          const r = state.zoom >= 3.2 ? 4.2 : 3.0;
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.fillStyle = isLight ? "#CA8A04" : "#FACC15";
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = isLight ? "#FFFFFF" : "#08090A";
          ctx.stroke();
          cache.visibleStations.push({ item: st, sx, sy, r: r + 3 });
        }
      }

      for (const sf of cache.ngplStorage) {
        const sx = (sf.mx - cx) * sc + hw;
        const sy = (sf.my - cy) * sc + hh;
        if (sx < -14 || sx > viewW + 14 || sy < -14 || sy > viewH + 14) continue;
        const r = state.zoom >= 3.2 ? 5.2 : 4.0;
        ctx.beginPath();
        ctx.rect(sx - r * 0.75, sy - r * 0.75, r * 1.5, r * 1.5);
        ctx.fillStyle = isLight ? "#B45309" : "#FDE047";
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = isLight ? "#FFFFFF" : "#08090A";
        ctx.stroke();
        cache.visibleStorage.push({ item: sf, sx, sy, r: r + 3 });
      }
    }

    ctx.restore();
    renderInsets();
  }

  // =========================================================================
  // 9. ALASKA & HAWAII 60%-SCALE INSET PANELS
  // =========================================================================
  function renderSingleInset(targetCanvas, targetCtx, stateObj, borders, txLines, plants, centerXY, fitSpan, mainScale) {
    const rect = targetCanvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (targetCanvas.width !== Math.round(w * dpr) || targetCanvas.height !== Math.round(h * dpr)) {
      targetCanvas.width = Math.round(w * dpr);
      targetCanvas.height = Math.round(h * dpr);
    }

    const isLight = state.theme === "light";
    targetCtx.save();
    targetCtx.scale(dpr, dpr);

    // Water
    targetCtx.fillStyle = isLight ? "#DCE6F2" : "#0B111B";
    targetCtx.fillRect(0, 0, w, h);

    if (!stateObj) {
      targetCtx.restore();
      return;
    }

    // 60% of main map scale, capped to fit cleanly inside inset box
    const fitScale = Math.min((w - 14) / fitSpan[0], (h - 28) / fitSpan[1]);
    const sc = Math.min(mainScale * 0.60, fitScale);
    const hw = w * 0.5;
    const hh = h * 0.52;

    // Land
    drawPolyRings(targetCtx, stateObj.rings, sc, centerXY[0], centerXY[1], hw, hh);
    targetCtx.fillStyle = isLight ? "#F1F4F8" : "#121B28";
    targetCtx.fill();

    // Unified borders (#2A2E33 1 px dark / #CBD5E1 1 px light)
    targetCtx.beginPath();
    for (const arr of borders) {
      drawLineArray(targetCtx, arr, sc, centerXY[0], centerXY[1], hw, hh);
    }
    targetCtx.strokeStyle = isLight ? "#CBD5E1" : "#2A2E33";
    targetCtx.lineWidth = 1.0;
    targetCtx.stroke();

    // 230 kV+ lines in inset
    if (txLines.length) {
      targetCtx.beginPath();
      for (const item of txLines) {
        for (const arr of item.lines) drawLineArray(targetCtx, arr, sc, centerXY[0], centerXY[1], hw, hh);
      }
      targetCtx.strokeStyle = state.txOn
        ? (isLight ? "rgba(71, 85, 105, 0.55)" : "rgba(148, 163, 184, 0.55)")
        : (isLight ? "rgba(71, 85, 105, 0.25)" : "rgba(148, 163, 184, 0.26)");
      targetCtx.lineWidth = 1.0;
      targetCtx.stroke();
    }

    // Real EIA-860 plants in inset
    if (plants.length) {
      const alpha = state.plantsOn ? 0.92 : 0.45;
      targetCtx.globalAlpha = alpha;
      for (const p of plants) {
        const sx = (p.mx - centerXY[0]) * sc + hw;
        const sy = (p.my - centerXY[1]) * sc + hh;
        if (sx < 2 || sx > w - 2 || sy < 2 || sy > h - 2) continue;
        const colObj = FUEL_COLORS[p.fuel] || FUEL_COLORS.Other;
        targetCtx.fillStyle = isLight ? colObj.light : colObj.dark;
        targetCtx.beginPath();
        targetCtx.arc(sx, sy, Math.max(1.4, Math.min(3.0, 1.2 + Math.log10(Math.max(1, p.mw)) * 0.55)), 0, Math.PI * 2);
        targetCtx.fill();
      }
      targetCtx.globalAlpha = 1.0;
    }

    targetCtx.restore();
  }

  function renderInsets() {
    const mainScale = worldScale();
    const akCenter = AK_PROJ.project(-152.5, 63.2);
    renderSingleInset(akCanvas, akCtx, cache.akState, cache.akBorders, cache.akTxLines, cache.akPlants, akCenter, [0.42, 0.26], mainScale);

    const hiCenter = HI_PROJ.project(-157.4, 20.6);
    renderSingleInset(hiCanvas, hiCtx, cache.hiState, cache.hiBorders, cache.hiTxLines, cache.hiPlants, hiCenter, [0.13, 0.08], mainScale);
  }

  function animTick() {
    if (!REDUCED_MOTION && state.animOn && meteredShown()) {
      state.animPhase = (state.animPhase + 0.008) % 1;
      render();
    }
    requestAnimationFrame(animTick);
  }

  // =========================================================================
  // 10. HIT-TESTING & TOOLTIP
  // =========================================================================
  function pointToSegDistSq(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return (px - x1) * (px - x1) + (py - y1) * (py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    const projX = x1 + t * dx, projY = y1 + t * dy;
    return (px - projX) * (px - projX) + (py - projY) * (py - projY);
  }

  function pointInRing(mx, my, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const xi = ring[i], yi = ring[i + 1];
      const xj = ring[j], yj = ring[j + 1];
      if (((yi > my) !== (yj > my)) && (mx < (xj - xi) * (my - yi) / (yj - yi + 1e-12) + xi)) inside = !inside;
    }
    return inside;
  }

  function hitTest(sx, sy) {
    // 1. NGPL Storage & Stations (top layer)
    for (const s of cache.visibleStorage) {
      if (Math.hypot(sx - s.sx, sy - s.sy) <= s.r + 3) return { type: "storage", item: s.item };
    }
    for (const s of cache.visibleStations) {
      if (Math.hypot(sx - s.sx, sy - s.sy) <= s.r + 3) return { type: "station", item: s.item };
    }
    // 2. NGPL Segments
    if (state.ngplOn) {
      const sc = worldScale();
      const hw = viewW * 0.5, hh = viewH * 0.5;
      let best = null, bestD = 64;
      for (const seg of cache.ngplSegs) {
        for (const arr of seg.lines) {
          for (let i = 0; i < arr.length - 2; i += 2) {
            const x1 = (arr[i] - state.centerX) * sc + hw;
            const y1 = (arr[i + 1] - state.centerY) * sc + hh;
            const x2 = (arr[i + 2] - state.centerX) * sc + hw;
            const y2 = (arr[i + 3] - state.centerY) * sc + hh;
            const d = pointToSegDistSq(sx, sy, x1, y1, x2, y2);
            if (d < bestD) { bestD = d; best = seg.props; }
          }
        }
      }
      if (best) return { type: "ngpl_seg", item: best };
    }
    // 2B. Cross-Border Tie 5 px Crossing Markers (always clickable even when plants are on)
    if (meteredShown()) {
      for (const vt of cache.visibleTies) {
        if (Math.hypot(sx - vt.pCross[0], sy - vt.pCross[1]) <= 9) {
          return { type: "tie", id: vt.id, item: vt.tie };
        }
      }
    }
    // 3. Data Centers & Plants
    for (let i = cache.visibleDcs.length - 1; i >= 0; i--) {
      const h = cache.visibleDcs[i];
      if (Math.hypot(sx - h.sx, sy - h.sy) <= h.r + 2) return { type: "dc", item: h.item };
    }
    for (let i = cache.visiblePlants.length - 1; i >= 0; i--) {
      const h = cache.visiblePlants[i];
      if (Math.hypot(sx - h.sx, sy - h.sy) <= h.r + 2) return { type: "plant", item: h.item };
    }
    // 4. Metered EIA Cross-Border Ties
    if (meteredShown()) {
      let bestTie = null, bestTD = 81; // 9 px radius
      for (const vt of cache.visibleTies) {
        if (vt.blank) {
          const d = (sx - vt.pCross[0]) ** 2 + (sy - vt.pCross[1]) ** 2;
          if (d < 100 && d < bestTD) { bestTD = d; bestTie = vt; }
          continue;
        }
        for (let i = 0; i < vt.pts.length - 1; i++) {
          const d = pointToSegDistSq(sx, sy, vt.pts[i][0], vt.pts[i][1], vt.pts[i + 1][0], vt.pts[i + 1][1]);
          if (d < bestTD) { bestTD = d; bestTie = vt; }
        }
      }
      if (bestTie) return { type: "tie", id: bestTie.id, item: bestTie.tie };

      // 5. Domestic Metered EIA Corridors
      let bestCor = null, bestCD = 64; // 8 px radius
      for (const vc of cache.visibleCorridors) {
        for (const pts of vc.hitPaths) {
          for (let i = 0; i < pts.length - 1; i++) {
            const d = pointToSegDistSq(sx, sy, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
            if (d < bestCD) { bestCD = d; bestCor = vc; }
          }
        }
      }
      if (bestCor) return { type: "corridor", id: bestCor.id, item: bestCor.cor };
    }
    // 6. US Regions (Albers space point-in-polygon)
    const w = screenToWorld(sx, sy);
    for (const st of cache.usStates) {
      for (const ring of st.rings) {
        if (pointInRing(w[0], w[1], ring)) {
          return { type: "region", regionId: st.regionId, stateName: st.name };
        }
      }
    }
    return null;
  }

  const tooltip = document.getElementById("tooltip");
  function showTooltip(hit, sx, sy) {
    if (!hit) { tooltip.classList.remove("visible"); return; }
    let html = "";
    if (hit.type === "tie") {
      const t = hit.item;
      html = '<div class="tt-layer">METERED EIA</div>';
      if (t.mw == null) {
        html += '<div class="tt-title mono">' + esc(t.us_ba_name) + ' &harr; ' + esc(t.foreign_ba) + '</div>' +
                '<div class="tt-sub">No data for this hour &middot; Schematic tie</div>';
      } else {
        const dir = t.mw < 0 ? ("Inflow into " + t.us_ba_name) : (t.mw > 0 ? ("Outflow to " + t.foreign_ba) : "Balanced (0 MW)");
        html += '<div class="tt-title mono">' + esc(t.us_ba_name) + ' &harr; ' + esc(t.foreign_ba) + ' &middot; ' + esc(fmtSignedMW(t.mw)) + '</div>' +
                '<div class="tt-sub">' + esc(dir) + ' &middot; Schematic tie</div>';
      }
    } else if (hit.type === "corridor") {
      const c = hit.item;
      const mA = data.eia.regions_meta[c.from];
      const mB = data.eia.regions_meta[c.to];
      const nA = mA ? mA.short : c.from;
      const nB = mB ? mB.short : c.to;
      html = '<div class="tt-layer">METERED EIA</div>' +
             '<div class="tt-title mono">' + esc(nA) + ' &rarr; ' + esc(nB) + ' &middot; ' + esc(fmtNum(c.mw)) + ' MW</div>' +
             '<div class="tt-sub">' + esc(c.source || "EIA-930") + '</div>';
    } else if (hit.type === "ngpl_seg") {
      const p = hit.item;
      html = '<div class="tt-title">NGPL Segment ' + esc(p.segment) + '</div>' +
             '<div class="tt-sub">' + esc(p.name) + ' &middot; ' + esc(p.zone) + '</div>';
    } else if (hit.type === "station") {
      const s = hit.item;
      html = '<div class="tt-title">' + esc(s.name) + '</div>' +
             '<div class="tt-sub">' + esc(s.state) + ' &middot; NGPL ' + esc(s.zone) + '</div>';
    } else if (hit.type === "storage") {
      const s = hit.item;
      html = '<div class="tt-title">' + esc(s.name) + '</div>' +
             '<div class="tt-sub">NGPL Storage Field &middot; ' + esc(s.state) + '</div>';
    } else if (hit.type === "plant") {
      const p = hit.item;
      html = '<div class="tt-title">' + esc(p.name) + '</div>' +
             '<div class="tt-sub mono">' + esc(p.fuel) + ' &middot; ' + fmtNum(p.mw) + ' MW &middot; ' + p.ngpl_mi + ' mi to NGPL</div>';
    } else if (hit.type === "dc") {
      const d = hit.item;
      html = '<div class="tt-title">' + esc(d.name) + '</div>' +
             '<div class="tt-sub mono">' + esc(d.st) + (d.mw ? ' &middot; ' + fmtNum(d.mw) + ' MW' : '') + ' &middot; ' + d.ngpl_mi + ' mi to NGPL</div>';
    } else if (hit.type === "region") {
      const fr = currentFrame();
      const meta = data.eia && data.eia.regions_meta[hit.regionId];
      const rd = fr && fr.regions[hit.regionId];
      if (!meta || !rd) { tooltip.classList.remove("visible"); return; }
      const ic = rd.net_interchange_mw;
      const dir = flowStateOf(rd);
      html = '<div class="tt-title">' + esc(meta.name) + ' (' + esc(hit.stateName) + ')</div>' +
             '<div class="tt-sub mono">Demand ' + fmtGW(rd.demand_mw) + ' &middot; ' + dir + ' ' + fmtSignedMW(ic) + '</div>';
    }
    tooltip.innerHTML = html;
    tooltip.classList.add("visible");
    const left = Math.min(viewW - 290, sx + 14);
    const top = Math.min(viewH - 80, sy + 14);
    tooltip.style.left = Math.max(8, left) + "px";
    tooltip.style.top = Math.max(8, top) + "px";
  }

  // =========================================================================
  // 11. DETAIL DRAWER (Region, Flow Line, Cross-Border Tie, Plant, DC, NGPL)
  // =========================================================================
  function openDrawer(view, pushHistory) {
    if (pushHistory !== false && state.drawerHistory.length) {
      state.drawerHistory.push(view);
    } else if (pushHistory !== false) {
      state.drawerHistory = [view];
    }
    const drawer = document.getElementById("drawer");
    const kind = document.getElementById("drawer-kind");
    const content = document.getElementById("drawer-content");
    document.getElementById("btn-drawer-back").style.visibility =
      state.drawerHistory.length > 1 ? "visible" : "hidden";

    if (view.type === "tie") {
      const t = view.item;
      kind.textContent = "METERED EIA · CROSS-BORDER TIE";
      const dirLabel = t.mw == null
        ? "No data for this hour"
        : (t.mw < 0 ? ("Importing into " + t.us_ba_name) : (t.mw > 0 ? ("Exporting to " + t.foreign_ba) : "Balanced (0 MW)"));
      content.innerHTML =
        '<div>' +
          '<div class="drawer-badge-row" style="margin-top:0;margin-bottom:6px;">' +
            '<span class="tag metered">METERED EIA</span>' +
            '<span class="tag">SCHEMATIC CURVE</span>' +
            '<span class="tag">' + esc(t.country) + '</span>' +
          '</div>' +
          '<div class="drawer-title">' + esc(t.us_ba_name) + ' &harr; ' + esc(t.foreign_name) + '</div>' +
          '<div class="drawer-sub mono">' + esc(t.us_ba) + ' (' + esc(t.us_region) + ') &harr; ' + esc(t.foreign_ba) + '</div>' +
        '</div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Hourly Interchange</span><span class="stat-val mono">' + esc(t.mw == null ? "No data" : fmtSignedMW(t.mw)) + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Direction</span><span class="stat-val" style="font-size:12.5px;">' + esc(dirLabel) + '</span></div>' +
        '</div>' +
        '<div class="source-note">' +
          'Sign convention: negative values indicate power flowing into the US balancing authority; positive values indicate power flowing out to the interconnected foreign authority. ' +
          'Drawn as a schematic curve crossing the US&ndash;' + esc(t.country) + ' border (no traced international line geometry in project). Source: ' + esc(t.source || "EIA-930") + '.' +
        '</div>';
    } else if (view.type === "corridor") {
      const c = view.item;
      const mA = data.eia.regions_meta[c.from];
      const mB = data.eia.regions_meta[c.to];
      const wires = cache.corridorWires[pairKey(c.from, c.to)] || [];
      kind.textContent = "METERED EIA · INTERCHANGE CORRIDOR";
      content.innerHTML =
        '<div>' +
          '<div class="drawer-badge-row" style="margin-top:0;margin-bottom:6px;">' +
            '<span class="tag metered">METERED EIA</span>' +
            '<span class="tag">' + (wires.length ? (wires.length + ' HIFLD 230kV+ WIRES') : 'SCHEMATIC CURVE') + '</span>' +
          '</div>' +
          '<div class="drawer-title">' + esc(mA ? mA.name : c.from) + ' &rarr; ' + esc(mB ? mB.name : c.to) + '</div>' +
          '<div class="drawer-sub mono">' + esc(c.from) + ' &rarr; ' + esc(c.to) + '</div>' +
        '</div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Net Corridor Flow</span><span class="stat-val mono">' + fmtNum(c.mw) + ' MW</span></div>' +
          '<div class="stat-card"><span class="micro-label">Flow Layer</span><span class="stat-val mono">METERED EIA</span></div>' +
        '</div>' +
        '<div class="source-note">Source: ' + esc(c.source || "EIA-930") + '.</div>';
    } else if (view.type === "region") {
      const fr = currentFrame();
      const meta = data.eia.regions_meta[view.regionId];
      const rd = fr.regions[view.regionId];
      kind.textContent = "POWER REGION · EIA-930";
      const fState = flowStateOf(rd);
      const icClass = fState === "Exporting" ? "export" : (fState === "Importing" ? "import" : "");
      const fuelRows = Object.entries(rd.fuel_mix_pct || {})
        .filter(e => e[1] > 0)
        .sort((a, b) => b[1] - a[1])
        .map(e => {
          const col = (FUEL_COLORS[e[0]] || FUEL_COLORS.Other)[state.theme];
          return '<div class="bar-row"><span class="bar-name">' + esc(e[0]) + '</span>' +
            '<div class="bar-track"><div class="bar-fill" style="width:' + Math.min(100, e[1]) + '%;background:' + col + ';"></div></div>' +
            '<span class="bar-pct mono">' + e[1].toFixed(1) + '%</span></div>';
        }).join("");

      const nbrRows = (rd.top_neighbors || []).map(n => {
        const nm = data.eia.regions_meta[n.region] ? data.eia.regions_meta[n.region].short : n.region;
        const sign = n.mw >= 0 ? "+" : "−";
        return '<div class="list-item clickable" data-open-region="' + esc(n.region) + '">' +
          '<span>' + esc(nm) + '</span>' +
          '<span class="mono" style="color:' + (n.mw >= 0 ? "var(--export)" : "var(--import)") + ';">' + sign + fmtNum(Math.abs(n.mw)) + ' MW</span></div>';
      }).join("") || '<div class="list-item"><span>No direct inter-region ties reported</span></div>';

      content.innerHTML =
        '<div>' +
          '<div class="drawer-title">' + esc(meta.name) + '</div>' +
          '<div class="drawer-sub">' + esc(fr.ts_ct) + ' &middot; ' + esc(meta.states.join(", ")) + '</div>' +
          '<div class="drawer-badge-row">' +
            '<span class="tag ' + icClass + '">' + esc(fState) + '</span>' +
            (rd.strain !== "normal" ? '<span class="tag strain">' + esc(rd.strain.toUpperCase()) + ' STRAIN</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Demand</span><span class="stat-val mono">' + fmtGW(rd.demand_mw) + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Net Interchange</span><span class="stat-val mono">' + fmtSignedMW(rd.net_interchange_mw) + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Vs Forecast</span><span class="stat-val mono">' + (rd.vs_forecast_pct != null ? (rd.vs_forecast_pct >= 0 ? "+" : "") + rd.vs_forecast_pct + "%" : "—") + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">% of 72h Peak</span><span class="stat-val mono">' + (rd.pct_of_72h_peak != null ? rd.pct_of_72h_peak + "%" : "—") + '</span></div>' +
        '</div>' +
        '<div class="drawer-sec"><span class="micro-label">Generation Fuel Mix</span>' + fuelRows + '</div>' +
        '<div class="drawer-sec"><span class="micro-label">Top Metered Neighbor Flows</span>' + nbrRows + '</div>' +
        '<div class="source-note">' + esc(rd.spare_reserve_note || "") + '</div>';

      content.querySelectorAll("[data-open-region]").forEach(el => {
        el.onclick = () => openDrawer({ type: "region", regionId: el.dataset.openRegion });
      });
    } else if (view.type === "plant") {
      const p = view.item;
      kind.textContent = "POWER PLANT · EIA-860";
      content.innerHTML =
        '<div>' +
          '<div class="drawer-title">' + esc(p.name) + '</div>' +
          '<div class="drawer-sub">' + esc(p.operator) + ' &middot; ' + esc(p.state) + '</div>' +
          '<div class="drawer-badge-row">' +
            '<span class="tag">' + esc(p.fuel) + '</span>' +
            '<span class="tag">' + esc(p.iso) + '</span>' +
            (p.ngpl_mi != null && p.ngpl_mi <= 25 ? '<span class="tag ngpl">&le; 25 MI TO NGPL</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Capacity</span><span class="stat-val mono">' + fmtNum(p.mw) + ' MW</span></div>' +
          '<div class="stat-card"><span class="micro-label">Distance to NGPL</span><span class="stat-val mono">' + (p.ngpl_mi != null ? p.ngpl_mi + ' mi' : '—') + '</span></div>' +
        '</div>' +
        (p.ngpl_seg != null ? '<div class="list-item clickable" id="jump-ngpl"><span>Nearest NGPL Segment ' + esc(p.ngpl_seg) + ' (' + esc(p.ngpl_seg_name) + ')</span><span class="mono">Focus &rarr;</span></div>' : '') +
        '<div class="source-note">Source: ' + esc(p.src || "EIA-860") + '.</div>';
      const j = document.getElementById("jump-ngpl");
      if (j) j.onclick = () => jumpToNgplSegment(p.ngpl_seg);
    } else if (view.type === "dc") {
      const d = view.item;
      kind.textContent = "US DATA CENTER";
      content.innerHTML =
        '<div>' +
          '<div class="drawer-title">' + esc(d.name) + '</div>' +
          '<div class="drawer-sub">' + esc(d.op || "Operator undisclosed") + ' &middot; ' + esc(d.city ? d.city + ", " : "") + esc(d.state) + '</div>' +
          '<div class="drawer-badge-row">' +
            '<span class="tag">' + esc(d.st) + '</span>' +
            (d.ngpl_mi != null && d.ngpl_mi <= 25 ? '<span class="tag ngpl">&le; 25 MI TO NGPL</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Reported Load</span><span class="stat-val mono">' + (d.mw ? fmtNum(d.mw) + ' MW' : 'Not disclosed') + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Distance to NGPL</span><span class="stat-val mono">' + (d.ngpl_mi != null ? d.ngpl_mi + ' mi' : '—') + '</span></div>' +
        '</div>' +
        (d.ngpl_seg != null ? '<div class="list-item clickable" id="jump-ngpl"><span>Nearest NGPL Segment ' + esc(d.ngpl_seg) + ' (' + esc(d.ngpl_seg_name) + ')</span><span class="mono">Focus &rarr;</span></div>' : '') +
        '<div class="source-note">Cross-checked public dataset (FracTracker Alliance + open sources).</div>';
      const j = document.getElementById("jump-ngpl");
      if (j) j.onclick = () => jumpToNgplSegment(d.ngpl_seg);
    } else if (view.type === "ngpl_seg") {
      const p = view.item;
      kind.textContent = "NGPL PIPELINE SEGMENT";
      state.selectedNgplSeg = p.segment;
      render();
      const nearGas = cache.plants.filter(pl => pl.fuel === "Natural Gas" && pl.ngpl_seg === p.segment && pl.ngpl_mi <= 25).slice(0, 6);
      const plantRows = nearGas.map(pl =>
        '<div class="list-item"><span>' + esc(pl.name) + ' (' + esc(pl.state) + ')</span><span class="mono">' + fmtNum(pl.mw) + ' MW &middot; ' + pl.ngpl_mi + ' mi</span></div>'
      ).join("") || '<div class="list-item"><span>No gas plants within 25 mi</span></div>';
      content.innerHTML =
        '<div>' +
          '<div class="drawer-badge-row" style="margin-top:0;margin-bottom:6px;"><span class="tag ngpl">NGPL SEGMENT ' + esc(p.segment) + '</span><span class="tag">' + esc(p.zone) + '</span></div>' +
          '<div class="drawer-title">' + esc(p.name) + '</div>' +
          '<div class="drawer-sub">Public Kinder Morgan NGPL EBB footprint</div>' +
        '</div>' +
        '<div class="drawer-sec"><span class="micro-label">Nearby Natural Gas Plants (&le; 25 mi)</span>' + plantRows + '</div>';
    } else if (view.type === "station" || view.type === "storage") {
      const s = view.item;
      kind.textContent = view.type === "storage" ? "NGPL STORAGE FIELD" : "NGPL COMPRESSOR STATION";
      content.innerHTML =
        '<div>' +
          '<div class="drawer-badge-row" style="margin-top:0;margin-bottom:6px;"><span class="tag ngpl">NGPL FOOTPRINT</span></div>' +
          '<div class="drawer-title">' + esc(s.name) + '</div>' +
          '<div class="drawer-sub">' + esc(s.state) + (s.zone ? ' &middot; ' + esc(s.zone) : '') + '</div>' +
        '</div>';
    } else if (view.type === "sources") {
      kind.textContent = "SOURCES & METHODOLOGY";
      const rs = data.refreshStatus || {};
      const pp = rs.power_plants || {};
      const na = rs.north_america_borders || {};
      content.innerHTML =
        '<div><div class="drawer-title">Public Data Sources (v1.2.0)</div><div class="drawer-sub">Real public feeds only &middot; zero fabricated values</div></div>' +
        '<div class="list-item"><span>EIA-930 Electric Grid Monitor</span><span class="mono">13 US regions + 11 CA/MX ties</span></div>' +
        '<div class="list-item"><span>EIA-860 US Power Plants</span><span class="mono">' + fmtNum(pp.total_plants) + ' (' + fmtNum(pp.alaska_plants) + ' AK, ' + fmtNum(pp.hawaii_plants) + ' HI)</span></div>' +
        '<div class="list-item"><span>DHS HIFLD 230 kV+ Lines</span><span class="mono">' + fmtNum(cache.txLines.length + cache.akTxLines.length) + ' segments</span></div>' +
        '<div class="list-item"><span>Natural Earth 10m Admin-1</span><span class="mono">' + (na.us_states || 51) + ' US, ' + (na.canada_provinces || 13) + ' CA, ' + (na.mexico_states || 33) + ' MX</span></div>' +
        '<div class="list-item"><span>NGPL Public EBB Footprint</span><span class="mono">38 segments &middot; 51 stations</span></div>' +
        '<div class="source-note">Metered EIA flows (solid #00D4FF 2.5 px) are real EIA-930 metered interchanges. Estimated state-to-state flows (dashed #5A6570 1.5 px) remain disabled until a verified modeled dataset is added.</div>';
    } else if (view.type === "mismatch") {
      kind.textContent = "DATA CENTER CROSS-CHECK LOG";
      const ml = data.mismatchLog || {};
      const items = (ml.mismatches || []).slice(0, 12).map(m =>
        '<div class="list-item"><span>' + esc(m.name || m.facility || "Record") + '</span><span class="mono">' + esc(m.note || m.reason || "") + '</span></div>'
      ).join("") || '<div class="list-item"><span>No open mismatches recorded</span></div>';
      content.innerHTML =
        '<div><div class="drawer-title">Nightly Cross-Check Log</div><div class="drawer-sub">' + esc(ml.generated_ct || "") + '</div></div>' +
        '<div class="drawer-sec">' + items + '</div>';
    }

    drawer.classList.add("open");
    if (viewW <= 900) document.getElementById("drawer-backdrop").classList.add("open");
  }

  function collapseLegend() {
    document.getElementById("legend").classList.add("collapsed");
  }

  function closeDrawer() {
    document.getElementById("drawer").classList.remove("open");
    document.getElementById("drawer-backdrop").classList.remove("open");
    state.selectedNgplSeg = null;
    state.selectedFlow = null;
    state.drawerHistory = [];
    render();
  }

  function jumpToNgplSegment(segId) {
    state.ngplOn = true;
    state.selectedNgplSeg = segId;
    const seg = cache.ngplSegs.find(s => s.props.segment === segId);
    if (seg && seg.lines.length) {
      let sx = 0, sy = 0, cnt = 0;
      for (const arr of seg.lines) {
        for (let i = 0; i < arr.length; i += 2) { sx += arr[i]; sy += arr[i + 1]; cnt += 1; }
      }
      if (cnt) {
        state.centerX = sx / cnt;
        state.centerY = sy / cnt;
        state.zoom = Math.max(state.zoom, 2.8);
      }
      openDrawer({ type: "ngpl_seg", item: seg.props });
    }
    updatePills();
    updateLegend();
    render();
  }

  // =========================================================================
  // 12. PAN, ZOOM, PINCH-TO-ZOOM & POINTER INTERACTIONS
  // =========================================================================
  const activePointers = new Map();
  let dragging = false;
  let dragStartX = 0, dragStartY = 0;
  let dragStartCX = 0, dragStartCY = 0;
  let dragMoved = false;
  let pinchState = null;

  function canvasPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }
  function pinchPair() {
    const it = activePointers.values();
    return [it.next().value, it.next().value];
  }
  function beginPinch() {
    const [a, b] = pinchPair();
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    pinchState = {
      startDist: Math.max(12, dist),
      startZoom: state.zoom,
      anchorWorld: screenToWorld(midX, midY),
    };
    dragging = false;
    dragMoved = true;
    canvas.classList.remove("dragging");
    tooltip.classList.remove("visible");
  }
  function applyPinch() {
    if (!pinchState || activePointers.size < 2) return;
    const [a, b] = pinchPair();
    const dist = Math.max(12, Math.hypot(b.x - a.x, b.y - a.y));
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    const ratio = dist / pinchState.startDist;
    state.zoom = clampZoom(pinchState.startZoom + Math.log2(ratio));
    const sc = worldScale();
    state.centerX = pinchState.anchorWorld[0] - (midX - viewW * 0.5) / sc;
    state.centerY = pinchState.anchorWorld[1] - (midY - viewH * 0.5) / sc;
    render();
  }
  function resumeSinglePan() {
    const rem = activePointers.values().next().value;
    if (!rem) { dragging = false; return; }
    dragging = true;
    dragStartX = rem.x;
    dragStartY = rem.y;
    dragStartCX = state.centerX;
    dragStartCY = state.centerY;
  }

  canvas.addEventListener("pointerdown", function(e) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const pt = canvasPoint(e);
    activePointers.set(e.pointerId, { x: pt[0], y: pt[1] });
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    if (activePointers.size >= 2) {
      beginPinch();
      return;
    }
    dragging = true;
    dragMoved = false;
    dragStartX = pt[0];
    dragStartY = pt[1];
    dragStartCX = state.centerX;
    dragStartCY = state.centerY;
    canvas.classList.add("dragging");
  });

  canvas.addEventListener("pointermove", function(e) {
    const pt = canvasPoint(e);
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: pt[0], y: pt[1] });
    }
    if (activePointers.size >= 2) {
      if (!pinchState) beginPinch();
      applyPinch();
      return;
    }
    if (dragging) {
      const dx = pt[0] - dragStartX;
      const dy = pt[1] - dragStartY;
      if (Math.hypot(dx, dy) > 4) dragMoved = true;
      const sc = worldScale();
      state.centerX = dragStartCX - dx / sc;
      state.centerY = dragStartCY - dy / sc;
      tooltip.classList.remove("visible");
      render();
      return;
    }
    const hit = hitTest(pt[0], pt[1]);
    const nextHover = (hit && (hit.type === "corridor" || hit.type === "tie"))
      ? { kind: hit.type, id: hit.id }
      : null;
    const hoverChanged =
      (!!nextHover !== !!state.hoveredFlow) ||
      (nextHover && state.hoveredFlow && (nextHover.kind !== state.hoveredFlow.kind || nextHover.id !== state.hoveredFlow.id));
    state.hoveredFlow = nextHover;
    canvas.classList.toggle("pointer", !!hit);
    showTooltip(hit, pt[0], pt[1]);
    if (hoverChanged) render();
  });

  function endPointer(e) {
    const pt = canvasPoint(e);
    const wasPinching = !!pinchState;
    activePointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    if (activePointers.size >= 2) {
      beginPinch();
      return;
    }
    if (wasPinching) {
      pinchState = null;
      if (activePointers.size === 1) resumeSinglePan();
      else canvas.classList.remove("dragging");
      return;
    }
    const wasDrag = dragging;
    dragging = false;
    canvas.classList.remove("dragging");
    if (wasDrag && !dragMoved) {
      const hit = hitTest(pt[0], pt[1]);
      if (hit) {
        if (hit.type === "corridor" || hit.type === "tie") {
          const sameSel = state.selectedFlow && state.selectedFlow.kind === hit.type && state.selectedFlow.id === hit.id;
          if (sameSel) {
            closeDrawer();
            return;
          }
          state.selectedFlow = { kind: hit.type, id: hit.id };
          render();
          openDrawer(hit);
        } else {
          state.selectedFlow = null;
          openDrawer(hit);
        }
      }
    }
  }

  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("pointerleave", function() {
    if (!dragging && activePointers.size === 0) {
      tooltip.classList.remove("visible");
      if (state.hoveredFlow) {
        state.hoveredFlow = null;
        render();
      }
    }
  });

  canvas.addEventListener("wheel", function(e) {
    e.preventDefault();
    const pt = canvasPoint(e);
    const factor = e.ctrlKey ? -e.deltaY * 0.012 : (e.deltaY < 0 ? 0.25 : -0.25);
    zoomAround(pt[0], pt[1], state.zoom + factor);
  }, { passive: false });

  // =========================================================================
  // 13. UI CONTROLS WIRING
  // =========================================================================
  function closePopovers() {
    document.getElementById("pop-power").classList.remove("open");
    document.getElementById("pop-dc").classList.remove("open");
  }

  document.getElementById("btn-theme").onclick = function() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    document.body.classList.toggle("light", state.theme === "light");
    document.getElementById("theme-label").textContent = state.theme === "dark" ? "Light" : "Dark";
    document.getElementById("theme-icon").innerHTML = state.theme === "dark" ? "&#9788;" : "&#9790;";
    updateLegend();
    render();
  };

  document.getElementById("btn-ngpl").onclick = function() {
    state.ngplOn = !state.ngplOn;
    updatePills();
    updateLegend();
    render();
  };

  document.getElementById("btn-power").onclick = function(e) {
    e.stopPropagation();
    const pop = document.getElementById("pop-power");
    const willOpen = !pop.classList.contains("open");
    closePopovers();
    if (willOpen) pop.classList.add("open");
  };
  document.getElementById("btn-power-done").onclick = closePopovers;

  document.getElementById("btn-dc").onclick = function(e) {
    e.stopPropagation();
    const pop = document.getElementById("pop-dc");
    const willOpen = !pop.classList.contains("open");
    closePopovers();
    if (willOpen) pop.classList.add("open");
  };
  document.getElementById("btn-dc-done").onclick = closePopovers;

  document.addEventListener("click", function(e) {
    if (!e.target.closest(".popover-wrap")) closePopovers();
  });

  function syncLayerControls() {
    document.getElementById("chk-all-on").checked = state.allOn;
    document.getElementById("all-on-row").classList.toggle("on", state.allOn);
    document.getElementById("all-on-label").textContent = state.allOn ? "ON" : "All On";
    document.getElementById("chk-metered").checked = meteredShown();
    document.getElementById("chk-estimated").checked = estimatedShown();
    document.getElementById("chk-estimated").disabled = !data.estimatedFlows;
    document.getElementById("row-estimated").classList.toggle("disabled-row", !data.estimatedFlows);
    document.getElementById("chk-strain").checked = strainShown();
    document.getElementById("chk-tx").checked = state.txOn;
    document.getElementById("chk-anim").checked = state.animOn;
    document.getElementById("chk-plants").checked = state.plantsOn;
    document.getElementById("chk-plants-near").checked = state.plantsNearNgpl;
    document.getElementById("chk-dc").checked = state.dcOn;
    document.getElementById("chk-dc-near").checked = state.dcNearNgpl;
  }

  function dropAllOnIfBroken() {
    if (state.allOn && !(state.meteredOn && state.strainOn && state.txOn && state.plantsOn)) {
      state.allOn = false;
    }
  }

  function setAllOn(on) {
    state.allOn = on;
    if (on) {
      state.meteredOn = true;
      state.estimatedOn = !!data.estimatedFlows;
      state.strainOn = true;
      state.txOn = true;
      state.plantsOn = true;
      state.animOn = !REDUCED_MOTION && viewW >= 600;
    } else {
      state.strainOn = false;
      state.txOn = false;
      state.plantsOn = false;
    }
    syncLayerControls();
    updatePills();
    updateLegend();
    render();
  }

  document.getElementById("chk-all-on").onchange = function(e) { setAllOn(e.target.checked); };
  document.getElementById("chk-metered").onchange = function(e) {
    state.meteredOn = e.target.checked;
    if (!state.meteredOn) { state.animOn = false; state.selectedFlow = null; }
    else if (!REDUCED_MOTION && viewW >= 600) { state.animOn = true; }
    dropAllOnIfBroken();
    syncLayerControls(); updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-estimated").onchange = function(e) {
    if (!data.estimatedFlows) { e.target.checked = false; return; }
    state.estimatedOn = e.target.checked;
    syncLayerControls(); updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-strain").onchange = function(e) {
    state.strainOn = e.target.checked;
    dropAllOnIfBroken();
    syncLayerControls(); updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-tx").onchange = function(e) {
    state.txOn = e.target.checked;
    dropAllOnIfBroken();
    syncLayerControls(); updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-anim").onchange = function(e) {
    state.animOn = e.target.checked && !REDUCED_MOTION;
    if (state.animOn && !meteredShown()) state.meteredOn = true;
    syncLayerControls(); updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-plants").onchange = function(e) {
    state.plantsOn = e.target.checked;
    dropAllOnIfBroken();
    syncLayerControls(); updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-plants-near").onchange = function(e) {
    state.plantsNearNgpl = e.target.checked;
    if (state.plantsNearNgpl && !state.plantsOn) state.plantsOn = true;
    syncLayerControls(); updatePills(); updateLegend(); render();
  };

  document.querySelectorAll("#fuel-chips .chip").forEach(btn => {
    btn.onclick = function() {
      state.fuelFilter = btn.dataset.fuel;
      document.querySelectorAll("#fuel-chips .chip").forEach(b => {
        b.classList.remove("active", "gas-active");
        if (b.dataset.fuel === state.fuelFilter) {
          b.classList.add(state.fuelFilter === "Natural Gas" ? "gas-active" : "active");
        }
      });
      if (!state.plantsOn) state.plantsOn = true;
      syncLayerControls(); updatePills(); updateLegend(); render();
    };
  });

  document.getElementById("chk-dc").onchange = function(e) {
    state.dcOn = e.target.checked;
    updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-dc-near").onchange = function(e) {
    state.dcNearNgpl = e.target.checked;
    if (state.dcNearNgpl && !state.dcOn) { state.dcOn = true; document.getElementById("chk-dc").checked = true; }
    updatePills(); updateLegend(); render();
  };
  document.querySelectorAll("#dc-status-chips .chip").forEach(btn => {
    btn.onclick = function() {
      state.dcStatus = btn.dataset.dcst;
      document.querySelectorAll("#dc-status-chips .chip").forEach(b => b.classList.toggle("active", b === btn));
      if (!state.dcOn) { state.dcOn = true; document.getElementById("chk-dc").checked = true; }
      updatePills(); updateLegend(); render();
    };
  });

  document.getElementById("btn-sources").onclick = function() { closePopovers(); openDrawer({ type: "sources" }); };
  document.getElementById("btn-mismatch").onclick = function() { closePopovers(); openDrawer({ type: "mismatch" }); };

  document.getElementById("btn-legend-toggle").onclick = function() {
    const leg = document.getElementById("legend");
    leg.classList.toggle("collapsed");
    document.getElementById("legend-chev").innerHTML = leg.classList.contains("collapsed") ? "&#9656;" : "&#9662;";
  };

  document.getElementById("btn-drawer-close").onclick = closeDrawer;
  document.getElementById("drawer-backdrop").onclick = closeDrawer;
  document.getElementById("btn-drawer-back").onclick = function() {
    if (state.drawerHistory.length > 1) {
      state.drawerHistory.pop();
      openDrawer(state.drawerHistory[state.drawerHistory.length - 1], false);
    }
  };

  document.getElementById("btn-zoom-in").onclick = function() { zoomAround(viewW * 0.5, viewH * 0.5, state.zoom + 0.5); };
  document.getElementById("btn-zoom-out").onclick = function() { zoomAround(viewW * 0.5, viewH * 0.5, state.zoom - 0.5); };
  document.getElementById("btn-zoom-reset").onclick = function() { fitNorthAmerica(); render(); };

  const scrubRange = document.getElementById("scrub-range");
  scrubRange.oninput = function() {
    state.frameIdx = Number(scrubRange.value);
    updateKPIs();
    render();
  };
  document.getElementById("btn-play").onclick = function() {
    state.playing = !state.playing;
    document.getElementById("btn-play").innerHTML = state.playing ? "&#10074;&#10074;" : "&#9654;";
    if (state.playing) {
      state.playTimer = setInterval(function() {
        state.frameIdx = (state.frameIdx + 1) % data.eia.frames.length;
        scrubRange.value = String(state.frameIdx);
        updateKPIs();
        render();
      }, 650);
    } else {
      clearInterval(state.playTimer);
    }
  };

  window.addEventListener("resize", resize);

  window.__APP__ = {
    state, cache, data,
    albers: NA_PROJ,
    flowStats: function() {
      const fr = currentFrame();
      const cors = (fr && fr.corridors) || [];
      const ties = (fr && fr.cross_border_ties) || [];
      let matched = 0, activeWires = 0, fallback = 0;
      for (const cor of cors) {
        const wires = cache.corridorWires[pairKey(cor.from, cor.to)] || [];
        if (wires.length) { matched += 1; activeWires += wires.length; }
        else fallback += 1;
      }
      return {
        version: "1.2.0",
        frameIdx: state.frameIdx,
        defaultFrameIndex: data.eia ? data.eia.default_frame_index : null,
        corridors: cors.length,
        matchedCorridors: matched,
        fallbackCorridors: fallback,
        activeWireSegments: activeWires,
        crossBorderTotal: ties.length,
        crossBorderPopulated: ties.filter(t => t.mw != null).length,
        crossBorderRendered: cache.visibleTies.filter(t => !t.blank).length,
        akPlants: cache.akPlants.length,
        hiPlants: cache.hiPlants.length,
        akTxLines: cache.akTxLines.length,
        usStates: cache.usStates.length + (cache.akState ? 1 : 0) + (cache.hiState ? 1 : 0),
        canadaProvinces: cache.canadaProvinces.length,
        mexicoStates: cache.mexicoStates.length,
        subnationalBorders: cache.subnationalBorders.length,
        countryBorders: cache.countryBorders.length,
        animOn: state.animOn,
        animPhase: state.animPhase,
      };
    },
    openDrawer, closeDrawer, jumpToNgplSegment,
    updatePills, updateLegend, updateKPIs, render, fitNorthAmerica,
  };

  resize();
  loadAll().catch(function(err) { console.error("Dashboard load error:", err); });
})();
