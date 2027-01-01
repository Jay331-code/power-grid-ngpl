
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
