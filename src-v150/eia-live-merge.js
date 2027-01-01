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
