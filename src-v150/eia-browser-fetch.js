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
