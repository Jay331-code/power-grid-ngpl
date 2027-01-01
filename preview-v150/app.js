/* Browser-native EIA-930 API v2 fetcher (v1.3.2).
 * Port of vercel-helper/eia_live.py field-for-field.
 * Plain GET query parameters only (no X-Params or custom headers -> no CORS preflight).
 * Key is sent ONLY to api.eia.gov and never logged, placed in error text, or cached.
 */
(() => {
  "use strict";

  const CACHE_KEY = "pgngpl.eiaRawCacheV1";
  const EIA_BASE = "https://api.eia.gov/v2/";
  const PAGE_SIZE = 5000;
  const MAX_OFFSET = 200000;

  const REGION_META = {
    ERCO: { name: "ERCOT (Texas)", short: "ERCOT", centroid: [-99.3, 31.3], states: ["Texas"], bas: ["ERCO"] },
    MISO: { name: "MISO (Midwest & South)", short: "MISO", centroid: [-90.2, 39.8], states: ["Michigan", "Indiana", "Illinois", "Wisconsin", "Minnesota", "Iowa", "Missouri", "Arkansas", "Louisiana", "Mississippi"], bas: ["MISO"] },
    PJM:  { name: "PJM (Mid-Atlantic & Ohio)", short: "PJM", centroid: [-78.8, 39.8], states: ["Pennsylvania", "New Jersey", "Maryland", "Delaware", "Virginia", "West Virginia", "Ohio", "District of Columbia"], bas: ["PJM"] },
    SWPP: { name: "SPP (Great Plains)", short: "SPP", centroid: [-98.5, 38.0], states: ["Kansas", "Oklahoma", "Nebraska", "South Dakota", "North Dakota"], bas: ["SWPP"] },
    CISO: { name: "CAISO (California)", short: "CAISO", centroid: [-119.5, 36.8], states: ["California"], bas: ["CISO"] },
    NYIS: { name: "NYISO (New York)", short: "NYISO", centroid: [-75.5, 42.9], states: ["New York"], bas: ["NYIS"] },
    ISNE: { name: "ISO-NE (New England)", short: "ISO-NE", centroid: [-71.5, 43.3], states: ["Maine", "New Hampshire", "Vermont", "Massachusetts", "Rhode Island", "Connecticut"], bas: ["ISNE"] },
    SOCO: { name: "Southern Co. (Southeast)", short: "SOCO", centroid: [-84.9, 32.8], states: ["Georgia", "Alabama"], bas: ["SOCO"] },
    TVA:  { name: "TVA (Tennessee Valley)", short: "TVA", centroid: [-86.0, 36.3], states: ["Tennessee", "Kentucky"], bas: ["TVA"] },
    FLA:  { name: "Florida (FRCC)", short: "Florida", centroid: [-81.6, 28.0], states: ["Florida"], bas: ["FPL", "FPC", "TECO", "TEC", "JEA", "FMPA", "FMPP", "GVL", "SEC", "TAL", "HST"] },
    CAR:  { name: "Carolinas", short: "Carolinas", centroid: [-80.2, 34.8], states: ["North Carolina", "South Carolina"], bas: ["DUK", "CPLE", "CPLW", "SCEG", "SC", "YAD"] },
    NW:   { name: "Northwest", short: "Northwest", centroid: [-115.5, 44.5], states: ["Washington", "Oregon", "Idaho", "Montana", "Wyoming", "Utah", "Nevada"], bas: ["BPAT", "PACW", "PACE", "NWMT", "PSEI", "IPCO", "NEVP", "AVA", "GCPD", "DOPD", "CHPD", "TPWR", "SCL", "PGE", "WACM", "WAUW"] },
    SW:   { name: "Southwest", short: "Southwest", centroid: [-109.5, 35.2], states: ["Arizona", "New Mexico", "Colorado"], bas: ["AZPS", "SRP", "WALC", "PNM", "PSCO", "TEPC", "EPE", "DEAA", "GRMA", "HGMA", "IID", "LDWP"] },
  };

  const BA_TO_REGION = {};
  const STATE_TO_REGION = {};
  for (const [regId, meta] of Object.entries(REGION_META)) {
    for (const ba of meta.bas) BA_TO_REGION[ba] = regId;
    for (const st of meta.states) STATE_TO_REGION[st] = regId;
  }

  const CROSS_BORDER_TIES = [
    { id: "BPAT-BCHA", us_ba: "BPAT", us_ba_name: "Bonneville",          us_region: "NW",   foreign_ba: "BCHA", foreign_name: "BC Hydro",        country: "Canada" },
    { id: "NWMT-AESO", us_ba: "NWMT", us_ba_name: "NorthWestern Energy", us_region: "NW",   foreign_ba: "AESO", foreign_name: "Alberta (AESO)",  country: "Canada" },
    { id: "SWPP-SPC",  us_ba: "SWPP", us_ba_name: "SPP",                 us_region: "SWPP", foreign_ba: "SPC",  foreign_name: "SaskPower",       country: "Canada" },
    { id: "MISO-MHEB", us_ba: "MISO", us_ba_name: "MISO",                us_region: "MISO", foreign_ba: "MHEB", foreign_name: "Manitoba Hydro",  country: "Canada" },
    { id: "MISO-IESO", us_ba: "MISO", us_ba_name: "MISO",                us_region: "MISO", foreign_ba: "IESO", foreign_name: "Ontario (IESO)",  country: "Canada" },
    { id: "NYIS-IESO", us_ba: "NYIS", us_ba_name: "NYISO",               us_region: "NYIS", foreign_ba: "IESO", foreign_name: "Ontario (IESO)",  country: "Canada" },
    { id: "NYIS-HQT",  us_ba: "NYIS", us_ba_name: "NYISO",               us_region: "NYIS", foreign_ba: "HQT",  foreign_name: "Hydro-Quebec",    country: "Canada" },
    { id: "ISNE-HQT",  us_ba: "ISNE", us_ba_name: "ISO-NE",              us_region: "ISNE", foreign_ba: "HQT",  foreign_name: "Hydro-Quebec",    country: "Canada" },
    { id: "ISNE-NBSO", us_ba: "ISNE", us_ba_name: "ISO-NE",              us_region: "ISNE", foreign_ba: "NBSO", foreign_name: "New Brunswick",   country: "Canada" },
    { id: "CISO-CEN",  us_ba: "CISO", us_ba_name: "CAISO",               us_region: "CISO", foreign_ba: "CEN",  foreign_name: "CENACE (Mexico)", country: "Mexico" },
    { id: "ERCO-CEN",  us_ba: "ERCO", us_ba_name: "ERCOT",               us_region: "ERCO", foreign_ba: "CEN",  foreign_name: "CENACE (Mexico)", country: "Mexico" },
  ];

  const CROSS_BORDER_BY_PAIR = {};
  for (const t of CROSS_BORDER_TIES) {
    CROSS_BORDER_BY_PAIR[t.us_ba + "|" + t.foreign_ba] = t;
  }

  const FUELTYPE_TO_KEY = {
    NG: "gas", NUC: "nuclear", COL: "coal", WND: "wind", SUN: "solar",
    WAT: "hydro", PS: "storage", BAT: "storage", OES: "storage",
    OIL: "other", GEO: "other", OTH: "other", UNK: "other",
  };

  const TYPE_FIELD = { D: "demand", DF: "forecast", NG: "net_gen", TI: "interchange" };

  const EF_MAP = {
    "Coal": 1025.0,
    "Natural Gas": 440.0,
    "Other": 450.0,
    "Nuclear": 0.0,
    "Hydro": 0.0,
    "Wind": 0.0,
    "Solar": 0.0,
    "Storage": 0.0,
  };

  const ctPartsFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: true,
  });
  const ctShortFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    month: "short", day: "2-digit", hour: "2-digit", hour12: true,
  });

  function partsMap(fmt, dt) {
    const out = {};
    for (const p of fmt.formatToParts(dt)) out[p.type] = p.value;
    return out;
  }

  function fmtCt(dt) {
    const p = partsMap(ctPartsFmt, dt);
    return p.year + "-" + p.month + "-" + p.day + " " + p.hour + ":" + p.minute + " " + (p.dayPeriod || "").toUpperCase() + " CT";
  }

  function fmtShortCt(dt) {
    const p = partsMap(ctShortFmt, dt);
    return p.month + " " + p.day + " · " + p.hour + " " + (p.dayPeriod || "").toUpperCase() + " CT";
  }

  function fmtUtcHourParam(dt) {
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    const h = String(dt.getUTCHours()).padStart(2, "0");
    return y + "-" + m + "-" + d + "T" + h;
  }

  function round1(x) {
    return Math.round(x * 10) / 10;
  }

  function parseFloatSafe(val) {
    if (val === null || val === undefined) return null;
    const s = String(val).trim().replace(/,/g, "");
    if (!s) return null;
    const m = s.match(/-?\d+(?:\.\d+)?/);
    if (!m) return null;
    const n = Number(m[0]);
    return Number.isFinite(n) ? n : null;
  }

  function num0(val) {
    const v = parseFloatSafe(val);
    return v === null ? 0.0 : v;
  }

  function periodToIso(period) {
    const s = String(period || "").trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2})(?::\d{2})?/);
    if (!m) return null;
    return m[1] + "-" + m[2] + "-" + m[3] + "T" + m[4] + ":00:00Z";
  }

  function flowStateFor(ic) {
    if (ic === null || ic === undefined || ic === 0) return "Balanced";
    return ic > 0 ? "Exporting" : "Importing";
  }

  function scrubSecret(text, key) {
    let s = text == null ? "" : String(text);
    if (key) {
      const variants = [key, encodeURIComponent(key)];
      for (const v of variants) {
        if (v) s = s.split(v).join("[redacted]");
      }
    }
    s = s.replace(/(api_key=)[^&\s]+/gi, "$1[redacted]");
    return s.slice(0, 600);
  }

  function makeEiaError(kind, msg, key) {
    const err = new Error(scrubSecret(msg, key));
    err.eiaErrorKind = kind; // "bad_key" | "unreachable"
    return err;
  }

  function isKeyErrorPayload(payload, status) {
    if (!payload || typeof payload !== "object") return false;
    const err = payload.error;
    if (!err) return false;
    const code = typeof err === "object" ? String(err.code || "") : "";
    const msg = typeof err === "object" ? String(err.message || "") : String(err);
    const combined = (code + " " + msg).toUpperCase();
    if (combined.includes("API_KEY") || combined.includes("INVALID KEY") || combined.includes("INVALID API")) {
      return true;
    }
    if ((status === 401 || status === 403) && typeof err === "object" && (code || msg)) {
      return true;
    }
    return false;
  }

  function buildEiaUrl(route, key, paramsList) {
    const sp = new URLSearchParams();
    sp.append("api_key", key);
    for (const [k, v] of paramsList) sp.append(k, v);
    return EIA_BASE + route + "/data/?" + sp.toString();
  }

  async function fetchEiaJson(url, key, timeoutMs) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 45000) : null;
    let resp;
    try {
      // Plain GET with no custom headers -> CORS simple request, zero preflight.
      resp = await fetch(url, {
        method: "GET",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
      });
    } catch (e) {
      if (timer) clearTimeout(timer);
      throw makeEiaError("unreachable", "EIA network request failed", key);
    }
    if (timer) clearTimeout(timer);

    const text = await resp.text().catch(() => "");
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch (_) {
      payload = null;
    }

    if (isKeyErrorPayload(payload, resp.status)) {
      throw makeEiaError("bad_key", "EIA rejected the API key (HTTP " + resp.status + ")", key);
    }
    if (!resp.ok) {
      throw makeEiaError("unreachable", "EIA request failed (HTTP " + resp.status + ")", key);
    }
    if (!payload || typeof payload !== "object") {
      throw makeEiaError("unreachable", "EIA returned a non-JSON response", key);
    }
    if (payload.error) {
      throw makeEiaError("unreachable", "EIA API returned an error", key);
    }
    return payload;
  }

  async function validateEiaKey(key) {
    const trimmed = String(key || "").trim();
    if (!trimmed) return { ok: false, reason: "bad_key" };
    const url = buildEiaUrl("electricity/rto/region-data", trimmed, [
      ["frequency", "hourly"],
      ["data[0]", "value"],
      ["facets[respondent][]", "ERCO"],
      ["facets[type][]", "D"],
      ["sort[0][column]", "period"],
      ["sort[0][direction]", "desc"],
      ["length", "1"],
    ]);
    try {
      const payload = await fetchEiaJson(url, trimmed, 20000);
      const rows = (payload && payload.response && Array.isArray(payload.response.data)) ? payload.response.data : null;
      if (!rows) return { ok: false, reason: "unreachable" };
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: err && err.eiaErrorKind === "bad_key" ? "bad_key" : "unreachable" };
    }
  }

  async function fetchRouteRows(route, key, startStr, extraPairs) {
    const rows = [];
    let offset = 0;
    while (true) {
      const params = [
        ["frequency", "hourly"],
        ["data[0]", "value"],
        ["start", startStr],
        ["sort[0][column]", "period"],
        ["sort[0][direction]", "asc"],
        ["offset", String(offset)],
        ["length", String(PAGE_SIZE)],
      ].concat(extraPairs);
      const url = buildEiaUrl(route, key, params);
      const payload = await fetchEiaJson(url, key, 60000);
      const data = (payload && payload.response && Array.isArray(payload.response.data)) ? payload.response.data : [];
      for (let i = 0; i < data.length; i++) rows.push(data[i]);
      if (data.length < PAGE_SIZE) break;
      offset += data.length;
      if (offset > MAX_OFFSET) {
        throw makeEiaError("unreachable", "EIA API v2 " + route + " returned too many rows", key);
      }
    }
    return rows;
  }

  function blankRegionRec() {
    return {
      demand: 0.0, forecast: 0.0, net_gen: 0.0, interchange: 0.0,
      gas: 0.0, nuclear: 0.0, coal: 0.0, wind: 0.0, solar: 0.0,
      hydro: 0.0, storage: 0.0, other: 0.0,
    };
  }

  function loadRawCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || obj.v !== 1 || !obj.rows_by_ts || !obj.pair_rows || !obj.cb_rows) return null;
      return obj;
    } catch (_) {
      return null;
    }
  }

  function saveRawCache(cacheObj) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(cacheObj));
    } catch (_) {}
  }

  function clearRawCache() {
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch (_) {}
  }

  function netRegionPairFlows(flows) {
    const obs = {};
    for (const [k, mw] of Object.entries(flows)) {
      const parts = k.split("|");
      const a = parts[0], b = parts[1];
      if (!a || !b || a === b) continue;
      const pair = a < b ? a + "|" + b : b + "|" + a;
      const signed = a < b ? mw : -mw;
      if (!obs[pair]) obs[pair] = [];
      obs[pair].push(signed);
    }
    const out = {};
    for (const [pair, vals] of Object.entries(obs)) {
      let sum = 0;
      for (const v of vals) sum += v;
      out[pair] = sum / vals.length;
    }
    return out;
  }

  function corridorsFromPairFlows(flows, inferred, source) {
    const corridors = [];
    for (const [pair, netAb] of Object.entries(netRegionPairFlows(flows))) {
      if (Math.abs(netAb) < 50) continue;
      const [a, b] = pair.split("|");
      if (netAb > 0) {
        corridors.push({ from: a, to: b, mw: Math.round(netAb), inferred: !!inferred, source });
      } else {
        corridors.push({ from: b, to: a, mw: Math.round(-netAb), inferred: !!inferred, source });
      }
    }
    corridors.sort((x, y) => y.mw - x.mw);
    return corridors.slice(0, 24);
  }

  function neighborListsFromPairFlows(flows) {
    const nbrs = {};
    for (const [pair, netAb] of Object.entries(netRegionPairFlows(flows))) {
      if (Math.abs(netAb) < 10) continue;
      const [a, b] = pair.split("|");
      if (!nbrs[a]) nbrs[a] = [];
      if (!nbrs[b]) nbrs[b] = [];
      nbrs[a].push({ neighbor: b, name: REGION_META[b].short, mw: Math.round(netAb) });
      nbrs[b].push({ neighbor: a, name: REGION_META[a].short, mw: Math.round(-netAb) });
    }
    for (const r of Object.keys(nbrs)) {
      nbrs[r].sort((x, y) => Math.abs(y.mw) - Math.abs(x.mw));
    }
    return nbrs;
  }

  function crossBorderListForTs(cbMap, source) {
    return CROSS_BORDER_TIES.map(meta => {
      const val = cbMap && Object.prototype.hasOwnProperty.call(cbMap, meta.id) ? cbMap[meta.id] : null;
      return {
        id: meta.id,
        us_ba: meta.us_ba,
        us_ba_name: meta.us_ba_name,
        us_region: meta.us_region,
        foreign_ba: meta.foreign_ba,
        foreign_name: meta.foreign_name,
        country: meta.country,
        mw: val !== null && val !== undefined ? Math.round(val) : null,
        schematic: true,
        source,
      };
    });
  }

  function classifyStrain(demand, forecast, p72) {
    const ratioFc = forecast > 0 ? (demand / forecast) : 0.0;
    const ratioPk = p72 > 0 ? (demand / p72) : 0.0;
    if (ratioFc >= 1.05 || ratioPk >= 0.96) return "high";
    if (ratioFc >= 1.015 || ratioPk >= 0.90) return "elevated";
    return "normal";
  }

  function annotateDefaultFrame(d) {
    const frames = d.frames || [];
    if (!frames.length) return d;

    const reporting = f => Object.values(f.regions || {}).filter(rd => rd && rd.net_interchange_mw !== null && rd.net_interchange_mw !== undefined && rd.net_interchange_mw !== 0).length;
    const realCorridors = f => (f.corridors || []).filter(c => !c.inferred);
    const cbCount = f => (f.cross_border_ties || []).filter(t => t && t.mw !== null && t.mw !== undefined).length;

    const counts = frames.map(reporting);
    const realCounts = frames.map(f => realCorridors(f).length).filter(n => n > 0).sort((a, b) => a - b);
    const medianReal = realCounts.length ? realCounts[Math.floor(realCounts.length / 2)] : 0;
    const minCorridors = medianReal ? Math.max(6, Math.round(medianReal * 0.5)) : 1;

    const maxCb = frames.reduce((mx, f) => Math.max(mx, cbCount(f)), 0);
    const minCb = maxCb >= 9 ? Math.max(9, maxCb - 1) : maxCb;

    const fullOk = [];
    const realOk = [];
    const anyOk = [];
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const nReal = realCorridors(f).length;
      if (counts[i] >= 10 && nReal >= minCorridors && cbCount(f) >= minCb) fullOk.push(i);
      if (counts[i] >= 10 && nReal >= minCorridors) realOk.push(i);
      if (counts[i] >= 10 && (f.corridors || []).length > 0) anyOk.push(i);
    }

    let idx, basis;
    if (fullOk.length) {
      idx = fullOk[fullOk.length - 1];
      basis = "latest complete reporting hour with full regional interchange, domestic corridors, and cross-border ties";
    } else if (realOk.length) {
      idx = realOk[realOk.length - 1];
      basis = "latest hour with at least 10 of 13 regions reporting non-zero net interchange and a broadly reported set of metered corridors";
    } else if (anyOk.length) {
      idx = anyOk[anyOk.length - 1];
      basis = "latest hour with at least 10 of 13 regions reporting non-zero net interchange and corridors";
    } else {
      const mx = Math.max.apply(null, counts);
      idx = counts.lastIndexOf(mx);
      if (idx < 0) idx = frames.length - 1;
      basis = "latest hour with the maximum count of regions reporting non-zero net interchange";
    }

    const fr = frames[idx];
    const nCor = (fr.corridors || []).length;
    const nReal = realCorridors(fr).length;
    d.default_frame_index = idx;
    d.default_frame_reporting_regions = counts[idx] + "/13";
    d.default_frame_corridors = nCor;
    d.default_frame_real_corridors = nReal;
    d.default_frame_timestamp_ct = fr.ts_ct;
    d.default_frame_note = "Default replay frame " + idx + " (" + fr.ts_ct + ") is the " + basis + ": " +
      counts[idx] + "/13 regions reporting, " + nCor + " corridors (" + nReal + " metered).";
    return d;
  }

  function annotateEiaCarbon(d) {
    d.emission_factors_g_kwh = Object.assign({}, EF_MAP);
    d.emission_factors_source =
      "U.S. EIA direct combustion factors (Coal 1,025; Natural Gas 440; Oil/Petroleum 1,107; " +
      "Other residual 450; Nuclear/Hydro/Wind/Solar/Storage 0 g CO2/kWh)";

    for (const fr of (d.frames || [])) {
      for (const rd of Object.values(fr.regions || {})) {
        const mix = rd.fuel_mix_pct || {};
        const gen = rd.net_gen_mw;
        let totalPct = 0;
        for (const v of Object.values(mix)) {
          if (typeof v === "number" && v > 0) totalPct += v;
        }
        if (!mix || totalPct <= 0 || (gen !== null && gen !== undefined && gen <= 0)) {
          rd.carbon_g_kwh = null;
          rd.carbon_by_fuel = [];
          continue;
        }
        let totCo2 = 0.0;
        const byFuel = [];
        for (const [f, pct] of Object.entries(mix)) {
          if (typeof pct !== "number" || pct <= 0) continue;
          const share = pct / totalPct;
          const ef = Object.prototype.hasOwnProperty.call(EF_MAP, f) ? EF_MAP[f] : 450.0;
          const contrib = share * ef;
          totCo2 += contrib;
          byFuel.push({
            fuel: f,
            share_pct: round1(pct),
            mw: (typeof gen === "number" && gen > 0) ? round1(gen * share) : null,
            ef_g_kwh: ef,
            co2_g_kwh: round1(contrib),
          });
        }
        byFuel.sort((x, y) => (y.co2_g_kwh - x.co2_g_kwh) || (y.share_pct - x.share_pct));
        rd.carbon_g_kwh = round1(totCo2);
        rd.carbon_by_fuel = byFuel;
      }
    }
    return d;
  }

  function assembleEia930(rowsByTs, pairRows, cbRows, nowUtc) {
    const completeFlowTs = Object.keys(pairRows)
      .filter(t => {
        const lst = pairRows[t] || [];
        let nz = 0;
        for (let i = 0; i < lst.length; i++) if (Math.abs(lst[i][2]) > 0) nz++;
        return nz >= 10;
      })
      .sort();

    const allTs = Object.keys(rowsByTs).sort();
    const validTs = allTs.filter(t => {
      const regMap = rowsByTs[t] || {};
      let cnt = 0;
      for (const r of Object.values(regMap)) if (r && r.demand > 0) cnt++;
      return cnt >= 10;
    });
    if (!validTs.length) {
      throw makeEiaError("unreachable", "EIA API v2 returned no valid hourly demand frames", "");
    }

    const lastFlowTs = completeFlowTs.length ? completeFlowTs[completeFlowTs.length - 1] : null;
    const usable = lastFlowTs ? validTs.filter(t => t <= lastFlowTs) : validTs;
    const timelineTs = usable.slice(-72);
    if (!timelineTs.length) {
      throw makeEiaError("unreachable", "EIA API v2 returned no overlapping demand/flow frames", "");
    }

    const flowsByTs = {};
    const cbByTs = {};
    for (const t of timelineTs) {
      const fm = {};
      for (const item of (pairRows[t] || [])) {
        const k = item[0] + "|" + item[1];
        fm[k] = (fm[k] || 0.0) + item[2];
      }
      flowsByTs[t] = fm;

      const cm = {};
      for (const item of (cbRows[t] || [])) {
        cm[item[0]] = (cm[item[0]] || 0.0) + item[1];
      }
      cbByTs[t] = cm;
    }

    const maxIntDt = lastFlowTs ? new Date(lastFlowTs) : null;
    const latestBalDt = new Date(timelineTs[timelineTs.length - 1]);

    const peak72 = {};
    for (const r of Object.keys(REGION_META)) peak72[r] = 1.0;
    for (const t of timelineTs) {
      for (const r of Object.keys(REGION_META)) {
        const rec = rowsByTs[t] && rowsByTs[t][r];
        const d = rec ? rec.demand : 0;
        if (d > peak72[r]) peak72[r] = d;
      }
    }

    const sourceLabel = "EIA-930 Electric Grid Monitor (EIA API v2, browser hourly)";
    const corridorSource = "EIA-930 API v2 interchange-data";

    const frames = [];
    for (const t of timelineTs) {
      const dt = new Date(t);
      const regSnap = {};
      let totalDemand = 0.0;
      let totalInterchangeAbs = 0.0;
      let strainCount = 0;
      const nbrMap = neighborListsFromPairFlows(flowsByTs[t]);

      for (const r of Object.keys(REGION_META)) {
        const rec = (rowsByTs[t] && rowsByTs[t][r]) ? rowsByTs[t][r] : blankRegionRec();
        const dem = Math.round(rec.demand);
        const fc = Math.round(rec.forecast);
        const ic = Math.round(rec.interchange);
        const ng = Math.round(rec.net_gen);
        const strain = classifyStrain(dem, fc, peak72[r]);
        if (strain === "elevated" || strain === "high") strainCount += 1;
        totalDemand += dem;
        totalInterchangeAbs += Math.abs(ic);

        const fuelVals = {
          "Natural Gas": Math.max(0.0, rec.gas),
          "Nuclear": Math.max(0.0, rec.nuclear),
          "Coal": Math.max(0.0, rec.coal),
          "Wind": Math.max(0.0, rec.wind),
          "Solar": Math.max(0.0, rec.solar),
          "Hydro": Math.max(0.0, rec.hydro),
          "Storage": Math.max(0.0, rec.storage),
          "Other": Math.max(0.0, rec.other),
        };
        let ftot = 0;
        for (const v of Object.values(fuelVals)) ftot += v;
        const fuelPct = {};
        for (const [k, v] of Object.entries(fuelVals)) {
          fuelPct[k] = ftot > 0 ? round1((v / ftot) * 100.0) : 0.0;
        }
        const nbrs = (nbrMap[r] || []).slice(0, 3);

        regSnap[r] = {
          demand_mw: dem,
          forecast_mw: fc > 0 ? fc : null,
          peak72_mw: Math.round(peak72[r]),
          net_gen_mw: ng,
          net_interchange_mw: ic,
          flow_state: flowStateFor(ic),
          vs_forecast_pct: fc > 0 ? round1(((dem - fc) / fc) * 100.0) : null,
          pct_of_72h_peak: peak72[r] > 0 ? round1((dem / peak72[r]) * 100.0) : null,
          spare_reserve_mw: null,
          spare_reserve_note: "N/A (EIA-930 publishes demand & forecast, not real-time operating reserve capacity)",
          strain,
          fuel_mix_pct: fuelPct,
          top_neighbors: nbrs,
        };
      }

      const corridors = corridorsFromPairFlows(flowsByTs[t], false, corridorSource);
      frames.push({
        ts_utc: t,
        ts_ct: fmtCt(dt),
        ts_short_ct: fmtShortCt(dt),
        us_demand_mw: Math.round(totalDemand),
        gross_interchange_mw: Math.round(totalInterchangeAbs / 2),
        strained_regions: strainCount,
        regions: regSnap,
        corridors: corridors.slice(0, 24),
        cross_border_ties: crossBorderListForTs(cbByTs[t], corridorSource),
      });
    }

    const ageHours = (nowUtc.getTime() - latestBalDt.getTime()) / 3600000.0;
    const flowLagHours = maxIntDt ? Math.abs(latestBalDt.getTime() - maxIntDt.getTime()) / 3600000.0 : 0.0;
    const isLagged = ageHours > 6.0 || flowLagHours > 6.0;

    const regionsMetaOut = {};
    for (const [r, m] of Object.entries(REGION_META)) {
      regionsMetaOut[r] = { id: r, name: m.name, short: m.short, centroid: m.centroid, states: m.states };
    }

    const out = {
      source: sourceLabel,
      source_mode: "browser_api",
      license: "Public Domain (U.S. Energy Information Administration)",
      fetched_ct: fmtCt(nowUtc),
      demand_timestamp_ct: frames[frames.length - 1].ts_ct,
      flows_timestamp_ct: maxIntDt ? fmtCt(maxIntDt) : frames[frames.length - 1].ts_ct,
      age_hours: round1(ageHours),
      flow_lag_hours: round1(flowLagHours),
      lagged: isLagged,
      lag_reason: isLagged ? ("EIA-930 frame is " + round1(ageHours) + " hrs behind live clock.") : null,
      regions_meta: regionsMetaOut,
      state_to_region: Object.assign({}, STATE_TO_REGION),
      frames,
    };

    annotateDefaultFrame(out);
    annotateEiaCarbon(out);
    return out;
  }

  async function fetchBrowserEia930(key) {
    const trimmed = String(key || "").trim();
    if (!trimmed) throw makeEiaError("bad_key", "No EIA API key", "");

    const nowUtc = new Date();
    const fiveDaysAgoMs = nowUtc.getTime() - 5 * 24 * 3600 * 1000;
    const cached = loadRawCache();
    let startMs = fiveDaysAgoMs;

    if (cached && cached.last_ts_utc) {
      const lastMs = Date.parse(cached.last_ts_utc);
      if (Number.isFinite(lastMs) && (nowUtc.getTime() - lastMs) < 4 * 24 * 3600 * 1000) {
        // Overlap 6 hours to pick up late-reporting balancing authorities without re-fetching 5 days.
        startMs = Math.max(fiveDaysAgoMs, lastMs - 6 * 3600 * 1000);
      }
    }

    const startDt = new Date(startMs);
    const startStr = fmtUtcHourParam(startDt);
    const startIso = startStr + ":00:00Z";

    const respondents = Object.keys(BA_TO_REGION).map(ba => ["facets[respondent][]", ba]);
    const senderSet = new Set(Object.keys(BA_TO_REGION));
    for (const t of CROSS_BORDER_TIES) senderSet.add(t.us_ba);
    const senders = Array.from(senderSet).map(ba => ["facets[fromba][]", ba]);

    const [regionRows, fuelRows, intRows] = await Promise.all([
      fetchRouteRows("electricity/rto/region-data", trimmed, startStr, respondents),
      fetchRouteRows("electricity/rto/fuel-type-data", trimmed, startStr, respondents),
      fetchRouteRows("electricity/rto/interchange-data", trimmed, startStr, senders),
    ]);

    const rowsByTs = {};
    const pairRows = {};
    const cbRows = {};

    // Seed with cached hours strictly older than startIso
    if (cached) {
      for (const [t, v] of Object.entries(cached.rows_by_ts || {})) {
        if (t < startIso) rowsByTs[t] = v;
      }
      for (const [t, v] of Object.entries(cached.pair_rows || {})) {
        if (t < startIso) pairRows[t] = v;
      }
      for (const [t, v] of Object.entries(cached.cb_rows || {})) {
        if (t < startIso) cbRows[t] = v;
      }
    }

    if (!regionRows.length && !Object.keys(rowsByTs).length) {
      throw makeEiaError("unreachable", "EIA API v2 region-data returned no rows", trimmed);
    }
    if (!fuelRows.length && !Object.keys(rowsByTs).length) {
      throw makeEiaError("unreachable", "EIA API v2 fuel-type-data returned no rows", trimmed);
    }
    if (!intRows.length && !Object.keys(pairRows).length) {
      throw makeEiaError("unreachable", "EIA API v2 interchange-data returned no rows", trimmed);
    }

    for (const row of regionRows) {
      const reg = BA_TO_REGION[String(row.respondent || "").trim()];
      const field = TYPE_FIELD[String(row.type || "").trim()];
      const isoTs = periodToIso(row.period);
      if (!reg || !field || !isoTs) continue;
      if (!rowsByTs[isoTs]) rowsByTs[isoTs] = {};
      if (!rowsByTs[isoTs][reg]) rowsByTs[isoTs][reg] = blankRegionRec();
      rowsByTs[isoTs][reg][field] += num0(row.value);
    }

    for (const row of fuelRows) {
      const reg = BA_TO_REGION[String(row.respondent || "").trim()];
      const fk = FUELTYPE_TO_KEY[String(row.fueltype || "").trim().toUpperCase()];
      const isoTs = periodToIso(row.period);
      if (!reg || !fk || !isoTs) continue;
      if (!rowsByTs[isoTs]) rowsByTs[isoTs] = {};
      if (!rowsByTs[isoTs][reg]) rowsByTs[isoTs][reg] = blankRegionRec();
      rowsByTs[isoTs][reg][fk] += num0(row.value);
    }

    for (const row of intRows) {
      const ba1 = String(row.fromba || "").trim();
      const ba2 = String(row.toba || "").trim();
      const cbMeta = CROSS_BORDER_BY_PAIR[ba1 + "|" + ba2];
      const r1 = BA_TO_REGION[ba1];
      const r2 = BA_TO_REGION[ba2];
      const isoTs = periodToIso(row.period);
      if (!isoTs) continue;
      const v = parseFloatSafe(row.value);
      if (v === null) continue;
      if (cbMeta) {
        if (!cbRows[isoTs]) cbRows[isoTs] = [];
        cbRows[isoTs].push([cbMeta.id, v]);
        continue;
      }
      if (!r1 || !r2 || r1 === r2) continue;
      if (!pairRows[isoTs]) pairRows[isoTs] = [];
      pairRows[isoTs].push([r1, r2, v]);
    }

    // Trim cache to last 120 hours
    const sortedAll = Object.keys(rowsByTs).sort();
    const keepSet = new Set(sortedAll.slice(-120));
    const trimObj = obj => {
      const out = {};
      for (const k of Object.keys(obj)) if (keepSet.has(k)) out[k] = obj[k];
      return out;
    };
    const trimmedRows = trimObj(rowsByTs);
    const trimmedPairs = trimObj(pairRows);
    const trimmedCb = trimObj(cbRows);
    const lastTs = sortedAll.length ? sortedAll[sortedAll.length - 1] : null;
    if (lastTs) {
      saveRawCache({
        v: 1,
        last_ts_utc: lastTs,
        rows_by_ts: trimmedRows,
        pair_rows: trimmedPairs,
        cb_rows: trimmedCb,
      });
    }

    return assembleEia930(trimmedRows, trimmedPairs, trimmedCb, nowUtc);
  }

  window.PowerGridEiaBrowser = {
    fetchBrowserEia930,
    validateEiaKey,
    clearRawCache,
    scrubSecret,
    REGION_META,
    BA_TO_REGION,
    STATE_TO_REGION,
  };
})();
/* EIA API Key Button & First-Launch Prompt UI (v1.3.2).
 * Follows Troi's Power Grid NGPL EIA Key Button Spec v1.0 (2026-12-29)
 * with Jay's steering override: first launch blocks until a key is entered (no skip).
 * Isolated in its own module so it is easy to restyle.
 */
