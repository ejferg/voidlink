/**
 * VoidLink tvOS In-Stream Circular Radial Menu (Chrome 85 safe)
 *
 * Modeled directly on upstream VoidLink's RadialMenuOverlayView.swift +
 * ControllerNavigator.swift (tvOS 430px diameter circular sector ring):
 *  - Main ring:     Top = Settings & Toolbox, Right = Controller Mouse,
 *                   Bottom = Disconnect / Quit, Left = More Options
 *  - More ring:     Top = Instant IDR / Resync, Right = Controller Remapper,
 *                   Bottom = 1 Hz Stats HUD, Left = Gamepad Overlay
 *  - Disconnect ring: Top = Disconnect (Keep Running), Bottom = Quit Host App
 *
 * Supports BOTH analog stick sector selection (sweep stick -> release or press A)
 * AND deterministic D-pad / TV remote arrow keys + OK/Enter + mouse clicks.
 * Strictly zero backdrop-filter; hidden via [hidden] (display: none !important)
 * during active gameplay.
 */

const STICK_DEADZONE = 0.35;

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildSectorPath(cx, cy, rInner, rOuter, startAngle, endAngle) {
  const p1 = polarToCartesian(cx, cy, rOuter, startAngle);
  const p2 = polarToCartesian(cx, cy, rOuter, endAngle);
  const p3 = polarToCartesian(cx, cy, rInner, endAngle);
  const p4 = polarToCartesian(cx, cy, rInner, startAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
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
  // Angle in degrees where 0 = Top (0, -1), increasing clockwise.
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
  let ringState = "main"; // "main" | "more" | "disconnect"
  let selectedIndex = 0;
  let stickTimer = null;
  let stickActiveIndex = -1;
  let prevA = false;
  let prevB = false;
  let prevDpad = 0;

  let runtimeState = {
    stickMouse: false,
    showHud: false,
    showGamepadOverlay: false,
    appTitle: "Stream",
  };

  function currentSectors() {
    if (ringState === "disconnect") {
      return [
        {
          id: "disconnect",
          title: "Disconnect",
          subtitle: "Keep app running",
          icon: "⏏",
          danger: false,
        },
        {
          id: "quit",
          title: "Quit App",
          subtitle: "Close host app",
          icon: "✕",
          danger: true,
        },
      ];
    }
    if (ringState === "more") {
      return [
        {
          id: "idr",
          title: "Instant IDR",
          subtitle: "Latency resync",
          icon: "⚡",
          danger: false,
        },
        {
          id: "remapper",
          title: "Remapper",
          subtitle: "2.4GHz / Deadzone",
          icon: "🎮",
          danger: false,
        },
        {
          id: "hud",
          title: "Stats HUD",
          subtitle: runtimeState.showHud ? "ON" : "OFF",
          icon: "📊",
          active: runtimeState.showHud,
        },
        {
          id: "gamepad-overlay",
          title: "Gamepad HUD",
          subtitle: runtimeState.showGamepadOverlay ? "ON" : "OFF",
          icon: "🕹",
          active: runtimeState.showGamepadOverlay,
        },
      ];
    }
    return [
      {
        id: "settings",
        title: "Settings Menu",
        subtitle: "Presets & Toolbox",
        icon: "⚙",
        danger: false,
      },
      {
        id: "mouse",
        title: "Stick-Mouse",
        subtitle: runtimeState.stickMouse ? "ON" : "OFF",
        icon: "🖱",
        active: runtimeState.stickMouse,
      },
      {
        id: "disconnect-menu",
        title: "Disconnect",
        subtitle: "Leave / Quit App",
        icon: "⏻",
        danger: true,
      },
      {
        id: "more",
        title: "More…",
        subtitle: "IDR, HUD, Remap",
        icon: "⋯",
        danger: false,
      },
    ];
  }

  function executeSector(sector) {
    if (!sector) return;
    if (sector.id === "more") {
      ringState = "more";
      selectedIndex = 0;
      render();
      return;
    }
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

  function render() {
    if (!rootEl) return;
    const svgEl = rootEl.querySelector("#radial-menu-svg");
    const centerTitle = rootEl.querySelector("#radial-center-title");
    const centerSub = rootEl.querySelector("#radial-center-sub");
    if (!svgEl) return;

    const sectors = currentSectors();
    const count = sectors.length;
    if (selectedIndex < 0 || selectedIndex >= count) {
      selectedIndex = 0;
    }

    const active = sectors[selectedIndex];
    if (centerTitle) {
      centerTitle.textContent = active ? active.title : "VoidLink";
    }
    if (centerSub) {
      centerSub.textContent =
        ringState === "main"
          ? runtimeState.appTitle
          : ringState === "more"
            ? "More Options"
            : "End Stream";
    }

    const cx = 215;
    const cy = 215;
    const rInner = 82;
    const rOuter = 204;
    const span = 360 / count;
    const gapDeg = 3;

    let markup = "";
    for (let i = 0; i < count; i += 1) {
      const s = sectors[i];
      const startDeg = i * span - span / 2 + gapDeg / 2;
      const endDeg = (i + 1) * span - span / 2 - gapDeg / 2;
      const midDeg = i * span;
      const d = buildSectorPath(cx, cy, rInner, rOuter, startDeg, endDeg);
      const labelPos = polarToCartesian(cx, cy, (rInner + rOuter) / 2, midDeg);
      const isSel = i === selectedIndex;

      let fill = "#2c2c2e";
      let stroke = "#3a3a3c";
      if (isSel) {
        fill = s.danger ? "#ff453a" : "#0a84ff";
        stroke = "#ffffff";
      } else if (s.active) {
        fill = "#193a5e";
        stroke = "#0a84ff";
      } else if (s.danger) {
        fill = "#3a1e20";
        stroke = "#693236";
      }

      markup +=
        '<g class="radial-sector-group" data-sector-index="' +
        String(i) +
        '" style="cursor:pointer;">' +
        '<path d="' +
        d +
        '" fill="' +
        fill +
        '" stroke="' +
        stroke +
        '" stroke-width="' +
        (isSel ? "3" : "1.5") +
        '"/>' +
        '<text x="' +
        labelPos.x.toFixed(1) +
        '" y="' +
        (labelPos.y - 12).toFixed(1) +
        '" text-anchor="middle" fill="#ffffff" font-size="24" font-family="sans-serif">' +
        s.icon +
        "</text>" +
        '<text x="' +
        labelPos.x.toFixed(1) +
        '" y="' +
        (labelPos.y + 12).toFixed(1) +
        '" text-anchor="middle" fill="#ffffff" font-size="15" font-weight="700" font-family="sans-serif">' +
        s.title +
        "</text>" +
        '<text x="' +
        labelPos.x.toFixed(1) +
        '" y="' +
        (labelPos.y + 30).toFixed(1) +
        '" text-anchor="middle" fill="' +
        (isSel ? "#eef6ff" : "#aeaeb2") +
        '" font-size="12" font-family="sans-serif">' +
        (s.subtitle || "") +
        "</text>" +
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

    // Analog stick sector sweep (Left or Right stick)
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
      stickActiveIndex = stickIdx;
      if (opts.onActivity) opts.onActivity();
      render();
    } else if (stickIdx === -1 && stickActiveIndex >= 0) {
      stickActiveIndex = -1;
    }

    // D-pad cardinal selection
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
    if (stateSnapshot) {
      runtimeState = Object.assign({}, runtimeState, stateSnapshot);
    }
    ringState = "main";
    selectedIndex = 0;
    stickActiveIndex = -1;
    prevA = true; // Ignore held A/chord from opening frame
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
    updateState: function (partial) {
      runtimeState = Object.assign({}, runtimeState, partial || {});
      if (isOpen) render();
    },
  };
}
