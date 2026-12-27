# AGENTS.md — VoidLink-Tizen (WebRTC Low-Latency Edition for Samsung Tizen 6.5–10 + Vibepollo)

> **Note:** Use this file as both `AGENTS.md` (for Google Antigravity) and `CLAUDE.md` (symlink or copy for Claude Code). Place it in the root of your workspace alongside reference clones of VoidLink, Vibepollo, and the Tizen WebRTC host/gateway/client repositories.

---

## 1. Project Mission & Two-Phase Host Strategy
We are building **VoidLink-Tizen**, an open-source (**GPL-3.0**) PC game-streaming client for **Samsung Tizen Smart TVs (Tizen 6.5 through Tizen 10, 2022+ models)** tailored for a Windows gaming PC already running **`Nonary/Vibepollo`** (the Apollo/Sunshine fork with automated Virtual Display Driver management, orphaned-screen recovery, and Playnite sync).

To preserve the user's working `Vibepollo` virtual display setup with zero disruption during Tizen client development, this project uses a **two-phase host compatibility architecture**:

### Phase 1 — Zero-Touch `Vibepollo` + Local WebRTC Gateway (Immediate Testing)
* Keep the user's existing **`Vibepollo`** Windows installation completely untouched.
* Support pairing and streaming through the **`tsoas/moonlight-webrtc-tizen` Windows WebRTC Gateway** (`Vibepollo` $\rightarrow$ localhost Moonlight Gateway $\rightarrow$ zero-transcode WebRTC $\rightarrow$ Samsung TV) **as well as** direct **`OpenstreamCo/Sunshine-Web-RTC`** hosts (Gateway Protocol v2 compatibility).
* Build, sideload, and validate 100% of the Tizen `.wgt` client—including Chrome 85 compatibility, VoidLink's 10-foot controller-driven Radial/Toolbox overlay, 2.4GHz USB dongle remapping, and real-time `RTCPeerConnection.getStats()` telemetry—without compiling a single line of C++ on Windows.

### Phase 2 — Native `Vibepollo-WebRTC` Direct Patch Series (Eliminating the Gateway Hop)
* Once the Tizen `.wgt` client is validated in Phase 1, rebase `OpenstreamCo/Sunshine-Web-RTC`'s 7-patch `libdatachannel` WebRTC engine (`PATCHES.md`) + VoidLink's live bitrate/IDR control channel onto a fork of **`Nonary/Vibepollo`** (built via GitHub Actions CI rather than manual local MSYS2 setup).
* Cutting out the localhost Gateway drops 1080p60/4K60 transport overhead to direct encoder-to-WebRTC (`playout-delay=0`), retains `Vibepollo`'s automatic client-matched Virtual Displays and HDR automation, and unlocks zero-disconnect mid-stream bitrate sliders from the TV.

### Critical Architectural Rules (DO NOT VIOLATE)
* **DO NOT** port VoidLink's Objective-C/Swift `VideoToolbox` decoder, Metal shaders, or iOS touch-screen button widgets to Tizen.
* **DO** use `OpenstreamCo/Monlight-Tizen-WebRtc-Client` (and protocol lessons from `tsoas/moonlight-webrtc-tizen`) as the active Tizen `.wgt` foundation so video/audio flow directly through Samsung's native hardware WebRTC media pipeline (`RTCPeerConnection` + `<video>` hardware fast-path).
* **DO** ensure the client protocol adapter cleanly supports **both** Gateway v1/v2 modes (`tsoas` Windows Gateway sitting in front of stock `Vibepollo`, and direct native `Sunshine-Web-RTC` / `Vibepollo-WebRTC` endpoints) via capability negotiation.

---

## 2. Reference Repositories to Clone in Milestone 1
Clone these into `./reference/` (shallow `--depth 1`) before writing code:
1. **Base Tizen WebRTC Client (Direct Protocol v2):**
   * `git clone --depth 1 https://github.com/OpenstreamCo/Monlight-Tizen-WebRtc-Client.git ./reference/Monlight-Tizen-WebRtc-Client` $\rightarrow$ copy into `./client/` as the working Tizen `.wgt` codebase.
2. **Original Tizen WebRTC Gateway + Client (Stock `Vibepollo` Bridge Reference):**
   * `git clone --depth 1 https://github.com/tsoas/moonlight-webrtc-tizen.git ./reference/moonlight-webrtc-tizen` *(inspect how the Windows Gateway bridges stock Sunshine/Vibepollo sessions and whether virtual-display launch parameters need forwarding)*.
