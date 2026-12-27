/**
 * Controller-Native Option Picker Overlay (Chrome 85 safe, zero native <select>)
 *
 * Replaces native <select> dropdowns across VoidLink Toolbox, Settings,
 * Controller Remapper, and Host Editor so pressing A / Enter / Click opens a
 * DOM option list that:
 *  - Traps D-pad Up/Down & arrow keys strictly inside the open option list
 *  - Highlights the active value with a checkmark
 *  - Selects & closes on A / Enter / Click, restoring focus to the trigger button
 *  - Cancels & restores focus to the trigger button on B / Escape / Tizen 10009
 *    WITHOUT closing the parent Toolbox / Remapper / Settings modal!
 */

import { focusElementWithRing } from "../input/index.js";

export function updatePickerTriggerLabel(buttonEl, labelText) {
  if (!buttonEl) return;
  const valSpan = buttonEl.querySelector(".picker-trigger-value");
  if (valSpan) {
    valSpan.textContent = String(labelText || "-");
  } else {
    buttonEl.textContent = String(labelText || "-");
  }
}

export function createPickerController(rootEl) {
  let isOpen = false;
  let restoreFocusEl = null;
  let currentOnSelect = null;

  function close(shouldRestoreFocus) {
    if (!isOpen) return false;
    isOpen = false;
    const prevEl = restoreFocusEl;
    restoreFocusEl = null;
    currentOnSelect = null;
    if (rootEl) {
      rootEl.hidden = true;
      const listEl = rootEl.querySelector("#picker-options-list");
      if (listEl) listEl.innerHTML = "";
    }
    if (shouldRestoreFocus !== false && prevEl) {
      focusElementWithRing(prevEl);
    }
    return true;
  }

  function open(config) {
    if (!rootEl || !config) return;
    const titleEl = rootEl.querySelector("#picker-heading");
    const listEl = rootEl.querySelector("#picker-options-list");
    if (!listEl) return;

    restoreFocusEl = config.triggerEl || document.activeElement || null;
    currentOnSelect = typeof config.onSelect === "function" ? config.onSelect : null;

    if (titleEl) {
      titleEl.textContent = String(config.title || "Select option");
    }

    listEl.innerHTML = "";
    const options = Array.isArray(config.options) ? config.options : [];
    const currentValue = String(config.value);
    let selectedBtn = null;

    for (let i = 0; i < options.length; i += 1) {
      const opt = options[i];
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = String(opt.value) === currentValue;
      btn.className = "picker-option focusable" + (isSelected ? " is-selected" : "");
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(isSelected));
      btn.innerHTML =
        '<span class="picker-option-label"></span>' +
        '<span class="picker-option-check" aria-hidden="true"></span>';
      btn.querySelector(".picker-option-label").textContent = String(opt.label);
      btn.querySelector(".picker-option-check").textContent = isSelected ? "✓" : "";

      btn.addEventListener("click", function () {
        const handler = currentOnSelect;
        close(true);
        if (handler) {
          handler(opt.value, opt);
        }
      });

      listEl.appendChild(btn);
      if (isSelected) {
        selectedBtn = btn;
      }
    }

    isOpen = true;
    rootEl.hidden = false;

    const firstTarget = selectedBtn || listEl.querySelector(".picker-option");
    if (firstTarget) {
      focusElementWithRing(firstTarget);
    }
  }

  if (rootEl) {
    rootEl.addEventListener("click", function (ev) {
      if (ev.target === rootEl) {
        close(true);
      }
    });
  }

  return {
    open: open,
    close: function () { return close(true); },
    isOpen: function () { return isOpen; },
  };
}
