/**
 * 4-Column PC Shortcut Toolbox Modal (One UI Tizen 2026 × VoidLink TV)
 *
 * All 12 tiles use unified 22x22 monochrome 1.85px-stroke SVGs from src/ui/icons.js
 * (zero emojis or raw Unicode symbols). Strictly Chrome 85 safe.
 */

import { focusElementWithRing } from "../input/index.js";
import { renderIcon } from "../ui/icons.js";

export const PC_SHORTCUTS = [
  { id: "win", title: "WIN", badge: "META", icon: "window-grid", codes: ["MetaLeft"] },
  { id: "esc", title: "ESC", badge: "ESC", icon: "corner-up-left", codes: ["Escape"] },
  { id: "f11", title: "F11", badge: "FULL", icon: "maximize", codes: ["F11"] },
  { id: "taskmgr", title: "Task Manager", badge: "CTRL+SHIFT+ESC", icon: "zap", codes: ["ControlLeft", "ShiftLeft", "Escape"] },
  { id: "alt-f4", title: "Close Window", badge: "ALT+F4", icon: "x", codes: ["AltLeft", "F4"], danger: true },
  { id: "win-d", title: "Switch Desktop", badge: "WIN+D", icon: "monitor", codes: ["MetaLeft", "KeyD"] },
  { id: "steam", title: "Steam Overlay", badge: "SHIFT+TAB", icon: "layers", codes: ["ShiftLeft", "Tab"] },
  { id: "gamebar", title: "Xbox Game Bar", badge: "WIN+G", icon: "sparkle", codes: ["MetaLeft", "KeyG"] },
];

export function createPcToolbox(options) {
  const opts = options || {};
  const rootEl = opts.rootEl;

  let isOpen = false;
  let runtimeState = {
    showHud: false,
    profileLabel: "Standard / Xbox",
    appTitle: "Stream",
  };

  function render() {
    if (!rootEl) return;
    const subEl = rootEl.querySelector("#pc-toolbox-sub");
    const sessionGrid = rootEl.querySelector("#pc-toolbox-session-grid");
    const keysGrid = rootEl.querySelector("#pc-toolbox-keys-grid");

    if (subEl) {
      subEl.textContent = (runtimeState.appTitle || "Stream") + " • Quick controls & Windows key shortcuts";
    }

    if (sessionGrid) {
      sessionGrid.innerHTML = "";
      const sessionTiles = [
        {
          id: "switch-profile",
          title: "Switch Profile",
          badge: runtimeState.profileLabel || "Profile",
          icon: "gamepad",
          active: false,
          danger: false,
        },
        {
          id: "soft-keyboard",
          title: "Soft Keyboard",
          badge: "TYPE",
          icon: "keyboard",
          active: false,
          danger: false,
        },
        {
          id: "telemetry-hud",
          title: "Telemetry HUD",
          badge: runtimeState.showHud ? "ON" : "OFF",
          icon: "bar-chart",
          active: runtimeState.showHud,
          danger: false,
        },
        {
          id: "quit-app",
          title: "Disconnect & Quit App",
          badge: "EXIT",
          icon: "power",
          active: false,
          danger: true,
        },
      ];

      sessionTiles.forEach(function (tile) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className =
          "pc-tile focusable" +
          (tile.active ? " is-active" : "") +
          (tile.danger ? " is-danger" : "");
        btn.innerHTML =
          '<span class="pc-tile-top"><span class="pc-tile-icon" aria-hidden="true">' +
          renderIcon(tile.icon, 22) +
          '</span><span class="pc-tile-badge"></span></span>' +
          '<span class="pc-tile-title"></span>';
        btn.querySelector(".pc-tile-badge").textContent = tile.badge;
        btn.querySelector(".pc-tile-title").textContent = tile.title;
        btn.addEventListener("click", function () {
          if (tile.id === "switch-profile" && opts.onSwitchProfile) {
            close();
            opts.onSwitchProfile();
          } else if (tile.id === "soft-keyboard" && opts.onOpenSoftKeyboard) {
            close();
            opts.onOpenSoftKeyboard();
          } else if (tile.id === "telemetry-hud" && opts.onToggleHud) {
            opts.onToggleHud();
          } else if (tile.id === "quit-app" && opts.onQuitApp) {
            close();
            opts.onQuitApp();
          }
        });
        sessionGrid.appendChild(btn);
      });
    }

    if (keysGrid) {
      keysGrid.innerHTML = "";
      PC_SHORTCUTS.forEach(function (sc) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pc-tile focusable" + (sc.danger ? " is-danger" : "");
        btn.innerHTML =
          '<span class="pc-tile-top"><span class="pc-tile-icon" aria-hidden="true">' +
          renderIcon(sc.icon, 22) +
          '</span><span class="pc-tile-badge"></span></span>' +
          '<span class="pc-tile-title"></span>';
        btn.querySelector(".pc-tile-badge").textContent = sc.badge;
        btn.querySelector(".pc-tile-title").textContent = sc.title;
        btn.addEventListener("click", function () {
          if (opts.onSendShortcut) {
            opts.onSendShortcut(sc);
          }
          close();
        });
        keysGrid.appendChild(btn);
      });
    }
  }

  function wireStatic() {
    if (!rootEl) return;
    const closeBtn = rootEl.querySelector("#pc-toolbox-close-btn");
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        close();
      });
    }
    rootEl.addEventListener("click", function (ev) {
      if (ev.target === rootEl) {
        close();
      }
    });
  }

  function open(stateSnapshot) {
    if (stateSnapshot) {
      runtimeState = Object.assign({}, runtimeState, stateSnapshot);
    }
    isOpen = true;
    render();
    if (rootEl) {
      rootEl.hidden = false;
      const firstTile = rootEl.querySelector("#pc-toolbox-session-grid .pc-tile");
      if (firstTile) {
        focusElementWithRing(firstTile);
      }
    }
    if (opts.onOpenChange) opts.onOpenChange(true);
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    if (rootEl) {
      rootEl.hidden = true;
    }
    if (opts.onOpenChange) opts.onOpenChange(false);
  }

  function updateState(partial) {
    runtimeState = Object.assign({}, runtimeState, partial || {});
    if (isOpen) render();
  }

  wireStatic();

  return {
    open: open,
    close: close,
    isOpen: function () { return isOpen; },
    updateState: updateState,
  };
}