3. **VoidLink Reference (UX, Toolbox & Live Controls):**
   * `git clone --depth 1 -b Integration https://github.com/The-Fried-Fish/VoidLink-previously-moonlight-zwm.git ./reference/VoidLink`
4. **Direct WebRTC Host Patch Reference (7-Patch Series):**
   * `git clone --depth 1 https://github.com/OpenstreamCo/Sunshine-Web-RTC.git ./reference/Sunshine-Web-RTC` *(read `PATCHES.md` and `docs/moonlight_webrtc_tizen.md`)*.
5. **Vibepollo Host Reference (Phase 2 Rebase Target):**
   * `git clone --depth 1 https://github.com/Nonary/Vibepollo.git ./reference/Vibepollo`
6. **Foundation-Sunshine Reference (Dynamic Bitrate APIs):**
   * `git clone --depth 1 https://github.com/AlkaidLab/foundation-sunshine.git ./reference/foundation-sunshine`

---

## 3. Target Compatibility & Tizen Browser Constraints
* **Target OS Range:** **Tizen 6.5 (2022 Samsung TVs, Chromium M85)** up through **Tizen 8 / 9 / 10 (2024–2026 Samsung TVs, Chromium M108+)**.
* **Transpilation & Polyfills:**
  * Configure Vite / Esbuild target strictly to **`chrome85`** so 2022 Tizen 6.5 TVs never fail on ES2022+ syntax (`Object.hasOwn`, `.at()`, private class fields) or modern CSS selectors (`:has()`).
  * Feature-detect WebRTC SDP capabilities dynamically (`RTCRtpReceiver.getCapabilities('video')`): offer **AV1 / AV1 Main10 HDR** only when advertised by the TV's hardware decoder; fall back cleanly to **HEVC (Main / Main10 HDR)** at `Main` tier (avoid `High` tier SDP offers that Chromium rejects above 60 Mbps) or **H.264**.
* **10-Foot Rendering Rule:** During active gameplay, keep all HTML/CSS UI layers completely unmounted or `display: none` (zero `backdrop-filter` repaints) until the user opens the VoidLink Toolbox or Stats HUD, ensuring Samsung's hardware video plane remains on its zero-copy **Game Mode** composite fast-path.

---

## 4. High-Impact Features to Build Into `./client/` (Phase 1)

### A. Dual-Backend Connection Manager (Gateway Mode + Direct Mode)
* Allow adding/discovering hosts running either:
  1. **Gateway Mode (Stock `Vibepollo` + `MoonlightWebRTCGateway`):** Manual IP entry + saved Gateways, propagating client resolution/FPS/HDR launch hints so `Vibepollo`'s Virtual Display Driver spins up the exact 4K60 / 1080p60 virtual monitor expected by the TV. *(Note: stock `tsoas` Gateway intentionally disables host display-mode changes by default—expose a toggle `"Request Host Virtual Display / Resolution Match"` in client settings!)*
  2. **Direct Mode (`Vibepollo-WebRTC` / `Sunshine-Web-RTC`):** UDP 8000 LAN auto-discovery + direct PIN pairing against the host web UI + Wake-on-LAN magic packet support.

