/**
 * Controller-Native Option Picker & Context Action Modal (Chrome 85 safe)
 *
 * Uses unified monochrome 1.85px-stroke SVG icons from src/ui/icons.js for
 * option icons and selection checkmarks (zero raw Unicode symbols).
 */

import { focusElementWithRing } from "../input/index.js";
import { ICON_PATHS, renderIcon } from "../ui/icons.js";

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

      const iconSvg = opt.icon && ICON_PATHS[opt.icon] ? renderIcon(opt.icon, 20) : "";
      const checkSvg = isSelected ? renderIcon("check", 18) : "";
      btn.innerHTML =
        '<span class="picker-option-left">' +
        (iconSvg ? '<span class="picker-option-icon" aria-hidden="true">' + iconSvg + "</span>" : "") +
        '<span class="picker-option-label"></span>' +
        "</span>" +
        '<span class="picker-option-check" aria-hidden="true">' + checkSvg + "</span>";
      btn.querySelector(".picker-option-label").textContent = String(opt.label);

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