(() => {
  "use strict";

  const LS_KEY_EIA = "pgngpl.eiaKey";
  const LS_KEY_CLEARED = "pgngpl.eiaKeyCleared";

  function getSavedKey() {
    try {
      const k = localStorage.getItem(LS_KEY_EIA);
      return k ? k.trim() : "";
    } catch (_) {
      return "";
    }
  }

  function saveKey(k) {
    try {
      localStorage.setItem(LS_KEY_EIA, String(k || "").trim());
      localStorage.removeItem(LS_KEY_CLEARED);
    } catch (_) {}
  }

  function forgetKey() {
    try {
      localStorage.removeItem(LS_KEY_EIA);
      localStorage.setItem(LS_KEY_CLEARED, "1");
    } catch (_) {}
    if (window.PowerGridEiaBrowser && window.PowerGridEiaBrowser.clearRawCache) {
      window.PowerGridEiaBrowser.clearRawCache();
    }
  }

  function isFallbackQueryOverride() {
    try {
      const qs = new URLSearchParams(window.location.search);
      return qs.get("eiaFallback") === "1" || qs.get("nokey") === "1";
    } catch (_) {
      return false;
    }
  }

  function wasExplicitlyCleared() {
    try {
      return localStorage.getItem(LS_KEY_CLEARED) === "1";
    } catch (_) {
      return false;
    }
  }

  window.PowerGridEiaKeyStore = {
    LS_KEY_EIA,
    getSavedKey,
    saveKey,
    forgetKey,
  };

  window.installPowerGridEiaKeyUI = function (ctx) {
    const { state, closePopovers, closeDrawer, onKeyChanged } = ctx;

    const btn = document.getElementById("btn-eia-key");
    const btnDot = document.getElementById("eia-key-dot");
    const btnLbl = document.getElementById("eia-key-label");
    const panel = document.getElementById("pop-eia-key");
    const backdrop = document.getElementById("eia-key-backdrop");
    const toast = document.getElementById("eia-key-toast");

    if (!btn || !panel) {
      return { openPanel() {}, closePanel() {}, syncUI() {}, maybePromptFirstLaunch() {}, isBlocking() { return false; } };
    }

    let isOpen = false;
    let isBlocking = false;
    let confirmForget = false;
    let toastTimer = null;

    function showToast(msg) {
      if (!toast) return;
      toast.textContent = msg;
      toast.hidden = false;
      toast.classList.add("show");
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toast.classList.remove("show");
        setTimeout(() => { toast.hidden = true; }, 220);
      }, 2800);
    }

    function currentStatus() {
      if (state.eiaKeyStatus === "checking") return "checking";
      const k = getSavedKey();
      if (!k) {
        return state.eiaKeyStatus === "bad_key" ? "bad_key" : "no_key";
      }
      if (state.eiaKeyStatus === "unreachable") return "unreachable";
      if (state.eiaKeyStatus === "bad_key") return "bad_key";
      return "saved";
    }

    function syncButton() {
      const st = currentStatus();
      btn.dataset.keyState = st;
      if (btnDot) {
        btnDot.className = "eia-key-dot state-" + st;
      }
      if (btnLbl) {
        const isMobile = window.innerWidth <= 600;
        if (st === "checking") {
          btnLbl.textContent = isMobile ? "…" : "CHECKING…";
        } else {
          btnLbl.textContent = isMobile ? "KEY" : "EIA KEY";
        }
      }
    }

    function renderPanel() {
      const st = currentStatus();
      const hasSaved = !!getSavedKey();

      panel.classList.toggle("is-blocking", isBlocking);
      if (backdrop) backdrop.hidden = !(isOpen && isBlocking);

      const viewEntry = document.getElementById("eia-key-view-entry");
      const viewSaved = document.getElementById("eia-key-view-saved");
      const viewUnreach = document.getElementById("eia-key-view-unreachable");
      const errEl = document.getElementById("eia-key-error");
      const inputEl = document.getElementById("eia-key-input");
      const saveBtn = document.getElementById("btn-eia-key-save");
      const cancelBtn = document.getElementById("btn-eia-key-cancel");
      const forgetBtn = document.getElementById("btn-eia-key-forget");
      const confirmRow = document.getElementById("eia-key-confirm-row");
      const firstNote = document.getElementById("eia-key-first-note");

      if (viewEntry) viewEntry.hidden = hasSaved;
      if (viewSaved) viewSaved.hidden = !hasSaved || st === "unreachable";
      if (viewUnreach) viewUnreach.hidden = !(hasSaved && st === "unreachable");

      if (firstNote) firstNote.hidden = !isBlocking;
      // Jay's steering override: on first launch, block until a key is entered, with no skip button.
      if (cancelBtn) cancelBtn.hidden = isBlocking;

      if (inputEl) {
        inputEl.disabled = (st === "checking");
        inputEl.classList.toggle("is-error", st === "bad_key");
      }
      if (saveBtn) {
        saveBtn.disabled = (st === "checking");
        saveBtn.textContent = st === "checking" ? "CHECKING…" : "SAVE";
      }
      if (errEl) {
        if (st === "bad_key") {
          errEl.textContent = "EIA didn't accept this key. Check it and try again.";
          errEl.hidden = false;
        } else {
          errEl.textContent = "";
          errEl.hidden = true;
        }
      }

      if (forgetBtn) forgetBtn.hidden = confirmForget;
      if (confirmRow) confirmRow.hidden = !confirmForget;

      syncButton();
    }

    function openPanel(opts) {
      const blocking = !!(opts && opts.blocking);
      if (closePopovers) closePopovers();
      if (closeDrawer && document.getElementById("drawer") && document.getElementById("drawer").classList.contains("open")) {
        closeDrawer();
      }
      isOpen = true;
      isBlocking = blocking;
      confirmForget = false;
      panel.classList.add("open");
      panel.setAttribute("aria-hidden", "false");
      renderPanel();
      const inputEl = document.getElementById("eia-key-input");
      if (inputEl && !getSavedKey()) {
        setTimeout(() => { try { inputEl.focus(); } catch (_) {} }, 40);
      }
    }

    function closePanel(force) {
      if (isBlocking && !force) return;
      isOpen = false;
      isBlocking = false;
      confirmForget = false;
      panel.classList.remove("open", "is-blocking");
      panel.setAttribute("aria-hidden", "true");
      if (backdrop) backdrop.hidden = true;
      const inputEl = document.getElementById("eia-key-input");
      if (inputEl) inputEl.value = "";
      syncButton();
    }

    async function handleSave(e) {
      if (e) e.preventDefault();
      const inputEl = document.getElementById("eia-key-input");
      if (!inputEl) return;
      const candidate = inputEl.value.trim();
      // Immediately clear the input from DOM so the key is never left in the field.
      inputEl.value = "";
      if (!candidate) {
        state.eiaKeyStatus = "bad_key";
        renderPanel();
        inputEl.focus();
        return;
      }

      state.eiaKeyStatus = "checking";
      renderPanel();

      const validator = window.PowerGridEiaBrowser && window.PowerGridEiaBrowser.validateEiaKey;
      const res = validator ? await validator(candidate) : { ok: false, reason: "unreachable" };

      if (res.ok) {
        saveKey(candidate);
        state.eiaKeyStatus = "saved";
        closePanel(true);
        if (onKeyChanged) await onKeyChanged({ action: "saved" });
      } else if (res.reason === "bad_key") {
        // Bad key: do not save, keep panel open with coral error, fall back to labeled bulk data.
        state.eiaKeyStatus = "bad_key";
        renderPanel();
        if (onKeyChanged) await onKeyChanged({ action: "bad_key" });
        try { inputEl.focus(); } catch (_) {}
      } else {
        // EIA unreachable (key may be fine): save key, show amber dot, allow map to continue on fallback/stale.
        saveKey(candidate);
        state.eiaKeyStatus = "unreachable";
        isBlocking = false;
        renderPanel();
        if (onKeyChanged) await onKeyChanged({ action: "unreachable" });
      }
    }

    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (isOpen && !isBlocking) closePanel(false);
      else openPanel({ blocking: false });
    });

    const formEl = document.getElementById("eia-key-form");
    if (formEl) formEl.addEventListener("submit", handleSave);

    const cancelBtn = document.getElementById("btn-eia-key-cancel");
    if (cancelBtn) cancelBtn.addEventListener("click", () => closePanel(false));

    const forgetBtn = document.getElementById("btn-eia-key-forget");
    if (forgetBtn) forgetBtn.addEventListener("click", () => { confirmForget = true; renderPanel(); });

    const forgetBtnUnreach = document.getElementById("btn-eia-key-forget-unreach");
    if (forgetBtnUnreach) forgetBtnUnreach.addEventListener("click", () => {
      forgetKey();
      state.eiaKeyStatus = "no_key";
      closePanel(true);
      showToast("Key removed from this device.");
      if (onKeyChanged) onKeyChanged({ action: "removed" });
    });

    const confirmCancel = document.getElementById("btn-eia-key-confirm-cancel");
    if (confirmCancel) confirmCancel.addEventListener("click", () => { confirmForget = false; renderPanel(); });

    const confirmRemove = document.getElementById("btn-eia-key-confirm-remove");
    if (confirmRemove) confirmRemove.addEventListener("click", async () => {
      forgetKey();
      state.eiaKeyStatus = "no_key";
      closePanel(true);
      showToast("Key removed from this device.");
      if (onKeyChanged) await onKeyChanged({ action: "removed" });
    });

    // Click outside closes only when NOT in first-launch blocking mode
    document.addEventListener("click", function (e) {
      if (!isOpen || isBlocking) return;
      if (panel.contains(e.target) || btn.contains(e.target)) return;
      if (e.target && e.target.closest && e.target.closest(".eia-fallback-link")) return;
      closePanel(false);
    });

    window.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && isOpen && !isBlocking) {
        closePanel(false);
      }
    });

    window.addEventListener("resize", syncButton);

    function maybePromptFirstLaunch() {
      if (getSavedKey()) {
        state.eiaKeyStatus = state.eiaKeyStatus || "saved";
        syncButton();
        return;
      }
      if (wasExplicitlyCleared() || isFallbackQueryOverride()) {
        state.eiaKeyStatus = "no_key";
        syncButton();
        return;
      }
      // First launch with no saved key: block until a key is entered, with no skip.
      state.eiaKeyStatus = "no_key";
      openPanel({ blocking: true });
    }

    syncButton();
    return {
      openPanel,
      closePanel,
      syncUI: renderPanel,
      maybePromptFirstLaunch,
      isBlocking: () => isBlocking,
    };
  };
})();
/* Coordinate EIA-930 data across browser-native API v2 (when keyed),
 * Vercel helper bulk CSV fallback, and bundled static snapshot.
 * Never mixes API hours and bulk hours in one replay.
 */
