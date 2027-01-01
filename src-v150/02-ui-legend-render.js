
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
