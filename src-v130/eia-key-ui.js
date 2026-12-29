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
