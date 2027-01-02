/**
 * Optional Cynthia Gamepad Visual Feedback Overlay (Chrome 79/80 safe)
 *
 * Inspired by upstream Moonlight/VoidLink's gamepad overlay:
 *  - Completely hidden (`hidden` / `display: none !important`) and ZERO polling
 *    by default so Samsung's hardware video plane remains untouched.
 *  - When explicitly toggled ON from Settings or Radial Menu -> More, renders a
 *    lightweight 30 Hz live SVG controller readout showing active face buttons
 *    (Xbox A/B/X/Y or PlayStation Cross/Circle/Square/Triangle), D-pad, LB/RB,
 *    analog LT/RT bars, and real-time Left/Right stick deflection dots.
 */

export function createGamepadVisualOverlay(rootEl, options) {
  const opts = options || {};
  const profileStore = opts.profileStore || null;

  let enabled = false;
  let streaming = false;
  let timer = null;

  function renderStaticShell() {
    if (!rootEl) return;
    rootEl.innerHTML =
      '<svg viewBox="0 0 320 175" width="280" height="153" aria-hidden="true">' +
      // Controller chassis
      '<rect x="14" y="34" width="292" height="128" rx="44" fill="rgba(13,16,33,0.92)" stroke="rgba(169,184,255,0.28)" stroke-width="2"/>' +
      // LT / RT analog trigger bars
      '<rect x="46" y="8" width="54" height="12" rx="5" fill="#1A2140" stroke="rgba(169,184,255,0.24)" stroke-width="1.5"/>' +
      '<rect id="gvo-lt" x="46" y="8" width="0" height="12" rx="5" fill="#A9B8FF"/>' +
      '<rect x="220" y="8" width="54" height="12" rx="5" fill="#1A2140" stroke="rgba(169,184,255,0.24)" stroke-width="1.5"/>' +
      '<rect id="gvo-rt" x="220" y="8" width="0" height="12" rx="5" fill="#A9B8FF"/>' +
      // LB / RB bumpers
      '<rect id="gvo-lb" x="44" y="25" width="58" height="12" rx="5" fill="#1A2140" stroke="rgba(169,184,255,0.24)" stroke-width="1.5"/>' +
      '<rect id="gvo-rb" x="218" y="25" width="58" height="12" rx="5" fill="#1A2140" stroke="rgba(169,184,255,0.24)" stroke-width="1.5"/>' +
      // Left Stick well + dot
      '<circle cx="76" cy="84" r="24" fill="#131830" stroke="rgba(169,184,255,0.28)" stroke-width="2"/>' +
      '<circle id="gvo-ls" cx="76" cy="84" r="9" fill="#A9B8FF"/>' +
      // D-pad
      '<rect id="gvo-du" x="114" y="106" width="14" height="14" rx="3" fill="#1A2140"/>' +
      '<rect id="gvo-dd" x="114" y="134" width="14" height="14" rx="3" fill="#1A2140"/>' +
      '<rect id="gvo-dl" x="100" y="120" width="14" height="14" rx="3" fill="#1A2140"/>' +
      '<rect id="gvo-dr" x="128" y="120" width="14" height="14" rx="3" fill="#1A2140"/>' +
      // Back / Start pills
      '<rect id="gvo-back" x="132" y="76" width="18" height="10" rx="5" fill="#1A2140"/>' +
      '<rect id="gvo-start" x="170" y="76" width="18" height="10" rx="5" fill="#1A2140"/>' +
      // Right Stick well + dot
      '<circle cx="196" cy="126" r="22" fill="#131830" stroke="rgba(169,184,255,0.28)" stroke-width="2"/>' +
      '<circle id="gvo-rs" cx="196" cy="126" r="8" fill="#7C6AE6"/>' +
      // Face buttons (A/B/X/Y)
      '<circle id="gvo-y" cx="248" cy="64" r="11" fill="#1A2140" stroke="rgba(169,184,255,0.24)" stroke-width="1.5"/>' +
      '<circle id="gvo-b" cx="270" cy="84" r="11" fill="#1A2140" stroke="rgba(169,184,255,0.24)" stroke-width="1.5"/>' +
      '<circle id="gvo-a" cx="248" cy="104" r="11" fill="#1A2140" stroke="rgba(169,184,255,0.24)" stroke-width="1.5"/>' +
      '<circle id="gvo-x" cx="226" cy="84" r="11" fill="#1A2140" stroke="rgba(169,184,255,0.24)" stroke-width="1.5"/>' +
      '<text x="248" y="68" text-anchor="middle" fill="#EEF1FA" font-size="10" font-weight="700" font-family="Space Grotesk, sans-serif">Y</text>' +
      '<text x="270" y="88" text-anchor="middle" fill="#EEF1FA" font-size="10" font-weight="700" font-family="Space Grotesk, sans-serif">B</text>' +
      '<text x="248" y="108" text-anchor="middle" fill="#EEF1FA" font-size="10" font-weight="700" font-family="Space Grotesk, sans-serif">A</text>' +
      '<text x="226" y="88" text-anchor="middle" fill="#EEF1FA" font-size="10" font-weight="700" font-family="Space Grotesk, sans-serif">X</text>' +
      "</svg>";
  }

  function updateFrame() {
    if (!enabled || !streaming || !rootEl || rootEl.hidden) return;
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

    const profile = profileStore ? profileStore.getProfile(pad.id) : null;
    const bm = profile && profile.buttonMap ? profile.buttonMap : {
      A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7,
      BACK: 8, START: 9, LEFT_STICK: 10, RIGHT_STICK: 11,
      DPAD_UP: 12, DPAD_DOWN: 13, DPAD_LEFT: 14, DPAD_RIGHT: 15,
    };

    const pressed = function (key) {
      const idx = bm[key];
      const b = pad.buttons && pad.buttons[idx];
      return Boolean(b && (b.pressed || b.value > 0.5));
    };
    const val = function (key) {
      const idx = bm[key];
      const b = pad.buttons && pad.buttons[idx];
      return b && typeof b.value === "number" ? Math.min(1, Math.max(0, b.value)) : 0;
    };
    const setFill = function (id, on, activeColor) {
      const el = rootEl.querySelector("#" + id);
      if (el) el.setAttribute("fill", on ? (activeColor || "#7C6AE6") : "#1A2140");
    };

    setFill("gvo-a", pressed("A"), "#22C55E");
    setFill("gvo-b", pressed("B"), "#FF8FA3");
    setFill("gvo-x", pressed("X"), "#7C6AE6");
    setFill("gvo-y", pressed("Y"), "#FDE047");
    setFill("gvo-lb", pressed("LB"), "#7C6AE6");
    setFill("gvo-rb", pressed("RB"), "#7C6AE6");
    setFill("gvo-back", pressed("BACK"), "#7C6AE6");
    setFill("gvo-start", pressed("START"), "#7C6AE6");
    setFill("gvo-du", pressed("DPAD_UP"), "#7C6AE6");
    setFill("gvo-dd", pressed("DPAD_DOWN"), "#7C6AE6");
    setFill("gvo-dl", pressed("DPAD_LEFT"), "#7C6AE6");
    setFill("gvo-dr", pressed("DPAD_RIGHT"), "#7C6AE6");

    const ltEl = rootEl.querySelector("#gvo-lt");
    const rtEl = rootEl.querySelector("#gvo-rt");
    if (ltEl) ltEl.setAttribute("width", (val("LT") * 54).toFixed(1));
    if (rtEl) rtEl.setAttribute("width", (val("RT") * 54).toFixed(1));

    const lsEl = rootEl.querySelector("#gvo-ls");
    const rsEl = rootEl.querySelector("#gvo-rs");
    const ax = pad.axes || [];
    if (lsEl) {
      const lx = typeof ax[0] === "number" ? ax[0] : 0;
      const ly = typeof ax[1] === "number" ? ax[1] : 0;
      lsEl.setAttribute("cx", (76 + lx * 14).toFixed(1));
      lsEl.setAttribute("cy", (84 + ly * 14).toFixed(1));
      lsEl.setAttribute("fill", pressed("LEFT_STICK") ? "#EEF1FA" : "#A9B8FF");
    }
    if (rsEl) {
      const rx = typeof ax[2] === "number" ? ax[2] : 0;
      const ry = typeof ax[3] === "number" ? ax[3] : 0;
      rsEl.setAttribute("cx", (196 + rx * 13).toFixed(1));
      rsEl.setAttribute("cy", (126 + ry * 13).toFixed(1));
      rsEl.setAttribute("fill", pressed("RIGHT_STICK") ? "#EEF1FA" : "#7C6AE6");
    }
  }

  function syncRunning() {
    const shouldShow = enabled && streaming;
    if (rootEl) {
      rootEl.hidden = !shouldShow;
    }
    if (shouldShow) {
      if (rootEl && !rootEl.firstChild) {
        renderStaticShell();
      }
      if (timer === null) {
        timer = window.setInterval(updateFrame, 33);
      }
    } else if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  }

  return {
    setEnabled: function (next) {
      enabled = Boolean(next);
      syncRunning();
    },
    setStreaming: function (next) {
      streaming = Boolean(next);
      syncRunning();
    },
    isEnabled: function () {
      return enabled;
    },
  };
}
