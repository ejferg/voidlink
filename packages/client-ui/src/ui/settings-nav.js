/**
 * Deterministic 2-Zone (rowIndex, colIndex) Settings Navigation Controller (Chrome 85 safe)
 *
 * Combines deterministic row/column indexing (zero geometric raycasting) with
 * direct-control focus visuals matching Quick Settings 1:1:
 *  - Zone 1 (Left Rail): `.settings-category[data-settings-tab="<id>"]`
 *      * Up / Down: switches category panel live while preserving focus on the tab.
 *      * Right OR A / Enter: focuses rowIndex = 0's direct control (and resets scrollTop = 0).
 *      * B / Back: returns false so caller exits Settings.
 *
 *  - Zone 2 (Right Column): `.setting-row[data-setting-row-index="0..N"]`
 *      * Outer `.setting-row` gets `.is-row-active` subtle surface elevation.
 *      * Direct focus lands on the inner widget itself:
 *          - segment: active `.oneui-seg-btn` (Left/Right moves colIndex 0..M-1;
 *                     A selects focused pill; Left at colIndex 0 -> Left Rail).
 *          - switch:  `.oneui-switch` (A toggles; Left -> Left Rail).
 *          - action:  inner `<button>` (A activates; Left -> Left Rail).
 *          - slider:  `<input type="range">` (Left/Right steps slider; B -> Left Rail).
 *          - readonly: whole `.setting-row` card (Left/B -> Left Rail; A refreshes if wired).
 *      * Up / Down from ANY control moves deterministically to rowIndex - 1 / + 1
 *        and focuses that row's primary control (resetting scrollTop = 0 on rowIndex 0).
 *      * B / Back anywhere in Right Column returns focus to the active Left Category pill.
 */

import { focusElementWithRing } from "../input/index.js";

function dispatchInputEvent(el) {
  try {
    el.dispatchEvent(new Event("input", { bubbles: true }));
  } catch (_err) {
    const ev = document.createEvent("Event");
    ev.initEvent("input", true, true);
    el.dispatchEvent(ev);
  }
}

function instantScrollRowIntoView(el) {
  if (!el || typeof el.scrollIntoView !== "function") return;
  try {
    el.scrollIntoView({ behavior: "auto", block: "nearest", inline: "nearest" });
  } catch (_err) {
    try {
      el.scrollIntoView(false);
    } catch (_err2) {}
  }
}

/**
 * Pure row-index stepper (exported for direct unit testing).
 */
export function computeNextSettingsRowIndex(currentIndex, totalRows, direction) {
  if (totalRows <= 0) return -1;
  const cur = Math.min(totalRows - 1, Math.max(0, Number(currentIndex) || 0));
  if (direction === "up") return Math.max(0, cur - 1);
  if (direction === "down") return Math.min(totalRows - 1, cur + 1);
  return cur;
}

