(() => {
  "use strict";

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

  const state = {
    theme: "dark",
    ngplOn: true,
    bgMode: "off",
    allOn: false,
    txOn: false,
    animOn: false,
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
    drawerHistory: [],
    centerLon: -96.2,
    centerLat: 38.4,
    zoom: 4.35,
    animPhase: 0,
  };

  const data = {
    states: null,
    ngplSegments: null,
    ngplMarketZone: null,
    ngplStations: null,
    eia: null,
    plants: null,
    tx: null,
    dcs: null,
    refreshStatus: null,
    mismatchLog: null,
  };

  const cache = {
    states: [],
    marketZone: [],
    ngplSegs: [],
    ngplStations: [],
    ngplStorage: [],
    txLines: [],
    corridorWires: {},
    corridorWireCount: 0,
    corridorWirePairs: 0,
    plants: [],
    dcs: [],
    visiblePlants: [],
    visibleDcs: [],
    visibleStations: [],
    visibleStorage: [],
  };

  function lonToX(lon) { return (lon + 180) / 360; }
  function latToY(lat) {
    const rad = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    return 0.5 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / (2 * Math.PI);
  }
  function projectRing(coords) {
    const arr = new Float64Array(coords.length * 2);
    for (let i = 0; i < coords.length; i++) {
      arr[i * 2] = lonToX(coords[i][0]);
      arr[i * 2 + 1] = latToY(coords[i][1]);
    }
    return arr;
  }

  const canvas = document.getElementById("map-canvas");
  const ctx = canvas.getContext("2d");
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  function resize() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    canvas.style.width = viewW + "px";
    canvas.style.height = viewH + "px";
    if (viewW < 600) {
      document.getElementById("legend").classList.add("collapsed");
      state.animOn = false;
      document.getElementById("chk-anim").checked = false;
    }
    render();
  }

  function worldScale() { return 256 * Math.pow(2, state.zoom); }
  function worldToScreen(mx, my) {
    const sc = worldScale();
    const cx = lonToX(state.centerLon) * sc;
    const cy = latToY(state.centerLat) * sc;
    return [mx * sc - cx + viewW * 0.5, my * sc - cy + viewH * 0.5];
  }
  function screenToWorld(sx, sy) {
    const sc = worldScale();
    const cx = lonToX(state.centerLon) * sc;
    const cy = latToY(state.centerLat) * sc;
    return [(sx - viewW * 0.5 + cx) / sc, (sy - viewH * 0.5 + cy) / sc];
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtNum(n) { return n == null || isNaN(n) ? "—" : Math.round(n).toLocaleString("en-US"); }
  function fmtGW(mw) { return mw == null || isNaN(mw) ? "—" : (mw / 1000).toFixed(1) + " GW"; }

  function flowStateOf(rd) {
    const ic = rd ? rd.net_interchange_mw : null;
    if (ic == null || ic === 0) return "Balanced";
    return ic > 0 ? "Exporting" : "Importing";
  }

  function flowsShown() { return state.allOn || state.bgMode === "flows"; }
  function strainShown() { return state.allOn || state.bgMode === "strain"; }
  function gridBgShown() { return flowsShown() || strainShown(); }

  const ZOOM_MIN = 3.4, ZOOM_MAX = 11.5;
  function clampZoom(z) { return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)); }

  // Zoom so the world point currently under screen (sx, sy) stays under (tx, ty).
  function zoomAround(sx, sy, newZoom, tx, ty) {
    if (tx == null) tx = sx;
    if (ty == null) ty = sy;
    const w = screenToWorld(sx, sy);
    state.zoom = clampZoom(newZoom);
    const sc = worldScale();
    const lonX = w[0] - (tx - viewW * 0.5) / sc;
    const latY = w[1] - (ty - viewH * 0.5) / sc;
    state.centerLon = Math.max(-135, Math.min(-60, lonX * 360 - 180));
    const latRad = 2 * Math.atan(Math.exp((0.5 - latY) * 2 * Math.PI)) - Math.PI / 2;
    state.centerLat = Math.max(20, Math.min(54, (latRad * 180) / Math.PI));
  }


  function pairKey(a, b) { return a < b ? a + "|" + b : b + "|" + a; }

  function pointInLonLatRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
    }
    return inside;
  }

  function buildStateIndex(statesGeo) {
    const out = [];
    for (const f of statesGeo.features) {
      const name = (f.properties && f.properties.name) || "";
      if (name === "Alaska" || name === "Hawaii" || name === "Puerto Rico") continue;
      const g = f.geometry;
      const rings = [];
      if (g.type === "Polygon") rings.push(g.coordinates[0]);
      else if (g.type === "MultiPolygon") {
        for (const poly of g.coordinates) rings.push(poly[0]);
      }
      for (const ring of rings) {
        let minLon = 180, maxLon = -180, minLat = 90, maxLat = -90;
        for (const pt of ring) {
          if (pt[0] < minLon) minLon = pt[0];
          if (pt[0] > maxLon) maxLon = pt[0];
          if (pt[1] < minLat) minLat = pt[1];
          if (pt[1] > maxLat) maxLat = pt[1];
        }
        out.push({ name, ring, minLon, maxLon, minLat, maxLat });
      }
    }
    return out;
  }

  function regionAt(lon, lat, stateIndex, stateToRegion) {
    for (const st of stateIndex) {
      if (lon < st.minLon || lon > st.maxLon || lat < st.minLat || lat > st.maxLat) continue;
      if (pointInLonLatRing(lon, lat, st.ring)) return stateToRegion[st.name] || null;
    }
    return null;
  }

  function lineLengthDeg(coords) {
    let len = 0;
    for (let i = 1; i < coords.length; i++) {
      const dx = coords[i][0] - coords[i - 1][0];
      const dy = coords[i][1] - coords[i - 1][1];
      len += Math.sqrt(dx * dx + dy * dy);
    }
    return len;
  }


  function clipToCorridorBand(coords, regs, a, b) {
    // Keep the real line geometry in a band around the A/B transition.
    let cross = -1;
    for (let i = 0; i < regs.length - 1; i++) {
      const r1 = regs[i], r2 = regs[i + 1];
      if (r1 && r2 && r1 !== r2 && ((r1 === a && r2 === b) || (r1 === b && r2 === a))) {
        cross = i;
        break;
      }
    }
    if (cross < 0) return coords;
    const band = 1.35;
    const cx = (coords[cross][0] + coords[cross + 1][0]) / 2;
    const cy = (coords[cross][1] + coords[cross + 1][1]) / 2;
    let lo = cross, hi = cross + 1;
    while (lo > 0) {
      const dx = coords[lo - 1][0] - cx, dy = coords[lo - 1][1] - cy;
      if (Math.sqrt(dx * dx + dy * dy) > band) break;
      lo--;
    }
    while (hi < coords.length - 1) {
      const dx = coords[hi + 1][0] - cx, dy = coords[hi + 1][1] - cy;
      if (Math.sqrt(dx * dx + dy * dy) > band) break;
      hi++;
    }
    const clipped = coords.slice(lo, hi + 1);
    return clipped.length >= 2 ? clipped : coords;
  }

  function orientCoords(coords, regs, startRegion) {
    const first = regs.find(r => r);
    const last = [...regs].reverse().find(r => r);
    if (first && last && first !== last && first !== startRegion && last === startRegion) {
      return coords.slice().reverse();
    }
    if (first && first !== startRegion && last === startRegion) return coords.slice().reverse();
    return coords;
  }

  function buildCorridorWires(txGeo, statesGeo, stateToRegion) {
    const stateIndex = buildStateIndex(statesGeo);
    const buckets = {};
    const consider = function(coords, voltage) {
      if (!coords || coords.length < 2) return;
      const regs = coords.map(pt => regionAt(pt[0], pt[1], stateIndex, stateToRegion));
      const seq = [];
      for (const r of regs) {
        if (!r) continue;
        if (!seq.length || seq[seq.length - 1] !== r) seq.push(r);
      }
      for (let i = 0; i < seq.length - 1; i++) {
        const a = seq[i], b = seq[i + 1];
        if (!a || !b || a === b) continue;
        const key = pairKey(a, b);
        const startRegion = a < b ? a : b;
        const clipped = clipToCorridorBand(coords, regs, a, b);
        const clippedRegs = clipped.map(pt => regionAt(pt[0], pt[1], stateIndex, stateToRegion));
        const oriented = orientCoords(clipped, clippedRegs, startRegion);
        const len = lineLengthDeg(clipped);
        if (!buckets[key]) buckets[key] = [];
        buckets[key].push({ v: voltage || 230, len, startRegion, coords: oriented });
      }
    };
    for (const f of txGeo.features) {
      const g = f.geometry;
      const v = (f.properties && f.properties.v) || 230;
      if (g.type === "LineString") consider(g.coordinates, v);
      else if (g.type === "MultiLineString") g.coordinates.forEach(c => consider(c, v));
    }
    const wires = {};
    let total = 0;
    for (const key of Object.keys(buckets)) {
      const seen = new Set();
      const uniq = [];
      for (const item of buckets[key]) {
        const a = item.coords[0], b = item.coords[item.coords.length - 1];
        const sig = [a[0].toFixed(3), a[1].toFixed(3), b[0].toFixed(3), b[1].toFixed(3), item.v].join(",");
        const sigR = [b[0].toFixed(3), b[1].toFixed(3), a[0].toFixed(3), a[1].toFixed(3), item.v].join(",");
        if (seen.has(sig) || seen.has(sigR)) continue;
        seen.add(sig);
        uniq.push(item);
      }
      uniq.sort((x, y) => (y.v - x.v) || (y.len - x.len));
      const picked = uniq.slice(0, 5);
      wires[key] = picked.map(item => ({
        v: item.v,
        startRegion: item.startRegion,
        path: projectRing(item.coords),
      }));
      total += wires[key].length;
    }
    return { wires, total, pairs: Object.keys(wires).length };
  }


  function reversePath(path) {
    const out = new Float64Array(path.length);
    const n = path.length / 2;
    for (let i = 0; i < n; i++) {
      out[i * 2] = path[(n - 1 - i) * 2];
      out[i * 2 + 1] = path[(n - 1 - i) * 2 + 1];
    }
    return out;
  }

  function pointAlongPath(path, t) {
    const n = path.length / 2;
    if (n < 2) return [path[0], path[1]];
    const segLens = [];
    let total = 0;
    for (let i = 0; i < n - 1; i++) {
      const dx = path[(i + 1) * 2] - path[i * 2];
      const dy = path[(i + 1) * 2 + 1] - path[i * 2 + 1];
      const len = Math.sqrt(dx * dx + dy * dy);
      segLens.push(len);
      total += len;
    }
    if (total <= 0) return [path[0], path[1]];
    let dist = ((t % 1) + 1) % 1 * total;
    for (let i = 0; i < segLens.length; i++) {
      if (dist <= segLens[i] || i === segLens.length - 1) {
        const u = segLens[i] > 0 ? dist / segLens[i] : 0;
        const x = path[i * 2] + (path[(i + 1) * 2] - path[i * 2]) * u;
        const y = path[i * 2 + 1] + (path[(i + 1) * 2 + 1] - path[i * 2 + 1]) * u;
        return [x, y];
      }
      dist -= segLens[i];
    }
    return [path[path.length - 2], path[path.length - 1]];
  }

  function currentFrame() {
    if (!data.eia || !data.eia.frames.length) return null;
    return data.eia.frames[Math.max(0, Math.min(state.frameIdx, data.eia.frames.length - 1))];
  }

  async function loadAll() {
    const [states, segs, mz, stations, eia, plants, tx, dcs, rstat, mlog] = await Promise.all([
      fetch("data/us_states.geojson").then(r => r.json()),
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

    data.states = states;
    data.ngplSegments = segs;
    data.ngplMarketZone = mz;
    data.ngplStations = stations;
    data.eia = eia;
    data.plants = plants;
    data.tx = tx;
    data.dcs = dcs;
    data.refreshStatus = rstat;
    data.mismatchLog = mlog;

    for (const f of states.features) {
      const name = (f.properties && f.properties.name) || "";
      if (name === "Alaska" || name === "Hawaii" || name === "Puerto Rico") continue;
      const rings = [];
      const g = f.geometry;
      if (g.type === "Polygon") rings.push(projectRing(g.coordinates[0]));
      else if (g.type === "MultiPolygon") {
        for (const poly of g.coordinates) rings.push(projectRing(poly[0]));
      }
      cache.states.push({ name, regionId: eia.state_to_region[name] || null, rings });
    }

    for (const f of mz.features) {
      const g = f.geometry;
      if (g.type === "Polygon") cache.marketZone.push(projectRing(g.coordinates[0]));
      else if (g.type === "MultiPolygon") {
        for (const poly of g.coordinates) cache.marketZone.push(projectRing(poly[0]));
      }
    }

    for (const f of segs.features) {
      const lines = [];
      const g = f.geometry;
      let minLon = 180, maxLon = -180, minLat = 90, maxLat = -90;
      const addLine = function(coords) {
        lines.push(projectRing(coords));
        for (const pt of coords) {
          if (pt[0] < minLon) minLon = pt[0];
          if (pt[0] > maxLon) maxLon = pt[0];
          if (pt[1] < minLat) minLat = pt[1];
          if (pt[1] > maxLat) maxLat = pt[1];
        }
      };
      if (g.type === "LineString") addLine(g.coordinates);
      else if (g.type === "MultiLineString") g.coordinates.forEach(addLine);
      cache.ngplSegs.push({
        props: f.properties,
        lines,
        center: [(minLon + maxLon) / 2, (minLat + maxLat) / 2],
      });
    }

    for (const s of (stations.stations || [])) {
      cache.ngplStations.push(Object.assign({}, s, { mx: lonToX(s.lon), my: latToY(s.lat) }));
    }
    for (const s of (stations.storage_fields || [])) {
      cache.ngplStorage.push(Object.assign({}, s, { mx: lonToX(s.lon), my: latToY(s.lat) }));
    }

    for (const f of tx.features) {
      const lines = [];
      const g = f.geometry;
      if (g.type === "LineString") lines.push(projectRing(g.coordinates));
      else if (g.type === "MultiLineString") g.coordinates.forEach(c => lines.push(projectRing(c)));
      cache.txLines.push({ v: f.properties.v || 230, owner: f.properties.owner, lines });
    }

    for (const f of plants.features) {
      const lon = f.geometry.coordinates[0], lat = f.geometry.coordinates[1];
      cache.plants.push(Object.assign({}, f.properties, { lon, lat, mx: lonToX(lon), my: latToY(lat) }));
    }

    for (const f of dcs.features) {
      const lon = f.geometry.coordinates[0], lat = f.geometry.coordinates[1];
      cache.dcs.push(Object.assign({}, f.properties, { lon, lat, mx: lonToX(lon), my: latToY(lat) }));
    }

    const built = buildCorridorWires(tx, states, eia.state_to_region || {});
    cache.corridorWires = built.wires;
    cache.corridorWireCount = built.total;
    cache.corridorWirePairs = built.pairs;

    const dfi = eia.default_frame_index;
    const lastIdx = Math.max(0, eia.frames.length - 1);
    state.frameIdx = (Number.isInteger(dfi) && dfi >= 0 && dfi <= lastIdx) ? dfi : lastIdx;
    const range = document.getElementById("scrub-range");
    range.max = String(lastIdx);
    range.value = String(state.frameIdx);

    document.getElementById("ts-demand").textContent = eia.demand_timestamp_ct;
    document.getElementById("ts-flows").textContent = eia.flows_timestamp_ct;
    if (eia.lagged) {
      const lp = document.getElementById("lag-pill");
      lp.style.display = "inline-block";
      lp.title = eia.lag_reason || "Flows trail demand by > 6 hours";
    }
    document.getElementById("ts-ft").textContent = mlog.fractracker_last_edit_ct;
    document.getElementById("dc-xcheck-badge").textContent =
      mlog.summary.verified_by_open_data + " verified · " + mlog.summary.open_sites_not_in_fractracker + " open-only";

    const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion || viewW < 600) {
      state.animOn = false;
      document.getElementById("chk-anim").checked = false;
    }

    updateKPIs();
    updatePills();
    updateLegend();
    render();
  }

  function updateKPIs() {
    const f = currentFrame();
    if (!f) return;
    document.getElementById("kpi-demand").textContent = fmtGW(f.us_demand_mw);
    document.getElementById("kpi-interchange").textContent = fmtGW(f.gross_interchange_mw);
    document.getElementById("kpi-strain").textContent = f.strained_regions + " / 13";
    const gasNear = data.refreshStatus && data.refreshStatus.power_plants ? data.refreshStatus.power_plants.gas_plants_near_ngpl_25mi : null;
    document.getElementById("kpi-gas-near").textContent = fmtNum(gasNear);
    document.getElementById("scrub-ts").textContent = f.ts_short_ct;
    const note = document.getElementById("scrub-default-note");
    if (note && data.eia) {
      const dfi = data.eia.default_frame_index;
      const onDefault = Number.isInteger(dfi) && state.frameIdx === dfi && dfi !== data.eia.frames.length - 1;
      note.hidden = !onDefault;
      note.textContent = onDefault ? "Latest complete reporting hour" : "";
      note.title = data.eia.default_frame_note || "";
    }
  }

  function updatePills() {
    const btnNgpl = document.getElementById("btn-ngpl");
    btnNgpl.classList.toggle("ngpl-active", state.ngplOn);
    document.getElementById("badge-ngpl").textContent = state.ngplOn ? "ON" : "OFF";

    const powerActive = gridBgShown() || state.txOn || state.plantsOn;
    const btnPower = document.getElementById("btn-power");
    btnPower.classList.toggle("active", powerActive);
    const activeParts = [];
    if (state.allOn) {
      activeParts.push("All On");
    } else {
      if (flowsShown()) activeParts.push("Flows");
      if (strainShown()) activeParts.push("Strain");
      if (state.txOn) activeParts.push("230kV");
      if (state.plantsOn) activeParts.push(state.fuelFilter === "Natural Gas" ? "Gas" : state.fuelFilter);
    }
    document.getElementById("badge-power").textContent = powerActive ? activeParts.join(" · ") : "OFF";

    const btnDc = document.getElementById("btn-dc");
    btnDc.classList.toggle("dc-active", state.dcOn);
    document.getElementById("badge-dc").textContent = state.dcOn ? (state.dcNearNgpl ? "≤25mi" : "ON") : "OFF";

    document.getElementById("scrubber").classList.toggle("visible", flowsShown());
    syncLayerControls();
  }

  function updateLegend() {
    const body = document.getElementById("legend-body");
    const isLight = state.theme === "light";
    const parts = [];

    if (state.ngplOn) {
      parts.push(
        '<div class="leg-sec">' +
          '<span class="micro-label">NGPL Footprint (Top Layer)</span>' +
          '<div class="leg-row"><span class="leg-line" style="background:' + (isLight ? "#0369A1" : "#38BDF8") + ';height:3.5px;"></span>NGPL Pipeline Segments</div>' +
          '<div class="leg-row"><span class="leg-swatch" style="background:rgba(250,204,21,0.22);border:1.5px solid ' + (isLight ? "#B45309" : "#FACC15") + ';"></span>Market Delivery Zone</div>' +
          '<div class="leg-row"><span class="pill-dot" style="background:' + (isLight ? "#B45309" : "#FACC15") + ';border:1.5px solid ' + (isLight ? "#fff" : "#08090A") + ';"></span>Compressor Stations</div>' +
          '<div class="leg-row"><span class="leg-storage" style="display:inline-block;width:10px;height:10px;transform:rotate(45deg);background:' + (isLight ? "#FFFFFF" : "#08090A") + ';border:2px solid ' + (isLight ? "#0369A1" : "#22D3EE") + ';"></span>Storage Fields (' + cache.ngplStorage.length + ')</div>' +
        '</div>'
      );
    }

    const powerActive = gridBgShown() || state.txOn || state.plantsOn;
    if (powerActive) {
      let rows = "";
      if (flowsShown()) {
        rows +=
          '<div class="leg-row"><span class="leg-swatch" style="background:' + (isLight ? "rgba(2,132,199,0.25)" : "rgba(56,189,248,0.25)") + ';border:1px solid var(--export);"></span>Net Exporting Region</div>' +
          '<div class="leg-row"><span class="leg-swatch" style="background:' + (isLight ? "rgba(220,38,38,0.25)" : "rgba(248,113,113,0.25)") + ';border:1px solid var(--import);"></span>Net Importing Region</div>';
        const fr = currentFrame();
        if (fr && fr.corridors && fr.corridors.some(c => c.inferred)) {
          rows += '<div class="leg-row"><span class="leg-line" style="background:transparent;border-top:2px dashed ' + (isLight ? "rgba(2,132,199,0.7)" : "rgba(226,232,240,0.6)") + ';height:0;"></span>Corridor Arrows: Inferred</div>';
        }
      }
      if (strainShown()) {
        rows += '<div class="leg-row"><span class="leg-swatch" style="background:' + (isLight ? "rgba(217,119,6,0.26)" : "rgba(243,178,103,0.26)") + ';border:1.5px solid var(--strain);"></span>Elevated / High Grid Strain</div>';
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

  function drawPolyRings(rings, sc, cx, cy) {
    ctx.beginPath();
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) {
        const sx = r[i] * sc - cx + viewW * 0.5;
        const sy = r[i + 1] * sc - cy + viewH * 0.5;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
    }
  }

  function drawLineArray(arr, sc, cx, cy) {
    for (let i = 0; i < arr.length; i += 2) {
      const sx = arr[i] * sc - cx + viewW * 0.5;
      const sy = arr[i + 1] * sc - cy + viewH * 0.5;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
  }

  function drawHexagon(sx, sy, r) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const ang = (Math.PI / 3) * i - Math.PI / 6;
      const x = sx + r * Math.cos(ang);
      const y = sy + r * Math.sin(ang);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function plantMinMW() {
    if (state.zoom >= 8.5) return 1;
    if (state.zoom >= 6.0) return 50;
    // Continental USA zoom (z < 6.0): >= 400 MW, or >= 100 MW when Near NGPL is on
    if (state.plantsNearNgpl) return 100;
    return 400;
  }

  // Hexagon radius (center to vertex). Diameter = 2r.
  // z < 6.0: diameter 5-9 px (r 2.5-4.5); z >= 7.0: diameter 6-13 px (r 3-6.5);
  // smooth blend between z 6.0 and 7.0.
  function plantRadius(mw) {
    const t = Math.max(0, Math.min(1, Math.log10(Math.max(10, mw)) / 3.6));
    const k = Math.max(0, Math.min(1, (state.zoom - 6.0) / 1.0));
    const rMin = 2.5 + k * 0.5;
    const rMax = 4.5 + k * 2.0;
    return rMin + t * (rMax - rMin);
  }

  function render() {
    ctx.save();
    ctx.scale(dpr, dpr);

    const isLight = state.theme === "light";
    const sc = worldScale();
    const cx = lonToX(state.centerLon) * sc;
    const cy = latToY(state.centerLat) * sc;
    const frame = currentFrame();

    // 1. BASEMAP
    ctx.fillStyle = isLight ? "#DCE6F2" : "#0B111B";
    ctx.fillRect(0, 0, viewW, viewH);

    for (const st of cache.states) {
      drawPolyRings(st.rings, sc, cx, cy);
      ctx.fillStyle = isLight ? "#F1F4F8" : "#121B28";
      ctx.fill();
      ctx.strokeStyle = isLight ? "rgba(100,116,139,0.38)" : "rgba(148,163,184,0.18)";
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }

    // 2. POWER-GRID REGION FILL
    if (gridBgShown() && frame) {
      for (const st of cache.states) {
        if (!st.regionId) continue;
        const rdata = frame.regions[st.regionId];
        if (!rdata) continue;
        let fill = null, stroke = null, lw = 1;
        if (flowsShown()) {
          if (rdata.net_interchange_mw > 0) {
            fill = isLight ? "rgba(2, 132, 199, 0.14)" : "rgba(56, 189, 248, 0.14)";
            stroke = isLight ? "rgba(2, 132, 199, 0.35)" : "rgba(56, 189, 248, 0.30)";
          } else if (rdata.net_interchange_mw < 0) {
            fill = isLight ? "rgba(220, 38, 38, 0.14)" : "rgba(248, 113, 113, 0.14)";
            stroke = isLight ? "rgba(220, 38, 38, 0.35)" : "rgba(248, 113, 113, 0.30)";
          }
        } else if (strainShown()) {
          if (rdata.strain === "high" || rdata.strain === "elevated") {
            fill = isLight ? "rgba(217, 119, 6, 0.18)" : "rgba(243, 178, 103, 0.18)";
            stroke = isLight ? "rgba(217, 119, 6, 0.65)" : "rgba(243, 178, 103, 0.65)";
            lw = 1.5;
          }
        }
        if (fill) {
          drawPolyRings(st.rings, sc, cx, cy);
          ctx.fillStyle = fill;
          ctx.fill();
          if (stroke) {
            ctx.strokeStyle = stroke;
            ctx.lineWidth = lw;
            ctx.stroke();
          }
        }
      }

      // Strain stacked on top of Flows: amber borders only, so the flow fills stay readable.
      if (state.allOn && flowsShown() && strainShown()) {
        for (const st of cache.states) {
          if (!st.regionId) continue;
          const rdata = frame.regions[st.regionId];
          if (!rdata) continue;
          if (rdata.strain === "high" || rdata.strain === "elevated") {
            drawPolyRings(st.rings, sc, cx, cy);
            ctx.strokeStyle = isLight ? "rgba(180, 83, 9, 0.95)" : "rgba(243, 178, 103, 0.95)";
            ctx.lineWidth = rdata.strain === "high" ? 2.6 : 1.9;
            ctx.stroke();
          }
        }
      }

    }

    // 3. 230 kV+ TRANSMISSION LINES + FLOW DOTS
    if (state.txOn) {
      ctx.beginPath();
      for (const item of cache.txLines) {
        for (const arr of item.lines) drawLineArray(arr, sc, cx, cy);
      }
      ctx.strokeStyle = isLight ? "rgba(71, 85, 105, 0.22)" : "rgba(148, 163, 184, 0.24)";
      ctx.lineWidth = state.zoom >= 6 ? 1.4 : 1.05;
      ctx.stroke();
    }

    if (flowsShown() && frame && frame.corridors.length) {
      const drawDots = [];
      for (const cor of frame.corridors) {
        const key = pairKey(cor.from, cor.to);
        const wires = cache.corridorWires[key] || [];
        const mag = Math.max(0, cor.mw || 0);
        const speed = 0.55 + Math.min(1.6, mag / 2800);
        const dotsPer = mag >= 2000 ? 4 : (mag >= 800 ? 3 : 2);
        if (wires.length) {
          for (const wire of wires) {
            const path = wire.startRegion === cor.from ? wire.path : reversePath(wire.path);
            ctx.beginPath();
            for (let i = 0; i < path.length; i += 2) {
              const sx = path[i] * sc - cx + viewW * 0.5;
              const sy = path[i + 1] * sc - cy + viewH * 0.5;
              if (i === 0) ctx.moveTo(sx, sy);
              else ctx.lineTo(sx, sy);
            }
            ctx.strokeStyle = isLight ? "rgba(2, 132, 199, 0.55)" : "rgba(56, 189, 248, 0.42)";
            ctx.lineWidth = wire.v >= 500 ? 2.4 : (wire.v >= 345 ? 2.0 : 1.6);
            ctx.lineCap = "round";
            ctx.stroke();
            if (state.animOn) {
              for (let d = 0; d < dotsPer; d++) {
                const t = (state.animPhase * speed + d / dotsPer) % 1;
                const pt = pointAlongPath(path, t);
                drawDots.push([pt[0] * sc - cx + viewW * 0.5, pt[1] * sc - cy + viewH * 0.5, mag]);
              }
            }
          }
        } else {
          const mA = data.eia.regions_meta[cor.from];
          const mB = data.eia.regions_meta[cor.to];
          if (!mA || !mB) continue;
          const p1 = worldToScreen(lonToX(mA.centroid[0]), latToY(mA.centroid[1]));
          const p2 = worldToScreen(lonToX(mB.centroid[0]), latToY(mB.centroid[1]));
          const mx = (p1[0] + p2[0]) / 2;
          const my = (p1[1] + p2[1]) / 2;
          const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
          const cxp = mx - dy * 0.18;
          const cyp = my + dx * 0.18;
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.quadraticCurveTo(cxp, cyp, p2[0], p2[1]);
          ctx.strokeStyle = isLight ? "rgba(2, 132, 199, 0.40)" : "rgba(125, 211, 252, 0.38)";
          ctx.lineWidth = Math.min(2.6, 1.3 + mag / 3000);
          ctx.stroke();
          if (state.animOn) {
            for (let d = 0; d < dotsPer; d++) {
              const t = (state.animPhase * speed + d / dotsPer) % 1;
              const u = 1 - t;
              const px = u * u * p1[0] + 2 * u * t * cxp + t * t * p2[0];
              const py = u * u * p1[1] + 2 * u * t * cyp + t * t * p2[1];
              drawDots.push([px, py, mag]);
            }
          }
        }
      }
      if (drawDots.length) {
        ctx.save();
        for (const dot of drawDots) {
          const r = Math.min(4.8, 3.5 + dot[2] / 6000);
          ctx.beginPath();
          ctx.arc(dot[0], dot[1], r + 3.2, 0, Math.PI * 2);
          ctx.fillStyle = isLight ? "rgba(2, 132, 199, 0.28)" : "rgba(56, 189, 248, 0.34)";
          ctx.fill();
          ctx.beginPath();
          ctx.arc(dot[0], dot[1], r, 0, Math.PI * 2);
          ctx.fillStyle = "#38bdf8";
          ctx.fill();
          ctx.beginPath();
          ctx.arc(dot[0], dot[1], Math.max(1.6, r * 0.48), 0, Math.PI * 2);
          ctx.fillStyle = "#e0f2fe";
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 4A. POWER PLANTS (Zoom-Gated; Natural Gas Hexagon Hero)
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
        const sx = p.mx * sc - cx + viewW * 0.5;
        const sy = p.my * sc - cy + viewH * 0.5;
        if (sx < -20 || sx > viewW + 20 || sy < -20 || sy > viewH + 20) continue;
        drawList.push({ item: p, sx, sy, r: plantRadius(p.mw) });
      }

      for (const pass of [0, 1]) {
        for (const h of drawList) {
          const isGas = h.item.fuel === "Natural Gas";
          if ((pass === 0 && isGas) || (pass === 1 && !isGas)) continue;
          const colObj = FUEL_COLORS[h.item.fuel] || FUEL_COLORS.Other;
          const fill = isLight ? colObj.light : colObj.dark;
          ctx.globalAlpha = isGas ? 0.82 : ((!isGas && allMode) ? 0.75 : 1.0);
          if (isGas) {
            drawHexagon(h.sx, h.sy, h.r);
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
            ctx.lineWidth = 1.2;
            ctx.strokeStyle = casing;
            ctx.stroke();
          }
          cache.visiblePlants.push(h);
        }
      }
      ctx.globalAlpha = 1.0;
    }

    // 4B. DATA CENTERS (Diamond tokens)
    cache.visibleDcs = [];
    if (state.dcOn) {
      const casing = isLight ? "#FFFFFF" : "#08090A";
      for (const dc of cache.dcs) {
        if (state.dcNearNgpl && (dc.ngpl_mi == null || dc.ngpl_mi > 25)) continue;
        if (state.dcStatus === "Operating" && dc.st !== "Operating") continue;
        if (state.dcStatus === "Proposed & UC" && dc.st !== "Proposed" && dc.st !== "Under Construction") continue;
        const sx = dc.mx * sc - cx + viewW * 0.5;
        const sy = dc.my * sc - cy + viewH * 0.5;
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

    // 4C. ISO / REGION LABELS — above plants & data centers, below NGPL lines
    if (gridBgShown() && frame) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.lineWidth = 2.5;
      const halo = isLight ? "rgba(255, 255, 255, 0.90)" : "rgba(8, 9, 10, 0.85)";
      for (const entry of Object.entries(data.eia.regions_meta)) {
        const rid = entry[0], meta = entry[1];
        const rdata = frame.regions[rid];
        if (!rdata) continue;
        const pt = worldToScreen(lonToX(meta.centroid[0]), latToY(meta.centroid[1]));
        const sx = pt[0], sy = pt[1];
        if (sx < -40 || sx > viewW + 40 || sy < -40 || sy > viewH + 40) continue;
        const valTxt = flowsShown()
          ? ((rdata.net_interchange_mw >= 0 ? "+" : "") + (rdata.net_interchange_mw / 1000).toFixed(1) + "GW")
          : ((rdata.demand_mw / 1000).toFixed(1) + "GW");
        const name = meta.short.toUpperCase();
        ctx.font = "700 11px 'Roboto Mono', ui-monospace, monospace";
        ctx.strokeStyle = halo;
        ctx.strokeText(name, sx, sy - 6);
        ctx.fillStyle = isLight ? "rgba(15,23,42,0.82)" : "rgba(241,245,249,0.86)";
        ctx.fillText(name, sx, sy - 6);
        ctx.font = "500 10px 'Roboto Mono', ui-monospace, monospace";
        ctx.strokeStyle = halo;
        ctx.strokeText(valTxt, sx, sy + 7);
        ctx.fillStyle = isLight ? "rgba(71,85,105,0.88)" : "rgba(148,163,184,0.88)";
        ctx.fillText(valTxt, sx, sy + 7);
        if (state.allOn && (rdata.strain === "high" || rdata.strain === "elevated")) {
          const bw = ctx.measureText(name).width;
          const bx = sx + bw / 2 + 8;
          const by = sy - 6;
          ctx.beginPath();
          ctx.moveTo(bx, by - 4.5);
          ctx.lineTo(bx + 4.2, by + 3.4);
          ctx.lineTo(bx - 4.2, by + 3.4);
          ctx.closePath();
          ctx.fillStyle = isLight ? "#B45309" : "#F3B267";
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = halo;
          ctx.stroke();
        }
      }
    }

    // 5. NGPL FOOTPRINT — ALWAYS ON TOP AT 100% CLARITY
    cache.visibleStations = [];
    if (state.ngplOn) {
      for (const ring of cache.marketZone) {
        drawPolyRings([ring], sc, cx, cy);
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
        for (const arr of seg.lines) drawLineArray(arr, sc, cx, cy);
        ctx.strokeStyle = isLight ? "rgba(255,255,255,0.9)" : "rgba(8,9,10,0.92)";
        ctx.lineWidth = isSel ? 7.5 : 4.8;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();

        ctx.strokeStyle = isSel ? "#FACC15" : (isLight ? "#0369A1" : (seg.props.pdf_color || "#38BDF8"));
        ctx.lineWidth = isSel ? 4.5 : 2.6;
        ctx.stroke();
      }

      if (state.zoom >= 4.2) {
        for (const st of cache.ngplStations) {
          const sx = st.mx * sc - cx + viewW * 0.5;
          const sy = st.my * sc - cy + viewH * 0.5;
          if (sx < -12 || sx > viewW + 12 || sy < -12 || sy > viewH + 12) continue;
          const r = state.zoom >= 6 ? 4.2 : 3.0;
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.fillStyle = isLight ? "#B45309" : "#FACC15";
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = isLight ? "#FFFFFF" : "#08090A";
          ctx.stroke();
          cache.visibleStations.push({ item: st, sx, sy, r: r + 3 });
        }
      }

      // NGPL storage fields: hollow rotated square with a short label
      cache.visibleStorage = [];
      for (const sf of cache.ngplStorage) {
        const sx = sf.mx * sc - cx + viewW * 0.5;
        const sy = sf.my * sc - cy + viewH * 0.5;
        if (sx < -14 || sx > viewW + 14 || sy < -14 || sy > viewH + 14) continue;
        const r = state.zoom >= 6 ? 6.0 : 4.6;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = isLight ? "#FFFFFF" : "#08090A";
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.lineWidth = 2.0;
        ctx.strokeStyle = isLight ? "#0369A1" : "#22D3EE";
        ctx.strokeRect(-r, -r, r * 2, r * 2);
        ctx.restore();
        if (state.zoom >= 5.2) {
          ctx.font = "600 10px 'DIN Alternate', 'Bahnschrift', sans-serif";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.lineJoin = "round";
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = isLight ? "rgba(255,255,255,0.92)" : "rgba(8,9,10,0.88)";
          ctx.strokeText(sf.name, sx + r + 5, sy);
          ctx.fillStyle = isLight ? "#0369A1" : "#67E8F9";
          ctx.fillText(sf.name, sx + r + 5, sy);
        }
        cache.visibleStorage.push({ item: sf, sx, sy, r: r + 3 });
      }
    } else {
      cache.visibleStorage = [];
    }

    ctx.restore();
  }

  function animTick() {
    if (state.animOn && flowsShown()) {
      state.animPhase = (state.animPhase + 0.0045) % 1;
      render();
    }
    requestAnimationFrame(animTick);
  }
  requestAnimationFrame(animTick);

  function pointToSegDistSq(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    if (dx === 0 && dy === 0) return (px - x1) * (px - x1) + (py - y1) * (py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
    t = Math.max(0, Math.min(1, t));
    const nx = x1 + t * dx, ny = y1 + t * dy;
    return (px - nx) * (px - nx) + (py - ny) * (py - ny);
  }

  function pointInRing(mx, my, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const xi = ring[i], yi = ring[i + 1];
      const xj = ring[j], yj = ring[j + 1];
      const intersect = ((yi > my) !== (yj > my)) && (mx < ((xj - xi) * (my - yi)) / (yj - yi + 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function hitTest(sx, sy) {
    const sc = worldScale();
    const cx = lonToX(state.centerLon) * sc;
    const cy = latToY(state.centerLat) * sc;

    if (state.ngplOn) {
      for (const h of cache.visibleStorage) {
        const dx = sx - h.sx, dy = sy - h.sy;
        if (dx * dx + dy * dy <= (h.r + 4) * (h.r + 4)) return { kind: "ngpl-storage", item: h.item };
      }
      for (const h of cache.visibleStations) {
        const dx = sx - h.sx, dy = sy - h.sy;
        if (dx * dx + dy * dy <= (h.r + 4) * (h.r + 4)) return { kind: "ngpl-station", item: h.item };
      }
      let bestSeg = null, bestD2 = 64;
      for (const seg of cache.ngplSegs) {
        for (const arr of seg.lines) {
          for (let i = 0; i < arr.length - 2; i += 2) {
            const x1 = arr[i] * sc - cx + viewW * 0.5;
            const y1 = arr[i + 1] * sc - cy + viewH * 0.5;
            const x2 = arr[i + 2] * sc - cx + viewW * 0.5;
            const y2 = arr[i + 3] * sc - cy + viewH * 0.5;
            const d2 = pointToSegDistSq(sx, sy, x1, y1, x2, y2);
            if (d2 < bestD2) { bestD2 = d2; bestSeg = seg; }
          }
        }
      }
      if (bestSeg) return { kind: "ngpl-seg", item: bestSeg };
    }

    if (state.plantsOn) {
      for (let i = cache.visiblePlants.length - 1; i >= 0; i--) {
        const h = cache.visiblePlants[i];
        const dx = sx - h.sx, dy = sy - h.sy;
        if (dx * dx + dy * dy <= (h.r + 4) * (h.r + 4)) return { kind: "plant", item: h.item };
      }
    }
    if (state.dcOn) {
      for (let i = cache.visibleDcs.length - 1; i >= 0; i--) {
        const h = cache.visibleDcs[i];
        const dx = sx - h.sx, dy = sy - h.sy;
        if (dx * dx + dy * dy <= (h.r + 4) * (h.r + 4)) return { kind: "dc", item: h.item };
      }
    }

    const w = screenToWorld(sx, sy);
    for (const st of cache.states) {
      if (!st.regionId) continue;
      for (const ring of st.rings) {
        if (pointInRing(w[0], w[1], ring)) return { kind: "region", item: st.regionId };
      }
    }
    return null;
  }

  const tooltipEl = document.getElementById("tooltip");
  function showTooltip(hit, sx, sy) {
    if (!hit) { tooltipEl.classList.remove("show"); return; }
    let html = "";
    if (hit.kind === "ngpl-seg") {
      const p = hit.item.props;
      html = '<div class="tt-title">NGPL Segment ' + esc(p.segment) + ' — ' + esc(p.name) + '</div>' +
             '<div class="tt-sub">' + esc(p.corridor || "NGPL Corridor") + ' · Flow: ' + esc(p.td1_flow_label || "Official") + '</div>';
    } else if (hit.kind === "ngpl-storage") {
      const s = hit.item;
      html = '<div class="tt-title">' + esc(s.name) + '</div>' +
             '<div class="tt-sub">NGPL Storage Field · ' + esc(s.county) + ' County, ' + esc(s.state) + ' · Segment ' + esc(s.segment) + '</div>';
    } else if (hit.kind === "ngpl-station") {
      const s = hit.item;
      html = '<div class="tt-title">' + esc(s.name) + '</div>' +
             '<div class="tt-sub">NGPL Compressor · ' + esc(s.state) + ' · Segment ' + esc(s.segment) + '</div>';
    } else if (hit.kind === "plant") {
      const p = hit.item;
      html = '<div class="tt-title">' + esc(p.name) + '</div>' +
             '<div class="tt-sub">' + esc(p.fuel) + ' · <span class="mono">' + fmtNum(p.mw) + ' MW</span> · ' + esc(p.state) + '<br/>NGPL Seg ' + esc(p.ngpl_seg) + ' (' + p.ngpl_mi + ' mi)</div>';
    } else if (hit.kind === "dc") {
      const d = hit.item;
      html = '<div class="tt-title">' + esc(d.name) + '</div>' +
             '<div class="tt-sub">' + esc(d.op) + ' · ' + esc(d.st) + (d.mw ? ' · <span class="mono">' + fmtNum(d.mw) + ' MW</span>' : '') + '<br/>' + esc(d.city) + ', ' + esc(d.state) + ' · NGPL ' + d.ngpl_mi + ' mi</div>';
    } else if (hit.kind === "region") {
      const f = currentFrame();
      const meta = data.eia && data.eia.regions_meta ? data.eia.regions_meta[hit.item] : null;
      const rd = f && f.regions ? f.regions[hit.item] : null;
      if (!meta || !rd) { tooltipEl.classList.remove("show"); return; }
      html = '<div class="tt-title">' + esc(meta.name) + '</div>' +
             '<div class="tt-sub">Demand: <span class="mono">' + fmtGW(rd.demand_mw) + '</span> · ' + esc(flowStateOf(rd)) + ' <span class="mono">' + (rd.net_interchange_mw >= 0 ? "+" : "") + fmtNum(rd.net_interchange_mw) + ' MW</span><br/>Strain: ' + esc(rd.strain.toUpperCase()) + '</div>';
    }
    tooltipEl.innerHTML = html;
    tooltipEl.classList.add("show");
    tooltipEl.style.left = Math.max(10, Math.min(viewW - 275, sx + 14)) + "px";
    tooltipEl.style.top = Math.max(10, Math.min(viewH - 90, sy + 14)) + "px";
  }

  function openDrawer(view, pushHistory) {
    if (pushHistory !== false) state.drawerHistory.push(view);
    const drawer = document.getElementById("drawer");
    const content = document.getElementById("drawer-content");
    const kindEl = document.getElementById("drawer-kind");
    const backBtn = document.getElementById("btn-drawer-back");
    backBtn.style.visibility = state.drawerHistory.length > 1 ? "visible" : "hidden";

    if (view.kind === "plant") {
      const p = view.item;
      kindEl.textContent = "POWER PLANT";
      content.innerHTML =
        '<div>' +
          '<div class="d-title">' + esc(p.name) + '</div>' +
          '<div class="d-sub">' + esc(p.operator) + ' · ' + esc(p.state) + '</div>' +
          '<div class="d-badges">' +
            '<span class="d-badge ' + (p.fuel === "Natural Gas" ? "gas" : "") + '">' + esc(p.fuel) + '</span>' +
            '<span class="d-badge mono">' + esc(p.iso) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="d-grid">' +
          '<div class="d-card"><span class="micro-label">Nameplate Capacity</span><div class="d-card-val mono">' + fmtNum(p.mw) + ' MW</div></div>' +
          '<div class="d-card"><span class="micro-label">Nearest NGPL</span><div class="d-card-val mono">' + p.ngpl_mi + ' mi</div></div>' +
        '</div>' +
        '<button class="d-action-card" id="jump-ngpl-btn" type="button">' +
          '<div><div class="micro-label">Nearest NGPL Segment</div><div style="font-weight:700;font-size:13px;margin-top:2px;">Segment ' + esc(p.ngpl_seg) + ' — ' + esc(p.ngpl_seg_name) + '</div></div>' +
          '<span class="mono jump-label">Jump &rarr;</span>' +
        '</button>' +
        '<div class="d-kv">' +
          '<div class="d-kv-row"><span>Coordinates</span><span class="mono">' + p.lat.toFixed(4) + ', ' + p.lon.toFixed(4) + ' <button class="link-btn" id="copy-coord-btn" type="button">Copy</button></span></div>' +
          '<div class="d-kv-row"><span>ISO / Region</span><span>' + esc(p.iso) + '</span></div>' +
          '<div class="d-kv-row"><span>Source</span><span>' + esc(p.src) + '</span></div>' +
        '</div>';
      document.getElementById("jump-ngpl-btn").onclick = function() { jumpToNgplSegment(p.ngpl_seg); };
      document.getElementById("copy-coord-btn").onclick = function(ev) {
        if (navigator.clipboard) navigator.clipboard.writeText(p.lat.toFixed(4) + ", " + p.lon.toFixed(4)).catch(function() {});
        ev.target.textContent = "Copied!";
      };
    } else if (view.kind === "region") {
      const rid = view.item;
      const meta = data.eia.regions_meta[rid];
      const f = currentFrame();
      const rd = f.regions[rid];
      kindEl.textContent = "REGION / ISO";
      const fuels = Object.entries(rd.fuel_mix_pct || {}).filter(e => e[1] > 0);
      const barSegs = fuels.map(e => '<div style="width:' + e[1] + '%;background:' + (FUEL_COLORS[e[0]] || FUEL_COLORS.Other)[state.theme] + ';" title="' + esc(e[0]) + ': ' + e[1] + '%"></div>').join("");
      const fuelRows = fuels.map(e => '<div class="fuel-item"><span class="fuel-left"><span class="fuel-dot" style="background:' + (FUEL_COLORS[e[0]] || FUEL_COLORS.Other)[state.theme] + ';"></span>' + esc(e[0]) + '</span><span class="mono">' + e[1] + '%</span></div>').join("");
      const nbrsHtml = (rd.top_neighbors && rd.top_neighbors.length)
        ? rd.top_neighbors.map(n => '<div class="d-kv-row"><span>' + esc(n.name) + '</span><span class="mono">' + (n.mw >= 0 ? "+" : "") + fmtNum(n.mw) + ' MW</span></div>').join("")
        : '<div class="d-sub">Direct pair flows not reported for this hour; regional net interchange shown above.</div>';

      content.innerHTML =
        '<div>' +
          '<div class="d-title">' + esc(meta.name) + '</div>' +
          '<div class="d-sub mono">' + esc(f.ts_ct) + '</div>' +
          '<div class="d-badges">' +
            '<span class="d-badge ' + (rd.net_interchange_mw > 0 ? "export" : (rd.net_interchange_mw < 0 ? "import" : "")) + '">' + esc(flowStateOf(rd)) + '</span>' +
            '<span class="d-badge ' + (rd.strain !== "normal" ? "strain" : "") + '">Strain: ' + esc(rd.strain.toUpperCase()) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="d-grid">' +
          '<div class="d-card"><span class="micro-label">Current Demand</span><div class="d-card-val mono">' + fmtGW(rd.demand_mw) + '</div></div>' +
          '<div class="d-card"><span class="micro-label">Demand Forecast</span><div class="d-card-val mono">' + (rd.forecast_mw ? fmtGW(rd.forecast_mw) : "N/A") + '</div></div>' +
          '<div class="d-card"><span class="micro-label">Net Interchange</span><div class="d-card-val mono">' + (rd.net_interchange_mw >= 0 ? "+" : "") + fmtNum(rd.net_interchange_mw) + ' MW</div></div>' +
          '<div class="d-card"><span class="micro-label">Spare Reserve</span><div class="d-card-val mono" style="font-size:12px;">N/A (EIA-930)</div></div>' +
        '</div>' +
        '<div>' +
          '<span class="micro-label">Generation Fuel Mix</span>' +
          '<div class="fuel-bar">' + barSegs + '</div>' +
          '<div class="fuel-list">' + (fuelRows || '<div class="d-sub">Fuel mix not reported for this hour.</div>') + '</div>' +
        '</div>' +
        '<div>' +
          '<span class="micro-label">Top Neighbor Flows</span>' +
          '<div class="d-kv" style="margin-top:6px;">' + nbrsHtml + '</div>' +
        '</div>' +
        '<div class="d-sub" style="font-size:11px;">Source: ' + esc(data.eia.source) + ' · Demand ' + esc(data.eia.demand_timestamp_ct) + ' · Flows ' + esc(data.eia.flows_timestamp_ct) + '</div>';
    } else if (view.kind === "dc") {
      const d = view.item;
      kindEl.textContent = "DATA CENTER";
      const xLabel = d.xcheck === "verified" ? ("MW Verified (" + d.xcheck_src + ")") : (d.xcheck === "mismatch" ? ("MW Mismatch (" + d.xcheck_src + ")") : (d.xcheck === "matched-mw-unlisted" ? ("Matched, MW Unlisted (" + d.xcheck_src + ")") : "FracTracker Primary"));
      content.innerHTML =
        '<div>' +
          '<div class="d-title">' + esc(d.name) + '</div>' +
          '<div class="d-sub">' + esc(d.city) + (d.city && d.state ? ", " : "") + esc(d.state) + '</div>' +
          '<div class="d-badges">' +
            '<span class="d-badge">' + esc(d.st) + '</span>' +
            '<span class="d-badge ' + (d.xcheck === "mismatch" ? "strain" : "") + '">' + esc(xLabel) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="d-grid">' +
          '<div class="d-card"><span class="micro-label">Capacity</span><div class="d-card-val mono">' + (d.mw ? fmtNum(d.mw) + " MW" : "Unlisted") + '</div></div>' +
          '<div class="d-card"><span class="micro-label">Nearest NGPL</span><div class="d-card-val mono">' + d.ngpl_mi + ' mi</div></div>' +
        '</div>' +
        '<button class="d-action-card" id="jump-ngpl-btn" type="button">' +
          '<div><div class="micro-label">Nearest NGPL Segment</div><div style="font-weight:700;font-size:13px;margin-top:2px;">Segment ' + esc(d.ngpl_seg) + ' — ' + esc(d.ngpl_seg_name) + '</div></div>' +
          '<span class="mono jump-label">Jump &rarr;</span>' +
        '</button>' +
        '<div class="d-kv">' +
          '<div class="d-kv-row"><span>Operator</span><span>' + esc(d.op) + '</span></div>' +
          (d.tenant ? '<div class="d-kv-row"><span>Tenant</span><span>' + esc(d.tenant) + '</span></div>' : '') +
          '<div class="d-kv-row"><span>Power Source</span><span>' + esc(d.ps) + (d.ded === "Yes" ? " (Dedicated)" : "") + '</span></div>' +
          (d.cool ? '<div class="d-kv-row"><span>Cooling</span><span>' + esc(d.cool) + '</span></div>' : '') +
          (d.sqft ? '<div class="d-kv-row"><span>Campus Size</span><span class="mono">' + fmtNum(d.sqft) + ' sq ft</span></div>' : '') +
          '<div class="d-kv-row"><span>Source</span><span>' + esc(d.src) + ' (Personal Non-Commercial)</span></div>' +
        '</div>';
      document.getElementById("jump-ngpl-btn").onclick = function() { jumpToNgplSegment(d.ngpl_seg); };
    } else if (view.kind === "ngpl-seg") {
      const p = view.item.props;
      state.selectedNgplSeg = p.segment;
      kindEl.textContent = "NGPL SEGMENT";
      const allNearGas = cache.plants.filter(pl => pl.fuel === "Natural Gas" && pl.ngpl_seg === p.segment && pl.ngpl_mi <= 25);
      const allNearDc = cache.dcs.filter(dc => dc.ngpl_seg === p.segment && dc.ngpl_mi <= 25);
      const nearGasTotal = allNearGas.length;
      const nearDcTotal = allNearDc.length;
      const nearGas = allNearGas.slice(0, 8);
      const nearDc = allNearDc.slice(0, 8);
      content.innerHTML =
        '<div>' +
          '<div class="d-title">NGPL Segment ' + esc(p.segment) + '</div>' +
          '<div class="d-sub">' + esc(p.name) + ' · ' + esc(p.corridor || "NGPL System") + '</div>' +
          '<div class="d-badges">' +
            '<span class="d-badge">Flow: ' + esc(p.td1_flow_label || "Official") + '</span>' +
            '<span class="d-badge">Public EBB / EIA Corridor</span>' +
          '</div>' +
        '</div>' +
        '<div class="d-grid">' +
          '<div class="d-card"><span class="micro-label">Gas Plants &le; 25 mi</span><div class="d-card-val mono">' + nearGasTotal + '</div></div>' +
          '<div class="d-card"><span class="micro-label">Data Centers &le; 25 mi</span><div class="d-card-val mono">' + nearDcTotal + '</div></div>' +
        '</div>' +
        '<div>' +
          '<span class="micro-label">Nearby Natural Gas Plants (&le; 25 mi)' + (nearGasTotal > 8 ? ' (showing top 8)' : '') + '</span>' +
          '<div class="nearby-list" style="margin-top:6px;">' +
            (nearGas.length ? nearGas.map((pl, idx) => '<button class="nearby-item" data-gidx="' + idx + '" type="button"><span>' + esc(pl.name) + '</span><span class="mono">' + fmtNum(pl.mw) + ' MW · ' + pl.ngpl_mi + ' mi</span></button>').join("") : '<div class="d-sub">None within 25 miles.</div>') +
          '</div>' +
        '</div>' +
        '<div>' +
          '<span class="micro-label">Nearby Data Centers (&le; 25 mi)' + (nearDcTotal > 8 ? ' (showing top 8)' : '') + '</span>' +
          '<div class="nearby-list" style="margin-top:6px;">' +
            (nearDc.length ? nearDc.map((dc, idx) => '<button class="nearby-item" data-didx="' + idx + '" type="button"><span>' + esc(dc.name) + '</span><span class="mono">' + (dc.mw ? fmtNum(dc.mw) + ' MW · ' : '') + dc.ngpl_mi + ' mi</span></button>').join("") : '<div class="d-sub">None within 25 miles.</div>') +
          '</div>' +
        '</div>';
      content.querySelectorAll("[data-gidx]").forEach(btn => {
        btn.onclick = function() { openDrawer({ kind: "plant", item: nearGas[Number(btn.dataset.gidx)] }); };
      });
      content.querySelectorAll("[data-didx]").forEach(btn => {
        btn.onclick = function() { openDrawer({ kind: "dc", item: nearDc[Number(btn.dataset.didx)] }); };
      });
      render();
    } else if (view.kind === "ngpl-station") {
      const s = view.item;
      kindEl.textContent = "NGPL STATION";
      content.innerHTML =
        '<div><div class="d-title">' + esc(s.name) + '</div><div class="d-sub">Station #' + esc(s.station_number) + ' · ' + esc(s.state) + '</div></div>' +
        '<button class="d-action-card" id="jump-ngpl-btn" type="button">' +
          '<div><div class="micro-label">Connected Segment</div><div style="font-weight:700;font-size:13px;margin-top:2px;">NGPL Segment ' + esc(s.segment) + '</div></div>' +
          '<span class="mono">Inspect &rarr;</span>' +
        '</button>';
      document.getElementById("jump-ngpl-btn").onclick = function() { jumpToNgplSegment(s.segment); };
    } else if (view.kind === "ngpl-storage") {
      const s = view.item;
      kindEl.textContent = "NGPL STORAGE FIELD";
      content.innerHTML =
        '<div><div class="d-title">' + esc(s.name) + '</div><div class="d-sub">Storage Field #' + esc(s.id) + ' · ' + esc(s.county) + ' County, ' + esc(s.state) + '</div>' +
        '<div class="d-badges"><span class="d-badge">NGPL Storage</span><span class="d-badge">Public Segment / PIN Map</span></div></div>' +
        '<div class="d-kv">' +
          '<div class="d-kv-row"><span>Coordinates</span><span class="mono">' + Number(s.lat).toFixed(4) + ', ' + Number(s.lon).toFixed(4) + '</span></div>' +
          '<div class="d-kv-row"><span>Source</span><span>' + esc(s.source || "NGPL public map") + '</span></div>' +
        '</div>' +
        '<button class="d-action-card" id="jump-ngpl-btn" type="button">' +
          '<div><div class="micro-label">Connected Segment</div><div style="font-weight:700;font-size:13px;margin-top:2px;">NGPL Segment ' + esc(s.segment) + '</div></div>' +
          '<span class="mono">Inspect &rarr;</span>' +
        '</button>';
      document.getElementById("jump-ngpl-btn").onclick = function() { jumpToNgplSegment(s.segment); };
    } else if (view.kind === "mismatch") {
      const m = data.mismatchLog;
      const rs = data.refreshStatus;
      kindEl.textContent = "MISMATCH LOG & SOURCES";
      content.innerHTML =
        '<div><div class="d-title">Nightly Open-Data Cross-Check</div><div class="d-sub mono">Last run: ' + esc(m.run_timestamp_ct) + '</div></div>' +
        '<div class="d-grid">' +
          '<div class="d-card"><span class="micro-label">FracTracker US</span><div class="d-card-val mono">' + fmtNum(m.summary.fractracker_primary) + '</div></div>' +
          '<div class="d-card"><span class="micro-label">Open-Data Checked</span><div class="d-card-val mono">' + fmtNum(m.summary.open_dataset_us_records_checked) + '</div></div>' +
          '<div class="d-card"><span class="micro-label">Verified Matches</span><div class="d-card-val mono">' + fmtNum(m.summary.verified_by_open_data) + '</div></div>' +
          '<div class="d-card"><span class="micro-label">Open-Only Sites</span><div class="d-card-val mono">' + fmtNum(m.summary.open_sites_not_in_fractracker) + '</div></div>' +
        '</div>' +
        '<div class="d-kv">' +
          '<div class="d-kv-row"><span>FracTracker Last Edit</span><span class="mono">' + esc(m.fractracker_last_edit_ct) + '</span></div>' +
          '<div class="d-kv-row"><span>MW Mismatches (&gt;25%)</span><span class="mono">' + m.summary.mismatch_flagged + '</span></div>' +
          '<div class="d-kv-row"><span>EIA-930 Demand</span><span class="mono">' + esc(rs.eia930.data_timestamp_ct) + '</span></div>' +
          '<div class="d-kv-row"><span>EIA-930 Flows</span><span class="mono">' + esc(rs.eia930.flows_timestamp_ct) + '</span></div>' +
          '<div class="d-kv-row"><span>EIA-860 Plants</span><span class="mono">' + fmtNum(rs.power_plants.total_plants) + ' (' + esc(rs.power_plants.data_timestamp_ct) + ')</span></div>' +
          '<div class="d-kv-row"><span>HIFLD 230kV+ Lines</span><span class="mono">' + fmtNum(rs.transmission_230kv.features) + '</span></div>' +
        '</div>' +
        '<div>' +
          '<span class="micro-label">Sample CC BY 4.0 Open-Only US Sites</span>' +
          '<div class="nearby-list" style="margin-top:6px;">' +
            (m.sample_open_only_sites || []).slice(0, 6).map(s => '<div class="nearby-item" style="cursor:default;"><span>' + esc(s.name) + '</span><span class="mono">' + esc(s.source) + '</span></div>').join("") +
          '</div>' +
        '</div>' +
        '<div class="d-kv">' +
          '<div class="d-kv-row"><span>Data Centers (primary)</span><span><a href="https://www.fractracker.org/" target="_blank" rel="noopener noreferrer">FracTracker Alliance</a></span></div>' +
          '<div class="d-kv-row"><span>Open cross-check license</span><span><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></span></div>' +
        '</div>' +
        '<div class="d-sub" style="font-size:11px;">' + esc(m.fractracker_license_note) + ' Redistribution caveat: FracTracker data is included for personal, non-commercial use; do not redistribute it publicly (including on public GitHub Pages) without confirming FracTracker Alliance\'s terms.</div>';
    }

    drawer.classList.add("open");
    document.body.classList.add("drawer-open");
    collapseLegend();
  }

  function collapseLegend() {
    const leg = document.getElementById("legend");
    leg.classList.add("collapsed");
    document.getElementById("legend-chev").innerHTML = "&#9656;";
  }

  function closeDrawer() {
    state.drawerHistory = [];
    state.selectedNgplSeg = null;
    document.getElementById("drawer").classList.remove("open");
    document.body.classList.remove("drawer-open");
    render();
  }

  function jumpToNgplSegment(segId) {
    const seg = cache.ngplSegs.find(s => s.props.segment === segId);
    if (!seg) return;
    state.ngplOn = true;
    state.selectedNgplSeg = segId;
    state.centerLon = seg.center[0];
    state.centerLat = seg.center[1];
    state.zoom = Math.max(state.zoom, 6.2);
    updatePills();
    updateLegend();
    openDrawer({ kind: "ngpl-seg", item: seg });
    render();
  }

  let dragging = false, dragMoved = false, lastX = 0, lastY = 0;
  const activePointers = new Map();
  let pinching = false;
  let pinchUsed = false;
  let pinchStartDist = 1;
  let pinchStartZoom = state.zoom;
  let pinchAnchor = [0, 0];

  function canvasPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function pinchPair() {
    const pts = Array.from(activePointers.values());
    return pts.length >= 2 ? [pts[0], pts[1]] : null;
  }

  function beginPinch() {
    const pair = pinchPair();
    if (!pair) return;
    const dx = pair[1].x - pair[0].x;
    const dy = pair[1].y - pair[0].y;
    pinchStartDist = Math.max(1, Math.hypot(dx, dy));
    pinchStartZoom = state.zoom;
    const mx = (pair[0].x + pair[1].x) / 2;
    const my = (pair[0].y + pair[1].y) / 2;
    pinchAnchor = screenToWorld(mx, my);
    pinching = true;
    pinchUsed = true;
    dragging = false;
    dragMoved = true;
  }

  function applyPinch() {
    const pair = pinchPair();
    if (!pair || !pinching) return;
    const dx = pair[1].x - pair[0].x;
    const dy = pair[1].y - pair[0].y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const mx = (pair[0].x + pair[1].x) / 2;
    const my = (pair[0].y + pair[1].y) / 2;
    const newZoom = clampZoom(pinchStartZoom + Math.log2(dist / pinchStartDist));
    state.zoom = newZoom;
    const sc = worldScale();
    const lonX = pinchAnchor[0] - (mx - viewW * 0.5) / sc;
    const latY = pinchAnchor[1] - (my - viewH * 0.5) / sc;
    state.centerLon = Math.max(-135, Math.min(-60, lonX * 360 - 180));
    const latRad = 2 * Math.atan(Math.exp((0.5 - latY) * 2 * Math.PI)) - Math.PI / 2;
    state.centerLat = Math.max(20, Math.min(54, (latRad * 180) / Math.PI));
    tooltipEl.classList.remove("show");
    render();
  }

  function resumeSinglePan() {
    pinching = false;
    if (activePointers.size === 1) {
      const only = Array.from(activePointers.values())[0];
      dragging = true;
      dragMoved = true;
      lastX = only.clientX;
      lastY = only.clientY;
    } else {
      dragging = false;
    }
  }

  canvas.addEventListener("pointerdown", function(e) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const pt = canvasPoint(e);
    activePointers.set(e.pointerId, { x: pt.x, y: pt.y, clientX: e.clientX, clientY: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    if (activePointers.size >= 2) {
      beginPinch();
      return;
    }
    dragging = true;
    dragMoved = false;
    pinchUsed = false;
    lastX = e.clientX;
    lastY = e.clientY;
  });

  canvas.addEventListener("pointermove", function(e) {
    const pt = canvasPoint(e);
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: pt.x, y: pt.y, clientX: e.clientX, clientY: e.clientY });
    }
    if (activePointers.size >= 2) {
      if (!pinching) beginPinch();
      applyPinch();
      return;
    }
    if (dragging && activePointers.size <= 1) {
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (Math.abs(dx) + Math.abs(dy) > 3) dragMoved = true;
      lastX = e.clientX;
      lastY = e.clientY;
      const sc = worldScale();
      const nx = lonToX(state.centerLon) - dx / sc;
      const ny = latToY(state.centerLat) - dy / sc;
      state.centerLon = Math.max(-135, Math.min(-60, nx * 360 - 180));
      const latRad = 2 * Math.atan(Math.exp((0.5 - ny) * 2 * Math.PI)) - Math.PI / 2;
      state.centerLat = Math.max(20, Math.min(54, (latRad * 180) / Math.PI));
      tooltipEl.classList.remove("show");
      render();
    } else if (!dragging) {
      const hit = hitTest(pt.x, pt.y);
      canvas.style.cursor = hit ? "pointer" : "grab";
      showTooltip(hit, e.clientX, e.clientY);
    }
  });

  function endPointer(e) {
    if (!activePointers.has(e.pointerId) && !dragging) return;
    activePointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    if (activePointers.size >= 2) {
      beginPinch();
      return;
    }
    if (activePointers.size === 1) {
      resumeSinglePan();
      return;
    }
    const wasPinch = pinchUsed || pinching;
    pinching = false;
    pinchUsed = false;
    const wasDragging = dragging;
    dragging = false;
    if (wasPinch) return;
    if (!wasDragging) return;
    if (!dragMoved) {
      document.getElementById("pop-power").classList.remove("open");
      document.getElementById("pop-dc").classList.remove("open");
      const pt = canvasPoint(e);
      const hit = hitTest(pt.x, pt.y);
      if (hit) {
        tooltipEl.classList.remove("show");
        openDrawer(hit);
      }
    }
  }

  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);

  // Safari trackpad / touch pinch can also arrive as gesture events.
  canvas.addEventListener("gesturestart", function(e) { e.preventDefault(); }, { passive: false });
  canvas.addEventListener("gesturechange", function(e) { e.preventDefault(); }, { passive: false });

  canvas.addEventListener("wheel", function(e) {
    e.preventDefault();
    const pt = canvasPoint(e);
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= viewH;
    let dz;
    if (e.ctrlKey) {
      // Trackpad pinch is delivered as wheel + ctrlKey, with small deltas.
      dz = -dy * 0.01;
    } else {
      dz = dy < 0 ? 0.35 : (dy > 0 ? -0.35 : 0);
    }
    if (!dz) return;
    zoomAround(pt.x, pt.y, state.zoom + dz);
    render();
  }, { passive: false });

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

  document.getElementById("btn-power").onclick = function() {
    document.getElementById("pop-dc").classList.remove("open");
    document.getElementById("pop-power").classList.toggle("open");
  };
  document.getElementById("btn-power-done").onclick = function() { document.getElementById("pop-power").classList.remove("open"); };

  document.getElementById("btn-dc").onclick = function() {
    document.getElementById("pop-power").classList.remove("open");
    document.getElementById("pop-dc").classList.toggle("open");
  };
  document.getElementById("btn-dc-done").onclick = function() { document.getElementById("pop-dc").classList.remove("open"); };

  function syncLayerControls() {
    const chkAll = document.getElementById("chk-all-on");
    if (chkAll) chkAll.checked = !!state.allOn;
    const row = document.getElementById("all-on-row");
    if (row) row.classList.toggle("on", !!state.allOn);
    document.querySelectorAll("#bg-mode-group .seg-btn").forEach(function(b) {
      const bg = b.dataset.bg;
      const active = state.allOn ? (bg === "flows" || bg === "strain") : (bg === state.bgMode);
      b.classList.toggle("active", active);
    });
    document.getElementById("chk-tx").checked = !!state.txOn;
    document.getElementById("chk-anim").checked = !!state.animOn;
    document.getElementById("chk-plants").checked = !!state.plantsOn;
    document.querySelectorAll("#fuel-chips .chip").forEach(function(b) {
      b.classList.remove("active", "gas-active");
      if (state.plantsOn && b.dataset.fuel === state.fuelFilter) {
        b.classList.add(state.fuelFilter === "Natural Gas" ? "gas-active" : "active");
      } else if (!state.plantsOn && b.dataset.fuel === state.fuelFilter) {
        b.classList.add(state.fuelFilter === "Natural Gas" ? "gas-active" : "active");
      }
    });
  }

  function dropAllOnIfBroken() {
    if (!state.allOn) return;
    const complete = state.txOn && state.animOn && state.plantsOn && state.fuelFilter === "All Fuels";
    if (!complete) state.allOn = false;
  }

  function setAllOn(on) {
    state.allOn = !!on;
    if (on) {
      state.bgMode = "flows";
      state.txOn = true;
      state.animOn = true;
      state.plantsOn = true;
      state.fuelFilter = "All Fuels";
    } else {
      state.bgMode = "off";
      state.txOn = false;
      state.animOn = false;
      state.plantsOn = false;
    }
    updatePills();
    updateLegend();
    render();
  }

  document.getElementById("chk-all-on").onchange = function(e) {
    setAllOn(e.target.checked);
  };

  document.querySelectorAll("#bg-mode-group .seg-btn").forEach(function(btn) {
    btn.onclick = function() {
      state.allOn = false;
      state.bgMode = btn.dataset.bg;
      const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (btn.dataset.bg === "flows" && !reducedMotion && viewW >= 600) state.animOn = true;
      updatePills();
      updateLegend();
      render();
    };
  });

  document.getElementById("chk-tx").onchange = function(e) {
    state.txOn = e.target.checked;
    dropAllOnIfBroken();
    updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-anim").onchange = function(e) {
    state.animOn = e.target.checked;
    dropAllOnIfBroken();
    updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-plants").onchange = function(e) {
    state.plantsOn = e.target.checked;
    dropAllOnIfBroken();
    updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-plants-near").onchange = function(e) {
    state.plantsNearNgpl = e.target.checked;
    if (state.plantsNearNgpl && !state.plantsOn) {
      state.plantsOn = true;
      document.getElementById("chk-plants").checked = true;
    }
    updatePills(); updateLegend(); render();
  };

  document.querySelectorAll("#fuel-chips .chip").forEach(function(btn) {
    btn.onclick = function() {
      state.fuelFilter = btn.dataset.fuel;
      if (!state.plantsOn) {
        state.plantsOn = true;
        document.getElementById("chk-plants").checked = true;
      }
      dropAllOnIfBroken();
      document.querySelectorAll("#fuel-chips .chip").forEach(function(b) {
        b.classList.remove("active", "gas-active");
        if (b === btn) b.classList.add(btn.dataset.fuel === "Natural Gas" ? "gas-active" : "active");
      });
      updatePills(); updateLegend(); render();
    };
  });

  document.getElementById("chk-dc").onchange = function(e) {
    state.dcOn = e.target.checked;
    updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-dc-near").onchange = function(e) {
    state.dcNearNgpl = e.target.checked;
    if (state.dcNearNgpl && !state.dcOn) {
      state.dcOn = true;
      document.getElementById("chk-dc").checked = true;
    }
    updatePills(); updateLegend(); render();
  };
  document.querySelectorAll("#dc-status-chips .chip").forEach(function(btn) {
    btn.onclick = function() {
      state.dcStatus = btn.dataset.dcst;
      if (!state.dcOn) {
        state.dcOn = true;
        document.getElementById("chk-dc").checked = true;
      }
      document.querySelectorAll("#dc-status-chips .chip").forEach(b => b.classList.toggle("active", b === btn));
      updatePills(); updateLegend(); render();
    };
  });

  document.getElementById("btn-sources").onclick = function() {
    document.getElementById("pop-power").classList.remove("open");
    openDrawer({ kind: "mismatch" });
  };
  document.getElementById("btn-mismatch").onclick = function() {
    document.getElementById("pop-dc").classList.remove("open");
    openDrawer({ kind: "mismatch" });
  };

  document.getElementById("drawer-backdrop").onclick = closeDrawer;
  document.getElementById("btn-drawer-close").onclick = closeDrawer;
  document.getElementById("btn-drawer-back").onclick = function() {
    if (state.drawerHistory.length > 1) {
      state.drawerHistory.pop();
      openDrawer(state.drawerHistory[state.drawerHistory.length - 1], false);
    } else closeDrawer();
  };

  document.getElementById("btn-zoom-in").onclick = function() { state.zoom = Math.min(11.5, state.zoom + 0.6); render(); };
  document.getElementById("btn-zoom-out").onclick = function() { state.zoom = Math.max(3.4, state.zoom - 0.6); render(); };
  document.getElementById("btn-zoom-reset").onclick = function() { state.centerLon = -96.2; state.centerLat = 38.4; state.zoom = 4.35; render(); };

  document.getElementById("btn-legend-toggle").onclick = function() {
    const leg = document.getElementById("legend");
    leg.classList.toggle("collapsed");
    document.getElementById("legend-chev").innerHTML = leg.classList.contains("collapsed") ? "&#9656;" : "&#9662;";
  };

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
    flowStats: function() {
      const fr = currentFrame();
      const cors = (fr && fr.corridors) || [];
      let matched = 0, activeWires = 0, fallback = 0;
      const pairs = [];
      for (const cor of cors) {
        const wires = cache.corridorWires[pairKey(cor.from, cor.to)] || [];
        if (wires.length) { matched += 1; activeWires += wires.length; }
        else fallback += 1;
        pairs.push({ from: cor.from, to: cor.to, mw: cor.mw, wires: wires.length, inferred: !!cor.inferred });
      }
      return {
        frameIdx: state.frameIdx,
        defaultFrameIndex: data.eia ? data.eia.default_frame_index : null,
        corridors: cors.length,
        matchedCorridors: matched,
        fallbackCorridors: fallback,
        activeWireSegments: activeWires,
        precomputedWireSegments: cache.corridorWireCount,
        precomputedPairs: cache.corridorWirePairs,
        animOn: state.animOn,
        animPhase: state.animPhase,
        pairs,
      };
    },
    openDrawer, closeDrawer, jumpToNgplSegment,
    updatePills, updateLegend, updateKPIs, render,
  };

  resize();
  loadAll().catch(function(err) { console.error("Dashboard load error:", err); });
})();
