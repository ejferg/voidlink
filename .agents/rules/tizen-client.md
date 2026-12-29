---
name: tizen-client
description: Samsung Tizen 6.5–10 WebEngine compatibility, rounded focus/rollover states, 60fps compositor fast-path, hardware key handling, and .wgt packaging rules.
trigger: glob
globs:
  - "apps/tizen/**"
  - "client/**"
---

# Tizen Client Engineering Rules (`@voidlink/tizen`)

Every edit inside `apps/tizen/**` MUST preserve compatibility from **Tizen 6.5 (Chromium M85)** through **Tizen 10 (Chromium M108+)** and maintain locked 60fps UI/video performance on physical Samsung TVs.

## 1. Strict `chrome80` Build & CSS Compatibility
* Keep `build.target: "chrome80"`, `build.cssTarget: "chrome80"`, and `esbuild.target: "chrome80"` in `apps/tizen/vite.config.ts`.
* **NEVER** emit raw `oklch()`, `color-mix()`, space-separated `rgb(r g b / a)`, `:has()`, `inset:`, or `aspect-ratio` into the production CSS bundle (`apps/tizen/dist/assets/*.css`).
* **NEVER** use native HTML `<select>` dropdowns in the 10-foot UI (synthetic `.click()` cannot open native pickers under Gamepad polling, and Tizen OS pickers trap focus). Use One UI segmented pill bars, step sliders, capsule switches, or in-DOM controller-native pickers.

## 2. Focus & Rollover Rule (Zero Square Boxes, Zero Dead Controls)
* Keep `outline: none !important` and `-webkit-tap-highlight-color: transparent` globally across focusable elements under `html.is-tizen` so Tizen WebEngine never draws 90-degree rectangular wireframe boxes around rounded pills or cards.
* **NEVER** rely on `:focus-visible` alone and **NEVER** group `:focus-visible` inside a comma-separated selector list (e.g., `.btn:hover, .btn:focus-visible`). Older Tizen Chromium builds treat `:focus-visible` as invalid and **discard the entire rule block**, leaving controls with invisible focus!
* Every interactive element—buttons, host context menu items, 3+/multi-option segmented pills, range slider thumbs & tracks, capsule toggles, inputs, and app poster cards—MUST display a distinct, crisp rounded highlight on `:hover`, `:focus`, AND `[data-focused="true"]` (and `.focused` / `.gamepad-focus`) using standard `#hex` / `rgba(...)` `border-color` (`2px solid`) + `background-color` surface shifts.

## 3. 60fps Hardware Compositor Fast-Path (`html.is-tizen` & `?tizen=1`)
* Always preserve `?tizen=1` / `?tizen=0` (`sessionStorage`-backed) desktop emulation so Mac previews apply `html.is-tizen` before first paint and mirror real TV rendering.
* Under `html.is-tizen`, **BAN** `backdrop-filter` / `-webkit-backdrop-filter` blurs (`backdrop-filter: none !important`), heavy multi-pixel blurred `box-shadow` transitions, and `transition: all`. Use opaque/high-opacity `rgba(...)` dark fills and GPU-cheap `transform` / `opacity` / `background-color` / `border-color` transitions (`<= 140ms`).
* Force instant spatial scrolling (`scrollIntoView({ behavior: "auto", block: "nearest", inline: "nearest" })`) on D-pad/gamepad moves—never `behavior: "smooth"` on Tizen.
* During active WebRTC streaming, keep all HTML/CSS overlays unmounted or `display: none !important` unless the Radial Menu, Quick Drawer, PC Toolbox, or Telemetry HUD is explicitly opened, keeping Samsung's `<video>` plane on its zero-copy Game Mode fast-path.

## 4. Tizen Hardware Keys, Gamepads & `.wgt` Packaging
* Always handle Tizen Return/Back (`keyCode === 10009` / `XF86Back`), keyboard `Escape` / non-typing `Backspace`, and edge-debounced Gamepad `B` (`buttons[1]`) through the global back-navigation handler (including the root Home `"Exit VoidLink?"` confirmation modal calling `window.tizen.application.getCurrentApplication().exit()`).
* Preserve the Samsung Remote collision guard so 2.4GHz USB dongles (e.g., Razer Wolverine V3 Pro 8K) do not double-fire synthetic Tizen directional `keydown` events while `navigator.getGamepads()` polling is active.
* Default video codec to **H.264** on Tizen, guard HEVC/AV1 against `RTCRtpReceiver.getCapabilities('video')`, and retain SDP bitrate-floor munging (`x-google-min/start/max-bitrate`) + H.264 Level 5.1 safeguard for `1440p` / `4K`.
* Verify `apps/tizen/tizen/config.xml` (`required_version="6.5"`, privileges `internet`, `tv.inputdevice`, `network.public`, `tv.display`, `<access origin="*" subdomains="true"/>`) and square `icon.png` are packaged directly at the **root** of `apps/tizen/VoidLinkTizen.wgt` (never nested inside a subfolder, and zero `type="module"` scripts in `dist/index.html`).