(() => {
  "use strict";

  function valid(e) {
    return !!(e && Array.isArray(e.frames) && e.frames.length &&
      e.regions_meta && e.state_to_region &&
      e.frames.every(f => f && f.regions && Array.isArray(f.corridors)));
  }

  window.installPowerGridEiaMerge = function (ctx) {
    const { data, state } = ctx;
    let browserFresh = null;
    let bulkFresh = null;
    let staticData = null;
    let staticFailed = false;
    let rawStatus = data.refreshStatus;
    let visibleStatus = rawStatus;

    function activeSource() {
      if (browserFresh) return browserFresh;
      if (bulkFresh) return bulkFresh;
      return staticData;
    }

    function updateStatus() {
      const src = activeSource();
      if (!src) {
        visibleStatus = rawStatus;
        return;
      }
      const base = rawStatus || {};
      const idx = Number.isInteger(src.default_frame_index) && src.frames[src.default_frame_index]
        ? src.default_frame_index : 0;
      visibleStatus = Object.assign({}, base, {
        eia930: Object.assign({}, base.eia930 || {}, {
          source: src.source,
          fetched_ct: src.fetched_ct,
          data_timestamp_ct: src.demand_timestamp_ct,
          flows_timestamp_ct: src.flows_timestamp_ct,
          default_frame_index: idx,
          default_frame_timestamp_ct: src.default_frame_timestamp_ct || src.frames[idx].ts_ct,
          lagged: src.lagged,
          status: state.eiaFetchFailed ? "stale" : "ok"
        })
      });
    }

    Object.defineProperty(data, "refreshStatus", {
      configurable: true,
      enumerable: true,
      get() { return visibleStatus; },
      set(value) { rawStatus = value; updateStatus(); }
    });

    function select(next) {
      const previous = data.eia;
      if (!next) return;
      if (state.isReplay && previous && previous !== next && Array.isArray(previous.frames)) {
        const oldFrame = previous.frames[state.frameIdx];
        const found = oldFrame ? next.frames.findIndex(f => f.ts_utc === oldFrame.ts_utc) : -1;
        state.frameIdx = found >= 0 ? found :
          Math.max(0, Math.min(next.default_frame_index || 0, next.frames.length - 1));
      } else if (!state.isReplay && next.default_frame_index != null) {
        state.frameIdx = Math.max(0, Math.min(next.default_frame_index, next.frames.length - 1));
      }
      const scrub = document.getElementById("scrub-range");
      if (scrub && Array.isArray(next.frames) && next.frames.length) {
        scrub.max = String(next.frames.length - 1);
        scrub.value = String(Math.max(0, Math.min(state.frameIdx, next.frames.length - 1)));
      }
      data.eia = next;
    }

    function apply() {
      if (browserFresh) {
        state.eiaSourceMode = "browser_api";
        select(browserFresh);
        const idx = Number.isInteger(browserFresh.default_frame_index) && browserFresh.frames[browserFresh.default_frame_index]
          ? browserFresh.default_frame_index : 0;
        ctx.saveJSON(ctx.LS_KEY_EIA, {
          fetched_ct: browserFresh.fetched_ct,
          default_frame_index: idx,
          frames: [browserFresh.frames[idx]],
          regions_meta: browserFresh.regions_meta,
          state_to_region: browserFresh.state_to_region
        });
      } else if (bulkFresh) {
        state.eiaSourceMode = "bulk_fallback";
        select(bulkFresh);
        if (!state.eiaKeyStatus || state.eiaKeyStatus === "no_key" || state.eiaKeyStatus === "bad_key") {
          state.eiaFetchFailed = false;
          state.eiaFetchError = null;
        }
        const idx = Number.isInteger(bulkFresh.default_frame_index) && bulkFresh.frames[bulkFresh.default_frame_index]
          ? bulkFresh.default_frame_index : 0;
        ctx.saveJSON(ctx.LS_KEY_EIA, {
          fetched_ct: bulkFresh.fetched_ct,
          default_frame_index: idx,
          frames: [bulkFresh.frames[idx]],
          regions_meta: bulkFresh.regions_meta,
          state_to_region: bulkFresh.state_to_region
        });
      } else if (staticData) {
        state.eiaSourceMode = "bulk_fallback";
        select(staticData);
        if (!staticFailed && (!state.eiaKeyStatus || state.eiaKeyStatus === "no_key" || state.eiaKeyStatus === "bad_key")) {
          state.eiaFetchFailed = false;
          state.eiaFetchError = null;
        }
      }
      updateStatus();
    }

    function saveJSON(key, value) {
      if (key === ctx.LS_KEY_LIVE && value && Object.prototype.hasOwnProperty.call(value, "eia930")) {
        value = Object.assign({}, value);
        delete value.eia930;
      }
      return ctx.saveJSON(key, value);
    }

    async function pullLiveFeed(opts) {
      const ok = await ctx.pullLiveFeed(opts);
      const candidate = ok && data.live ? data.live.eia930 : null;
      if (valid(candidate)) {
        bulkFresh = candidate;
      }
      apply();
      return ok;
    }

    async function pullEiaFeed() {
      const savedKey = window.PowerGridEiaKeyStore ? window.PowerGridEiaKeyStore.getSavedKey() : "";
      if (savedKey && window.PowerGridEiaBrowser && window.PowerGridEiaBrowser.fetchBrowserEia930) {
        state.eiaFetchCount += 1;
        try {
          const apiData = await window.PowerGridEiaBrowser.fetchBrowserEia930(savedKey);
          if (valid(apiData)) {
            browserFresh = apiData;
            state.eiaKeyStatus = "saved";
            state.eiaFetchFailed = false;
            state.eiaFetchError = null;
            apply();
            return true;
          }
          throw new Error("Malformed browser EIA payload");
        } catch (err) {
          const kind = err && err.eiaErrorKind === "bad_key" ? "bad_key" : "unreachable";
          if (kind === "bad_key") {
            browserFresh = null;
            state.eiaKeyStatus = "bad_key";
            state.eiaFetchFailed = false;
            state.eiaFetchError = null;
          } else {
            state.eiaKeyStatus = "unreachable";
            state.eiaFetchFailed = true;
            state.eiaFetchError = (err && err.message) ? err.message : "EIA unreachable";
          }
          // Ensure we have at least static fallback if no browserFresh or bulkFresh yet
          if (!browserFresh && !bulkFresh && !staticData) {
            const okStatic = await ctx.pullEiaFeed();
            staticFailed = !okStatic;
            if (valid(data.eia)) staticData = data.eia;
          }
          apply();
          return !!browserFresh;
        }
      }

      // No key saved: use bulk fallback (helper bulk or static snapshot)
      browserFresh = null;
      if (state.eiaKeyStatus !== "bad_key") state.eiaKeyStatus = "no_key";
      const ok = await ctx.pullEiaFeed();
      staticFailed = !ok;
      if (valid(data.eia) && data.eia !== bulkFresh) {
        staticData = data.eia;
      }
      apply();
      return ok || !!bulkFresh;
    }

    function dropBrowserData() {
      browserFresh = null;
      state.eiaSourceMode = "bulk_fallback";
      state.eiaFetchFailed = false;
      state.eiaFetchError = null;
      apply();
    }

    return { pullLiveFeed, pullEiaFeed, saveJSON, dropBrowserData };
  };
})();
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

  // =========================================================================
  // 6. HUD, FRESHNESS, FUEL CHIPS & COLLAPSIBLE LEGEND
  // =========================================================================
  function updateKPIs() {
    const fr = currentFrame();
    const rs = data.refreshStatus || {};
    const demandEl = document.getElementById("kpi-demand");
    const icEl = document.getElementById("kpi-interchange");
    const stEl = document.getElementById("kpi-strain");
    const gasEl = document.getElementById("kpi-gas-near");
    const scrubTs = document.getElementById("scrub-ts");
    const defNote = document.getElementById("scrub-default-note");

    if (!fr) {
      demandEl.textContent = "—";
      icEl.textContent = "—";
      stEl.textContent = "—";
      gasEl.textContent = (rs.power_plants && rs.power_plants.gas_plants_near_ngpl_25mi != null)
        ? String(rs.power_plants.gas_plants_near_ngpl_25mi) : "—";
      return;
    }
    demandEl.textContent = fmtGW(fr.us_demand_mw);
    icEl.textContent = fmtGW(fr.gross_interchange_mw);
    stEl.textContent = fr.strained_regions + " / 13";
    gasEl.textContent = (rs.power_plants && rs.power_plants.gas_plants_near_ngpl_25mi != null)
      ? String(rs.power_plants.gas_plants_near_ngpl_25mi) : "—";

    const tsText = fmtCTFromISO(fr.ts_utc) || fr.ts_ct || "—";
    if (scrubTs) scrubTs.textContent = tsText;
    if (defNote) defNote.hidden = state.isReplay;

    const pDem = document.getElementById("kpi-pill-demand");
    const pIc = document.getElementById("kpi-pill-interchange");
    const pStr = document.getElementById("kpi-pill-strain");
    if (pDem) pDem.title = "US Demand · Source: EIA-930 · " + tsText;
    if (pIc) pIc.title = "Gross Interchange · Source: EIA-930 · " + tsText;
    if (pStr) pStr.title = "Regions Under Strain · Source: EIA-930 · " + tsText;
  }

  function updatePills() {
    const btnNgpl = document.getElementById("btn-ngpl");
    btnNgpl.classList.toggle("ngpl-active", state.ngplOn);
    document.getElementById("badge-ngpl").textContent = state.ngplOn ? "ON" : "OFF";
    const chkNgpl = document.getElementById("chk-ngpl");
    if (chkNgpl) chkNgpl.checked = state.ngplOn;

    const powerOn = meteredShown() || estimatedShown() || state.txOn || state.plantsOn;
    const btnPow = document.getElementById("btn-power");
    btnPow.classList.toggle("active", powerOn);
    document.getElementById("badge-power").textContent = state.allOn ? "ALL" : (powerOn ? "ON" : "OFF");

    const btnDc = document.getElementById("btn-dc");
    btnDc.classList.toggle("active", state.dcOn);
    document.getElementById("badge-dc").textContent = state.dcOn ? "ON" : "OFF";

    // Scrubber visible whenever any time-dependent fill or Metered EIA is on
    const showScrub = (state.fillMode !== "off" || meteredShown()) && !!data.eia;
    document.getElementById("scrubber").classList.toggle("visible", showScrub);

    // MAP FILL segmented buttons & mobile sheet
    document.querySelectorAll("#map-fill-seg .seg-btn").forEach(btn => {
      const on = btn.dataset.fill === state.fillMode;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-checked", on ? "true" : "false");
    });
    document.querySelectorAll("#fill-sheet-list .fill-sheet-opt").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.fill === state.fillMode);
    });
    const modeNames = { net_flow: "NET FLOW", carbon: "CARBON", price: "PRICE", strain: "STRAIN", off: "OFF" };
    const mfmTitle = document.getElementById("mfm-title");
    if (mfmTitle) mfmTitle.textContent = "MAP FILL: " + (modeNames[state.fillMode] || "NET FLOW");
    const sheetPuWrap = document.getElementById("sheet-price-unit-wrap");
    if (sheetPuWrap) {
      sheetPuWrap.hidden = state.fillMode !== "price";
      sheetPuWrap.querySelectorAll(".unit-btn").forEach(b => {
        const on = b.dataset.unit === state.priceUnit;
        b.classList.toggle("active", on);
        b.setAttribute("aria-checked", on ? "true" : "false");
      });
    }
  }

  function updateFreshnessUI() {
    const af = getActiveFillFreshness();
    const tagEl = document.getElementById("fill-fresh-tag");
    const timeEl = document.getElementById("fill-fresh-time");
    const updEl = document.getElementById("fill-fresh-updating");
    const fbLink = document.getElementById("fill-fresh-fallback-link");
    if (af.isFallback && fbLink) {
      if (tagEl) tagEl.hidden = true;
      if (timeEl) timeEl.hidden = true;
      fbLink.hidden = false;
    } else {
      if (fbLink) fbLink.hidden = true;
      if (tagEl) {
        tagEl.hidden = false;
        tagEl.textContent = af.tag;
        tagEl.className = "fresh-tag " + (af.cls || "");
      }
      if (timeEl) {
        timeEl.hidden = false;
        timeEl.textContent = af.time || "";
      }
    }
    if (updEl) updEl.hidden = !state.updating;

    const mfmFresh = document.getElementById("mfm-fresh");
    if (mfmFresh) {
      const mfmTxt = af.isFallback ? "EIA: bulk fallback, ~24 h behind" : (af.tag + (af.time ? " · " + af.time : ""));
      mfmFresh.textContent = state.updating ? "Updating…" : mfmTxt;
      mfmFresh.className = "mfm-fresh mono " + (af.cls === "tag-stale" ? "tag-stale" : (af.cls === "tag-live" ? "tag-live" : ""));
    }

    // Popover per-layer freshness tags
    const liveF = getLiveFreshness();
    const eiaDemF = getEiaFreshness("demand");
    const eiaOthF = getEiaFreshness("other");
    const fmtEiaRow = f => f.isFallback ? "EIA: bulk fallback, ~24 h behind" : (f.tag + (f.time ? " · " + f.time : ""));

    const popMet = document.getElementById("pop-fresh-metered");
    if (popMet) {
      popMet.textContent = fmtEiaRow(eiaOthF);
      popMet.className = "row-fresh mono " + (eiaOthF.stale ? "tag-stale" : (eiaOthF.cls === "tag-live" ? "tag-live" : ""));
    }
    const popLive = document.getElementById("pop-fresh-live");
    if (popLive) {
      popLive.textContent = liveF.tag + (liveF.time ? " · " + liveF.time : "");
      popLive.className = liveF.stale ? "tag-stale" : (liveF.cls === "tag-live" ? "tag-live" : "");
    }
    const tsDem = document.getElementById("ts-demand");
    if (tsDem) {
      tsDem.textContent = fmtEiaRow(eiaDemF);
      tsDem.className = eiaDemF.stale ? "tag-stale" : (eiaDemF.cls === "tag-live" ? "tag-live" : "");
    }
    const tsFl = document.getElementById("ts-flows");
    if (tsFl) {
      tsFl.textContent = fmtEiaRow(eiaOthF);
      tsFl.className = eiaOthF.stale ? "tag-stale" : (eiaOthF.cls === "tag-live" ? "tag-live" : "");
    }
    if (typeof eiaKeyUI !== "undefined" && eiaKeyUI && eiaKeyUI.syncUI) {
      eiaKeyUI.syncUI();
    }
    const loadPill = document.getElementById("loading-pill");
    if (loadPill) {
      loadPill.textContent = state.updating ? "UPDATING" : (state.loaded ? "READY" : "LOADING");
    }

    updateUnreachableBanner();
  }

  function updateUnreachableBanner() {
    const banner = document.getElementById("unreachable-banner");
    const msg = document.getElementById("unreachable-msg");
    if (!banner || !msg) return;

    // Show source-unreachable banner ONLY for the affected active layer when NO prior data exists
    if (state.fillMode === "price" && state.liveFetchFailed && !data.live) {
      msg.textContent = "Source unreachable — Couldn't load Wholesale Price. Other layers remain active.";
      banner.hidden = false;
    } else if ((state.fillMode === "net_flow" || state.fillMode === "strain" || state.fillMode === "carbon") && state.eiaFetchFailed && !data.eia) {
      const mName = state.fillMode === "net_flow" ? "Net Flow" : (state.fillMode === "strain" ? "Grid Strain" : "Carbon Intensity");
      msg.textContent = "Source unreachable — Couldn't load " + mName + ".";
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }

  function fuelSvgIcon(fuel, isOn, isLight) {
    const m = FUEL_COLORS[fuel] || FUEL_COLORS.Other;
    const col = isOn ? (isLight ? m.light : m.dark) : (isLight ? "#475569" : "#8B929A");
    const fill = isOn ? col : "none";
    const sw = isOn ? "1" : "1.5";
    const stroke = isOn ? (isLight ? "#FFFFFF" : "#08090A") : col;
    if (m.shape === "square") {
      return '<svg class="fc-svg" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + sw + '"/></svg>';
    }
    if (m.shape === "triangle") {
      return '<svg class="fc-svg" viewBox="0 0 12 12" aria-hidden="true"><polygon points="6,1.5 10.8,10.2 1.2,10.2" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + sw + '"/></svg>';
    }
    return '<svg class="fc-svg" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.3" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + sw + '"/></svg>';
  }

  function buildFuelChipsHTML(prefix) {
    const isLight = state.theme === "light";
    return FUEL_ORDER.map(fuel => {
      const on = state.selectedFuels.has(fuel);
      return '<button class="fuel-chip' + (on ? ' on' : '') + '" data-fuel="' + esc(fuel) + '" data-ctx="' + prefix + '" type="button" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        '<span class="fc-left">' + fuelSvgIcon(fuel, on, isLight) + '<span class="fc-lbl">' + esc(fuel) + '</span></span>' +
        '<span class="fc-check" aria-hidden="true">&#10003;</span>' +
      '</button>';
    }).join("");
  }

  function renderFuelChips() {
    const allSel = state.selectedFuels.size === FUEL_ORDER.length;
    const noneSel = state.selectedFuels.size === 0;
    const popGrid = document.getElementById("fuel-chips");
    if (popGrid) {
      popGrid.innerHTML = buildFuelChipsHTML("pop");
      popGrid.querySelectorAll(".fuel-chip").forEach(btn => {
        btn.onclick = (e) => { e.stopPropagation(); toggleFuel(btn.dataset.fuel); };
      });
    }
    const pAll = document.getElementById("pop-fuel-all");
    const pNone = document.getElementById("pop-fuel-none");
    if (pAll) pAll.disabled = allSel;
    if (pNone) pNone.disabled = noneSel;
  }

  function toggleFuel(fuel) {
    if (state.selectedFuels.has(fuel)) state.selectedFuels.delete(fuel);
    else state.selectedFuels.add(fuel);
    if (!state.plantsOn && state.selectedFuels.size > 0) {
      state.plantsOn = true;
      state.plantsEverEnabled = true;
    }
    syncLayerControls();
    renderFuelChips();
    updatePills();
    updateLegend();
    render();
    if (state.expandedInset) renderExpandedInset();
  }

  function selectAllFuels() {
    state.selectedFuels = new Set(FUEL_ORDER);
    renderFuelChips();
    updateLegend();
    render();
    if (state.expandedInset) renderExpandedInset();
  }

  function clearAllFuels() {
    state.selectedFuels = new Set();
    renderFuelChips();
    updateLegend();
    render();
    if (state.expandedInset) renderExpandedInset();
  }

  function applyLegendCollapseDOM() {
    const leg = document.getElementById("legend");
    const tab = document.getElementById("btn-legend-reopen");
    if (!leg || !tab) return;
    leg.classList.toggle("collapsed", state.legendCollapsed);
    tab.hidden = !state.legendCollapsed;
    updateMobileUiOcclusion();
  }

  function setLegendCollapsed(collapsed, persist) {
    state.legendCollapsed = collapsed;
    if (persist !== false) writeSessionBool(SS_KEY_LEG_COL, collapsed);
    applyLegendCollapseDOM();
  }

  function updateLegend() {
    const body = document.getElementById("legend-body");
    if (!body) return;
    const isLight = state.theme === "light";
    const af = getActiveFillFreshness();
    const parts = [];

    const hasAnyOverlay = meteredShown() || estimatedShown() || state.ngplOn || state.txOn || state.plantsOn || state.dcOn;
    if (state.fillMode === "off" && !hasAnyOverlay) {
      body.innerHTML = '<div class="leg-note">No layers active</div>';
      return;
    }

    // 1 & 2. Active MAP FILL section first
    let modeTitle = "NET FLOW";
    let swatchesHTML = "";
    let noteHTML = "";
    let hasNoData = false;
    let showNeg = false;

    let priceHeadUnitHTML = "";
    if (state.fillMode === "net_flow") {
      modeTitle = "NET FLOW";
      const nfBlocks = NET_FLOW_BANDS.map(b => '<div style="background:' + (isLight ? b.lightHex : b.darkHex) + ';"></div>').join("");
      const nfLabels = NET_FLOW_BANDS.map(b => '<span class="' + (b.row ? 'nf-row-b' : 'nf-row-a') + '">' + esc(b.label) + '</span>').join("");
      swatchesHTML =
        '<div class="leg-nf-headers"><span>IMPORTING</span><span>BALANCED</span><span>EXPORTING</span></div>' +
        '<div class="leg-nf-bar">' + nfBlocks + '</div>' +
        '<div class="leg-nf-labels mono">' + nfLabels + '</div>';
      noteHTML = '<div class="leg-note">Share of demand, %. Balanced: within 5%.</div>';
      const fr = currentFrame();
      if (!fr) hasNoData = true;
    } else if (state.fillMode === "carbon") {
      modeTitle = "ESTIMATED CARBON · g CO2/kWh";
      const blocks = CARBON_BANDS.map(b => '<div class="leg-seq-swatch" style="background:' + (isLight ? b.lightHex : b.darkHex) + ';"></div>').join("");
      const labels = CARBON_BANDS.map(b => '<span>' + b.label + '</span>').join("");
      swatchesHTML =
        '<div class="leg-seq-bar">' + blocks + '</div>' +
        '<div class="leg-seq-labels mono">' + labels + '</div>' +
        '<div class="leg-carbon-ends"><span>LOW CARBON</span><span>HIGH CARBON</span></div>';
      const fr = currentFrame();
      let feedsHTML = "";
      if (!state.isReplay) {
        const opRows = LANE_B_ORDER.map(rid => {
          const h = getRegionFeedHealth(rid, "carbon", fr);
          const bCls = h.status === "ok" ? "tag-live" : "tag-stale";
          return '<div class="leg-feed-row" data-feed-rid="' + rid + '" data-feed-status="' + h.status + '"><span class="leg-feed-name">' + esc(h.name) + '</span><span class="leg-feed-badge ' + bCls + '">' + esc(h.badge) + '</span><span class="leg-feed-age mono">' + esc(h.text) + '</span></div>';
        }).join("");
        const pjmH = getRegionFeedHealth("PJM", "carbon", fr);
        feedsHTML =
          '<div class="leg-feeds" id="leg-feed-health">' +
            opRows +
            '<div class="leg-feed-pjm" data-feed-rid="PJM" data-feed-status="eia"><span class="leg-feed-name">PJM</span> <span class="leg-feed-age mono">' + esc(pjmH.text) + '</span></div>' +
          '</div>';
      }
      noteHTML = '<div class="leg-note">Estimated CO2 from local generation.</div>' + feedsHTML;
    } else if (state.fillMode === "price") {
      const isKwh = state.priceUnit === "kwh";
      modeTitle = "WHOLESALE PRICE";
      priceHeadUnitHTML =
        '<div class="price-unit-seg" id="leg-price-unit" role="radiogroup" aria-label="Price unit">' +
          '<button class="unit-btn' + (!isKwh ? ' active' : '') + '" data-unit="mwh" type="button" role="radio" aria-checked="' + (!isKwh) + '">$/MWh</button>' +
          '<button class="unit-btn' + (isKwh ? ' active' : '') + '" data-unit="kwh" type="button" role="radio" aria-checked="' + (isKwh) + '">&cent;/kWh</button>' +
        '</div>';
      const blocks = PRICE_BANDS.map(b => '<div class="leg-seq-swatch" style="background:' + (isLight ? b.lightHex : b.darkHex) + ';"></div>').join("");
      const labels = PRICE_BANDS.map(b => '<span>' + (isKwh ? b.kwhLabel : b.label) + '</span>').join("");
      swatchesHTML = '<div class="leg-seq-bar">' + blocks + '</div><div class="leg-seq-labels mono">' + labels + '</div>' +
        '<div class="leg-carbon-ends leg-price-ends"><span>LOWER PRICE</span><span>HIGHER PRICE</span></div>';
      showNeg = true;
      hasNoData = true;
      const fx = data.live && data.live.fx_cad_usd;
      const fxNote = (fx && fx.stale && fx.date) ? (' <span class="tag-stale">STALE EXCHANGE RATE (' + esc(fx.date) + ')</span>') : '';
      noteHTML = '<div class="leg-note">Real-time hub/system prices, US dollars.' + fxNote + '</div>';
    } else if (state.fillMode === "strain") {
      modeTitle = "GRID STRAIN";
      swatchesHTML =
        '<div class="leg-row"><span class="leg-swatch" style="background:' + (isLight ? "#F8D5AB" : "#3F3E3E") + ';"></span>ELEVATED</div>' +
        '<div class="leg-row"><span class="leg-swatch leg-swatch-strain-high"></span>HIGH</div>';
      const fr = currentFrame();
      let feedsHTML = "";
      if (!state.isReplay) {
        const opRows = LANE_B_ORDER.map(rid => {
          const h = getRegionFeedHealth(rid, "strain", fr);
          const bCls = h.status === "ok" ? "tag-live" : "tag-stale";
          return '<div class="leg-feed-row" data-feed-rid="' + rid + '" data-feed-status="' + h.status + '"><span class="leg-feed-name">' + esc(h.name) + '</span><span class="leg-feed-badge ' + bCls + '">' + esc(h.badge) + '</span><span class="leg-feed-age mono">' + esc(h.text) + '</span></div>';
        }).join("");
        const pjmH = getRegionFeedHealth("PJM", "strain", fr);
        feedsHTML =
          '<div class="leg-feeds" id="leg-feed-health">' +
            opRows +
            '<div class="leg-feed-pjm" data-feed-rid="PJM" data-feed-status="eia"><span class="leg-feed-name">PJM</span> <span class="leg-feed-age mono">' + esc(pjmH.text) + '</span></div>' +
          '</div>';
      }
      noteHTML = '<div class="leg-note">Unstrained regions show base land. Strain stays in every region drawer.</div>' + feedsHTML;
    } else {
      modeTitle = "MAP FILL: OFF";
      noteHTML = '<div class="leg-note">No region fill</div>';
    }

    // Stale / Error message with RETRY button inside Legend (Spec States & Tooltips)
    let errHTML = "";
    if (state.fillMode === "price" && state.liveFetchFailed) {
      if (data.live) {
        const lf = getLiveFreshness();
        errHTML = '<div class="leg-err-box"><span>Couldn&#39;t update. Showing data from ' + esc(lf.time || "earlier") + '.</span><button class="mini-btn retry-btn" id="btn-leg-retry" type="button">RETRY</button></div>';
      } else {
        errHTML = '<div class="leg-err-box"><span>Couldn&#39;t load Wholesale Price.</span><button class="mini-btn retry-btn" id="btn-leg-retry" type="button">RETRY</button></div>';
      }
    } else if ((state.fillMode === "net_flow" || state.fillMode === "strain" || state.fillMode === "carbon") && state.eiaFetchFailed) {
      if (data.eia) {
        const ef = getEiaFreshness("other");
        errHTML = '<div class="leg-err-box"><span>Couldn&#39;t update. Showing data from ' + esc(ef.time || "earlier") + '.</span><button class="mini-btn retry-btn" id="btn-leg-retry" type="button">RETRY</button></div>';
      } else {
        errHTML = '<div class="leg-err-box"><span>Couldn&#39;t load ' + esc(modeTitle) + '.</span><button class="mini-btn retry-btn" id="btn-leg-retry" type="button">RETRY</button></div>';
      }
    }

    parts.push(
      '<div class="leg-sec">' +
        (priceHeadUnitHTML
          ? ('<div class="leg-head-row leg-head-price">' +
              '<div><span class="leg-mode-title">' + modeTitle + '</span>' +
              '<div class="leg-mode-meta"><span class="fresh-tag ' + af.cls + '">' + esc(af.tag) + '</span><span class="fresh-time mono">' + esc(af.time) + '</span></div></div>' +
              priceHeadUnitHTML +
            '</div>')
          : ('<div class="leg-mode-head">' +
              '<span class="leg-mode-title">' + modeTitle + '</span>' +
              '<div class="leg-mode-meta"><span class="fresh-tag ' + af.cls + '">' + esc(af.tag) + '</span><span class="fresh-time mono">' + esc(af.time) + '</span></div>' +
            '</div>')) +
        swatchesHTML + noteHTML + errHTML +
      '</div>'
    );

    // v1.4.1 section 2: REGION LABELS key directly below the active fill legend
    {
      const frL = currentFrame();
      const present = new Set();
      if (data.eia && data.eia.regions_meta) {
        for (const rid of Object.keys(data.eia.regions_meta)) present.add(getRegionLabelFreshness(rid, frL).kind);
      }
      const items = [["live", "LIVE 5-MIN"], ["eia", "EIA-930"]];
      if (present.has("other")) items.push(["other", "OTHER FEED"]);
      if (present.has("stale")) items.push(["stale", "STALE"]);
      if (state.isReplay) items.push(["replay", "REPLAY"]);
      const isLightL = state.theme === "light";
      const haloL = isLightL ? "#FFFFFF" : "#08090A";
      const cells = items.map(([k, txt]) => {
        const st = FRESH_STYLE[k];
        const col = isLightL ? st.light : st.dark;
        let mk = "";
        if (k === "live") mk = '<svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="3" fill="' + col + '"/></svg>';
        else if (k === "eia") mk = '<svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="3" fill="none" stroke="' + col + '" stroke-width="1.5"/></svg>';
        else if (k === "other") mk = '<svg width="10" height="10" aria-hidden="true"><rect x="2" y="2" width="6" height="6" fill="none" stroke="' + col + '" stroke-width="1.5"/></svg>';
        else if (k === "stale") mk = '<svg width="10" height="10" aria-hidden="true"><path d="M5 1 L8.6 8 L1.4 8 Z" fill="' + col + '"/></svg>';
        else if (k === "replay") mk = '<svg width="10" height="10" aria-hidden="true"><rect x="1.75" y="2" width="2" height="6" fill="' + col + '"/><rect x="6.25" y="2" width="2" height="6" fill="' + col + '"/></svg>';
        return '<span class="leg-fresh-item" data-fresh="' + k + '">' + mk + '<span style="color:' + col + '">' + txt + '</span></span>';
      }).join("");
      parts.push('<div class="leg-sec leg-region-labels" id="leg-region-labels"><span class="micro-label">REGION LABELS</span><div class="leg-fresh-grid">' + cells + '</div></div>');
    }

    // 3. POWER PLANTS section (if on)
    if (state.plantsOn) {
      const allSel = state.selectedFuels.size === FUEL_ORDER.length;
      const noneSel = state.selectedFuels.size === 0;
      const minMW = plantMinMW();
      const zoomNote = minMW <= 0
        ? "Showing all plants"
        : ("Showing plants of " + fmtNum(minMW) + " MW and above · zoom for smaller plants");
      const sizeKeyHTML = noneSel ? "" : (
        '<div class="leg-size-row mono">' +
          '<span class="leg-size-item"><svg width="6" height="6"><circle cx="3" cy="3" r="2" fill="currentColor"/></svg>&lt;25</span>' +
          '<span class="leg-size-item"><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg>100–400</span>' +
          '<span class="leg-size-item"><svg width="16" height="16"><circle cx="8" cy="8" r="7.5" fill="currentColor"/></svg>1,000+ MW</span>' +
        '</div>' +
        '<div class="leg-note">' + esc(zoomNote) + '</div>'
      );
      const plantsBody =
        (noneSel ? '<div class="leg-note">No fuels selected</div>' : '') +
        '<div class="fuel-all-none">' +
          '<button class="mini-btn" id="leg-fuel-all" type="button"' + (allSel ? ' disabled' : '') + '>ALL</button>' +
          '<button class="mini-btn" id="leg-fuel-none" type="button"' + (noneSel ? ' disabled' : '') + '>NONE</button>' +
        '</div>' +
        '<div class="fuel-chip-grid" id="leg-fuel-chips">' + buildFuelChipsHTML("leg") + '</div>' +
        sizeKeyHTML;

      parts.push(
        '<div class="leg-sec">' +
          '<button class="leg-sub-toggle" id="btn-leg-plants-toggle" type="button">' +
            '<span class="micro-label">POWER PLANTS</span>' +
            '<span>' + (state.legPlantsOpen ? '&#9662;' : '&#9656;') + '</span>' +
          '</button>' +
          (state.legPlantsOpen ? plantsBody : '') +
        '</div>'
      );
    }

    // 4. OVERLAYS collapsible section (only active overlays)
    const ovRows = [];
    if (meteredShown()) {
      ovRows.push('<div class="leg-row leg-caps"><span class="leg-line" style="background:var(--metered);height:3px;"></span>METERED EIA</div>');
      ovRows.push('<div class="leg-note">Wider lines mean larger MW</div>');
    }
    if (estimatedShown()) {
      ovRows.push('<div class="leg-row leg-caps"><span class="leg-line-dashed"></span>ESTIMATED</div>');
    }
    if (state.txOn) {
      ovRows.push('<div class="leg-row"><span class="leg-line" style="background:' + (isLight ? "rgba(51,65,85,0.40)" : "rgba(148,163,184,0.45)") + ';height:1px;"></span>230 kV+ Transmission Lines</div>');
    }
    if (state.ngplOn) {
      ovRows.push('<div class="leg-row"><span class="leg-line" style="background:' + (isLight ? "#1E3A8A" : "#38BDF8") + ';height:2px;"></span>NGPL Mainline Segments</div>');
      ovRows.push('<div class="leg-row"><span class="leg-swatch" style="background:rgba(250,204,21,0.16);border:1px dashed var(--ngpl-gold);"></span>NGPL Market Delivery Zone</div>');
      ovRows.push('<div class="leg-row"><span class="pill-dot" style="background:var(--ngpl-gold);"></span>NGPL Compressor &amp; Storage</div>');
    }
    if (state.dcOn) {
      ovRows.push('<div class="leg-row"><span class="leg-diamond" style="background:var(--dc-op);"></span>Operating Data Center</div>');
      ovRows.push('<div class="leg-row"><span class="leg-diamond" style="background:var(--dc-prop);"></span>Proposed / UC Data Center</div>');
    }
    if (ovRows.length) {
      parts.push(
        '<div class="leg-sec">' +
          '<button class="leg-sub-toggle" id="btn-leg-overlays-toggle" type="button">' +
            '<span class="micro-label">OVERLAYS</span>' +
            '<span>' + (state.legOverlaysOpen ? '&#9662;' : '&#9656;') + '</span>' +
          '</button>' +
          (state.legOverlaysOpen ? ovRows.join("") : '') +
        '</div>'
      );
    }

    // 5. NO DATA and NEGATIVE rows
    const specialRows = [];
    if (showNeg) {
      specialRows.push('<div class="leg-row"><span class="leg-swatch leg-swatch-neg"></span>NEGATIVE: below 0 ' + priceUnitLabel() + '</div>');
    }
    if (hasNoData) {
      specialRows.push('<div class="leg-row"><span class="leg-swatch leg-swatch-nodata"></span>NO DATA</div>');
    }
    if (specialRows.length) {
      parts.push('<div class="leg-sec">' + specialRows.join("") + '</div>');
    }

    // iPhone SOURCES button at bottom of expanded legend (Spec Item C)
    parts.push('<button class="mini-btn leg-sources-btn" id="btn-leg-sources" type="button">SOURCES &amp; METHODOLOGY</button>');

    body.innerHTML = parts.join("");

    // Bind dynamic legend buttons
    const retryBtn = document.getElementById("btn-leg-retry");
    if (retryBtn) retryBtn.onclick = () => refreshLiveData();
    body.querySelectorAll("#leg-price-unit .unit-btn").forEach(btn => {
      btn.onclick = () => setPriceUnit(btn.dataset.unit);
    });

    const legAll = document.getElementById("leg-fuel-all");
    const legNone = document.getElementById("leg-fuel-none");
    if (legAll) legAll.onclick = selectAllFuels;
    if (legNone) legNone.onclick = clearAllFuels;
    body.querySelectorAll("#leg-fuel-chips .fuel-chip").forEach(btn => {
      btn.onclick = () => toggleFuel(btn.dataset.fuel);
    });

    const ovTog = document.getElementById("btn-leg-overlays-toggle");
    if (ovTog) ovTog.onclick = () => {
      state.legOverlaysOpen = !state.legOverlaysOpen;
      writeSessionBool(SS_KEY_LEG_OVR, state.legOverlaysOpen);
      updateLegend();
    };
    const plTog = document.getElementById("btn-leg-plants-toggle");
    if (plTog) plTog.onclick = () => {
      state.legPlantsOpen = !state.legPlantsOpen;
      writeSessionBool(SS_KEY_LEG_PLT, state.legPlantsOpen);
      updateLegend();
    };
    const legSrc = document.getElementById("btn-leg-sources");
    if (legSrc) legSrc.onclick = () => {
      state.drawerOpenerEl = legSrc;
      openDrawer({ type: "sources" });
    };
  }

  // =========================================================================
  // 7. CANVAS DRAWING PRIMITIVES (Spec v1.1)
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

  function getNoDataPattern(targetCtx, isLight) {
    if (isLight && cache.noDataPatternLight) return cache.noDataPatternLight;
    if (!isLight && cache.noDataPatternDark) return cache.noDataPatternDark;
    const p = document.createElement("canvas");
    p.width = 8; p.height = 8;
    const pc = p.getContext("2d");
    pc.fillStyle = isLight ? "#FFFFFF" : "#121A24";
    pc.fillRect(0, 0, 8, 8);
    pc.fillStyle = isLight ? "rgba(71, 85, 105, 0.65)" : "rgba(100, 116, 139, 0.55)";
    pc.beginPath();
    pc.arc(4, 4, 0.75, 0, Math.PI * 2); // 1.5 px diameter dot spaced 8 px
    pc.fill();
    const pat = targetCtx.createPattern(p, "repeat");
    if (isLight) cache.noDataPatternLight = pat; else cache.noDataPatternDark = pat;
    return pat;
  }

  function getNegPricePattern(targetCtx, isLight) {
    if (isLight && cache.negPatternLight) return cache.negPatternLight;
    if (!isLight && cache.negPatternDark) return cache.negPatternDark;
    const p = document.createElement("canvas");
    p.width = 6; p.height = 6;
    const pc = p.getContext("2d");
    pc.fillStyle = isLight ? "#FFFFFF" : "#121A24";
    pc.fillRect(0, 0, 6, 6);
    // v1.4.1 spec: neutral grey negative-price stripes at 75% (dark #C8CCD0, light #4B5563)
    pc.strokeStyle = isLight ? "rgba(75, 85, 99, 0.75)" : "rgba(200, 204, 208, 0.75)";
    pc.lineWidth = 1;
    pc.beginPath();
    pc.moveTo(0, 6); pc.lineTo(6, 0);
    pc.moveTo(-3, 3); pc.lineTo(3, -3);
    pc.moveTo(3, 9); pc.lineTo(9, 3);
    pc.stroke();
    const pat = targetCtx.createPattern(p, "repeat");
    if (isLight) cache.negPatternLight = pat; else cache.negPatternDark = pat;
    return pat;
  }

  // Spec v1.2 Section 3: HIGH strain fill + 1.5 px dots every 8 px at 35%
  function getHighStrainPattern(targetCtx, isLight) {
    if (isLight && cache.highStrainPatternLight) return cache.highStrainPatternLight;
    if (!isLight && cache.highStrainPatternDark) return cache.highStrainPatternDark;
    const p = document.createElement("canvas");
    p.width = 8; p.height = 8;
    const pc = p.getContext("2d");
    pc.fillStyle = isLight ? "#E19238" : "#6F472E";
    pc.fillRect(0, 0, 8, 8);
    pc.fillStyle = isLight ? "rgba(120, 53, 15, 0.35)" : "rgba(243, 178, 103, 0.35)";
    pc.beginPath();
    pc.arc(4, 4, 0.75, 0, Math.PI * 2);
    pc.fill();
    const pat = targetCtx.createPattern(p, "repeat");
    if (isLight) cache.highStrainPatternLight = pat; else cache.highStrainPatternDark = pat;
    return pat;
  }

  // Spec Item 5: Plant thresholds by magnification relative to 1x North America fit
  function plantMinMW() {
    const mag = magnification();
    if (mag >= 4.0) return 0;
    if (mag >= 3.0) return 25;
    if (mag >= 2.0) return 100;
    return 400;
  }

  // Spec Item 5: Exact 5 fixed screen-pixel marker diameters
  function plantDiameter(mw) {
    if (mw >= 1000) return 15;
    if (mw >= 400)  return 11;
    if (mw >= 100)  return 8;
    if (mw >= 25)   return 6;
    return 4;
  }

  function drawFuelMarker(targetCtx, sx, sy, diam, shape, fill, edgeCol) {
    const r = diam * 0.5;
    targetCtx.beginPath();
    if (shape === "square") {
      targetCtx.rect(sx - r, sy - r, diam, diam);
    } else if (shape === "triangle") {
      const h = diam * 0.866;
      targetCtx.moveTo(sx, sy - h * 0.58);
      targetCtx.lineTo(sx + r, sy + h * 0.42);
      targetCtx.lineTo(sx - r, sy + h * 0.42);
      targetCtx.closePath();
    } else {
      targetCtx.arc(sx, sy, r, 0, Math.PI * 2);
    }
    targetCtx.fillStyle = fill;
    targetCtx.fill();
    targetCtx.lineWidth = 1.0;
    targetCtx.strokeStyle = edgeCol;
    targetCtx.stroke();
  }

  // Spec Item 7: Metered flow width, dot size, spacing, speed by absolute MW
  // Spec v1.2 Section 6: Slimmer metered widths + dots
  function meteredFlowSpec(mwAbs) {
    if (!mwAbs || mwAbs <= 0) return { width: 1.5, dotD: 0, spacing: 0, speed: 0 };
    if (mwAbs < 500)  return { width: 1.5, dotD: 3.5, spacing: 52, speed: 18 };
    if (mwAbs < 2000) return { width: 2.0, dotD: 4.5, spacing: 40, speed: 26 };
    return                   { width: 2.5, dotD: 5.0, spacing: 30, speed: 34 };
  }

  function measureScreenPolyline(pts) {
    const cum = [0];
    let tot = 0;
    for (let i = 1; i < pts.length; i++) {
      tot += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cum.push(tot);
    }
    return { cum, total: tot };
  }

  function sampleAtDist(pts, cum, dist) {
    if (pts.length < 2) return null;
    let idx = 1;
    while (idx < cum.length - 1 && cum[idx] < dist) idx++;
    const segLen = Math.max(1e-6, cum[idx] - cum[idx - 1]);
    const t = Math.max(0, Math.min(1, (dist - cum[idx - 1]) / segLen));
    const x = pts[idx - 1][0] + (pts[idx][0] - pts[idx - 1][0]) * t;
    const y = pts[idx - 1][1] + (pts[idx][1] - pts[idx - 1][1]) * t;
    const ang = Math.atan2(pts[idx][1] - pts[idx - 1][1], pts[idx][0] - pts[idx - 1][0]);
    return { x, y, ang };
  }

  // Spec Item D: Small static direction arrowhead midway along nonzero flow
  function drawDirectionArrow(targetCtx, pts, color) {
    const m = measureScreenPolyline(pts);
    if (m.total < 14) return;
    const mid = sampleAtDist(pts, m.cum, m.total * 0.5);
    if (!mid) return;
    const isPhone = viewW <= 600;
    const len = isPhone ? 5 : 6;
    const halfW = isPhone ? 2.0 : 2.5;
    targetCtx.save();
    targetCtx.translate(mid.x, mid.y);
    targetCtx.rotate(mid.ang);
    targetCtx.beginPath();
    targetCtx.moveTo(len * 0.55, 0);
    targetCtx.lineTo(-len * 0.45, -halfW);
    targetCtx.lineTo(-len * 0.45, halfW);
    targetCtx.closePath();
    targetCtx.fillStyle = color;
    targetCtx.fill();
    targetCtx.restore();
  }

  // Spec Item 7: Time-driven screen-pixel dots along path, fading over first/last 4 px
  function collectFlowDots(pts, spec, outDots) {
    if (!state.animOn || REDUCED_MOTION || !spec.dotD || !spec.spacing) return;
    const m = measureScreenPolyline(pts);
    if (m.total < 6) return;
    const isPhone = viewW <= 600;
    const diam = spec.dotD;
    const spacing = isPhone ? spec.spacing * 1.25 : spec.spacing;
    const offset = (state.animElapsedSec * spec.speed) % spacing;

    if (m.total < spacing) {
      const d = (state.animElapsedSec * spec.speed) % m.total;
      const p = sampleAtDist(pts, m.cum, d);
      if (p) {
        const edgeFade = Math.min(1, d / 4, (m.total - d) / 4);
        outDots.push({ x: p.x, y: p.y, r: diam * 0.5, a: Math.max(0, edgeFade) });
      }
      return;
    }
    for (let d = offset; d <= m.total; d += spacing) {
      const p = sampleAtDist(pts, m.cum, d);
      if (!p) continue;
      const edgeFade = Math.min(1, d / 4, (m.total - d) / 4);
      if (edgeFade > 0.02) outDots.push({ x: p.x, y: p.y, r: diam * 0.5, a: edgeFade });
    }
  }

  function priceFillHex(priceUsd, isLight) {
    if (priceUsd == null || isNaN(priceUsd) || priceUsd < 0) return isLight ? "#FFFFFF" : "#121A24";
    for (const b of PRICE_BANDS) {
      if (priceUsd >= b.min && priceUsd < b.max) return isLight ? b.lightHex : b.darkHex;
    }
    return isLight ? PRICE_BANDS[PRICE_BANDS.length - 1].lightHex : PRICE_BANDS[PRICE_BANDS.length - 1].darkHex;
  }

  function fillForPrice(priceUsd, targetCtx, isLight) {
    if (priceUsd == null || isNaN(priceUsd)) return getNoDataPattern(targetCtx, isLight);
    if (priceUsd < 0) return getNegPricePattern(targetCtx, isLight);
    return priceFillHex(priceUsd, isLight);
  }

  function carbonFillHex(gKwh, isLight) {
    if (gKwh == null || isNaN(gKwh)) return isLight ? "#FFFFFF" : "#121A24";
    for (const b of CARBON_BANDS) {
      if (gKwh >= b.min && gKwh < b.max) return isLight ? b.lightHex : b.darkHex;
    }
    return isLight ? CARBON_BANDS[CARBON_BANDS.length - 1].lightHex : CARBON_BANDS[CARBON_BANDS.length - 1].darkHex;
  }

  function fillForCarbon(gKwh, targetCtx, isLight) {
    if (gKwh == null || isNaN(gKwh)) return getNoDataPattern(targetCtx, isLight);
    return carbonFillHex(gKwh, isLight);
  }

  function netFlowFillHex(rd, isLight) {
    const nf = netFlowBand(rd);
    if (!nf) return isLight ? "#FFFFFF" : "#121A24";
    return isLight ? nf.band.lightHex : nf.band.darkHex;
  }

  function fillForNetFlow(rd, targetCtx, isLight) {
    const nf = netFlowBand(rd);
    if (!nf) return getNoDataPattern(targetCtx, isLight);
    return isLight ? nf.band.lightHex : nf.band.darkHex;
  }

  function regionBaseFillHex(rid, frame, isLight) {
    const baseLand = isLight ? "#FFFFFF" : "#121A24";
    if (state.fillMode === "off") return baseLand;
    const rd = frame && frame.regions ? frame.regions[rid] : null;
    if (state.fillMode === "net_flow") return netFlowFillHex(rd, isLight);
    if (state.fillMode === "carbon") {
      const c = getRegionCarbon(rid, frame);
      return carbonFillHex(c ? c.value : null, isLight);
    }
    if (state.fillMode === "price") {
      const m = getRegionPrice(rid);
      return priceFillHex(m ? m.price_usd_mwh : null, isLight);
    }
    if (state.fillMode === "strain") {
      const ds = getRegionDemandAndStrain(rid, frame);
      if (ds && ds.strain === "high") return isLight ? "#E19238" : "#6F472E";
      if (ds && ds.strain === "elevated") return isLight ? "#F8D5AB" : "#3F3E3E";
      return baseLand;
    }
    return baseLand;
  }


  // =========================================================================
  // v1.4.1 REGION LABEL FRESHNESS + LABEL GROUP PLACEMENT (spec sections 2 and 5, items 9-10)
  // =========================================================================
  const FRESH_STYLE = {
    live:   { dark: "#6EE7B7", light: "#065F46", marker: "live" },
    eia:    { dark: "#D0D7DE", light: "#334155", marker: "eia" },
    other:  { dark: "#D0D7DE", light: "#334155", marker: "other" },
    stale:  { dark: "#F3B267", light: "#854D0E", marker: "stale" },
    replay: { dark: "#F1F5F9", light: "#1E293B", marker: "replay" },
    none:   { dark: "#D0D7DE", light: "#334155", marker: "none" },
  };

  function freshnessFromInfo(info) {
    if (!info) return { kind: "none", source: "", age: "", time: "" };
    const base = { source: info.sourceLabel || info.source || "", age: info.ageText || "", time: info.tsCtFull || info.tsCt || "" };
    if (info.isStale) return { kind: "stale", ...base };
    if (info.isOperator) {
      const iv = String(info.intervalLabel || "5-min");
      return { kind: iv.indexOf("5") === 0 ? "live" : "other", ...base };
    }
    return { kind: "eia", ...base };
  }

  // Source of the value actually displayed for this region in the active fill mode.
  function getRegionLabelFreshness(rid, frame) {
    const rd = frame && frame.regions ? frame.regions[rid] : null;
    if (state.isReplay) {
      let has = !!rd;
      if (state.fillMode === "carbon") has = !!(rd && rd.carbon_g_kwh != null);
      if (state.fillMode === "price") has = false; // no historical price archive
      const ts = frame ? (fmtCTFromISO(frame.ts_utc) || frame.ts_ct || "") : "";
      return has ? { kind: "replay", source: "EIA-930 replay", age: "", time: ts } : { kind: "none", source: "", age: "", time: "" };
    }
    const mode = state.fillMode;
    if (mode === "price") {
      const m = getRegionPrice(rid);
      if (!m) return { kind: "none", source: "", age: "", time: "" };
      const age = ageMinutes(m.price_ts_utc);
      const stale = state.liveFetchFailed || age > STALE_THRESH_LIVE_MIN;
      return {
        kind: stale ? "stale" : "live",
        source: m.source || "Operator price",
        age: m.price_ts_utc ? fmtAgeShort(m.price_ts_utc) : "",
        time: m.price_ts_ct || "",
      };
    }
    if (mode === "carbon" || mode === "strain") {
      const info = mode === "carbon" ? getRegionCarbon(rid, frame) : getRegionDemandAndStrain(rid, frame);
      const fz = freshnessFromInfo(info);
      // EIA refresh failed: retained EIA data is stale
      if (fz.kind === "eia" && state.eiaFetchFailed) fz.kind = "stale";
      return fz;
    }
    if (mode === "off") {
      const ds = getRegionDemandAndStrain(rid, frame);
      if (ds && ds.demand_mw != null) return freshnessFromInfo(ds);
      return freshnessFromInfo(getRegionCarbon(rid, frame));
    }
    // net_flow: EIA-930
    if (!rd) return { kind: "none", source: "", age: "", time: "" };
    const ef = getEiaFreshness("other");
    const ts = frame ? (fmtCTFromISO(frame.ts_utc) || frame.ts_ct || "") : "";
    return {
      kind: ef.stale ? "stale" : "eia",
      source: ef.isFallback ? "EIA: bulk fallback, ~24 h behind" : "EIA-930",
      age: frame ? fmtAgeShort(frame.ts_utc) : "",
      time: ts,
    };
  }

  function freshnessWord(kind) {
    return { live: "LIVE 5-MIN", eia: "EIA-930", other: "OTHER FEED", stale: "STALE", replay: "REPLAY", none: "NO DATA" }[kind] || "";
  }

  function drawFreshMarker(c, kind, x, y, color, halo) {
    const m = FRESH_STYLE[kind] ? FRESH_STYLE[kind].marker : "none";
    if (m === "none") return;
    c.save();
    c.lineJoin = "round";
    if (m === "live") {
      c.beginPath(); c.arc(x, y, 3, 0, Math.PI * 2);
      c.lineWidth = 3; c.strokeStyle = halo; c.stroke();
      c.fillStyle = color; c.fill();
    } else if (m === "eia" || m === "other") {
      c.beginPath();
      if (m === "eia") c.arc(x, y, 3, 0, Math.PI * 2);
      else c.rect(x - 3, y - 3, 6, 6);
      c.lineWidth = 1.5 + 3; c.strokeStyle = halo; c.stroke();
      c.lineWidth = 1.5; c.strokeStyle = color; c.stroke();
    } else if (m === "stale") {
      c.beginPath();
      c.moveTo(x, y - 4); c.lineTo(x + 3.6, y + 3); c.lineTo(x - 3.6, y + 3); c.closePath();
      c.lineWidth = 3; c.strokeStyle = halo; c.stroke();
      c.fillStyle = color; c.fill();
    } else if (m === "replay") {
      for (const dx of [-2.25, 2.25]) {
        c.fillStyle = halo; c.fillRect(x + dx - 1 - 1.5, y - 3 - 1.5, 2 + 3, 6 + 3);
      }
      for (const dx of [-2.25, 2.25]) {
        c.fillStyle = color; c.fillRect(x + dx - 1, y - 3, 2, 6);
      }
    }
    c.restore();
  }

  function rectsOverlap(a, b, pad) {
    const p = pad || 0;
    return a.x < b.x + b.w + p && a.x + a.w + p > b.x && a.y < b.y + b.h + p && a.y + a.h + p > b.y;
  }

  function labelObstacles() {
    const obs = [];
    const ids = ["hud-top", "map-controls", "legend", "btn-legend-reopen", "scrubber", "inset-card-ak", "inset-card-hi", "inset-restore-ak", "inset-restore-hi", "map-credits"];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || el.hidden) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      obs.push({ x: r.left, y: r.top, w: r.width, h: r.height, id });
    }
    return obs;
  }

  function segHitsRect(x1, y1, x2, y2, rc) {
    // Liang-Barsky clip
    let t0 = 0, t1 = 1;
    const dx = x2 - x1, dy = y2 - y1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - rc.x, rc.x + rc.w - x1, y1 - rc.y, rc.y + rc.h - y1];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) { if (q[i] < 0) return false; }
      else {
        const t = q[i] / p[i];
        if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
      }
    }
    return true;
  }

  function flowSegments() {
    const segs = [];
    if (!meteredShown()) return segs;
    for (const vc of cache.visibleCorridors || []) {
      for (const pts of vc.hitPaths || []) {
        for (let i = 0; i < pts.length - 1; i++) segs.push([pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]]);
      }
    }
    for (const vt of cache.visibleTies || []) {
      const pts = vt.pts || [];
      for (let i = 0; i < pts.length - 1; i++) segs.push([pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]]);
    }
    return segs;
  }

  function pointInRegionStates(rid, sx, sy) {
    const w = screenToWorld(sx, sy);
    for (const st of cache.usStates) {
      if (st.regionId !== rid) continue;
      for (const ring of st.rings) if (pointInRing(w[0], w[1], ring)) return true;
    }
    return false;
  }

  // LAYER 9 (drawn last, above NGPL): region label groups
  function drawRegionLabels(isLight, frame) {
    cache.labelBoxes = [];
    if (!(data.eia && data.eia.regions_meta)) return;
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    const primaryTxt = isLight ? "#0F172A" : "#F1F5F9";
    const halo = isLight ? "#FFFFFF" : "#08090A";
    const obstacles = labelObstacles();
    const flows = flowSegments();
    const placed = [];
    const isPhone = viewW <= 600;
    const NAME_FONT = "700 12px 'D-DIN', -apple-system, BlinkMacSystemFont, sans-serif";
    const VAL_FONT = "500 11px 'Roboto Mono', ui-monospace, monospace";
    const BADGE_FONT = "700 10px 'Roboto Mono', ui-monospace, monospace";

    // Foreign BA codes and Canadian price labels are drawn after the region labels,
    // so reserve their boxes as obstacles and keep them off the region label groups.
    if (meteredShown()) {
      ctx.font = "700 11px 'Roboto Mono', ui-monospace, monospace";
      for (const [code, lonlat] of Object.entries(FOREIGN_BA_ANCHORS)) {
        if (state.fillMode === "price" && (code === "IESO" || code === "AESO")) continue;
        const fp = worldToScreen(...NA_PROJ.project(lonlat[0], lonlat[1]));
        const fw = ctx.measureText(code).width;
        obstacles.push({ x: fp[0] - fw / 2, y: fp[1] - 9 - 7, w: fw, h: 14, id: "ba-" + code });
      }
    }
    if (state.fillMode === "price") {
      for (const cfg of Object.values(CANADIAN_PRICE_PROVS)) {
        const fp = worldToScreen(...NA_PROJ.project(cfg.centroid[0], cfg.centroid[1]));
        ctx.font = NAME_FONT;
        const fw1 = ctx.measureText(cfg.id).width;
        ctx.font = VAL_FONT;
        const m = getRegionPrice(cfg.id);
        const fw2 = ctx.measureText(m ? fmtPrice(m.price_usd_mwh) : "NO DATA").width;
        const fw = Math.max(fw1, fw2);
        obstacles.push({ x: fp[0] - fw / 2, y: fp[1] - 6 - 7, w: fw, h: 28, id: "prov-" + cfg.id });
      }
    }

    const candidates = [[0, 0]];
    for (const d of [8, 16, 24, 32]) candidates.push([0, -d], [0, d], [d, 0], [-d, 0]);

    const evaluate = (L, lay, others) => {
      let best = null;
      for (const [dx, dy] of candidates) {
        const x = L.pt[0] + dx - lay.w / 2;
        const y = L.pt[1] + dy - lay.h / 2;
        const rc = { x, y, w: lay.w, h: lay.h };
        if (rc.x < 2 || rc.y < 2 || rc.x + rc.w > viewW - 2 || rc.y + rc.h > viewH - 2) continue;
        let hard = 0;
        for (const o of obstacles) if (rectsOverlap(rc, o, 2)) hard++;
        for (const o of others) if (o && rectsOverlap(rc, o, 2)) hard++;
        let flowHit = 0;
        for (const s of flows) if (segHitsRect(s[0], s[1], s[2], s[3], rc)) { flowHit = 1; break; }
        const inside = pointInRegionStates(L.rid, L.pt[0] + dx, L.pt[1] + dy) ? 0 : 1;
        const dist = Math.hypot(dx, dy);
        const score = hard * 1000 + flowHit * 100 + inside * 10 + dist / 8;
        if (!best || score < best.score) best = { score, hard, flowHit, dx, dy, rc };
        if (hard === 0 && flowHit === 0 && inside === 0 && dist === 0) break;
      }
      return best;
    };

    // Layout variants in preference order: full group with badge right, badge below,
    // and on iPhone name only (badge kept, value stays in the tooltip).
    const variantsFor = (L) => {
      const v = [L.build(true, false)];
      if (L.badge) v.push(L.build(true, true));
      if (isPhone && L.valTxt) { v.push(L.build(false, false)); if (L.badge) v.push(L.build(false, true)); }
      return v;
    };
    const choose = (L, others) => {
      let pick = null;
      for (const lay of variantsFor(L)) {
        const b = evaluate(L, lay, others);
        if (b && (!pick || b.hard < pick.best.hard || (b.hard === pick.best.hard && b.score < pick.best.score))) pick = { lay, best: b };
        if (pick && pick.best.hard === 0 && lay === variantsFor(L)[0]) break;
      }
      if (!pick) {
        const lay = L.build(true, false);
        pick = { lay, best: { dx: 0, dy: 0, rc: { x: L.pt[0] - lay.w / 2, y: L.pt[1] - lay.h / 2, w: lay.w, h: lay.h }, hard: 0, score: 0 } };
      }
      return pick;
    };

    const labels = [];
    for (const [rid, meta] of Object.entries(data.eia.regions_meta)) {
      const rd = frame && frame.regions ? frame.regions[rid] : null;
      const pt = worldToScreen(...NA_PROJ.project(meta.centroid[0], meta.centroid[1]));
      if (pt[0] < -50 || pt[0] > viewW + 50 || pt[1] < -50 || pt[1] > viewH + 50) continue;
      const name = meta.short.toUpperCase();
      let valTxt = null;
      if (state.fillMode === "net_flow") {
        const cls = netFlowClass(rd);
        if (cls === "BALANCED") valTxt = "BALANCED";
        else if (rd && rd.net_interchange_mw != null) {
          valTxt = (rd.net_interchange_mw >= 0 ? "+" : "−") + (Math.abs(rd.net_interchange_mw) / 1000).toFixed(1) + " GW";
        }
      } else if (state.fillMode === "carbon") {
        const c = getRegionCarbon(rid, frame);
        valTxt = c ? (Math.round(c.value) + " g") : "NO DATA";
      } else if (state.fillMode === "price") {
        const m = getRegionPrice(rid);
        valTxt = m ? fmtPrice(m.price_usd_mwh) : "NO DATA";
      } else if (state.fillMode === "strain") {
        const ds = getRegionDemandAndStrain(rid, frame);
        valTxt = ds && ds.demand_mw != null ? ((ds.demand_mw / 1000).toFixed(1) + " GW") : "—";
      }
      const fr = getRegionLabelFreshness(rid, frame);
      let badge = null;
      if (state.fillMode === "strain") {
        const ds = getRegionDemandAndStrain(rid, frame);
        if (ds && (ds.strain === "high" || ds.strain === "elevated")) badge = ds.strain === "high" ? "HIGH" : "ELEVATED";
      }
      const build = (showVal, badgeBelow) => {
        ctx.font = NAME_FONT;
        const nameW = ctx.measureText(name).width;
        const hasMarker = fr.kind !== "none";
        const markerW = hasMarker ? 10 : 0; // 6 px marker + 4 px gap
        ctx.font = VAL_FONT;
        const valW = showVal && valTxt ? ctx.measureText(valTxt).width : 0;
        ctx.font = BADGE_FONT;
        const bW = badge ? ctx.measureText(badge).width + 10 : 0;
        const bH = 16;
        const line1W = markerW + nameW + (badge && !badgeBelow ? 4 + bW : 0);
        const w = Math.max(line1W, valW, badge && badgeBelow ? bW : 0);
        let h = 14;
        if (showVal && valTxt) h += 14;
        if (badge && badgeBelow) h += 18;
        return { w, h, nameW, markerW, bW, bH, line1W, showVal: !!(showVal && valTxt), badgeBelow };
      };
      labels.push({ rid, pt, name, valTxt, fr, badge, build });
    }

    // Placement search. Options use the spec offsets (normal, then 8/16/24/32 px
    // above, below, right, left) and the layout variants in preference order.
    // A collision-free assignment for every label is searched together, so an
    // earlier label can move aside for a later one. Only if the spec offsets
    // cannot separate every label are diagonal offsets of the same distances
    // tried, and after that larger distances, as a last resort.
    const optionList = (L, extra) => {
      const out = [];
      const variants = variantsFor(L);
      const cands = [[0, 0]];
      const dists = [8, 16, 24, 32];
      if (extra >= 2) dists.push(40, 48, 56, 64);
      for (const d of dists) cands.push([0, -d], [0, d], [d, 0], [-d, 0]);
      if (extra >= 1) for (const d of [8, 16, 24, 32]) cands.push([d, -d], [d, d], [-d, -d], [-d, d]);
      variants.forEach((lay, vi) => {
        for (const [dx, dy] of cands) {
          const rc = { x: L.pt[0] + dx - lay.w / 2, y: L.pt[1] + dy - lay.h / 2, w: lay.w, h: lay.h };
          if (rc.x < 2 || rc.y < 2 || rc.x + rc.w > viewW - 2 || rc.y + rc.h > viewH - 2) continue;
          let hard = 0;
          for (const o of obstacles) if (rectsOverlap(rc, o, 2)) hard++;
          if (hard) continue;
          let flowHit = 0;
          for (const s of flows) if (segHitsRect(s[0], s[1], s[2], s[3], rc)) { flowHit = 1; break; }
          const inside = pointInRegionStates(L.rid, L.pt[0] + dx, L.pt[1] + dy) ? 0 : 1;
          const dist = Math.hypot(dx, dy);
          const diag = dx !== 0 && dy !== 0 ? 1 : 0;
          const pref = vi * 1000 + diag * 300 + flowHit * 100 + inside * 10 + dist / 8 + (dist > 32 ? 200 : 0);
          out.push({ lay, best: { score: pref, hard: 0, flowHit, dx, dy, rc }, pref });
        }
      });
      out.sort((p, q) => p.pref - q.pref);
      return out;
    };
    const searchAll = (extra) => {
      const opts = labels.map(L => optionList(L, extra));
      if (opts.some(o => o.length === 0)) return null;
      const n = labels.length;
      const order = labels.map((_, i) => i).sort((i, j) => opts[i].length - opts[j].length);
      const sol = new Array(n).fill(null);
      let nodes = 0;
      const bt = (k) => {
        if (++nodes > 250000) return false;
        if (k === n) return true;
        const i = order[k];
        for (const t of opts[i]) {
          let ok = true;
          for (let j = 0; j < n; j++) if (sol[j] && rectsOverlap(t.best.rc, sol[j].best.rc, 2)) { ok = false; break; }
          if (!ok) continue;
          sol[i] = t;
          if (bt(k + 1)) return true;
          sol[i] = null;
        }
        return false;
      };
      return bt(0) ? sol : null;
    };
    let solution = labels.length ? (searchAll(0) || searchAll(1) || searchAll(2)) : [];
    if (solution) {
      labels.forEach((L, i) => { L.lay = solution[i].lay; L.best = solution[i].best; placed.push(L.best.rc); });
    } else {
      // No collision-free assignment found: fall back to greedy placement plus repair.
      for (let i = 0; i < labels.length; i++) {
        const pick = choose(labels[i], placed);
        labels[i].lay = pick.lay; labels[i].best = pick.best;
        placed.push(pick.best.rc);
      }
      for (let round = 0; round < 3; round++) {
        let changed = false;
        for (let i = 0; i < labels.length; i++) {
          const L = labels[i];
          const others = placed.filter((_, j) => j !== i);
          let cur = 0;
          for (const o of obstacles) if (rectsOverlap(L.best.rc, o, 2)) cur++;
          for (const o of others) if (rectsOverlap(L.best.rc, o, 2)) cur++;
          if (cur === 0) continue;
          const pick = choose(L, others);
          if (pick.best.hard < cur) { L.lay = pick.lay; L.best = pick.best; placed[i] = pick.best.rc; changed = true; }
        }
        if (!changed) break;
      }
    }

    for (const L of labels) {
      const { rid, name, valTxt, fr, badge, lay, best } = L;
      placed.push(best.rc);
      const style = FRESH_STYLE[fr.kind] || FRESH_STYLE.none;
      const nameCol = isLight ? style.light : style.dark;
      const box = best.rc;
      cache.labelBoxes.push({ rid, kind: fr.kind, x: box.x, y: box.y, w: box.w, h: box.h, badge, nameOnly: !lay.showVal && !!valTxt, badgeBox: null });

      // line 1: marker + name (+ badge to the right)
      const top = box.y;
      const l1y = top + 7;
      const l1x = box.x + (box.w - lay.line1W) / 2;
      if (fr.kind !== "none") drawFreshMarker(ctx, fr.kind, l1x + 3, l1y, nameCol, halo);
      ctx.font = NAME_FONT;
      ctx.textAlign = "left";
      ctx.lineWidth = 3.0;
      ctx.strokeStyle = halo;
      const nameX = l1x + lay.markerW;
      ctx.strokeText(name, nameX, l1y);
      ctx.fillStyle = nameCol;
      ctx.fillText(name, nameX, l1y);

      const drawBadge = (bx, by) => {
        ctx.font = BADGE_FONT;
        ctx.beginPath();
        ctx.roundRect(bx, by, lay.bW, lay.bH, 4);
        ctx.fillStyle = halo;
        ctx.fill();
        ctx.lineWidth = 1.0;
        ctx.strokeStyle = isLight ? "rgba(217, 119, 6, 0.55)" : "rgba(243, 178, 103, 0.50)";
        ctx.stroke();
        ctx.fillStyle = isLight ? "#78350F" : "#F3B267";
        ctx.textAlign = "center";
        ctx.fillText(badge, bx + lay.bW / 2, by + lay.bH / 2 + 0.5);
        ctx.textAlign = "left";
        const lb = cache.labelBoxes[cache.labelBoxes.length - 1];
        lb.badgeBox = { x: bx, y: by, w: lay.bW, h: lay.bH };
      };
      if (badge && !lay.badgeBelow) drawBadge(nameX + lay.nameW + 4, l1y - lay.bH / 2);

      let nextY = top + 14;
      if (lay.showVal) {
        ctx.font = VAL_FONT;
        ctx.textAlign = "center";
        ctx.lineWidth = 3.0;
        ctx.strokeStyle = halo;
        ctx.strokeText(valTxt, box.x + box.w / 2, nextY + 7);
        ctx.fillStyle = primaryTxt;
        ctx.fillText(valTxt, box.x + box.w / 2, nextY + 7);
        ctx.textAlign = "left";
        nextY += 14;
      }
      if (badge && lay.badgeBelow) drawBadge(box.x + (box.w - lay.bW) / 2, nextY + 1);
    }
    ctx.textAlign = "center";

    // Ontario (IESO) & Alberta (AESO): foreign market labels keep their existing muted treatment
    if (state.fillMode === "price") {
      for (const [provName, cfg] of Object.entries(CANADIAN_PRICE_PROVS)) {
        const pt = worldToScreen(...NA_PROJ.project(cfg.centroid[0], cfg.centroid[1]));
        const m = getRegionPrice(cfg.id);
        const valTxt = m ? fmtPrice(m.price_usd_mwh) : "NO DATA";
        ctx.font = NAME_FONT;
        ctx.lineWidth = 3.0;
        ctx.strokeStyle = halo;
        ctx.fillStyle = isLight ? "#475569" : "#8B929A";
        ctx.strokeText(cfg.id, pt[0], pt[1] - 6);
        ctx.fillText(cfg.id, pt[0], pt[1] - 6);
        ctx.font = VAL_FONT;
        ctx.strokeText(valTxt, pt[0], pt[1] + 8);
        ctx.fillText(valTxt, pt[0], pt[1] + 8);
      }
    }

    // Foreign BA code labels when Metered EIA is on
    if (meteredShown()) {
      ctx.font = "700 11px 'Roboto Mono', ui-monospace, monospace";
      ctx.lineWidth = 3.0;
      ctx.strokeStyle = isLight ? "rgba(255, 255, 255, 0.95)" : "rgba(8, 9, 10, 0.95)";
      ctx.fillStyle = isLight ? "#475569" : "#8B929A";
      for (const [code, lonlat] of Object.entries(FOREIGN_BA_ANCHORS)) {
        if (state.fillMode === "price" && (code === "IESO" || code === "AESO")) continue;
        const pt = worldToScreen(...NA_PROJ.project(lonlat[0], lonlat[1]));
        if (pt[0] < -30 || pt[0] > viewW + 30 || pt[1] < -20 || pt[1] > viewH + 20) continue;
        ctx.strokeText(code, pt[0], pt[1] - 9);
        ctx.fillText(code, pt[0], pt[1] - 9);
      }
    }
  }

  // =========================================================================
  // 8. MAIN MAP RENDER (Strict Spec v1.1 Bottom-to-Top Layer Order)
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

    const waterCol = isLight ? "#B6CCE0" : "#08090A";
    const landCol = isLight ? "#FFFFFF" : "#121A24";
    const stateBorderCol = isLight ? "#526174" : "#5F6B78";
    const countryBorderCol = isLight ? "#1E293B" : "#8B96A3";
    const countryBorderW = 1.75;
    const borderSepCol = isLight ? "rgba(255, 255, 255, 0.85)" : "rgba(8, 9, 10, 0.65)";
    const meteredCol = isLight ? "#024E79" : "#00D4FF";
    const meteredHoverCol = isLight ? "#035F91" : "#33DEFF";
    const meteredGlowCol = isLight ? "rgba(2, 78, 121, 0.40)" : "rgba(0, 212, 255, 0.40)";
    const flowSepCol = isLight ? "rgba(255, 255, 255, 0.95)" : "rgba(8, 9, 10, 0.85)";
    const estCol = isLight ? "#374151" : "#5A6570";
    const estHoverCol = isLight ? "#1F2937" : "#7A8490";
    const haloCol = isLight ? "rgba(255, 255, 255, 0.95)" : "rgba(8, 9, 10, 0.95)";

    // LAYER 1: BASEMAP WATER + CONTINENT SILHOUETTE GLOW (#00D4FF 20% / 32px blur) + LAND
    ctx.fillStyle = waterCol;
    ctx.fillRect(0, 0, viewW, viewH);

    // Draw continent glow once behind all land polygons
    ctx.save();
    ctx.shadowColor = isLight ? "rgba(3, 105, 161, 0.10)" : "rgba(0, 212, 255, 0.20)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = landCol;
    for (const prov of cache.canadaProvinces) { drawPolyRings(ctx, prov.rings, sc, cx, cy, hw, hh); ctx.fill(); }
    for (const mst of cache.mexicoStates)     { drawPolyRings(ctx, mst.rings, sc, cx, cy, hw, hh); ctx.fill(); }
    for (const st of cache.usStates)          { drawPolyRings(ctx, st.rings, sc, cx, cy, hw, hh); ctx.fill(); }
    ctx.restore();

    // Clean flat land pass without shadow overlap seams
    ctx.fillStyle = landCol;
    for (const prov of cache.canadaProvinces) { drawPolyRings(ctx, prov.rings, sc, cx, cy, hw, hh); ctx.fill(); }
    for (const mst of cache.mexicoStates)     { drawPolyRings(ctx, mst.rings, sc, cx, cy, hw, hh); ctx.fill(); }
    for (const st of cache.usStates)          { drawPolyRings(ctx, st.rings, sc, cx, cy, hw, hh); ctx.fill(); }

    // LAYER 2: ONE ACTIVE REGION FILL (ZERO OUTLINE STROKES!)
    if (state.fillMode !== "off") {
      for (const st of cache.usStates) {
        if (!st.regionId) continue;
        let fill = null;
        if (state.fillMode === "net_flow") {
          const rd = frame && frame.regions ? frame.regions[st.regionId] : null;
          fill = fillForNetFlow(rd, ctx, isLight);
        } else if (state.fillMode === "carbon") {
          const c = getRegionCarbon(st.regionId, frame);
          fill = fillForCarbon(c ? c.value : null, ctx, isLight);
        } else if (state.fillMode === "price") {
          const m = getRegionPrice(st.regionId);
          fill = fillForPrice(m ? m.price_usd_mwh : null, ctx, isLight);
        } else if (state.fillMode === "strain") {
          const ds = getRegionDemandAndStrain(st.regionId, frame);
          if (ds && ds.strain === "high") {
            fill = getHighStrainPattern(ctx, isLight);
          } else if (ds && ds.strain === "elevated") {
            fill = isLight ? "#F8D5AB" : "#3F3E3E";
          }
        }
        if (fill) {
          drawPolyRings(ctx, st.rings, sc, cx, cy, hw, hh);
          ctx.fillStyle = fill;
          ctx.fill();
        }
      }
      // In PRICE mode only: fill Ontario (IESO) and Alberta (AESO) in Canada
      if (state.fillMode === "price") {
        for (const prov of cache.canadaProvinces) {
          if (!prov.marketId) continue;
          const m = getRegionPrice(prov.marketId);
          const fill = fillForPrice(m ? m.price_usd_mwh : null, ctx, isLight);
          drawPolyRings(ctx, prov.rings, sc, cx, cy, hw, hh);
          ctx.fillStyle = fill;
          ctx.fill();
        }
      }
    }

    // LAYER 2B (v1.4.1 items 6 & 11): LAKES AS WATER, drawn after region fills and before borders and flows.
    // Great Lakes at every zoom; other inland lakes from 2x magnification, or earlier if at least 8 px on screen.
    {
      const magNow = magnification();
      const lakeList = [];
      for (const lk of cache.greatLakes || []) lakeList.push(lk);
      for (const lk of cache.otherLakes || []) {
        if (magNow >= 2) { lakeList.push(lk); continue; }
        const bb = lk.bbox;
        if (!bb) continue;
        const p0 = worldToScreen(...NA_PROJ.project(bb[0], bb[3]));
        const p1 = worldToScreen(...NA_PROJ.project(bb[2], bb[1]));
        if (Math.abs(p1[0] - p0[0]) >= 8 || Math.abs(p1[1] - p0[1]) >= 8) lakeList.push(lk);
      }
      cache.visibleLakes = lakeList;
      if (lakeList.length) {
        ctx.fillStyle = waterCol;
        for (const lk of lakeList) {
          drawPolyRings(ctx, lk.rings, sc, cx, cy, hw, hh);
          ctx.fill("evenodd");
        }
        ctx.beginPath();
        for (const lk of lakeList) drawPolyRings(ctx, lk.rings, sc, cx, cy, hw, hh);
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.strokeStyle = borderSepCol;
        ctx.lineWidth = 2.25;
        ctx.stroke();
        ctx.strokeStyle = stateBorderCol;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    }

    // LAYER 3: DEDUPLICATED STATE, PROVINCE, MEXICAN STATE BORDERS & COASTLINES (1.25 px + 0.5 px/side underlay)
    ctx.beginPath();
    for (const arr of cache.subnationalBorders) drawLineArray(ctx, arr, sc, cx, cy, hw, hh);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = borderSepCol;
    ctx.lineWidth = 2.25;
    ctx.stroke();
    ctx.strokeStyle = stateBorderCol;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // LAYER 4: DEDUPLICATED COUNTRY BORDERS (1.75 px + 0.5 px/side underlay, ABOVE state borders)
    ctx.beginPath();
    for (const arr of cache.countryBorders) drawLineArray(ctx, arr, sc, cx, cy, hw, hh);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = borderSepCol;
    ctx.lineWidth = countryBorderW + 1.0;
    ctx.stroke();
    ctx.strokeStyle = countryBorderCol;
    ctx.lineWidth = countryBorderW;
    ctx.stroke();

    // LAYER 5: 230 kV+ TRANSMISSION LINES (0.75 px, 22% opacity)
    if (state.txOn) {
      ctx.beginPath();
      for (const item of cache.txLines) {
        for (const arr of item.lines) drawLineArray(ctx, arr, sc, cx, cy, hw, hh);
      }
      ctx.strokeStyle = isLight ? "rgba(51, 65, 85, 0.40)" : "rgba(148, 163, 184, 0.22)";
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }

    // LAYER 6: ESTIMATED FLOWS (dashed #5A6570, 1.5 px, 6/4, with separation & static arrow)
    if (estimatedShown() && data.estimatedFlows && data.estimatedFlows.length) {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.lineCap = "butt";
      for (const ef of data.estimatedFlows) {
        const isSel = state.selectedFlow && state.selectedFlow.kind === "estimated" && state.selectedFlow.id === ef.id;
        const isHov = state.hoveredFlow && state.hoveredFlow.kind === "estimated" && state.hoveredFlow.id === ef.id;
        const pts = [];
        ctx.beginPath();
        for (let i = 0; i < ef.path.length; i += 2) {
          const sx = (ef.path[i] - cx) * sc + hw;
          const sy = (ef.path[i + 1] - cy) * sc + hh;
          pts.push([sx, sy]);
          if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        }
        ctx.strokeStyle = flowSepCol;
        ctx.lineWidth = 2.0;
        ctx.stroke();
        ctx.strokeStyle = (isSel || isHov) ? estHoverCol : estCol;
        ctx.lineWidth = 1.0;
        ctx.stroke();
        ctx.setLineDash([]);
        if (ef.mw && ef.mw > 0) drawDirectionArrow(ctx, pts, (isSel || isHov) ? estHoverCol : estCol);
        ctx.setLineDash([6, 4]);
      }
      ctx.restore();
    }

    // LAYER 7: METERED EIA FLOWS (solid #00D4FF, 2.5/3/3.5 px by MW + 0.75 px separation + static arrow + time-driven dots)
    cache.visibleCorridors = [];
    cache.visibleTies = [];
    if (meteredShown() && frame) {
      const drawDots = [];

      // 7A. Domestic Metered Corridors
      for (const cor of (frame.corridors || [])) {
        if (cor.mw == null) continue;
        const key = pairKey(cor.from, cor.to);
        const corId = cor.from + "->" + cor.to;
        const isSel = state.selectedFlow && state.selectedFlow.kind === "corridor" && state.selectedFlow.id === corId;
        const isHov = state.hoveredFlow && state.hoveredFlow.kind === "corridor" && state.hoveredFlow.id === corId;
        const wires = cache.corridorWires[key] || [];
        const mag = Math.abs(cor.mw || 0);
        const fSpec = meteredFlowSpec(mag);
        const lineCol = (isSel || isHov) ? meteredHoverCol : meteredCol;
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
              if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
            }
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            // Separation line (0.75 px beyond each side)
            ctx.strokeStyle = flowSepCol;
            ctx.lineWidth = fSpec.width + 1.0;
            ctx.stroke();
            if (isSel) {
              ctx.strokeStyle = meteredGlowCol;
              ctx.lineWidth = fSpec.width + 2.0;
              ctx.stroke();
            }
            ctx.strokeStyle = lineCol;
            ctx.lineWidth = fSpec.width;
            ctx.stroke();
            if (mag > 0) drawDirectionArrow(ctx, screenPts, lineCol);
            collectFlowDots(screenPts, fSpec, drawDots);
            hitPaths.push(screenPts);
          }
        } else {
          const mA = data.eia.regions_meta[cor.from];
          const mB = data.eia.regions_meta[cor.to];
          if (!mA || !mB) continue;
          const p1 = worldToScreen(...NA_PROJ.project(mA.centroid[0], mA.centroid[1]));
          const p2 = worldToScreen(...NA_PROJ.project(mB.centroid[0], mB.centroid[1]));
          const mx = (p1[0] + p2[0]) * 0.5, my = (p1[1] + p2[1]) * 0.5;
          const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
          const cp = [mx - dy * 0.16, my + dx * 0.16];
          const qPts = sampleQuadScreen(p1, cp, p2, 18);
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.quadraticCurveTo(cp[0], cp[1], p2[0], p2[1]);
          ctx.lineCap = "round";
          ctx.strokeStyle = flowSepCol;
          ctx.lineWidth = fSpec.width + 1.0;
          ctx.stroke();
          if (isSel) {
            ctx.strokeStyle = meteredGlowCol;
            ctx.lineWidth = fSpec.width + 2.0;
            ctx.stroke();
          }
          ctx.strokeStyle = lineCol;
          ctx.lineWidth = fSpec.width;
          ctx.stroke();
          if (mag > 0) drawDirectionArrow(ctx, qPts, lineCol);
          collectFlowDots(qPts, fSpec, drawDots);
          hitPaths.push(qPts);
        }
        cache.visibleCorridors.push({ id: corId, cor, hitPaths });
      }

      // 7B. 11 Cross-Border Metered EIA Ties
      for (const tie of (frame.cross_border_ties || [])) {
        const geo = CROSS_BORDER_GEO[tie.id];
        if (!geo) continue;
        const pUs = worldToScreen(...NA_PROJ.project(geo.us[0], geo.us[1]));
        const pCross = worldToScreen(...NA_PROJ.project(geo.cross[0], geo.cross[1]));
        const pFor = worldToScreen(...NA_PROJ.project(geo.foreign[0], geo.foreign[1]));
        const isSel = state.selectedFlow && state.selectedFlow.kind === "tie" && state.selectedFlow.id === tie.id;
        const isHov = state.hoveredFlow && state.hoveredFlow.kind === "tie" && state.hoveredFlow.id === tie.id;

        if (tie.mw == null) {
          cache.visibleTies.push({ id: tie.id, tie, pts: [pCross], pCross, blank: true });
          continue;
        }
        const fromUs = tie.mw >= 0;
        const pStart = fromUs ? pUs : pFor;
        const pEnd = fromUs ? pFor : pUs;
        const cp = [2 * pCross[0] - 0.5 * (pStart[0] + pEnd[0]), 2 * pCross[1] - 0.5 * (pStart[1] + pEnd[1])];
        const pts = sampleQuadScreen(pStart, cp, pEnd, 18);
        const mag = Math.abs(tie.mw);
        const fSpec = meteredFlowSpec(mag);
        const lineCol = (isSel || isHov) ? meteredHoverCol : meteredCol;

        ctx.beginPath();
        ctx.moveTo(pStart[0], pStart[1]);
        ctx.quadraticCurveTo(cp[0], cp[1], pEnd[0], pEnd[1]);
        ctx.lineCap = "round";
        ctx.strokeStyle = flowSepCol;
        ctx.lineWidth = fSpec.width + 1.0;
        ctx.stroke();
        if (isSel) {
          ctx.strokeStyle = meteredGlowCol;
          ctx.lineWidth = fSpec.width + 2.0;
          ctx.stroke();
        }
        ctx.strokeStyle = lineCol;
        ctx.lineWidth = fSpec.width;
        ctx.stroke();
        if (mag > 0) drawDirectionArrow(ctx, pts, lineCol);
        collectFlowDots(pts, fSpec, drawDots);

        // 5 px border crossing marker
        ctx.beginPath();
        ctx.arc(pCross[0], pCross[1], 2.6, 0, Math.PI * 2);
        ctx.fillStyle = isLight ? "#FFFFFF" : "#08090A";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = lineCol;
        ctx.stroke();

        cache.visibleTies.push({ id: tie.id, tie, pts, pCross, blank: false });
      }

      // Draw crisp flow dots (dark #D8FAFF + 1px #00D4FF; light #FFFFFF + 1px #0369A1)
      if (drawDots.length) {
        const dotFill = isLight ? "#FFFFFF" : "#D8FAFF";
        const dotEdge = isLight ? "#024E79" : "#00D4FF";
        ctx.lineWidth = 1.0;
        for (const d of drawDots) {
          ctx.globalAlpha = d.a;
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
          ctx.fillStyle = dotFill;
          ctx.fill();
          ctx.strokeStyle = dotEdge;
          ctx.stroke();
        }
        ctx.globalAlpha = 1.0;
      }
    }

    // LAYER 8A: POWER PLANTS (8 fuels, 3 shapes, 5 fixed px sizes, 100% opacity, smallest drawn first)
    cache.visiblePlants = [];
    if (state.plantsOn && state.selectedFuels.size > 0) {
      const minMW = plantMinMW();
      const edgeCol = isLight ? "#FFFFFF" : "#08090A";
      const drawList = [];
      for (const p of cache.plants) {
        if (p.mw < minMW) continue;
        if (!state.selectedFuels.has(p.fuel)) continue;
        if (state.plantsNearNgpl && (p.ngpl_mi == null || p.ngpl_mi > 25)) continue;
        const sx = (p.mx - cx) * sc + hw;
        const sy = (p.my - cy) * sc + hh;
        if (sx < -20 || sx > viewW + 20 || sy < -20 || sy > viewH + 20) continue;
        drawList.push({ item: p, sx, sy, d: plantDiameter(p.mw) });
      }
      drawList.sort((a, b) => a.item.mw - b.item.mw);
      for (const h of drawList) {
        const fm = FUEL_COLORS[h.item.fuel] || FUEL_COLORS.Other;
        drawFuelMarker(ctx, h.sx, h.sy, h.d, fm.shape, isLight ? fm.light : fm.dark, edgeCol);
        cache.visiblePlants.push({ item: h.item, sx: h.sx, sy: h.sy, r: Math.max(4, h.d * 0.5) });
      }
    }

    // LAYER 8B: DATA CENTERS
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
        ctx.moveTo(sx, sy - r); ctx.lineTo(sx + r, sy); ctx.lineTo(sx, sy + r); ctx.lineTo(sx - r, sy);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = casing;
        ctx.stroke();
        cache.visibleDcs.push({ item: dc, sx, sy, r: r + 2 });
      }
    }

    // LAYER 10: NGPL FOOTPRINT — ALWAYS ON TOP (2 px mainline + 1 px outer separation each side; selected 3.5 px)
    cache.visibleStations = [];
    cache.visibleStorage = [];
    if (state.ngplOn) {
      for (const ring of cache.marketZone) {
        drawPolyRings(ctx, [ring], sc, cx, cy, hw, hh);
        ctx.fillStyle = isLight ? "rgba(217, 119, 6, 0.10)" : "rgba(250, 204, 21, 0.10)";
        ctx.fill();
        ctx.strokeStyle = isLight ? "rgba(146, 64, 14, 0.90)" : "rgba(250, 204, 21, 0.78)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      for (const seg of cache.ngplSegs) {
        const isSel = state.selectedNgplSeg != null && seg.props.segment === state.selectedNgplSeg;
        ctx.beginPath();
        for (const arr of seg.lines) drawLineArray(ctx, arr, sc, cx, cy, hw, hh);
        ctx.strokeStyle = isLight ? "rgba(255, 255, 255, 0.85)" : "rgba(8, 9, 10, 0.85)";
        ctx.lineWidth = isSel ? 5.5 : 4.0; // 1 px outer separation on each side
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();

        ctx.strokeStyle = isSel ? "#FACC15" : (seg.props.pdf_color || (isLight ? "#1E3A8A" : "#38BDF8"));
        ctx.lineWidth = isSel ? 3.5 : 2.0;
        ctx.stroke();
      }

      if (state.zoom >= 1.4) {
        for (const st of cache.ngplStations) {
          const sx = (st.mx - cx) * sc + hw;
          const sy = (st.my - cy) * sc + hh;
          if (sx < -12 || sx > viewW + 12 || sy < -12 || sy > viewH + 12) continue;
          const r = state.zoom >= 3.2 ? 4.0 : 2.8;
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.fillStyle = isLight ? "#CA8A04" : "#FACC15";
          ctx.fill();
          ctx.lineWidth = 1.0;
          ctx.strokeStyle = isLight ? "#FFFFFF" : "#08090A";
          ctx.stroke();
          cache.visibleStations.push({ item: st, sx, sy, r: r + 2 });
        }
        for (const st of cache.ngplStorage) {
          const sx = (st.mx - cx) * sc + hw;
          const sy = (st.my - cy) * sc + hh;
          if (sx < -12 || sx > viewW + 12 || sy < -12 || sy > viewH + 12) continue;
          const r = state.zoom >= 3.2 ? 4.6 : 3.4;
          ctx.fillStyle = isLight ? "#0369A1" : "#38BDF8";
          ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
          ctx.lineWidth = 1.0;
          ctx.strokeStyle = isLight ? "#FFFFFF" : "#08090A";
          ctx.stroke();
          cache.visibleStorage.push({ item: st, sx, sy, r: r + 2 });
        }
      }
    }

    // v1.4.1 item 10: labels and badges draw above flows, NGPL lines, pipelines, and plants
    drawRegionLabels(isLight, frame);

    ctx.restore();
    // v1.4.1 item 9: keep the narrow-screen inset row 12 px above the controls once layout has settled
    if (typeof layoutNarrowInsetRow === "function") layoutNarrowInsetRow();
    renderInsets();
  }

  // =========================================================================
  // 9. ALASKA & HAWAII SMALL INSETS + EXPANDED CENTERED PANEL (Items 3 & 4)
  // =========================================================================
  function renderSingleInset(targetCanvas, targetCtx, stateObj, borders, txLines, plants, centerXY, fitSpan, mainScale) {
    if (!targetCanvas || !targetCtx) return;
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

    // Water & Land (Spec v1.1 Item 7)
    targetCtx.fillStyle = isLight ? "#B6CCE0" : "#08090A";
    targetCtx.fillRect(0, 0, w, h);
    if (!stateObj) { targetCtx.restore(); return; }

    const fitScale = Math.min((w - 10) / fitSpan[0], (h - 10) / fitSpan[1]);
    const sc = Math.min(mainScale * 0.60, fitScale);
    const hw = w * 0.5;
    const hh = h * 0.5;

    drawPolyRings(targetCtx, stateObj.rings, sc, centerXY[0], centerXY[1], hw, hh);
    targetCtx.fillStyle = isLight ? "#FFFFFF" : "#121A24";
    targetCtx.fill();

    // Borders (Spec Item 1: exact same values in insets)
    targetCtx.beginPath();
    for (const arr of borders) drawLineArray(targetCtx, arr, sc, centerXY[0], centerXY[1], hw, hh);
    targetCtx.strokeStyle = isLight ? "#748194" : "#5F6B78";
    targetCtx.lineWidth = 1.25;
    targetCtx.stroke();

    // 230 kV+ lines if active
    if (state.txOn && txLines.length) {
      targetCtx.beginPath();
      for (const item of txLines) {
        for (const arr of item.lines) drawLineArray(targetCtx, arr, sc, centerXY[0], centerXY[1], hw, hh);
      }
      targetCtx.strokeStyle = isLight ? "rgba(71, 85, 105, 0.22)" : "rgba(148, 163, 184, 0.22)";
      targetCtx.lineWidth = 0.75;
      targetCtx.stroke();
    }

    // Spec Item 5: Small insets show plants ONLY when Power Plants is on, continental threshold, active fuel filters, uniform 3 px
    if (state.plantsOn && state.selectedFuels.size > 0 && plants.length) {
      const minMW = plantMinMW();
      const edgeCol = isLight ? "#FFFFFF" : "#08090A";
      for (const p of plants) {
        if (p.mw < minMW) continue;
        if (!state.selectedFuels.has(p.fuel)) continue;
        if (state.plantsNearNgpl && (p.ngpl_mi == null || p.ngpl_mi > 25)) continue;
        const sx = (p.mx - centerXY[0]) * sc + hw;
        const sy = (p.my - centerXY[1]) * sc + hh;
        if (sx < 2 || sx > w - 2 || sy < 2 || sy > h - 2) continue;
        const fm = FUEL_COLORS[p.fuel] || FUEL_COLORS.Other;
        drawFuelMarker(targetCtx, sx, sy, 3.0, fm.shape, isLight ? fm.light : fm.dark, edgeCol);
      }
    }

    targetCtx.restore();
  }

  function renderInsets() {
    if (state.insetsHiddenByZoom) return;
    const mainScale = worldScale();
    const akCenter = AK_PROJ.project(-152.5, 63.2);
    renderSingleInset(akCanvas, akCtx, cache.akState, cache.akBorders, cache.akTxLines, cache.akPlants, akCenter, [0.42, 0.26], mainScale);
    const hiCenter = HI_PROJ.project(-157.4, 20.6);
    renderSingleInset(hiCanvas, hiCtx, cache.hiState, cache.hiBorders, cache.hiTxLines, cache.hiPlants, hiCenter, [0.13, 0.08], mainScale);
  }

  function openExpandedInset(which, openerEl) {
    closePopovers();
    closeFillSheet();
    if (document.getElementById("drawer").classList.contains("open")) closeDrawer();
    state.expandedInset = {
      which,
      zoom: 1.0,
      panX: 0,
      panY: 0,
      inspected: null,
      openerEl: openerEl || document.getElementById(which === "ak" ? "inset-card-ak" : "inset-card-hi"),
    };
    const bd = document.getElementById("inset-modal-backdrop");
    const title = document.getElementById("inset-modal-title");
    const foot = document.getElementById("inset-modal-foot");
    if (title) title.textContent = which === "ak" ? "ALASKA" : "HAWAII";
    if (foot) foot.textContent = (which === "ak" ? "Alaska" : "Hawaii") + " — no EIA-930 live flow feed (isolated grid; EIA-930 covers Lower 48 only). Showing real EIA-860 power plants.";
    if (bd) bd.hidden = false;
    requestAnimationFrame(() => renderExpandedInset());
  }

  function closeExpandedInset() {
    const exp = state.expandedInset;
    if (!exp) return;
    const opener = exp.openerEl;
    state.expandedInset = null;
    state.justClosedInsetUntil = performance.now() + 260;
    const bd = document.getElementById("inset-modal-backdrop");
    if (bd) bd.hidden = true;
    if (magnification() < 1.5) state.insetsHiddenByZoom = false;
    updateInsetZoomVisibility(false);
    updateMobileUiOcclusion();
    if (opener && !state.insetsHiddenByZoom && viewW > 600 && opener.focus) opener.focus();
    renderInsets();
    render();
  }

  function renderExpandedInset() {
    const exp = state.expandedInset;
    if (!exp || !expCanvas || !expCtx) return;
    const rect = expCanvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (expCanvas.width !== Math.round(w * dpr) || expCanvas.height !== Math.round(h * dpr)) {
      expCanvas.width = Math.round(w * dpr);
      expCanvas.height = Math.round(h * dpr);
    }

    const isAk = exp.which === "ak";
    const stateObj = isAk ? cache.akState : cache.hiState;
    const borders = isAk ? cache.akBorders : cache.hiBorders;
    const txLines = isAk ? cache.akTxLines : cache.hiTxLines;
    const plants = isAk ? cache.akPlants : cache.hiPlants;
    const centerXY = isAk ? AK_PROJ.project(-152.5, 63.2) : HI_PROJ.project(-157.4, 20.6);
    const fitSpan = isAk ? [0.42, 0.26] : [0.13, 0.08];
    const pad = viewW <= 600 ? 12 : 16;

    const isLight = state.theme === "light";
    expCtx.save();
    expCtx.scale(dpr, dpr);
    expCtx.fillStyle = isLight ? "#B6CCE0" : "#08090A";
    expCtx.fillRect(0, 0, w, h);

    if (stateObj) {
      const baseSc = Math.min((w - pad * 2) / fitSpan[0], (h - pad * 2) / fitSpan[1]);
      const sc = baseSc * exp.zoom;
      const hw = w * 0.5 + exp.panX;
      const hh = h * 0.5 + exp.panY;

      drawPolyRings(expCtx, stateObj.rings, sc, centerXY[0], centerXY[1], hw, hh);
      expCtx.fillStyle = isLight ? "#FFFFFF" : "#121A24";
      expCtx.fill();

      // Borders (Spec Item 1)
      expCtx.beginPath();
      for (const arr of borders) drawLineArray(expCtx, arr, sc, centerXY[0], centerXY[1], hw, hh);
      expCtx.strokeStyle = isLight ? "#748194" : "#5F6B78";
      expCtx.lineWidth = 1.25;
      expCtx.stroke();

      // 230 kV+ lines if on
      if (state.txOn && txLines.length) {
        expCtx.beginPath();
        for (const item of txLines) {
          for (const arr of item.lines) drawLineArray(expCtx, arr, sc, centerXY[0], centerXY[1], hw, hh);
        }
        expCtx.strokeStyle = isLight ? "rgba(71, 85, 105, 0.22)" : "rgba(148, 163, 184, 0.22)";
        expCtx.lineWidth = 0.75;
        expCtx.stroke();
      }

      // Spec Item 5: Focused AK/HI starts at 25 MW+ and shows all plants at 2x focused fit, using full 5 size steps
      cache.expandedVisiblePlants = [];
      if (state.plantsOn && state.selectedFuels.size > 0 && plants.length) {
        const minMW = exp.zoom >= 2.0 ? 0 : 25;
        const edgeCol = isLight ? "#FFFFFF" : "#08090A";
        const list = [];
        for (const p of plants) {
          if (p.mw < minMW) continue;
          if (!state.selectedFuels.has(p.fuel)) continue;
          const sx = (p.mx - centerXY[0]) * sc + hw;
          const sy = (p.my - centerXY[1]) * sc + hh;
          if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
          list.push({ item: p, sx, sy, d: plantDiameter(p.mw) });
        }
        list.sort((a, b) => a.item.mw - b.item.mw);
        for (const hItem of list) {
          const fm = FUEL_COLORS[hItem.item.fuel] || FUEL_COLORS.Other;
          drawFuelMarker(expCtx, hItem.sx, hItem.sy, hItem.d, fm.shape, isLight ? fm.light : fm.dark, edgeCol);
          cache.expandedVisiblePlants.push({ item: hItem.item, sx: hItem.sx, sy: hItem.sy, r: Math.max(6, hItem.d * 0.5 + 2) });
        }
      }
    }
    expCtx.restore();
  }

  function animTick(nowMs) {
    if (!REDUCED_MOTION && state.animOn && meteredShown() && !state.expandedInset) {
      state.animElapsedSec = (nowMs - state.animStartMs) / 1000;
      render();
    }
    requestAnimationFrame(animTick);
  }

  // =========================================================================
  // 10. HIT-TESTING & TOOLTIP (Spec v1.1 States & Tooltips)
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
    for (const s of cache.visibleStorage) {
      if (Math.hypot(sx - s.sx, sy - s.sy) <= s.r + 3) return { type: "storage", item: s.item };
    }
    for (const s of cache.visibleStations) {
      if (Math.hypot(sx - s.sx, sy - s.sy) <= s.r + 3) return { type: "station", item: s.item };
    }
    if (state.ngplOn) {
      const sc = worldScale();
      const hw = viewW * 0.5, hh = viewH * 0.5;
      let best = null, bestD = 64;
      for (const seg of cache.ngplSegs) {
        for (const arr of seg.lines) {
          for (let i = 0; i < arr.length - 2; i += 2) {
            const d = pointToSegDistSq(sx, sy,
              (arr[i] - state.centerX) * sc + hw, (arr[i + 1] - state.centerY) * sc + hh,
              (arr[i + 2] - state.centerX) * sc + hw, (arr[i + 3] - state.centerY) * sc + hh);
            if (d < bestD) { bestD = d; best = seg.props; }
          }
        }
      }
      if (best) return { type: "ngpl_seg", item: best };
    }
    if (meteredShown()) {
      for (const vt of cache.visibleTies) {
        if (Math.hypot(sx - vt.pCross[0], sy - vt.pCross[1]) <= 9) return { type: "tie", id: vt.id, item: vt.tie };
      }
    }
    for (let i = cache.visibleDcs.length - 1; i >= 0; i--) {
      const h = cache.visibleDcs[i];
      if (Math.hypot(sx - h.sx, sy - h.sy) <= h.r + 2) return { type: "dc", item: h.item };
    }
    for (let i = cache.visiblePlants.length - 1; i >= 0; i--) {
      const h = cache.visiblePlants[i];
      if (Math.hypot(sx - h.sx, sy - h.sy) <= h.r + 2) return { type: "plant", item: h.item };
    }
    if (meteredShown()) {
      let bestTie = null, bestTD = 81;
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

      let bestCor = null, bestCD = 64;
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

    const w = screenToWorld(sx, sy);
    for (const st of cache.usStates) {
      for (const ring of st.rings) {
        if (pointInRing(w[0], w[1], ring)) return { type: "region", regionId: st.regionId, stateName: st.name };
      }
    }
    if (state.fillMode === "price") {
      for (const prov of cache.canadaProvinces) {
        if (!prov.marketId) continue;
        for (const ring of prov.rings) {
          if (pointInRing(w[0], w[1], ring)) return { type: "ca_market", marketId: prov.marketId, provName: prov.name };
        }
      }
    }
    return null;
  }

  const tooltip = document.getElementById("tooltip");
  function showTooltip(hit, sx, sy) {
    if (!hit) { tooltip.classList.remove("visible"); return; }
    let html = "";
    const fr = currentFrame();

    if (hit.type === "region") {
      const meta = data.eia && data.eia.regions_meta ? data.eia.regions_meta[hit.regionId] : null;
      const rd = fr && fr.regions ? fr.regions[hit.regionId] : null;
      const rName = meta ? meta.name : hit.stateName;
      const modeLbl = state.fillMode.replace("_", " ").toUpperCase();
      if (state.fillMode === "off") {
        html = '<div class="tt-title">' + esc(rName) + '</div>';
      } else if (state.fillMode === "net_flow") {
        const nf = netFlowBand(rd);
        const cls = nf ? nf.band.cls : null;
        const ef = getEiaFreshness("other");
        const pctAbsStr = nf ? nf.pctAbs.toFixed(1) + "%" : "—";
        html = '<div class="tt-layer">' + esc(rName) + ' · NET FLOW</div>' +
          '<div class="tt-title mono">' + (cls || "NO DATA") + ' · ' + fmtSignedMW(rd && rd.net_interchange_mw) + '</div>' +
          '<div class="tt-sub mono">' + pctAbsStr + ' of demand · Demand: ' + fmtNum(rd && rd.demand_mw) + ' MW</div>' +
          '<div class="tt-sub mono">EIA-930 · ' + esc(ef.tag) + ' · ' + esc(ef.time) + '</div>';
      } else if (state.fillMode === "carbon") {
        const c = getRegionCarbon(hit.regionId, fr);
        if (c) {
          const top3 = (c.byFuel || []).slice(0, 3).map(x => x.fuel + " " + Math.round(x.co2_g_kwh) + "g").join(", ");
          const srcCls = c.isStale ? ' style="color:var(--stale);font-weight:700;"' : '';
          const agePart = c.ageText && !c.pjmDelayLabel ? (' (' + c.ageText + ')') : '';
          html = '<div class="tt-layer">' + esc(rName) + ' · CARBON</div>' +
            '<div class="tt-title mono">' + Math.round(c.value) + ' g CO2/kWh</div>' +
            '<div class="tt-sub mono">Top: ' + esc(top3 || "—") + '</div>' +
            '<div class="tt-sub mono"' + srcCls + '>' + esc(c.sourceLabel || (c.source + ' · ' + (c.tsCt || ""))) + esc(agePart) + '</div>';
        } else {
          html = '<div class="tt-layer">' + esc(rName) + ' · CARBON</div><div class="tt-title">NO DATA</div>';
        }
      } else if (state.fillMode === "price") {
        const m = getRegionPrice(hit.regionId);
        const lf = getLiveFreshness();
        if (m) {
          html = '<div class="tt-layer">' + esc(rName) + ' · PRICE</div>' +
            '<div class="tt-title mono">' + fmtPriceBoth(m.price_usd_mwh).primary + ' (Real-time)</div><div class="tt-alt-unit mono">' + fmtPriceBoth(m.price_usd_mwh).secondary + '</div>' +
            '<div class="tt-sub">' + esc(m.hub_label || m.price_location) + (m.approximate_area ? ' · Approximate market area' : '') + '</div>' +
            (m.load_mw != null ? '<div class="tt-sub mono">Market load: ' + fmtNum(m.load_mw) + ' MW</div>' : '') +
            '<div class="tt-sub mono">' + esc(m.source) + ' · ' + esc(lf.tag) + ' · ' + esc(m.price_ts_ct || "") + '</div>';
        } else {
          const mRaw = data.live && data.live.markets && data.live.markets[hit.regionId];
          const reason = (mRaw && mRaw.reason) ? mRaw.reason : (state.isReplay ? "No data for this hour" : "No wholesale price feed for this region");
          html = '<div class="tt-layer">' + esc(rName) + ' · PRICE</div><div class="tt-title">NO DATA</div><div class="tt-sub">' + esc(reason) + '</div>';
        }
      } else if (state.fillMode === "strain") {
        const ds = getRegionDemandAndStrain(hit.regionId, fr);
        const stTxt = ds ? (ds.strain === "normal" ? "Normal" : ds.strain.toUpperCase()) : "NO DATA";
        const srcCls = (ds && ds.isStale) ? ' style="color:var(--stale);font-weight:700;"' : '';
        const agePart = (ds && ds.ageText && !ds.pjmDelayLabel) ? (' (' + ds.ageText + ')') : '';
        html = '<div class="tt-layer">' + esc(rName) + ' · STRAIN</div>' +
          '<div class="tt-title">' + esc(stTxt) + '</div>' +
          '<div class="tt-sub mono">Demand: ' + fmtGW(ds && ds.demand_mw) + ' · Vs Forecast: ' + (ds && ds.vs_forecast_pct != null ? (ds.vs_forecast_pct >= 0 ? "+" : "") + ds.vs_forecast_pct + "%" : "—") + ' · 72h Peak: ' + (ds && ds.pct_of_72h_peak != null ? ds.pct_of_72h_peak + "%" : "—") + '</div>' +
          '<div class="tt-sub mono"' + srcCls + '>' + esc((ds && ds.sourceLabel) || "EIA-930") + esc(agePart) + '</div>';
      }
    } else if (hit.type === "ca_market") {
      const m = getRegionPrice(hit.marketId);
      const lf = getLiveFreshness();
      if (m) {
        const conv = m.fx_converted && m.fx_rate_usd_per_cad
          ? ('Converted from CAD at ' + m.fx_rate_usd_per_cad + ' USD per CAD on ' + m.fx_date + (m.fx_stale ? ' · STALE EXCHANGE RATE' : ''))
          : '';
        html = '<div class="tt-layer">' + esc(hit.provName) + ' (' + esc(hit.marketId) + ') · PRICE</div>' +
          '<div class="tt-title mono">' + fmtPriceBoth(m.price_usd_mwh).primary + ' (Real-time)</div><div class="tt-alt-unit mono">' + fmtPriceBoth(m.price_usd_mwh).secondary + '</div>' +
          (conv ? '<div class="tt-sub mono">' + esc(conv) + '</div>' : '') +
          '<div class="tt-sub">' + esc(m.hub_label || "") + '</div>' +
          '<div class="tt-sub mono">' + esc(m.source) + ' · ' + esc(lf.tag) + ' · ' + esc(m.price_ts_ct || "") + '</div>';
      } else {
        const mRaw = data.live && data.live.markets && data.live.markets[hit.marketId];
        html = '<div class="tt-layer">' + esc(hit.provName) + ' (' + esc(hit.marketId) + ') · PRICE</div>' +
          '<div class="tt-title">NO DATA</div><div class="tt-sub">' + esc((mRaw && mRaw.reason) || "Exchange rate or operator feed unavailable") + '</div>';
      }
    } else if (hit.type === "plant") {
      const p = hit.item;
      const fuelLabel = p.fuel === "Natural Gas" ? "Natural Gas Plant" : p.fuel;
      html = '<div class="tt-title">' + esc(p.name) + '</div>' +
        '<div class="tt-sub mono">' + esc(fuelLabel) + ' · ' + fmtNum(p.mw) + ' MW</div>' +
        '<div class="tt-sub">' + esc(p.operator || "") + ' · ' + esc(p.state || "") +
        (p.ngpl_mi != null ? ' · ' + p.ngpl_mi + ' mi to NGPL' : '') + '</div>' +
        '<div class="tt-sub mono">Source: EIA-860 · STATIC</div>';
    } else if (hit.type === "corridor") {
      const c = hit.item;
      const ef = getEiaFreshness("other");
      html = '<div class="tt-layer">METERED EIA</div>' +
        '<div class="tt-title">' + esc(c.from) + ' &rarr; ' + esc(c.to) + '</div>' +
        '<div class="tt-sub mono">' + fmtNum(c.mw) + ' MW · EIA-930 · ' + esc(ef.time) + '</div>';
    } else if (hit.type === "tie") {
      const t = hit.item;
      const ef = getEiaFreshness("other");
      const dirTxt = t.mw == null ? "No EIA-930 data for this hour"
        : (t.mw >= 0 ? (t.us_ba + " &rarr; " + t.foreign_ba + " · " + fmtNum(t.mw) + " MW")
                     : (t.foreign_ba + " &rarr; " + t.us_ba + " · " + fmtNum(Math.abs(t.mw)) + " MW"));
      html = '<div class="tt-layer">METERED EIA · CROSS-BORDER</div>' +
        '<div class="tt-title">' + esc(t.us_ba) + ' &harr; ' + esc(t.foreign_ba) + '</div>' +
        '<div class="tt-sub mono">' + dirTxt + ' · ' + esc(ef.time) + '</div>';
    } else if (hit.type === "dc") {
      const d = hit.item;
      html = '<div class="tt-title">' + esc(d.name) + '</div>' +
        '<div class="tt-sub mono">' + esc(d.st) + (d.mw ? ' · ' + fmtNum(d.mw) + ' MW' : '') + ' · ' + esc(d.state) + '</div>';
    } else if (hit.type === "ngpl_seg") {
      html = '<div class="tt-layer" style="color:var(--ngpl-gold);">NGPL SEGMENT ' + esc(hit.item.segment) + '</div>' +
        '<div class="tt-title">' + esc(hit.item.name) + '</div>';
    } else if (hit.type === "station" || hit.type === "storage") {
      html = '<div class="tt-layer" style="color:var(--ngpl-gold);">NGPL ' + (hit.type === "storage" ? "STORAGE" : "STATION") + '</div>' +
        '<div class="tt-title">' + esc(hit.item.name) + '</div>';
    }

    if (!html) { tooltip.classList.remove("visible"); return; }
    // v1.4.1 section 2: actual source, age, and time for the region's displayed value
    if (hit.type === "region" && hit.regionId) {
      const fz = getRegionLabelFreshness(hit.regionId, fr);
      const bits = [freshnessWord(fz.kind), fz.source, fz.age, fz.time].filter(Boolean);
      html += '<div class="tt-sub mono tt-fresh" data-fresh="' + fz.kind + '">Label: ' + esc(bits.join(" · ")) + '</div>';
    }
    tooltip.innerHTML = html;
    tooltip.classList.add("visible");
    const tw = tooltip.offsetWidth || 220;
    const th = tooltip.offsetHeight || 60;
    tooltip.style.left = Math.min(viewW - tw - 12, sx + 14) + "px";
    tooltip.style.top = Math.min(viewH - th - 12, sy + 14) + "px";
  }

  // =========================================================================
  // 11. DETAIL DRAWER & SOURCES / METHODOLOGY (Spec Item C)
  // =========================================================================
  function openDrawer(view, pushHistory) {
    if (pushHistory !== false) state.drawerHistory.push(view);
    closePopovers();
    closeFillSheet();
    // Spec Item 6: Opening a drawer temporarily collapses legend; closing restores remembered state
    if (state.legendSavedBeforeDrawer === null) {
      state.legendSavedBeforeDrawer = state.legendCollapsed;
    }
    setLegendCollapsed(true, false);

    const drawer = document.getElementById("drawer");
    const content = document.getElementById("drawer-content");
    const kind = document.getElementById("drawer-kind");
    document.getElementById("btn-drawer-back").style.visibility = state.drawerHistory.length > 1 ? "visible" : "hidden";
    const isLight = state.theme === "light";

    if (view.type === "region") {
      const fr = currentFrame();
      const meta = data.eia && data.eia.regions_meta ? data.eia.regions_meta[view.regionId] : { name: view.regionId, states: [] };
      const rd = fr && fr.regions ? fr.regions[view.regionId] : {};
      const liveM = data.live && data.live.markets ? data.live.markets[view.regionId] : null;
      const ds = getRegionDemandAndStrain(view.regionId, fr);
      const carb = getRegionCarbon(view.regionId, fr);
      const cls = netFlowClass(rd);
      const icClass = cls === "EXPORTING" ? "export" : (cls === "IMPORTING" ? "import" : "");

      kind.textContent = "GRID REGION · " + esc(view.regionId);
      const mixPct = (carb && carb.fuelMixPct) ? carb.fuelMixPct : (rd.fuel_mix_pct || {});
      const mixSrc = carb ? (carb.sourceLabel || (carb.source + " · " + (carb.tsCt || ""))) : ("EIA-930 · " + ((fr && fr.ts_ct) || ""));

      const fuelRows = FUEL_ORDER.map(f => {
        const pct = mixPct[f] || 0;
        const fm = FUEL_COLORS[f] || FUEL_COLORS.Other;
        return '<div class="bar-row"><span class="bar-name">' + esc(f) + '</span>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + Math.min(100, pct) + '%;background:' + (isLight ? fm.light : fm.dark) + ';"></div></div>' +
          '<span class="bar-pct mono">' + pct.toFixed(1) + '%</span></div>';
      }).join("");

      const nbrRows = (rd.top_neighbors || []).map(n =>
        '<div class="list-item clickable" data-open-region="' + esc(n.neighbor) + '"><span>' + esc(n.name) + '</span><span class="mono">' + fmtSignedMW(n.mw) + '</span></div>'
      ).join("") || '<div class="list-item"><span>No metered neighbor flows recorded</span></div>';

      const priceVal = (liveM && liveM.price_usd_mwh != null && !state.isReplay)
        ? (fmtPrice(liveM.price_usd_mwh) + (state.priceUnit === "kwh" ? "/kWh" : "/MWh")) : 'NO DATA';
      const opLoadVal = (ds && ds.demand_mw != null)
        ? (ds.isOperator ? (fmtNum(ds.demand_mw) + ' MW') : fmtGW(ds.demand_mw)) : fmtGW(rd.demand_mw);
      const effStrain = (ds && ds.strain) || rd.strain || "normal";
      const effVsFc = (ds && ds.vs_forecast_pct != null) ? ds.vs_forecast_pct : rd.vs_forecast_pct;
      const effPctPk = (ds && ds.pct_of_72h_peak != null) ? ds.pct_of_72h_peak : rd.pct_of_72h_peak;
      const feedBadge = (ds && ds.isStale)
        ? '<span class="tag tag-stale">' + esc(ds.statusTag || "STALE") + '</span>'
        : (ds && ds.isOperator ? '<span class="tag tag-live">' + esc(ds.source + ' · ' + ds.intervalLabel) + '</span>' : '');

      content.innerHTML =
        '<div>' +
          '<div class="drawer-title">' + esc(meta.name) + '</div>' +
          '<div class="drawer-sub">' + esc((meta.states || []).join(", ")) + '</div>' +
          '<div class="drawer-badge-row">' +
            '<span class="tag ' + icClass + '">' + esc(cls || "NO DATA") + '</span>' +
            (effStrain && effStrain !== "normal" ? '<span class="tag strain">' + esc(effStrain.toUpperCase()) + ' STRAIN</span>' : '<span class="tag">NORMAL STRAIN</span>') +
            feedBadge +
          '</div>' +
        '</div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Demand / Load</span><span class="stat-val mono">' + opLoadVal + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Net Interchange</span><span class="stat-val mono">' + fmtSignedMW(rd.net_interchange_mw) + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Wholesale Price</span><span class="stat-val mono">' + priceVal + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Est. Carbon</span><span class="stat-val mono">' + (carb ? Math.round(carb.value) + ' g/kWh' : 'NO DATA') + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Vs Forecast (EIA)</span><span class="stat-val mono">' + (effVsFc != null ? (effVsFc >= 0 ? "+" : "") + effVsFc + "%" : "—") + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">% of 72h Peak</span><span class="stat-val mono">' + (effPctPk != null ? effPctPk + "%" : "—") + '</span></div>' +
        '</div>' +
        '<div class="drawer-sec"><span class="micro-label">Generation Fuel Mix (' + esc(mixSrc) + ')</span>' + fuelRows + '</div>' +
        '<div class="drawer-sec"><span class="micro-label">Top Metered Neighbor Flows (EIA-930)</span>' + nbrRows + '</div>' +
        '<div class="source-note">' +
          (ds ? ('Demand source: ' + esc(ds.sourceLabel) + (ds.ageText && !ds.pjmDelayLabel ? (' (' + esc(ds.ageText) + ')') : '') + '. ') : '') +
          (carb ? ('Carbon source: ' + esc(carb.sourceLabel || carb.source) + '. ') : '') +
          (liveM && liveM.hub_label ? ('Price hub: ' + esc(liveM.hub_label) + (liveM.approximate_area ? ' (Approximate market area)' : '') + '. ') : '') +
          esc(rd.spare_reserve_note || "") +
        '</div>';

      content.querySelectorAll("[data-open-region]").forEach(el => {
        el.onclick = () => openDrawer({ type: "region", regionId: el.dataset.openRegion });
      });
    } else if (view.type === "ca_market") {
      const m = data.live && data.live.markets ? data.live.markets[view.marketId] : null;
      kind.textContent = "CANADIAN MARKET · " + esc(view.marketId);
      const convNote = (m && m.fx_converted && m.fx_rate_usd_per_cad)
        ? ('Converted from CAD (' + fmtPriceUSD(m.price_native).replace("$", "CA$") + ') at ' + m.fx_rate_usd_per_cad + ' USD per CAD on ' + m.fx_date + (m.fx_stale ? ' · STALE EXCHANGE RATE' : ''))
        : 'No exchange rate or operator feed available.';
      content.innerHTML =
        '<div><div class="drawer-title">' + esc(view.provName) + ' (' + esc(view.marketId) + ')</div>' +
          '<div class="drawer-sub">' + esc((m && m.hub_label) || "") + '</div></div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Real-Time Price</span><span class="stat-val mono">' + (m && m.price_usd_mwh != null ? fmtPrice(m.price_usd_mwh) + (state.priceUnit === "kwh" ? "/kWh" : "/MWh") : 'NO DATA') + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Market Load</span><span class="stat-val mono">' + (m && m.load_mw != null ? fmtNum(m.load_mw) + ' MW' : '—') + '</span></div>' +
        '</div>' +
        '<div class="source-note mono">' + esc(convNote) + '<br/>' + esc((m && m.reason) || (m && m.price_ts_ct) || "") + '</div>';
    } else if (view.type === "plant") {
      const p = view.item;
      const fuelLabel = p.fuel === "Natural Gas" ? "Natural Gas Plant" : p.fuel;
      kind.textContent = "POWER PLANT · EIA-860";
      content.innerHTML =
        '<div><div class="drawer-title">' + esc(p.name) + '</div>' +
          '<div class="drawer-sub">' + esc(p.operator) + ' &middot; ' + esc(p.state) + '</div>' +
          '<div class="drawer-badge-row"><span class="tag">' + esc(fuelLabel) + '</span><span class="tag">' + esc(p.iso) + '</span>' +
          (p.ngpl_mi != null && p.ngpl_mi <= 25 ? '<span class="tag ngpl">&le; 25 MI TO NGPL</span>' : '') + '</div></div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Capacity</span><span class="stat-val mono">' + fmtNum(p.mw) + ' MW</span></div>' +
          '<div class="stat-card"><span class="micro-label">Distance to NGPL</span><span class="stat-val mono">' + (p.ngpl_mi != null ? p.ngpl_mi + ' mi' : '—') + '</span></div>' +
        '</div>' +
        (p.ngpl_seg != null ? '<div class="list-item clickable" id="jump-ngpl"><span>Nearest NGPL Segment ' + esc(p.ngpl_seg) + '</span><span class="mono">Jump &rarr;</span></div>' : '');
      const j = document.getElementById("jump-ngpl");
      if (j) j.onclick = () => jumpToNgplSegment(p.ngpl_seg);
    } else if (view.type === "corridor") {
      const c = view.item;
      const fr = currentFrame();
      kind.textContent = "METERED EIA CORRIDOR";
      content.innerHTML =
        '<div><div class="drawer-badge-row" style="margin-top:0;margin-bottom:6px;"><span class="tag metered">METERED EIA</span></div>' +
          '<div class="drawer-title">' + esc(c.from) + ' &rarr; ' + esc(c.to) + '</div>' +
          '<div class="drawer-sub">' + esc((fr && fr.ts_ct) || "") + '</div></div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Metered Transfer</span><span class="stat-val mono">' + fmtNum(c.mw) + ' MW</span></div>' +
          '<div class="stat-card"><span class="micro-label">Source</span><span class="stat-val mono">EIA-930</span></div>' +
        '</div>';
    } else if (view.type === "tie") {
      const t = view.item;
      kind.textContent = "CROSS-BORDER TIE · METERED EIA";
      content.innerHTML =
        '<div><div class="drawer-badge-row" style="margin-top:0;margin-bottom:6px;"><span class="tag metered">METERED EIA</span></div>' +
          '<div class="drawer-title">' + esc(t.us_ba) + ' &harr; ' + esc(t.foreign_ba) + '</div></div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Net Flow</span><span class="stat-val mono">' + fmtSignedMW(t.mw) + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Country</span><span class="stat-val mono">' + esc(t.country || "CA/MX") + '</span></div>' +
        '</div>';
    } else if (view.type === "dc") {
      const d = view.item;
      kind.textContent = "US DATA CENTER";
      content.innerHTML =
        '<div><div class="drawer-title">' + esc(d.name) + '</div>' +
          '<div class="drawer-sub">' + esc(d.operator || "") + ' &middot; ' + esc(d.state || "") + '</div></div>' +
        '<div class="stat-grid">' +
          '<div class="stat-card"><span class="micro-label">Status</span><span class="stat-val mono">' + esc(d.st) + '</span></div>' +
          '<div class="stat-card"><span class="micro-label">Capacity</span><span class="stat-val mono">' + (d.mw ? fmtNum(d.mw) + ' MW' : 'Unlisted') + '</span></div>' +
        '</div>';
    } else if (view.type === "ngpl_seg") {
      const p = view.item;
      kind.textContent = "NGPL MAINLINE SEGMENT";
      const nearGas = cache.plants.filter(pl => pl.fuel === "Natural Gas" && pl.ngpl_seg === p.segment && pl.ngpl_mi <= 25).slice(0, 6);
      const plantRows = nearGas.map(pl =>
        '<div class="list-item"><span>' + esc(pl.name) + ' (' + esc(pl.state) + ')</span><span class="mono">' + fmtNum(pl.mw) + ' MW &middot; ' + pl.ngpl_mi + ' mi</span></div>'
      ).join("") || '<div class="list-item"><span>No gas plants within 25 mi</span></div>';
      content.innerHTML =
        '<div><div class="drawer-badge-row" style="margin-top:0;margin-bottom:6px;"><span class="tag ngpl">NGPL SEGMENT ' + esc(p.segment) + '</span><span class="tag">' + esc(p.zone) + '</span></div>' +
          '<div class="drawer-title">' + esc(p.name) + '</div><div class="drawer-sub">Public Kinder Morgan NGPL EBB footprint</div></div>' +
        '<div class="drawer-sec"><span class="micro-label">Nearby Natural Gas Plants (&le; 25 mi)</span>' + plantRows + '</div>';
    } else if (view.type === "station" || view.type === "storage") {
      const s = view.item;
      kind.textContent = view.type === "storage" ? "NGPL STORAGE FIELD" : "NGPL COMPRESSOR STATION";
      content.innerHTML =
        '<div><div class="drawer-badge-row" style="margin-top:0;margin-bottom:6px;"><span class="tag ngpl">NGPL FOOTPRINT</span></div>' +
          '<div class="drawer-title">' + esc(s.name) + '</div><div class="drawer-sub">' + esc(s.state) + (s.zone ? ' &middot; ' + esc(s.zone) : '') + '</div></div>';
    } else if (view.type === "sources") {
      // Spec Item C: Complete Sources & Methodology drawer (zero Electricity Maps!)
      kind.textContent = "SOURCES & METHODOLOGY";
      const rs = data.refreshStatus || {};
      const eiaMeta = rs.eia930 || {};
      const pp = rs.power_plants || {};
      const dcM = rs.data_centers || {};
      const fx = data.live && data.live.fx_cad_usd ? data.live.fx_cad_usd : {};
      const liveF = getLiveFreshness();
      const fxLine = fx.rate_usd_per_cad
        ? (fx.rate_usd_per_cad + ' USD per CAD (published ' + fx.date + ')')
        : 'Unavailable';

      const srcRows = [
        { name: "EIA-930 Electric Grid Monitor", url: "https://www.eia.gov/electricity/gridmonitor/", use: "Demand, interchange, fuel mix, and estimated CO2", dataTs: eiaMeta.default_frame_timestamp_ct || "—", fetchTs: eiaMeta.fetched_ct || "—" },
        { name: "gridstatus (BSD-3) & 9 Grid Operators", url: "https://github.com/gridstatus/gridstatus", use: "Live load, fuel mix, and wholesale prices for ERCOT, PJM, MISO, CAISO, SPP, NYISO, ISO-NE, IESO, and AESO", dataTs: liveF.time || "—", fetchTs: (data.live && data.live.fetched_ct) || "—" },
        { name: "Bank of Canada Valet API (FXCADUSD)", url: "https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/", use: "Daily CAD to USD conversion for IESO & AESO (" + fxLine + ")", dataTs: fx.date || "—", fetchTs: fx.fetched_ct || "—" },
        { name: "EIA-860, EIA-860M, and EIA-923", url: "https://www.eia.gov/electricity/data/eia860/", use: "US power plant locations, fuels, and capacity (" + fmtNum(pp.total_plants) + " plants)", dataTs: pp.data_timestamp_ct || "—", fetchTs: pp.fetched_ct || "—" },
        { name: "DHS HIFLD Transmission Lines", url: "https://hifld-geoplatform.opendata.arcgis.com/", use: "230 kV+ transmission line geometry", dataTs: "HIFLD public edition", fetchTs: rs.generated_ct || "—" },
        { name: "Natural Earth 10m Admin-1", url: "https://www.naturalearthdata.com/", use: "North America state, province, and country boundaries", dataTs: "10m Public Domain", fetchTs: "Static" },
        { name: "Natural Earth 10m Lakes", url: "https://www.naturalearthdata.com/", use: "Great Lakes and other inland lake outlines, drawn as water", dataTs: "10m Public Domain", fetchTs: "Static" },
        { name: "Public NGPL Map & EIA", url: "https://pipeportal.kindermorgan.com/PortalUI/DefaultKM.aspx?TSP=NGPLD", use: "Public NGPL pipeline segments, market zone, stations, and storage", dataTs: "Public EBB footprint", fetchTs: "Static" },
        { name: "FracTracker + CC BY 4.0 Open Data", url: "https://www.fractracker.org/", use: "US data centers (personal/non-commercial) cross-checked with kiankyars, Epoch AI, Zenodo 25202602", dataTs: dcM.data_timestamp_ct || "—", fetchTs: dcM.fetched_ct || "—" },
      ];

      const listHTML = srcRows.map(s =>
        '<div class="stat-card">' +
          '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer" style="color:var(--metered);font-weight:700;text-decoration:none;">' + esc(s.name) + '</a>' +
          '<div class="tt-sub">' + esc(s.use) + '</div>' +
          '<div class="tt-sub mono">Data: ' + esc(s.dataTs) + ' &middot; Fetched: ' + esc(s.fetchTs) + '</div>' +
        '</div>'
      ).join("");

      content.innerHTML =
        '<div><div class="drawer-title">Public Data Sources (v1.5.0)</div><div class="drawer-sub">100% real public feeds &middot; on-demand refresh only &middot; zero invented values</div></div>' +
        '<div class="drawer-sec">' + listHTML + '</div>' +
        '<div class="drawer-sec">' +
          '<span class="micro-label">METHOD</span>' +
          '<div class="source-note" style="border-top:none;padding-top:0;">' +
            '<strong>Balanced band:</strong> Net interchange within 5% of regional demand counts as BALANCED; above +5% is EXPORTING, below &minus;5% is IMPORTING.<br/><br/>' +
            '<strong>Price hubs (USD/MWh):</strong> ERCOT HB_HUBAVG, CAISO TH_SP15_GEN-APND, MISO INDIANA.HUB (approx. area), SPP SPPSOUTH_HUB (approx. area), NYISO N.Y.C. (Zone J), ISO-NE .H.INTERNAL_HUB, PJM WESTERN HUB (approx. area; requires PJM_API_KEY), IESO ONZP (Ontario, converted from CAD via Bank of Canada FXCADUSD), AESO Pool Price (Alberta; requires AESO_API_KEY).<br/><br/>' +
            '<strong>Live 5-min Operator Feeds (Lane B) &amp; PJM EIA-930 (Lane A):</strong> ERCOT, CAISO, MISO, SPP, NYISO, and ISO-NE pull keyless public 5-minute demand and fuel mix via the helper for live Strain and Carbon &ldquo;now&rdquo; (each feed fails independently to last-good or EIA-930 with a STALE label; replay stays hourly EIA-930). PJM and the six non-operator regions use EIA-930 (PJM demand ~1&ndash;2 h behind, fuel mix up to ~1 day behind). Emission factors: ' + esc((data.eia && data.eia.emission_factors_source) || "U.S. EIA direct combustion factors") + '.' +
          '</div>' +
        '</div>';
    } else if (view.type === "mismatch") {
      kind.textContent = "DATA CENTER CROSS-CHECK LOG";
      const ml = data.mismatchLog || {};
      const items = (ml.mismatches || []).slice(0, 12).map(m =>
        '<div class="list-item"><span>' + esc(m.name || m.facility || "Record") + '</span><span class="mono">' + esc(m.note || m.reason || "") + '</span></div>'
      ).join("") || '<div class="list-item"><span>No open mismatches recorded</span></div>';
      content.innerHTML =
        '<div><div class="drawer-title">Cross-Check Log</div><div class="drawer-sub">' + esc(ml.generated_ct || "") + '</div></div>' +
        '<div class="drawer-sec">' + items + '</div>';
    }

    drawer.classList.add("open");
    if (viewW <= 900) document.getElementById("drawer-backdrop").classList.add("open");
  }

  function closeDrawer() {
    document.getElementById("drawer").classList.remove("open");
    document.getElementById("drawer-backdrop").classList.remove("open");
    state.selectedNgplSeg = null;
    state.selectedFlow = null;
    state.drawerHistory = [];
    // Restore remembered legend state
    if (state.legendSavedBeforeDrawer !== null) {
      setLegendCollapsed(state.legendSavedBeforeDrawer, false);
      state.legendSavedBeforeDrawer = null;
    }
    if (state.drawerOpenerEl && state.drawerOpenerEl.focus) {
      state.drawerOpenerEl.focus();
      state.drawerOpenerEl = null;
    }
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
    updateInsetZoomVisibility(false);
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

  // =========================================================================
  // 13. UI CONTROLS WIRING (v1.3.0)
  // =========================================================================
  function closePopovers() {
    document.getElementById("pop-power").classList.remove("open");
    document.getElementById("pop-dc").classList.remove("open");
    if (typeof eiaKeyUI !== "undefined" && eiaKeyUI && !eiaKeyUI.isBlocking()) eiaKeyUI.closePanel(false);
    updateMobileUiOcclusion();
  }

  function openFillSheet() {
    closePopovers();
    if (document.getElementById("drawer").classList.contains("open")) closeDrawer();
    document.getElementById("fill-sheet-backdrop").hidden = false;
    document.getElementById("fill-sheet").hidden = false;
    updateMobileUiOcclusion();
  }

  function closeFillSheet() {
    document.getElementById("fill-sheet-backdrop").hidden = true;
    document.getElementById("fill-sheet").hidden = true;
    updateMobileUiOcclusion();
  }

  function setPriceUnit(unit) {
    if (unit !== "mwh" && unit !== "kwh") return;
    state.priceUnit = unit;
    try { sessionStorage.setItem(SS_KEY_PRICE_UNIT, unit); } catch(_) {}
    updatePills();
    updateLegend();
    render();
    if (state.selected && (state.selected.type === "region" || state.selected.type === "ca_market")) {
      openDrawer(state.selected);
    }
  }
  function setFillMode(mode) {
    state.fillMode = mode;
    updatePills();
    updateFreshnessUI();
    updateLegend();
    render();
    if (state.expandedInset) renderExpandedInset();
  }

  document.querySelectorAll("#map-fill-seg .seg-btn").forEach(btn => {
    btn.onclick = function() { setFillMode(btn.dataset.fill); };
  });
  document.getElementById("btn-map-fill-mobile").onclick = openFillSheet;
  document.getElementById("btn-fill-sheet-close").onclick = closeFillSheet;
  document.querySelectorAll("#sheet-price-unit .unit-btn").forEach(b => {
    b.onclick = function(e) { e.stopPropagation(); setPriceUnit(b.dataset.unit); };
  });
  document.getElementById("fill-sheet-backdrop").onclick = closeFillSheet;
  document.querySelectorAll("#fill-sheet-list .fill-sheet-opt").forEach(btn => {
    btn.onclick = function() { setFillMode(btn.dataset.fill); closeFillSheet(); };
  });

  // Theme toggle
  document.getElementById("btn-theme").onclick = function() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    document.body.classList.toggle("light", state.theme === "light");
    document.getElementById("theme-label").textContent = state.theme === "dark" ? "Light" : "Dark";
    document.getElementById("theme-icon").innerHTML = state.theme === "dark" ? "&#9788;" : "&#9790;";
    renderFuelChips();
    updateLegend();
    render();
    if (state.expandedInset) renderExpandedInset();
  };

  // Manual REFRESH buttons (Spec Change 13b)
  document.getElementById("btn-refresh").onclick = function() { refreshLiveData(); };
  document.getElementById("btn-pop-refresh").onclick = function() { refreshLiveData(); };
  document.getElementById("btn-banner-retry").onclick = function() { refreshLiveData(); };

  // Optional 30-minute Auto-Refresh (Spec Change 13c: OFF by default, only while open, stops on close)
  function setAutoRefresh(on) {
    state.autoRefreshOn = !!on;
    const chk = document.getElementById("chk-auto-refresh");
    if (chk) chk.checked = state.autoRefreshOn;
    if (state.autoRefreshTimer) {
      clearInterval(state.autoRefreshTimer);
      state.autoRefreshTimer = null;
    }
    if (state.autoRefreshOn) {
      state.autoRefreshTimer = setInterval(function() {
        if (!document.hidden) refreshLiveData();
      }, AUTO_REFRESH_MS);
    }
  }
  document.getElementById("chk-auto-refresh").onchange = function(e) { setAutoRefresh(e.target.checked); };
  window.addEventListener("pagehide", () => setAutoRefresh(false));
  window.addEventListener("beforeunload", () => setAutoRefresh(false));

  // SOURCES buttons (Spec Item C)
  const btnSrcTop = document.getElementById("btn-sources-top");
  if (btnSrcTop) {
    btnSrcTop.onclick = function() {
      closePopovers();
      state.drawerOpenerEl = btnSrcTop;
      openDrawer({ type: "sources" });
    };
  }
  document.getElementById("btn-sources").onclick = function() {
    state.drawerOpenerEl = document.getElementById("btn-power");
    closePopovers();
    openDrawer({ type: "sources" });
  };
  document.getElementById("btn-mismatch").onclick = function() {
    state.drawerOpenerEl = document.getElementById("btn-dc");
    closePopovers();
    openDrawer({ type: "mismatch" });
  };

  // NGPL Footprint synced with Power Grid popover NGPL Pipelines checkbox
  function setNgpl(on) {
    state.ngplOn = !!on;
    updatePills();
    updateLegend();
    render();
  }
  document.getElementById("btn-ngpl").onclick = function() { setNgpl(!state.ngplOn); };
  const chkNgplEl = document.getElementById("chk-ngpl");
  if (chkNgplEl) chkNgplEl.onchange = function(e) { setNgpl(e.target.checked); };

  document.getElementById("btn-power").onclick = function(e) {
    e.stopPropagation();
    const pop = document.getElementById("pop-power");
    const willOpen = !pop.classList.contains("open");
    closePopovers();
    closeFillSheet();
    if (willOpen) pop.classList.add("open");
    updateMobileUiOcclusion();
  };
  document.getElementById("btn-power-done").onclick = closePopovers;

  document.getElementById("btn-dc").onclick = function(e) {
    e.stopPropagation();
    const pop = document.getElementById("pop-dc");
    const willOpen = !pop.classList.contains("open");
    closePopovers();
    closeFillSheet();
    if (willOpen) pop.classList.add("open");
    updateMobileUiOcclusion();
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
    document.getElementById("chk-tx").checked = state.txOn;
    document.getElementById("chk-anim").checked = state.animOn;
    document.getElementById("chk-plants").checked = state.plantsOn;
    document.getElementById("chk-plants-near").checked = state.plantsNearNgpl;
    document.getElementById("chk-dc").checked = state.dcOn;
    document.getElementById("chk-dc-near").checked = state.dcNearNgpl;
    const chkNgpl = document.getElementById("chk-ngpl");
    if (chkNgpl) chkNgpl.checked = state.ngplOn;
    const chkAuto = document.getElementById("chk-auto-refresh");
    if (chkAuto) chkAuto.checked = state.autoRefreshOn;
  }

  function dropAllOnIfBroken() {
    if (state.allOn && !(state.meteredOn && state.txOn && state.plantsOn)) {
      state.allOn = false;
    }
  }

  function setAllOn(on) {
    state.allOn = on;
    if (on) {
      state.meteredOn = true;
      state.estimatedOn = !!data.estimatedFlows;
      state.txOn = true;
      if (!state.plantsEverEnabled) {
        state.selectedFuels = new Set(FUEL_ORDER);
        state.plantsEverEnabled = true;
      }
      state.plantsOn = true;
      state.animOn = !REDUCED_MOTION;
      if (state.fillMode === "off") state.fillMode = "net_flow";
    } else {
      state.txOn = false;
      state.plantsOn = false;
    }
    syncLayerControls();
    renderFuelChips();
    updatePills();
    updateFreshnessUI();
    updateLegend();
    render();
    if (state.expandedInset) renderExpandedInset();
  }

  document.getElementById("chk-all-on").onchange = function(e) { setAllOn(e.target.checked); };
  document.getElementById("chk-metered").onchange = function(e) {
    state.meteredOn = e.target.checked;
    if (!state.meteredOn) { state.selectedFlow = null; }
    /* preserve user's Animate Flow Dots toggle when switching flows on/off */
    dropAllOnIfBroken();
    syncLayerControls(); updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-estimated").onchange = function(e) {
    if (!data.estimatedFlows) { e.target.checked = false; return; }
    state.estimatedOn = e.target.checked;
    syncLayerControls(); updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-tx").onchange = function(e) {
    state.txOn = e.target.checked;
    dropAllOnIfBroken();
    syncLayerControls(); updatePills(); updateLegend(); render();
    if (state.expandedInset) renderExpandedInset();
  };
  document.getElementById("chk-anim").onchange = function(e) {
    state.animOn = e.target.checked && !REDUCED_MOTION;
    if (state.animOn && !meteredShown()) state.meteredOn = true;
    syncLayerControls(); updatePills(); updateLegend(); render();
  };
  document.getElementById("chk-plants").onchange = function(e) {
    state.plantsOn = e.target.checked;
    if (state.plantsOn && !state.plantsEverEnabled) {
      state.selectedFuels = new Set(FUEL_ORDER);
      state.plantsEverEnabled = true;
    }
    dropAllOnIfBroken();
    syncLayerControls(); renderFuelChips(); updatePills(); updateLegend(); render();
    if (state.expandedInset) renderExpandedInset();
  };
  document.getElementById("chk-plants-near").onchange = function(e) {
    state.plantsNearNgpl = e.target.checked;
    if (state.plantsNearNgpl && !state.plantsOn) {
      state.plantsOn = true;
      if (!state.plantsEverEnabled) { state.selectedFuels = new Set(FUEL_ORDER); state.plantsEverEnabled = true; }
    }
    syncLayerControls(); renderFuelChips(); updatePills(); updateLegend(); render();
  };

  document.getElementById("pop-fuel-all").onclick = selectAllFuels;
  document.getElementById("pop-fuel-none").onclick = clearAllFuels;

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

  // Collapsible Legend & Flush-Right Tab (Spec Item 6)
  document.getElementById("btn-legend-toggle").onclick = function() { setLegendCollapsed(true, true); };
  document.getElementById("btn-legend-reopen").onclick = function() { setLegendCollapsed(false, true); };

  // Drawer controls
  document.getElementById("btn-drawer-close").onclick = closeDrawer;
  document.getElementById("drawer-backdrop").onclick = closeDrawer;
  document.getElementById("btn-drawer-back").onclick = function() {
    if (state.drawerHistory.length > 1) {
      state.drawerHistory.pop();
      openDrawer(state.drawerHistory[state.drawerHistory.length - 1], false);
    }
  };

  // Zoom controls
  document.getElementById("btn-zoom-in").onclick = function() { zoomAround(viewW * 0.5, viewH * 0.5, state.zoom + 0.5); };
  document.getElementById("btn-zoom-out").onclick = function() { zoomAround(viewW * 0.5, viewH * 0.5, state.zoom - 0.5); };
  document.getElementById("btn-zoom-reset").onclick = function() {
    if (state.expandedInset) closeExpandedInset();
    fitNorthAmerica();
    if (state.plantsOn) updateLegend();
    render();
  };

  // Small Inset click / keyboard expand (Spec Item 3)
  function bindSmallInset(elId, which) {
    const el = document.getElementById(elId);
    if (!el) return;
    el.onclick = function() { if (!state.insetsHiddenByZoom) openExpandedInset(which, el); };
    el.onkeydown = function(e) {
      if ((e.key === "Enter" || e.key === " ") && !state.insetsHiddenByZoom) {
        e.preventDefault();
        openExpandedInset(which, el);
      }
    };
  }
  bindSmallInset("inset-card-ak", "ak");
  bindSmallInset("inset-card-hi", "hi");

  // =========================================================================
  // v1.4.1 item 8: hide / swipe / restore Alaska & Hawaii insets
  // =========================================================================
  const LS_KEY_INSET_HIDDEN = "pg_ngpl_v141_inset_hidden";
  function readInsetHidden() {
    try {
      const v = JSON.parse(localStorage.getItem(LS_KEY_INSET_HIDDEN) || "{}");
      return { ak: !!v.ak, hi: !!v.hi };
    } catch (_) { return { ak: false, hi: false }; }
  }
  state.insetManualHidden = readInsetHidden();

  function saveInsetHidden() {
    try { localStorage.setItem(LS_KEY_INSET_HIDDEN, JSON.stringify(state.insetManualHidden)); } catch (_) {}
  }

  function applyInsetManualState() {
    const zoomHidden = state.insetsHiddenByZoom;
    for (const which of ["ak", "hi"]) {
      const card = document.getElementById("inset-card-" + which);
      const tab = document.getElementById("inset-restore-" + which);
      const hidden = !!state.insetManualHidden[which];
      if (card) {
        card.classList.toggle("manual-hidden", hidden);
        if (hidden) { card.setAttribute("aria-hidden", "true"); card.tabIndex = -1; }
        else if (!zoomHidden) { card.setAttribute("aria-hidden", "false"); card.tabIndex = 0; }
        card.style.transform = "";
        card.style.opacity = "";
      }
      if (tab) tab.hidden = !hidden || zoomHidden;
      const row = document.getElementById("btn-toggle-inset-" + which);
      const rowState = document.getElementById("inset-toggle-" + which + "-state");
      if (row) row.setAttribute("aria-pressed", hidden ? "false" : "true");
      if (rowState) rowState.textContent = hidden ? "HIDDEN" : "SHOWN";
    }
    positionInsetRestoreTabs();
  }

  function positionInsetRestoreTabs() {
    const stack = document.getElementById("inset-restore-stack");
    const ctrls = document.getElementById("map-controls");
    if (!stack || !ctrls) return;
    let top = ctrls.getBoundingClientRect().top;
    // immediately above the zoom controls, and never over an inset that is still shown
    for (const which of ["ak", "hi"]) {
      const card = document.getElementById("inset-card-" + which);
      if (!card || state.insetManualHidden[which] || state.insetsHiddenByZoom) continue;
      const cr = card.getBoundingClientRect();
      if (cr.height > 2 && cr.top < top) top = cr.top;
    }
    stack.style.bottom = Math.max(8, window.innerHeight - top + 8) + "px";
  }

  function setInsetManualHidden(which, hidden) {
    state.insetManualHidden[which] = !!hidden;
    saveInsetHidden();
    applyInsetManualState();
    renderInsets();
  }
  window.__applyInsetManualState = applyInsetManualState;

  for (const which of ["ak", "hi"]) {
    const hideBtn = document.getElementById("inset-hide-" + which);
    if (hideBtn) {
      hideBtn.addEventListener("click", function(e) {
        e.stopPropagation();
        e.preventDefault();
        setInsetManualHidden(which, true);
      });
      hideBtn.addEventListener("pointerdown", function(e) { e.stopPropagation(); });
    }
    const tab = document.getElementById("inset-restore-" + which);
    if (tab) tab.addEventListener("click", function() { setInsetManualHidden(which, false); });
    const row = document.getElementById("btn-toggle-inset-" + which);
    if (row) row.addEventListener("click", function() { setInsetManualHidden(which, !state.insetManualHidden[which]); });

    // Swipe / drag left to hide. Starts after 8 px; hides past 35% of width or a quick left flick.
    const card = document.getElementById("inset-card-" + which);
    if (card) {
      let drag = null;
      card.addEventListener("pointerdown", function(e) {
        if (e.target.closest && e.target.closest(".inset-hide")) return;
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), active: false };
      });
      card.addEventListener("pointermove", function(e) {
        if (!drag || drag.id !== e.pointerId) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.active && Math.hypot(dx, dy) > 8 && Math.abs(dx) > Math.abs(dy)) {
          drag.active = true;
          try { card.setPointerCapture(e.pointerId); } catch (_) {}
          card.classList.add("swiping");
        }
        if (drag.active) {
          card.style.transform = "translateX(" + Math.min(0, dx) + "px)";
          const w = card.getBoundingClientRect().width || 1;
          card.style.opacity = String(Math.max(0.25, 1 - Math.max(0, -dx) / w));
        }
      });
      const finish = function(e) {
        if (!drag || drag.id !== e.pointerId) return;
        const d = drag; drag = null;
        card.classList.remove("swiping");
        if (!d.active) return; // normal tap: click handler expands
        const dx = e.clientX - d.x;
        const dt = Math.max(1, performance.now() - d.t);
        const w = card.offsetWidth || 1;
        const flick = dx < -24 && (-dx / dt) > 0.5;
        card.dataset.swiped = "1";
        setTimeout(() => { delete card.dataset.swiped; }, 350);
        if (-dx > 0.35 * w || flick) setInsetManualHidden(which, true);
        else { card.style.transform = ""; card.style.opacity = ""; }
      };
      card.addEventListener("pointerup", finish);
      card.addEventListener("pointercancel", finish);
      card.addEventListener("click", function(e) {
        if (card.dataset.swiped) { e.stopImmediatePropagation(); e.preventDefault(); }
      }, true);
    }
  }
  applyInsetManualState();

  // Expanded Inset modal interactions (Spec Item 3 & Decision 7)
  document.getElementById("btn-inset-close").onclick = function(e) { e.stopPropagation(); closeExpandedInset(); };
  document.getElementById("inset-modal-title").onclick = function(e) { e.stopPropagation(); closeExpandedInset(); };
  document.getElementById("inset-modal-backdrop").onclick = function(e) {
    e.stopPropagation();
    if (e.target === this) closeExpandedInset();
  };
  const btnShowInsets = document.getElementById("btn-show-insets");
  if (btnShowInsets) btnShowInsets.onclick = function() {
    state.insetsHiddenByZoom = false;
    fitNorthAmerica();
    updateInsetZoomVisibility(true);
    updateMobileUiOcclusion();
    renderInsets();
    render();
  };
  document.getElementById("btn-inset-zoom-in").onclick = function(e) {
    e.stopPropagation();
    if (!state.expandedInset) return;
    state.expandedInset.zoom = Math.min(6, state.expandedInset.zoom * 1.4);
    renderExpandedInset();
  };
  document.getElementById("btn-inset-zoom-out").onclick = function(e) {
    e.stopPropagation();
    if (!state.expandedInset) return;
    state.expandedInset.zoom = Math.max(0.8, state.expandedInset.zoom / 1.4);
    renderExpandedInset();
  };

  // Expanded inset canvas: drag to pan, wheel to zoom, tap on plant (touch) inspects in footer, click/tap on land/water shrinks!
  let expDrag = null;
  expCanvas.addEventListener("pointerdown", function(e) {
    if (!state.expandedInset) return;
    expCanvas.setPointerCapture(e.pointerId);
    expDrag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, px: state.expandedInset.panX, py: state.expandedInset.panY, moved: false, ptype: e.pointerType };
  });
  expCanvas.addEventListener("pointermove", function(e) {
    if (!state.expandedInset) return;
    if (expDrag && expDrag.id === e.pointerId) {
      const dx = e.clientX - expDrag.sx, dy = e.clientY - expDrag.sy;
      if (Math.hypot(dx, dy) > 6) expDrag.moved = true;
      if (expDrag.moved) {
        state.expandedInset.panX = expDrag.px + dx;
        state.expandedInset.panY = expDrag.py + dy;
        renderExpandedInset();
      }
      return;
    }
    // Desktop hover over expanded inset plants shows tooltip
    if (e.pointerType === "mouse") {
      const r = expCanvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let hit = null;
      for (let i = cache.expandedVisiblePlants.length - 1; i >= 0; i--) {
        const h = cache.expandedVisiblePlants[i];
        if (Math.hypot(x - h.sx, y - h.sy) <= h.r) { hit = { type: "plant", item: h.item }; break; }
      }
      showTooltip(hit, e.clientX, e.clientY);
    }
  });
  expCanvas.addEventListener("pointerup", function(e) {
    e.stopPropagation();
    if (!state.expandedInset || !expDrag || expDrag.id !== e.pointerId) return;
    const wasMoved = expDrag.moved;
    const ptype = expDrag.ptype;
    expDrag = null;
    if (wasMoved) return; // Dragging never shrinks it

    if (ptype === "touch") {
      const r = expCanvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let hitPlant = null;
      for (let i = cache.expandedVisiblePlants.length - 1; i >= 0; i--) {
        const h = cache.expandedVisiblePlants[i];
        if (Math.hypot(x - h.sx, y - h.sy) <= h.r + 4) { hitPlant = h.item; break; }
      }
      if (hitPlant && (!state.expandedInset.inspected || state.expandedInset.inspected.name !== hitPlant.name)) {
        state.expandedInset.inspected = hitPlant;
        const foot = document.getElementById("inset-modal-foot");
        if (foot) foot.textContent = hitPlant.name + " · " + (hitPlant.fuel === "Natural Gas" ? "Natural Gas Plant" : hitPlant.fuel) + " · " + fmtNum(hitPlant.mw) + " MW · " + (hitPlant.operator || "");
        return;
      }
    }
    // Second tap on land/water (or desktop click) shrinks back to small inset!
    tooltip.classList.remove("visible");
    closeExpandedInset();
  });
  expCanvas.addEventListener("wheel", function(e) {
    if (!state.expandedInset) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 0.85;
    state.expandedInset.zoom = Math.max(0.8, Math.min(6, state.expandedInset.zoom * factor));
    renderExpandedInset();
  }, { passive: false });

  // Scrubber + LATEST button
  const scrubRange = document.getElementById("scrub-range");
  scrubRange.oninput = function() {
    state.frameIdx = Number(scrubRange.value);
    const defIdx = data.eia ? data.eia.default_frame_index : state.frameIdx;
    state.isReplay = (state.frameIdx !== defIdx);
    updateKPIs();
    updateFreshnessUI();
    updateLegend();
    render();
  };
  document.getElementById("btn-scrub-latest").onclick = function() {
    if (state.playing) {
      state.playing = false;
      clearInterval(state.playTimer);
      document.getElementById("btn-play").innerHTML = "&#9654;";
    }
    if (data.eia && data.eia.default_frame_index != null) {
      state.frameIdx = data.eia.default_frame_index;
      scrubRange.value = String(state.frameIdx);
    }
    state.isReplay = false;
    updateKPIs();
    updateFreshnessUI();
    updateLegend();
    render();
  };
  document.getElementById("btn-play").onclick = function() {
    state.playing = !state.playing;
    document.getElementById("btn-play").innerHTML = state.playing ? "&#10074;&#10074;" : "&#9654;";
    if (state.playing) {
      state.isReplay = true;
      state.playTimer = setInterval(function() {
        state.frameIdx = (state.frameIdx + 1) % data.eia.frames.length;
        scrubRange.value = String(state.frameIdx);
        updateKPIs();
        updateFreshnessUI();
        render();
      }, 650);
    } else {
      clearInterval(state.playTimer);
    }
  };

  // Global Escape key
  window.addEventListener("keydown", function(e) {
    if (e.key !== "Escape") return;
    if (state.expandedInset) { closeExpandedInset(); return; }
    if (!document.getElementById("fill-sheet").hidden) { closeFillSheet(); return; }
    if (document.getElementById("drawer").classList.contains("open")) { closeDrawer(); return; }
    closePopovers();
  });

  window.addEventListener("resize", resize);

  const eiaKeyUI = window.installPowerGridEiaKeyUI ? window.installPowerGridEiaKeyUI({
    state,
    closePopovers: function() {
      document.getElementById("pop-power").classList.remove("open");
      document.getElementById("pop-dc").classList.remove("open");
    },
    closeDrawer,
    onKeyChanged: async function(ev) {
      if (ev && ev.action === "saved") {
        await refreshLiveData();
      } else if (ev && ev.action === "removed") {
        dropBrowserEiaData();
        updateKPIs();
        updatePills();
        updateFreshnessUI();
        updateLegend();
        render();
        if (state.expandedInset) renderExpandedInset();
      } else {
        updateFreshnessUI();
      }
    }
  }) : null;

  const fbLinkEl = document.getElementById("fill-fresh-fallback-link");
  if (fbLinkEl && eiaKeyUI) {
    fbLinkEl.onclick = function(e) {
      e.stopPropagation();
      eiaKeyUI.openPanel({ blocking: false });
    };
  }

  // v1.5.0 Night Refresh: header readability gradient and quiet credits
  (function initNightRefresh() {
    const hud = document.getElementById("hud-top");
    const shade = document.getElementById("header-shade");
    const credit = document.getElementById("map-credits");
    const replay = document.getElementById("scrubber");
    let queued = false;

    function visible(el) {
      if (!el || el.hidden) return false;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || (el.classList.contains("collapsed") && el.id === "legend")) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 2 && r.height >= 2;
    }

    function layout() {
      queued = false;
      const h = hud.getBoundingClientRect();
      let bottom = h.bottom;
      // Keep every header line, including freshness, inside the 90% area.
      for (const el of hud.querySelectorAll(".brand-pill, .kpi-pill, #fill-freshness-line, #btn-map-fill-mobile")) {
        if (visible(el)) bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
      }
      bottom = Math.ceil(bottom);
      const shadeH = (bottom + 32) + "px";
      if (shade.style.height !== shadeH) {
        shade.style.height = shadeH;
        shade.style.setProperty("--header-solid", bottom + "px");
      }

      if (window.innerWidth <= 600) {
        credit.hidden = true;
        return;
      }
      credit.hidden = false;
      const hasReplay = visible(replay);
      let cx = window.innerWidth / 2;
      let textBottom = window.innerHeight - 24;
      if (hasReplay) {
        const r = replay.getBoundingClientRect();
        // Use layout height so the replay bar's opening animation does not affect placement.
        const top = parseFloat(getComputedStyle(replay).bottom);
        cx = r.left + r.width / 2;
        textBottom = window.innerHeight - top - replay.offsetHeight - 8;
      }
      const text = credit.querySelector("span");
      const cr = credit.getBoundingClientRect();
      const tr = text.getBoundingClientRect();
      const offset = tr.bottom - cr.top;
      credit.style.left = cx + "px";
      credit.style.top = (textBottom - offset) + "px";

      if (window.innerWidth <= 900) {
        const c = credit.getBoundingClientRect();
        let fits = c.left >= 8 && c.right <= window.innerWidth - 8 && c.top >= 8;
        const neighbors = ["hud-top", "map-controls", "legend", "btn-legend-reopen", "inset-card-ak", "inset-card-hi", "inset-restore-ak", "inset-restore-hi", "unreachable-banner"];
        for (const id of neighbors) {
          const el = document.getElementById(id);
          if (!visible(el)) continue;
          const r = el.getBoundingClientRect();
          const gap = 8;
          // Check the visible credit, which must keep 8 px from neighboring controls.
          const v = text.getBoundingClientRect();
          if (v.left < r.right + gap && v.right > r.left - gap &&
              v.top < r.bottom + gap && v.bottom > r.top - gap) {
            fits = false;
          }
        }
        credit.hidden = !fits;
      }
    }

    function schedule() {
      if (!queued) {
        queued = true;
        requestAnimationFrame(layout);
      }
    }

    credit.onclick = function() {
      closePopovers();
      state.drawerOpenerEl = credit;
      openDrawer({ type: "sources" });
    };

    const ro = new ResizeObserver(schedule);
    ro.observe(hud);
    ro.observe(replay);
    const mo = new MutationObserver(schedule);
    const targets = [hud, replay, document.getElementById("legend"), document.getElementById("btn-legend-reopen"),
      document.getElementById("inset-stack"), document.getElementById("inset-card-ak"), document.getElementById("inset-card-hi"),
      document.getElementById("inset-restore-ak"), document.getElementById("inset-restore-hi"),
      document.getElementById("map-controls"), document.getElementById("unreachable-banner")];
    for (const el of targets) {
      if (!el) continue;
      ro.observe(el);
      mo.observe(el, { attributes: true, attributeFilter: ["class", "hidden", "style"] });
    }
    mo.observe(hud, { subtree: true, childList: true, characterData: true });
    window.addEventListener("resize", schedule);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);
    layout();
  })();

  window.__APP__ = {
    version: "1.5.0", setPriceUnit, fmtPrice, eiaKeyUI,
    state, cache, data,
    albers: NA_PROJ,
    magnification,
    netFlowClass,
    LANE_B_ORDER,
    LANE_B_OPERATORS,
    getRegionDemandAndStrain,
    getRegionCarbon,
    getRegionFeedHealth,
    getRegionPrice,
    getRegionLabelFreshness, PRICE_BANDS, CARBON_BANDS,
    getActiveFillFreshness,
    fmtAgeShort,
    pjmDelayInfo,
    setFillMode,
    setAutoRefresh,
    refreshLiveData,
    openExpandedInset,
    closeExpandedInset,
    setLegendCollapsed,
    selectAllFuels,
    clearAllFuels,
    toggleFuel,
    openDrawer, closeDrawer, jumpToNgplSegment,
    updatePills, updateLegend, updateKPIs, updateFreshnessUI, render, fitNorthAmerica,
  };

  resize();
  loadAll().then(function() {
    if (eiaKeyUI && eiaKeyUI.maybePromptFirstLaunch) eiaKeyUI.maybePromptFirstLaunch();
  }).catch(function(err) { console.error("Dashboard load error:", err); });
})();
