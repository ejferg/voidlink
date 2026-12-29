# VoidLink-Tizen

An open-source, **GPL-3.0** low-latency WebRTC PC game streaming client for **Samsung Tizen 6.5–10 Smart TVs**, designed around a **Samsung One UI Tizen 2026 × VoidLink TV** 10-foot interface and built to connect directly to an unmodified Windows [`Nonary/Vibepollo`](https://github.com/Nonary/Vibepollo) host over LAN or Tailscale (with optional WS `8000` Gateway compatibility).

---

## Key Features

- **Native Vibepollo WebRTC Primary Transport (`:47990` / LAN Bridge `:47991`)**:
  - Direct REST + `libwebrtc` signaling (`POST /api/webrtc/sessions`), scoped `Authorization: Bearer <token>` authentication, automatic CSRF handling, and Bearer-authenticated cover art caching.
  - Smart `resume` detection, Active-Session Conflict recovery, automatic virtual-display teardown retries (with attempt-2 `/api/apps/close` escalation), and one-click `Force Close & Restart Service` recovery.
  - Supports all Vibepollo apps (including `Desktop`, `Playnite`, `Steam Big Picture`, `Remote Input`, and `Remote Monitor`), `video_pacing_mode` (`latency` / `balanced` / `smoothness`), Instant IDR (`latency_resync`), and Stereo / 5.1 / 7.1 Opus audio channels.
- **Samsung Tizen 6.5–10 (`chrome85`) Hardened**:
  - Compiled strictly to `chrome85` IIFE with relative `./` asset paths (no `type="module"`, no `crossorigin`), zero `backdrop-filter`, zero CSS `inset:` / `:has()` / `aspect-ratio`, and zero native HTML `<select>` dropdowns.
  - Hardware-decode friendly: HEVC Main-tier (`tier-flag=0`) SDP enforcement, independent A/V sync stream separation, and all in-stream overlays `display: none !important` during gameplay.
- **One UI Tizen 2026 × VoidLink TV 10-Foot Experience**:
  - 5-column Gaming Hub poster grid, deterministic 2-zone Settings with direct control focus (`Segmented Pills`, `Horizontal Step Sliders`, `Capsule Switches`), and unified monochrome `1.85px`-stroke SVG iconography.
  - **4-Wedge Concentric Radial Menu**: Press `RT` on Hub/Apps (`Settings`, `Controller Profiles`, `Refresh Host`, `Add Host`) or hold `Start` (`0.3s–1.2s`, configurable) / `Start + Select` / `Back` in-stream (`PC Toolbox`, `Stick Mouse`, `Disconnect / Quit`, `Quick Settings`).
  - **Compact Left Quick Settings Drawer** (Telemetry HUD, Bitrate, Video Pacing, Audio Mute, Controller Profile, Instant IDR) and **4-Column PC Shortcut Toolbox** (`WIN`, `ESC`, `F11`, `Task Manager`, `ALT+F4`, `WIN+D`, `SHIFT+TAB`, `WIN+G`, plus Soft Keyboard).
  - **120 Hz Gamepad & 2.4GHz USB Remapper**: Per-controller profiles persisted by `gamepad.id` (auto-detecting **Razer Wolverine V3 Pro 8K**, Xbox, PlayStation, and Nintendo layouts), Hall-effect stick deadzone calibration, rumble gain/swap, velocity-curve **Stick Mouse**, Multi-Controller (P1–P4) toggle, and Xbox 360 / DualShock 4 emulation.

---

## 1. Create a Scoped Vibepollo Bearer API Token

1. Open your Vibepollo Web UI on your Windows PC (`https://localhost:47990`).
2. Go to **API Tokens** (or **Configuration → API Tokens**) and create a new scoped Bearer token for `VoidLink-Tizen`.
3. Grant the following endpoint scopes:
   - `GET /api/webrtc/capabilities`
   - `GET /api/apps` and `GET /api/apps/*/cover`
   - `GET /api/session/status`
   - `GET /api/csrf-token`
   - `POST /api/webrtc/sessions`, `POST /api/webrtc/sessions/*/offer`, `GET /api/webrtc/sessions/*/answer`, `GET /api/webrtc/sessions/*/ice`, `POST /api/webrtc/sessions/*/ice`, `DELETE /api/webrtc/sessions/*`
   - `POST /api/apps/close` *(for quitting apps & virtual-display lock recovery)*
   - `POST /api/restart` *(optional — enables one-click service restart if Windows virtual display capture wedges)*
4. Copy the generated token — you will paste it once in **VoidLink-Tizen → Add Host**.

---

## 2. Windows LAN Bridge (`47991 -> 47990`, `@voidlink/bridge`) for Samsung TVs

Samsung Tizen 6.5 TVs reject self-signed HTTPS certificates on `https://<pc-ip>:47990` and cannot join Tailscale directly. `apps/bridge/vibepollo-lan-bridge.mjs` (`@voidlink/bridge`) is a zero-dependency Node.js reverse proxy (`http://0.0.0.0:47991` → `https://127.0.0.1:47990`) that terminates Vibepollo's local loopback TLS, adds CORS headers, forwards WebSocket upgrades, serves RFC 8628 QR/4-digit PIN pairing (`/vibepollo-bridge/pair/*` & `GET /pair`), and responds to `GET /vibepollo-bridge/ping` for one-click **Scan LAN** discovery on your TV.

### Option A — 24/7 Silent Windows Autostart (Recommended)

Run from an **Administrator PowerShell** prompt inside `apps\bridge\` (or a copied standalone `apps\bridge\dist\` folder) on your Windows Vibepollo PC:

```powershell
powershell -ExecutionPolicy Bypass -File .\install-windows-lan-bridge.ps1
```

This script:
- Registers `VoidLinkVibepolloLanBridge` as a hidden `SYSTEM` Scheduled Task starting at boot/logon with automatic restart on failure.
- Opens TCP port `47991` in Windows Defender Firewall restricted strictly to Private LAN subnets (`LocalSubnet` / RFC1918) and Tailscale (`100.64.0.0/10`).
- Verifies `http://127.0.0.1:47991/vibepollo-bridge/ping` and prints your TV LAN URLs.

To uninstall later:

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall-windows-lan-bridge.ps1
```

### Option B — Run Manually (Foreground)

```bash
pnpm dev:bridge
# or directly without pnpm:
node apps/bridge/vibepollo-lan-bridge.mjs
```

### Option C — Standalone Single-File `.exe` (Zero-Node Distribution)

If you want to distribute or run the bridge on a Windows PC without installing Node.js:

- **Using Bun (fastest single command):**
  ```bash
  bun build --compile --target=bun-windows-x64 apps/bridge/vibepollo-lan-bridge.mjs --outfile VoidLink-Bridge-Windows-x64.exe
  ```
- **Using Node.js 20+ Single Executable Application (SEA):**
  1. Bundle to CommonJS (`npx esbuild apps/bridge/vibepollo-lan-bridge.mjs --bundle --platform=node --format=cjs --outfile=bridge.cjs`).
  2. Create `sea-config.json` (`{"main":"bridge.cjs","output":"sea-prep.blob","disableExperimentalSEAWarning":true}`) and run `node --experimental-sea-config sea-config.json`.
  3. Copy `node.exe` to `VoidLink-Bridge-Windows-x64.exe` and inject `sea-prep.blob` via `postject`.

---

## 3. Remote Mac Testing over Tailscale (Vite Dev Proxy)

To develop and test in macOS Chrome against your Windows Vibepollo PC over Tailscale without browser CORS or self-signed TLS prompts:

```bash
pnpm install
VIBEPOLLO_URL=https://<your-pc-tailscale-ip>:47990 pnpm dev
```

Open `http://localhost:5173` (or `http://localhost:5173/?tizen=1` to emulate Samsung TV compositor rules). VoidLink-Tizen automatically seeds a **`Vibepollo (Tailscale Proxy)`** host pointing to `/vibepollo-api`—pair via QR/PIN or paste your scoped Bearer API token in **Host Settings** and you're live.

---

## 4. Packaging & Sideloading `VoidLinkTizen.wgt` to Samsung TVs

Build the production `chrome80` widget archive from the repo root:

```bash
pnpm build:wgt
# or build + sign + deploy to all connected Samsung TVs via sdb:
pnpm ship:tv
```

This runs the Vite `chrome80` production build (`base: './'`), validates `config.xml` and `icon.png` at the archive root, and outputs **`apps/tizen/VoidLinkTizen.wgt`**:
- If Samsung's `tizen` CLI is on your `PATH`, it automatically produces a signed `.wgt` via `tizen package -t wgt`.
- If Tizen Studio is not installed, it packages a clean root-level ZIP `.wgt` (zero parent wrapper, zero `.DS_Store` / `__MACOSX` entries) ready for **Apps2Samsung**.

### Sideloading via Apps2Samsung (No Tizen Studio Required)
1. On your Samsung TV, open **Apps**, press `1` `2` `3` `4` `5` on the remote to enable **Developer Mode**, enter your Mac/PC IP address, and reboot the TV.
2. Open **Apps2Samsung** (or TizenBrew / `tizen install`), choose **Custom WGT**, select `VoidLinkTizen.wgt`, enter your TV's LAN IP, and click **Install**.
3. Launch **VoidLink-Tizen** on your TV, select **+ Add Host → Scan LAN** to auto-detect your Windows LAN Bridge (`http://<pc-ip>:47991`), enter your Vibepollo Bearer API token, and click **Save Host**.

---

## 5. Razer Wolverine V3 Pro 8K (2.4GHz USB Dongle) & Controller Calibration

Plug the **Razer Wolverine V3 Pro 8K 2.4GHz USB dongle** (or Xbox / DualSense / Switch Pro controller) directly into your Samsung TV's USB port:

1. **Auto-Detection**: VoidLink-Tizen automatically recognizes Razer/Wolverine USB HID IDs as Xbox-layout controllers and applies the built-in `Razer Wolverine V3 Pro (2.4GHz USB)` preset while enabling the Tizen USB HID guard to block duplicate TV remote key events.
2. **Hall-Effect Deadzone Tuning**: Open **Settings → Controller → Stick Deadzone** (or **Controller Profiles**) to dial inner deadzone (`0%–25%`, default `5%`) and outer deadzone (`75%–100%`) so zero micro-drift reaches games.
3. **In-Stream Controls**:
   - **Hub Radial Menu**: Press `RT` on Hosts / Applications.
   - **In-Stream Radial Menu**: Hold `Start` (`0.5s` default, adjustable `0.3s–1.2s` in **Settings → Controller**) or `Start + Select`, or press Samsung Remote `Back`.
   - **Stick Mouse**: Enable from the Radial Menu's right wedge (`A` = Left Click, `B` = Right Click, `X` = Middle Click, `D-Pad` = Scroll); tune speed (`5–40`) and acceleration curve (`Linear` / `Balanced 1.6x` / `Precision 2.0x`) in **Settings → Controller**.
   - **Audio & Surround**: Use **Settings → Audio** for live **Stream Volume** and **Stereo / 5.1 / 7.1 Surround** Opus output over TV soundbars / eARC.

---

## License & Attribution

**VoidLink-Tizen** is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) for the full license text.

This project builds upon the architecture, protocol documentation, and open-source inspiration of:
- **[OpenstreamCo / Monlight-Tizen-WebRtc-Client](https://github.com/OpenstreamCo/Monlight-Tizen-WebRtc-Client)** (GPL-3.0) — Tizen 6.5 (`chrome85`) WebRTC receiver pipeline, durable Tizen storage, and Direct WebRTC v2 protocol.
- **[tsoas / moonlight-webrtc-tizen](https://github.com/tsoas/moonlight-webrtc-tizen)** (GPL-3.0) — Moonlight WebRTC Gateway protocol reference and virtual display launch hints.
- **[Nonary / Vibepollo](https://github.com/Nonary/Vibepollo)** (GPL-3.0) — Native host `libwebrtc` streaming backend (`/api/webrtc/sessions`), scoped API token auth, and virtual display integration.
- **[The-Fried-Fish / VoidLink](https://github.com/The-Fried-Fish/VoidLink-previously-moonlight-zwm)** (GPL-3.0) — VoidLink TV 10-foot UX mechanics, Radial Menu, PC Shortcut Toolbox, and controller calibration patterns.
