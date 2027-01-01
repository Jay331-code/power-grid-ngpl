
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