### B. Controller-Driven VoidLink Toolbox & Radial Overlay
Inspect VoidLink's redesigned controller-navigable Toolbox and Settings Favorites system, and implement a 60fps 10-foot drawer triggered in-stream by holding `Start + Select` (or pressing `Back / Return` KeyCode `10009` on the Samsung remote):
* **Quick Favorites Row:** Pin favorite toggles to the top of the overlay.
* **Live Bitrate Slider (Zero-Disconnect):** Adjust target video bitrate (`15 Mbps` $\leftrightarrow$ `120 Mbps`) dynamically over the WebRTC `RTCDataChannel` control channel when connected to a Phase 2 `Vibepollo-WebRTC` host (gracefully badge as *"Applies on Next Launch"* when connected through an unpatched Phase 1 Gateway).
* **Vibepollo Virtual Display & HDR Presets:** Quick selector for `1080p60`, `4K60`, `4K120` (where supported), and `HDR10` session parameters.
* **Quick Stream Recovery Actions:** Request Instant IDR Keyframe (propagates PLI/keyframe request immediately after any Wi-Fi packet burst), Toggle Stick-Mouse Mode, Toggle Telemetry HUD, Disconnect (leave game + virtual display session resumable), or Quit Host App cleanly (triggering `Vibepollo`'s virtual display teardown).

### C. Advanced Gamepad & 2.4GHz USB Dongle Engine
Samsung TVs frequently mismap 2.4GHz wireless USB receivers (such as the **Razer Wolverine V3 Pro 8K PC** plugged directly into the TV's USB port) and can double-fire synthetic remote key events:
* **Profile & Layout Remapper:** Port VoidLink's controller layout switcher (Xbox, DualSense/DualShock, Nintendo A/B & X/Y swap), per-controller button/trigger remapping, and inner/outer stick deadzone calibration persisted in `localStorage`.
* **Rumble Motor Swap & Gain:** Port VoidLink's left/right vibration motor swap and intensity scaling where `gamepad.vibrationActuator` is exposed.
* **Pointer Velocity Curve:** Port VoidLink's smooth controller-stick mouse emulation curve for navigating Windows desktops or launchers before a game starts.
* **Samsung Remote Collision Guard:** Suppress duplicate Tizen `keydown` directional events originating from USB HID gamepads while `navigator.getGamepads()` polling is active.

### D. VoidLink-Grade Real-Time Latency & Pacing HUD
Poll `RTCPeerConnection.getStats()` (`inbound-rtp` + `candidate-pair`) at a lightweight 1 Hz interval (zero layout thrashing):
* Display **Connection Path** (`Gateway` vs `Direct WebRTC`), **Codec & HDR** (`HEVC Main10`, `AV1`, `H.264`), **Live Bitrate (Mbps)**, **RTT & Jitter (ms)**, **Frames Decoded / Dropped**, **Average Hardware Decode Time (ms/frame)**, and **Playout Delay state**.

---

## 5. Phase 2 Host Deliverables (`host-vibepollo/`)
Do **not** block Phase 1 client milestones on Windows C++ compilation. Isolate Phase 2 into `./host-vibepollo/`:
1. Audit the delta between `./reference/Sunshine-Web-RTC` (`PATCHES.md` patches `0001` through `0007`) and `./reference/Vibepollo` (`Nonary/Vibepollo`).
2. Produce a clean rebase branch / patch stack (`host-vibepollo/patches/`) that layers:
   * Native `libdatachannel` WebRTC signaling, RTP packetization, Opus 48kHz audio, `playout-delay=0` extension, and UDP 8000 discovery onto `Vibepollo` **without breaking** `Vibepollo`'s Apollo Virtual Display Driver lifecycle, Playnite integration, or `SS_ENC_CONTROL_V2` security.
   * Patch `0008-voidlink-live-controls.patch`: DataChannel listener for `{ "type": "voidlink.setBitrate", "kbps": ... }` and `{ "type": "voidlink.requestIdr" }` that dynamically reconfigures NVENC/AMF/QSV encoder bitrates mid-stream (ported from `AlkaidLab/foundation-sunshine`).
3. Include a **GitHub Actions workflow (`.github/workflows/build-vibepollo-webrtc.yml`)** adapted from `Vibepollo` / `Sunshine-Web-RTC` so GitHub's Windows runner compiles the ready-to-install `Vibepollo-WebRTC-Setup.exe` installer automatically—requiring zero local MSYS2/CMake setup on the developer's Mac.

---

## 6. Workspace Directory Structure
```text
voidlink-tizen/
├── AGENTS.md                           # This blueprint (symlink CLAUDE.md -> AGENTS.md)
├── reference/
│   ├── Monlight-Tizen-WebRtc-Client/   # OpenstreamCo Tizen WebRTC client
│   ├── moonlight-webrtc-tizen/         # tsoas Windows Gateway + Tizen client reference
│   ├── VoidLink/                       # VoidLink Integration branch (UX & live controls)
│   ├── Sunshine-Web-RTC/               # OpenstreamCo 7-patch native WebRTC Sunshine fork
│   ├── Vibepollo/                      # Nonary/Vibepollo (Apollo VDD + Playnite host)
│   └── foundation-sunshine/            # Dynamic mid-stream encoder bitrate reference
├── client/                             # Phase 1 Working Tizen .wgt application
│   ├── tizen/
│   │   ├── config.xml                  # required_version="6.5", tv.inputdevice, internet
│   │   └── icon.png                    # VoidLink-Tizen 512x512 launcher tile
│   ├── src/
│   │   ├── transport/                  # Unified adapter: tsoas Gateway + Direct WebRTC v2
│   │   ├── webrtc/                     # SDP negotiation (HEVC Main tier, playout-delay=0, stats)
│   │   ├── input/                      # Tizen remote + 2.4GHz USB Gamepad engine & remapper
│   │   └── voidlink-ui/                # 10-foot Host Grid, In-Stream Radial Toolbox, HUD
│   └── package.json
├── host-vibepollo/                     # Phase 2 Native Vibepollo-WebRTC patch stack & CI
│   ├── patches/                        # Rebased WebRTC + VoidLink live-bitrate patches for Vibepollo
│   └── build-vibepollo-webrtc.yml      # GitHub Actions Windows installer CI workflow
└── scripts/
    └── build-wgt.sh                    # Chrome 85 bundle + Tizen CLI (sdb) & Apps2Samsung packager
```

---

## 7. Required `client/tizen/config.xml` Settings
* Set `required_version="6.5"` so a single `.wgt` runs on **2022 Tizen 6.5** through **2026 Tizen 10** TVs.
* Privileges:
  * `http://tizen.org/privilege/internet`
  * `http://tizen.org/privilege/tv.inputdevice`
  * `http://tizen.org/privilege/network.public` (LAN discovery & Wake-on-LAN)
  * `http://tizen.org/privilege/tv.display`
* Settings:
  * `<tizen:setting screen-orientation="landscape" context-menu="disable" background-support="disable" hwkey-event="enable"/>`
  * `<access origin="*" subdomains="true"/>`

---

## 8. Step-by-Step Execution Plan for the Agent

### Phase 1 — Tizen `.wgt` Client (Works With Existing `Vibepollo` + Gateway Immediately)
1. **Milestone 1 — Workspace Setup & Dual-Protocol Audit:**
   * Shallow-clone all 6 reference repositories in Section 2 (`--depth 1`).
   * Initialize `./client/` from `Monlight-Tizen-WebRtc-Client` and compare its WebSocket/WebRTC signaling against `tsoas/moonlight-webrtc-tizen` so `./client/src/transport/` can talk seamlessly to **both** the Windows Gateway (sitting in front of the user's existing `Vibepollo` install) and direct `Sunshine-Web-RTC` / `Vibepollo-WebRTC` hosts.
2. **Milestone 2 — Chrome 85 Build Pipeline & WebRTC Hardening:**
   * Add Vite (`target: 'chrome85'`) bundling, dynamic AV1/HEVC/H.264 SDP capability probing (with the HEVC `Main` tier fix and `playout-delay=0`), virtual-display resolution hint forwarding, and Tizen remote vs. USB gamepad double-input isolation.
3. **Milestone 3 — VoidLink 10-Foot Toolbox, 2.4GHz Gamepad Remapper & HUD:**
   * Implement VoidLink's controller-driven Radial/Toolbox drawer (`Start + Select` / TV Remote `Back`), Settings Favorites, 2.4GHz USB dongle button/deadzone calibration, stick-mouse velocity curves, and the 1 Hz `getStats()` Telemetry HUD.
4. **Milestone 4 — `.wgt` Packaging & Live TV Sideload (`sdb` + Apps2Samsung):**
   * Generate `scripts/build-wgt.sh` using the developer's existing macOS Tizen Studio CLI security profile (`tizen security-profiles list`) for instant `sdb install` testing on the 2022 Samsung TV, plus an unsigned/re-signable community `.wgt` for **Apps2Samsung** with full **GPL-3.0** credits (`Moonlight`, `Sunshine`, `Apollo`, `Vibepollo`/`Nonary`, `VoidLink`/`TrueZhuangJia`, `tsoas`, `OpenstreamCo`).

### Phase 2 — Direct `Vibepollo-WebRTC` Host Upgrade (Optional Zero-Gateway C++ CI Build)
5. **Milestone 5 — Rebase WebRTC + Live Bitrate Patches Onto `Nonary/Vibepollo`:**
   * Rebase `Sunshine-Web-RTC`'s 7-patch series + `0008-voidlink-live-controls.patch` onto `./reference/Vibepollo`, preserving `Vibepollo`'s Virtual Display Driver automation.
   * Generate the GitHub Actions Windows build workflow so pushing the forked branch automatically compiles `Vibepollo-WebRTC-Setup.exe` without local Windows C++ toolchain setup.

---

## 9. Kickoff Prompt (Copy & Paste Into Antigravity or Claude Code)
> Read `VOIDLINK_TIZEN_AGENTS.md` (or `AGENTS.md`) carefully. We are starting with **Phase 1 (Milestone 1)** so I can keep my existing Windows `Vibepollo` installation intact while developing on my Mac. Shallow-clone all 6 reference repositories into `./reference/`, scaffold `./client/` from `Monlight-Tizen-WebRtc-Client` with a `chrome85` Vite build target, and produce a concise protocol comparison between `tsoas/moonlight-webrtc-tizen` (Gateway mode for stock `Vibepollo`) and `OpenstreamCo/Monlight-Tizen-WebRtc-Client` (Direct WebRTC v2 mode) before implementing the unified transport adapter in Milestone 2.