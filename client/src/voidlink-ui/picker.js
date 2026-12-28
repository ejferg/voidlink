/**
 * Controller-Native Option Picker & Context Action Modal (Chrome 85 safe)
 *
 * Renders One UI dark slate squircle action rows with optional left SVG icons
 * and danger styling (e.g., Remove Host), zero native scrollbars, and clean
 * D-pad trapping + focus restoration on B / Escape / Tizen 10009.
 */

import { focusElementWithRing } from "../input/index.js";

const OPTION_ICONS = {
  settings:
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="3"></circle>' +
    '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>' +
    "</svg>",
  trash:
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<polyline points="3 6 5 6 21 6"></polyline>' +
    '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>' +
    '<path d="M10 11v6"></path><path d="M14 11v6"></path>' +
    '<path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>' +
    "</svg>",
};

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
    const currentValue = config.value !== undefined && config.value !== null ? String(config.value) : "";
    let selectedBtn = null;

    for (let i = 0; i < options.length; i += 1) {
      const opt = options[i];
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = currentValue !== "" && String(opt.value) === currentValue;
      const isDanger = Boolean(opt.danger);
      btn.className =
        "picker-option focusable" +
        (isSelected ? " is-selected" : "") +
        (isDanger ? " is-danger" : "");
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(isSelected));

      const iconSvg = opt.icon && OPTION_ICONS[opt.icon] ? OPTION_ICONS[opt.icon] : "";
      btn.innerHTML =
        '<span class="picker-option-left">' +
        (iconSvg ? '<span class="picker-option-icon" aria-hidden="true">' + iconSvg + "</span>" : "") +
        '<span class="picker-option-label"></span>' +
        "</span>" +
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
    close: function (shouldRestore) { return close(shouldRestore); },
    isOpen: function () { return isOpen; },
  };
}