export function createSettingsNavigator(options) {
  const opts = options || {};
  const settingsScreen = opts.settingsScreen;
  const topBackButton = opts.topBackButton || null;
  const isSettingsActive = opts.isSettingsActive || function () { return false; };
  const onCategoryChanged = opts.onCategoryChanged || function () {};
  const onRowFocusChange = opts.onRowFocusChange || function () {};
  const onRefreshController = opts.onRefreshController || function () {};

  let activeTabId = "video";
  let activeRowEl = null;

  function setActiveRowHighlight(rowEl) {
    if (activeRowEl && activeRowEl !== rowEl && activeRowEl.classList) {
      activeRowEl.classList.remove("is-row-active");
    }
    if (rowEl && rowEl.classList) {
      rowEl.classList.add("is-row-active");
    }
    activeRowEl = rowEl || null;
  }

  // Cache tab buttons, panels, and per-panel rows once to avoid querySelectorAll on every D-pad press.
  const cachedTabs = settingsScreen
    ? Array.prototype.slice.call(settingsScreen.querySelectorAll(".settings-category[data-settings-tab]"))
    : [];
  const cachedTabById = {};
  for (let t = 0; t < cachedTabs.length; t += 1) {
    cachedTabById[cachedTabs[t].getAttribute("data-settings-tab")] = cachedTabs[t];
  }
  const cachedPanels = settingsScreen
    ? Array.prototype.slice.call(settingsScreen.querySelectorAll(".settings-panel[data-settings-panel]"))
    : [];
  const cachedPanelById = {};
  const cachedRowsById = {};
  for (let p = 0; p < cachedPanels.length; p += 1) {
    const pid = cachedPanels[p].getAttribute("data-settings-panel");
    cachedPanelById[pid] = cachedPanels[p];
    cachedRowsById[pid] = Array.prototype.slice.call(cachedPanels[p].querySelectorAll(".setting-row"));
  }
  const cachedScroller = settingsScreen ? settingsScreen.querySelector(".settings-content") : null;

  function resetScrollToTop() {
    if (!cachedScroller) return;
    cachedScroller.scrollTop = 0;
  }

  function getTabButtons() {
    return cachedTabs;
  }

  function getTabButton(tabId) {
    return tabId ? cachedTabById[String(tabId)] || null : null;
  }

  function getActiveRows() {
    const panel = cachedPanelById[String(activeTabId)];
    if (!panel || panel.hidden) return [];
    return cachedRowsById[String(activeTabId)] || [];
  }

  function getEnabledSegments(rowEl) {
    return Array.prototype.slice
      .call(rowEl.querySelectorAll(".oneui-seg-btn"))
      .filter(function (btn) {
        return !btn.disabled && btn.getAttribute("aria-disabled") !== "true";
      });
  }

  function getPrimaryControlForRow(rowEl) {
    if (!rowEl) return null;
    const kind = rowEl.getAttribute("data-row-kind") || "";
    if (kind === "segment") {
      const segs = getEnabledSegments(rowEl);
      if (segs.length === 0) return rowEl;
      for (let i = 0; i < segs.length; i += 1) {
        if (segs[i].classList.contains("is-active")) {
          return segs[i];
        }
      }
      return segs[0];
    }
    if (kind === "switch") {
      return rowEl.querySelector(".oneui-switch") || rowEl;
    }
    if (kind === "action") {
      return rowEl.querySelector("button") || rowEl;
    }
    if (kind === "slider") {
      return rowEl.querySelector('input[type="range"]') || rowEl;
    }
    return rowEl;
  }

  function focusRowControl(rowEl, explicitControl) {
    if (!rowEl) return false;
    const targetControl = explicitControl || getPrimaryControlForRow(rowEl);
    setActiveRowHighlight(rowEl);
    focusElementWithRing(targetControl);
    const idx = Number(rowEl.getAttribute("data-setting-row-index"));
    if (idx === 0) {
      resetScrollToTop();
    } else {
      instantScrollRowIntoView(rowEl);
    }
    onRowFocusChange(rowEl);
    return true;
  }

  function selectCategory(tabId, focusMode) {
    const targetTab = getTabButton(tabId) || cachedTabs[0];
    if (!targetTab) return false;
    activeTabId = targetTab.getAttribute("data-settings-tab") || "video";

    for (let i = 0; i < cachedTabs.length; i += 1) {
      const isSel = cachedTabs[i] === targetTab;
      cachedTabs[i].classList.toggle("is-selected", isSel);
      cachedTabs[i].setAttribute("aria-selected", isSel ? "true" : "false");
    }

    for (let p = 0; p < cachedPanels.length; p += 1) {
      cachedPanels[p].hidden = cachedPanels[p].getAttribute("data-settings-panel") !== activeTabId;
    }

    onCategoryChanged(activeTabId);

    if (focusMode === "tab") {
      setActiveRowHighlight(null);
      focusElementWithRing(targetTab);
      resetScrollToTop();
      onRowFocusChange(null);
    } else if (focusMode === "first-row") {
      return focusRightColumn(0);
    }
    return true;
  }

  function focusActiveTab() {
    const tab = getTabButton(activeTabId) || getTabButtons()[0];
    if (!tab) return false;
    setActiveRowHighlight(null);
    onRowFocusChange(null);
    return focusElementWithRing(tab);
  }

  function focusRightColumn(rowIndex) {
    const rows = getActiveRows();
    if (rows.length === 0) {
      return focusActiveTab();
    }
    const idx =
      typeof rowIndex === "number" && isFinite(rowIndex)
        ? Math.min(rows.length - 1, Math.max(0, rowIndex))
        : 0;
    return focusRowControl(rows[idx], null);
  }

  function stepRowSlider(rowEl, direction) {
    const slider = rowEl.querySelector('input[type="range"]');
    if (!slider) return false;
    const min = Number(slider.min);
    const max = Number(slider.max);
    const step = Number(slider.step) || 1;
    const cur = Number(slider.value);
    const delta = direction === "right" ? step : -step;
    const next = Math.min(
      isFinite(max) ? max : 100,
      Math.max(isFinite(min) ? min : 0, (isFinite(cur) ? cur : 0) + delta)
    );
    if (next !== cur) {
      slider.value = String(next);
      dispatchInputEvent(slider);
    }
    focusRowControl(rowEl, slider);
    return true;
  }

  function moveSegmentFocus(rowEl, activeControl, direction) {
    const segs = getEnabledSegments(rowEl);
    if (segs.length === 0) return false;
    let colIdx = segs.indexOf(activeControl);
    if (colIdx < 0) {
      colIdx = segs.findIndex(function (b) { return b.classList.contains("is-active"); });
      if (colIdx < 0) colIdx = 0;
    }
    if (direction === "left") {
      if (colIdx === 0) {
        return focusActiveTab();
      }
      return focusRowControl(rowEl, segs[colIdx - 1]);
    }
    if (direction === "right") {
      if (colIdx < segs.length - 1) {
        return focusRowControl(rowEl, segs[colIdx + 1]);
      }
      return focusRowControl(rowEl, segs[colIdx]);
    }
    return false;
  }

  function activateRowControl(rowEl, activeControl) {
    if (!rowEl) return false;
    const kind = rowEl.getAttribute("data-row-kind") || "";
    if (kind === "segment") {
      const targetSeg =
        activeControl && activeControl.classList && activeControl.classList.contains("oneui-seg-btn")
          ? activeControl
          : getPrimaryControlForRow(rowEl);
      if (targetSeg && typeof targetSeg.click === "function") {
        targetSeg.click();
      }
      focusRowControl(rowEl, targetSeg);
      return true;
    }
    if (kind === "switch") {
      const sw = rowEl.querySelector(".oneui-switch");
      if (sw) sw.click();
      focusRowControl(rowEl, sw);
      return true;
    }
    if (kind === "action") {
      const btn = rowEl.querySelector("button");
      if (btn) btn.click();
      return true;
    }
    if (kind === "readonly" && rowEl.getAttribute("data-readonly-action") === "refresh-controller") {
      onRefreshController(rowEl);
      focusRowControl(rowEl, rowEl);
      return true;
    }
    // slider / other readonly: safe no-op, keep focus cleanly on control
    focusRowControl(rowEl, activeControl || getPrimaryControlForRow(rowEl));
    return true;
  }

  function handleDirection(direction) {
    if (!isSettingsActive()) return false;
    const active = document.activeElement;

    if (topBackButton && active === topBackButton) {
      if (direction === "down") {
        focusActiveTab();
        return true;
      }
      return true;
    }

    // Zone 1: Left Category Rail
    const tabBtn =
      active && active.closest ? active.closest(".settings-category[data-settings-tab]") : null;
    if (tabBtn) {
      const tabs = getTabButtons();
      const tabIdx = tabs.indexOf(tabBtn);
      if (direction === "up") {
        if (tabIdx > 0) {
          selectCategory(tabs[tabIdx - 1].getAttribute("data-settings-tab"), "tab");
        } else if (topBackButton && !topBackButton.hidden) {
          setActiveRowHighlight(null);
          onRowFocusChange(null);
          focusElementWithRing(topBackButton);
        }
        return true;
      }
      if (direction === "down") {
        if (tabIdx >= 0 && tabIdx < tabs.length - 1) {
          selectCategory(tabs[tabIdx + 1].getAttribute("data-settings-tab"), "tab");
        }
        return true;
      }
      if (direction === "right") {
        selectCategory(tabBtn.getAttribute("data-settings-tab"), "first-row");
        return true;
      }
      return true;
    }

    // Zone 2: Right Column (either direct inner control OR readonly `.setting-row`)
    const rowEl = active && active.closest ? active.closest(".setting-row") : null;
    if (rowEl && settingsScreen.contains(rowEl)) {
      const rows = getActiveRows();
      const curIdx = rows.indexOf(rowEl);
      if (direction === "up" || direction === "down") {
        const nextIdx = computeNextSettingsRowIndex(curIdx, rows.length, direction);
        if (nextIdx >= 0 && rows[nextIdx]) {
          focusRowControl(rows[nextIdx], null);
        }
        return true;
      }
      const kind = rowEl.getAttribute("data-row-kind") || "";
      if (kind === "slider") {
        return stepRowSlider(rowEl, direction);
      }
      if (kind === "segment") {
        return moveSegmentFocus(rowEl, active, direction);
      }
      // switch / action / readonly: Left returns directly to active Left Category pill
      if (direction === "left") {
        focusActiveTab();
        return true;
      }
      return true;
    }

    // Orphaned focus fallback
    focusActiveTab();
    return true;
  }

  function handleConfirm(activeEl) {
    if (!isSettingsActive()) return false;
    const active = activeEl || document.activeElement;
    if (topBackButton && active === topBackButton) {
      topBackButton.click();
      return true;
    }
    const tabBtn =
      active && active.closest ? active.closest(".settings-category[data-settings-tab]") : null;
    if (tabBtn) {
      selectCategory(tabBtn.getAttribute("data-settings-tab"), "first-row");
      return true;
    }
    const rowEl = active && active.closest ? active.closest(".setting-row") : null;
    if (rowEl && settingsScreen.contains(rowEl)) {
      return activateRowControl(rowEl, active);
    }
    focusActiveTab();
    return true;
  }

  function handleBack() {
    if (!isSettingsActive()) return false;
    const active = document.activeElement;
    const rowEl = active && active.closest ? active.closest(".setting-row") : null;
    if (rowEl && settingsScreen.contains(rowEl)) {
      focusActiveTab();
      return true;
    }
    return false;
  }

  function wireDomInteractions() {
    if (!settingsScreen) return;
    const tabs = getTabButtons();
    for (let i = 0; i < tabs.length; i += 1) {
      (function (tab) {
        tab.addEventListener("click", function () {
          const id = tab.getAttribute("data-settings-tab");
          selectCategory(id, "tab");
        });
      })(tabs[i]);
    }
    settingsScreen.addEventListener("click", function (ev) {
      const row = ev.target && ev.target.closest ? ev.target.closest(".setting-row") : null;
      if (!row) return;
      const segBtn = ev.target && ev.target.closest ? ev.target.closest(".oneui-seg-btn") : null;
      const ctrl = segBtn || getPrimaryControlForRow(row);
      setActiveRowHighlight(row);
      focusElementWithRing(ctrl);
      onRowFocusChange(row);
    });
  }

  wireDomInteractions();

  return {
    getActiveTabId: function () { return activeTabId; },
    selectCategory: selectCategory,
    focusActiveTab: focusActiveTab,
    focusRightColumn: focusRightColumn,
    focusRowControl: focusRowControl,
    handleDirection: handleDirection,
    handleConfirm: handleConfirm,
    handleBack: handleBack,
  };
}
