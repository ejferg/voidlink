/**
 * Cynthia — Compact Concentric 340x340 One UI Radial Menu (Chrome 79/80 safe)
 *
 * Geometry:
 *  - viewBox="0 0 340 340", center (170, 170)
 *  - Concentric annular wedges: R_inner = 76, R_outer = 162, R_mid = 119
 *  - Uniform 4° angular gap between wedges; active wedge NEVER protrudes off-circle
 *  - Monochrome 26px white SVG icons ONLY on wedges (zero emojis, zero text clutter)
 *  - Highlighted item's Icon, Bold Title, and Muted Subtitle rendered in the
 *    132px diameter (R = 66) #0D1021 center hub (10px clear ring from R_inner = 76)
 */

import { ICON_PATHS, renderCynthiaEmblem } from "../ui/icons.js";

const STICK_DEADZONE = 0.35;
const SVG_SIZE = 340;
const CX = 170;
const CY = 170;
const R_INNER = 76;
const R_OUTER = 162;
const R_MID = 119;
const GAP_DEG = 4;

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildConcentricWedgePath(cx, cy, rInner, rOuter, startDeg, endDeg) {
  const p1 = polarToCartesian(cx, cy, rOuter, startDeg);
  const p2 = polarToCartesian(cx, cy, rOuter, endDeg);
  const p3 = polarToCartesian(cx, cy, rInner, endDeg);
  const p4 = polarToCartesian(cx, cy, rInner, startDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return [
    "M", p1.x.toFixed(2), p1.y.toFixed(2),
    "A", rOuter, rOuter, 0, largeArc, 1, p2.x.toFixed(2), p2.y.toFixed(2),
    "L", p3.x.toFixed(2), p3.y.toFixed(2),
    "A", rInner, rInner, 0, largeArc, 0, p4.x.toFixed(2), p4.y.toFixed(2),
    "Z",
  ].join(" ");
}

/**
 * Pure sector-angle mapper (exported for unit testing).
 * Given a stick vector (x, y) in [-1..1] and sectorCount (2 or 4), returns
 * the selected sector index (0=Top, clockwise) or -1 if within deadzone.
 */
export function selectRadialSectorFromVector(x, y, sectorCount) {
  const mag = Math.sqrt(x * x + y * y);
  if (mag < STICK_DEADZONE || sectorCount <= 0) {
    return -1;
  }
  let deg = (Math.atan2(y, x) * 180) / Math.PI + 90;
  if (deg < 0) deg += 360;
  const span = 360 / sectorCount;
  const shifted = (deg + span / 2) % 360;
  return Math.floor(shifted / span) % sectorCount;
}

export function createRadialMenu(options) {
  const opts = options || {};
  const rootEl = opts.rootEl;

  let isOpen = false;
  let menuMode = "stream"; // "hub" | "stream"
  let ringState = "main";  // "main" | "disconnect"
  let selectedIndex = 0;
  let stickTimer = null;
  let prevA = true;
  let prevB = true;
  let prevDpad = 0;

  let runtimeState = {
    stickMouse: false,
    showHud: false,
    appTitle: "Cynthia",
  };

  function currentSectors() {
    if (menuMode === "hub") {
      return [
        {
          id: "hub-profiles",
          title: "Profiles",
          subtitle: "2.4GHz & Deadzone",
          icon: "gamepad",
          danger: false,
        },
        {
          id: "hub-refresh",
          title: "Refresh",
          subtitle: "Reload Host & Apps",
          icon: "refresh",
          danger: false,
        },
        {
          id: "hub-add-host",
          title: "Add Host",
          subtitle: "Vibepollo / WS 8000",
          icon: "plus",
          danger: false,
        },
        {
          id: "hub-settings",
          title: "Settings",
          subtitle: "Video & Audio",
          icon: "settings",
          danger: false,
        },
      ];
    }

    if (ringState === "disconnect") {
      return [
        {
          id: "disconnect",
          title: "Disconnect",
          subtitle: "Keep app running",
          icon: "disconnect",
          danger: false,
        },
        {
          id: "quit",
          title: "Quit App",
          subtitle: "Close host app",
          icon: "quit",
          danger: true,
        },
      ];
    }

    // In-Stream 4-Wedge Ring:
    // Top = PC Toolbox, Right = Stick Mouse, Bottom = Disconnect / Quit, Left = Quick Settings
    return [
      {
        id: "pc-toolbox",
        title: "PC Toolbox",
        subtitle: "Shortcuts & Keys",
        icon: "keyboard",
        danger: false,
      },
      {
        id: "mouse",
        title: "Stick Mouse",
        subtitle: runtimeState.stickMouse ? "Active (ON)" : "Currently OFF",
        icon: "mouse",
        active: runtimeState.stickMouse,
        danger: false,
      },
      {
        id: "disconnect-menu",
        title: "Disconnect",
        subtitle: "Leave or Quit App",
        icon: "power",
        danger: true,
      },
      {
        id: "quick-settings",
        title: "Quick Panel",
        subtitle: "HUD, Bitrate, Audio",
        icon: "settings",
        danger: false,
      },
    ];
  }

  function executeSector(sector) {
    if (!sector) return;
    if (sector.id === "disconnect-menu") {
      ringState = "disconnect";
      selectedIndex = 0;
      render();
      return;
    }
    close();
    if (typeof opts.onAction === "function") {
      opts.onAction(sector.id);
    }
  }

  function wedgeAngleBounds(index, count) {
    if (count === 4) {
      // Exact quadrants with 4° gap:
      // Top: -133°..-47°, Right: -43°..43°, Bottom: 47°..133°, Left: 137°..223°
      const centers = [-90, 0, 90, 180];
      const c = centers[index];
      return { start: c - 43, end: c + 43, mid: c };
    }
    // 2-wedge Disconnect/Quit sub-ring: Top (-178°..-2°), Bottom (2°..178°)
    const centers2 = [-90, 90];
    const c2 = centers2[index];
    return { start: c2 - (90 - GAP_DEG / 2), end: c2 + (90 - GAP_DEG / 2), mid: c2 };
  }

  function render() {
    if (!rootEl) return;
    const svgEl = rootEl.querySelector("#radial-menu-svg");
    const centerIcon = rootEl.querySelector("#radial-center-icon");
    const centerTitle = rootEl.querySelector("#radial-center-title");
    const centerSub = rootEl.querySelector("#radial-center-sub");
    if (!svgEl) return;

    const sectors = currentSectors();
    const count = sectors.length;
    if (selectedIndex < 0 || selectedIndex >= count) {
      selectedIndex = 0;
    }

    const active = sectors[selectedIndex];
    if (centerIcon) {
      centerIcon.innerHTML = renderCynthiaEmblem(34, "radial-hub-emblem", "radial-hub");
    }
    if (centerTitle) {
      centerTitle.textContent = active ? active.title : "Cynthia";
    }
    if (centerSub) {
      centerSub.textContent = active ? active.subtitle : "";
    }

    svgEl.setAttribute("viewBox", "0 0 " + String(SVG_SIZE) + " " + String(SVG_SIZE));
    svgEl.setAttribute("width", String(SVG_SIZE));
    svgEl.setAttribute("height", String(SVG_SIZE));

    let markup = "";
    for (let i = 0; i < count; i += 1) {
      const s = sectors[i];
      const bounds = wedgeAngleBounds(i, count);
      const d = buildConcentricWedgePath(CX, CY, R_INNER, R_OUTER, bounds.start, bounds.end);
      const iconPos = polarToCartesian(CX, CY, R_MID, bounds.mid);
      const isSel = i === selectedIndex;

      let fill = "rgba(19, 24, 48, 0.94)";
      let stroke = "rgba(169, 184, 255, 0.22)";
      let strokeWidth = "1.5";
      let iconColor = "#EEF1FA";
      if (isSel) {
        fill = s.danger ? "#7B2846" : "#7C6AE6";
        stroke = "#EEF1FA";
        strokeWidth = "2";
        iconColor = "#EEF1FA";
      } else if (s.active) {
        fill = "rgba(124, 106, 230, 0.28)";
        stroke = "#A9B8FF";
        strokeWidth = "1.5";
        iconColor = "#EEF1FA";
      } else if (s.danger) {
        fill = "rgba(53, 23, 40, 0.94)";
        stroke = "rgba(255, 143, 163, 0.34)";
        iconColor = "#FF8FA3";
      }

      const iconPath = ICON_PATHS[s.icon] || ICON_PATHS.settings;
      const ix = (iconPos.x - 13).toFixed(1);
      const iy = (iconPos.y - 13).toFixed(1);
      const iconOpacity = isSel ? "1" : "0.9";

      markup +=
        '<g class="radial-sector-group" data-sector-idx="' + String(i) + '">' +
        '<path d="' + d + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + strokeWidth + '"></path>' +
        '<g transform="translate(' + ix + "," + iy + ') scale(1.0833)" fill="none" stroke="' + iconColor + '" stroke-opacity="' + iconOpacity + '" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" style="color:' + iconColor + '">' +
        iconPath +
        "</g>" +
        "</g>";
    }
    svgEl.innerHTML = markup;

    const groups = svgEl.querySelectorAll(".radial-sector-group");
    for (let i = 0; i < groups.length; i += 1) {
      (function (idx) {
        groups[idx].addEventListener("mouseenter", function () {
          if (selectedIndex !== idx) {
            selectedIndex = idx;
            render();
          }
        });
        groups[idx].addEventListener("click", function (ev) {
          ev.stopPropagation();
          executeSector(sectors[idx]);
        });
      })(i);
    }
  }

  function handleDirection(dir) {
    const sectors = currentSectors();
    if (sectors.length === 2) {
      if (dir === "up") selectedIndex = 0;
      else if (dir === "down") selectedIndex = 1;
    } else if (sectors.length === 4) {
      if (dir === "up") selectedIndex = 0;
      else if (dir === "right") selectedIndex = 1;
      else if (dir === "down") selectedIndex = 2;
      else if (dir === "left") selectedIndex = 3;
    }
    render();
  }

  function pollGamepad() {
    if (!isOpen) return;
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return;
    let pads;
    try {
      pads = navigator.getGamepads() || [];
    } catch (_err) {
      return;
    }
    let pad = null;
    for (let i = 0; i < pads.length; i += 1) {
      if (pads[i] && pads[i].connected !== false) {
        pad = pads[i];
        break;
      }
    }
    if (!pad) return;

    const btn = function (i) {
      return Boolean(pad.buttons && pad.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.5));
    };

    const lx = pad.axes && typeof pad.axes[0] === "number" ? pad.axes[0] : 0;
    const ly = pad.axes && typeof pad.axes[1] === "number" ? pad.axes[1] : 0;
    const rx = pad.axes && typeof pad.axes[2] === "number" ? pad.axes[2] : 0;
    const ry = pad.axes && typeof pad.axes[3] === "number" ? pad.axes[3] : 0;
    const useLeft = Math.hypot(lx, ly) >= Math.hypot(rx, ry);
    const sx = useLeft ? lx : rx;
    const sy = useLeft ? ly : ry;
    const sectors = currentSectors();
    const stickIdx = selectRadialSectorFromVector(sx, sy, sectors.length);
    if (stickIdx >= 0 && stickIdx !== selectedIndex) {
      selectedIndex = stickIdx;
      if (opts.onActivity) opts.onActivity();
      render();
    }

    let dpad = 0;
    if (btn(12)) dpad |= 1;
    if (btn(13)) dpad |= 2;
    if (btn(14)) dpad |= 4;
    if (btn(15)) dpad |= 8;
    const rising = dpad & ~prevDpad;
    prevDpad = dpad;
    if (rising) {
      if (opts.onActivity) opts.onActivity();
      if (rising & 1) handleDirection("up");
      else if (rising & 2) handleDirection("down");
      else if (rising & 4) handleDirection("left");
      else if (rising & 8) handleDirection("right");
    }

    const aDown = btn(0);
    const bDown = btn(1);
    if (aDown && !prevA) {
      if (opts.onActivity) opts.onActivity();
      executeSector(sectors[selectedIndex]);
    } else if (bDown && !prevB) {
      if (opts.onActivity) opts.onActivity();
      goBack();
    }
    prevA = aDown;
    prevB = bDown;
  }

  function onKeyDown(ev) {
    if (!isOpen) return;
    if (ev.key === "ArrowUp" || ev.keyCode === 38) {
      ev.preventDefault();
      ev.stopPropagation();
      handleDirection("up");
    } else if (ev.key === "ArrowRight" || ev.keyCode === 39) {
      ev.preventDefault();
      ev.stopPropagation();
      handleDirection("right");
    } else if (ev.key === "ArrowDown" || ev.keyCode === 40) {
      ev.preventDefault();
      ev.stopPropagation();
      handleDirection("down");
    } else if (ev.key === "ArrowLeft" || ev.keyCode === 37) {
      ev.preventDefault();
      ev.stopPropagation();
      handleDirection("left");
    } else if (ev.key === "Enter" || ev.keyCode === 13 || ev.key === " ") {
      ev.preventDefault();
      ev.stopPropagation();
      executeSector(currentSectors()[selectedIndex]);
    }
  }

  function goBack() {
    if (!isOpen) return false;
    if (ringState !== "main") {
      ringState = "main";
      selectedIndex = 0;
      render();
      return true;
    }
    close();
    return true;
  }

  function open(stateSnapshot) {
    const snap = stateSnapshot || {};
    menuMode = snap.mode === "hub" ? "hub" : "stream";
    runtimeState = Object.assign({}, runtimeState, snap);
    ringState = "main";
    selectedIndex = 0;
    prevA = true;
    prevB = true;
    prevDpad = 0;
    isOpen = true;
    render();
    if (rootEl) {
      rootEl.hidden = false;
    }
    window.addEventListener("keydown", onKeyDown, true);
    if (stickTimer === null) {
      stickTimer = window.setInterval(pollGamepad, 1000 / 60);
    }
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    if (rootEl) {
      rootEl.hidden = true;
    }
    window.removeEventListener("keydown", onKeyDown, true);
    if (stickTimer !== null) {
      window.clearInterval(stickTimer);
      stickTimer = null;
    }
  }

  if (rootEl) {
    rootEl.addEventListener("click", function (ev) {
      if (ev.target === rootEl) {
        close();
      }
    });
  }

  return {
    open: open,
    close: close,
    goBack: goBack,
    isOpen: function () { return isOpen; },
    getMode: function () { return menuMode; },
    updateState: function (partial) {
      runtimeState = Object.assign({}, runtimeState, partial || {});
      if (isOpen) render();
    },
  };
}
