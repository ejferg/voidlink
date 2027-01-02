# Cynthia

An open-source, **GPL-3.0** low-latency **4K 60fps WebRTC** PC game streaming ecosystem for **Samsung Tizen 6.5–10 Smart TVs**, **LG webOS 6–26 TVs** (`io.github.cynthiaplay.cynthia`), **Web / PWA**, and **Android TV**, designed around a **Samsung One UI TV × Cynthia** 10-foot interface and built to connect directly to a Windows [`Nonary/Vibepollo`](https://github.com/Nonary/Vibepollo) host over LAN (with Tailscale dev-proxy and optional WS `8000` Gateway compatibility).

---

## 3-Step Quickstart

1. **Windows Host PC:** Install [Vibepollo](https://github.com/Nonary/Vibepollo) (`:47990`), then download and run **`Cynthia-Bridge-Setup-x64.exe`** from [GitHub Releases](https://github.com/cynthia-play/cynthia/releases/latest).
   - *SmartScreen note:* Because this is an unsigned open-source installer, click **More info → Run anyway** (you can verify the installer hash against `SHA256SUMS.txt` first).
   - *Firewall note:* Make sure your PC's Windows network profile is set to **Private** so TCP `47991` (LAN Bridge) and WebRTC UDP media ports are reachable from your TV.
2. **Samsung Tizen TV:** Download unsigned **`CynthiaTizen.wgt`** from [GitHub Releases](https://github.com/cynthia-play/cynthia/releases/latest) and sideload it onto your TV using **Apps2Samsung**, **TizenBrew**, **Tizen Studio Device Manager**, or `./scripts/deploy-tvs.sh`.
3. **Pair & Stream:** Open **Cynthia** on your TV → **+ Add Host → Scan LAN** → select your PC → scan the on-screen **QR code** with your phone (or open the 4-digit PIN URL) → tap **Approve TV** and launch your game at 4K 60fps.

---

## Why WebRTC, Vibepollo, and Cynthia Bridge?

If you are coming from traditional **Moonlight + Sunshine / Apollo**, here is why Cynthia's architecture works the way it does on modern Smart TVs:

1. **Why WebRTC on Samsung Tizen?**
   Samsung Smart TVs run consumer `.wgt` apps inside a sandboxed **Tizen Chromium WebView**—not native C/C++ binaries. Samsung deprecated legacy NaCl (Native Client) plugins on modern Tizen TVs (2022+ / Tizen 6.5–10), meaning standard web apps cannot open the raw RTSP and custom encrypted UDP sockets used by NVIDIA GameStream / Moonlight. **WebRTC is the only low-latency, UDP-based media transport natively unlocked in Tizen's hardware H.264/HEVC video decoder** capable of smooth 4K 60fps gameplay without extra transcoding middleware.
2. **Why Vibepollo (instead of Stock Apollo or Sunshine)?**
   Stock **Sunshine** and stock **Apollo** (`ClassicOldSong/Apollo`) only speak the legacy GameStream/Moonlight protocol—they do not include a built-in WebRTC server. **[Vibepollo](https://github.com/Nonary/Vibepollo)** is a fork of Apollo that retains all of Apollo's virtual display driver and per-client resolution features while embedding a **native `libwebrtc` streaming engine** (`/api/webrtc/sessions`) directly inside the host binary on `:47990`. Zero external media-transcoding proxy is needed.
3. **Why Cynthia Bridge (`:47991`)?**
   Vibepollo serves its `:47990` API over a self-signed HTTPS certificate, and Tizen WebViews (`file://` origin) silently block self-signed TLS handshakes with no prompt to trust the certificate. **Cynthia Bridge** runs as a tiny Windows Service on `TCP 47991` to provide instant HTTP **Scan LAN** discovery (`/vibepollo-bridge/ping`), couch-friendly **QR code phone pairing**, and local signaling forwarding to `https://127.0.0.1:47990`. Once a stream launches, **4K60 WebRTC video, audio, and gamepad data flow directly over UDP between Vibepollo and your TV with no added latency.**

### Host Compatibility Matrix

| Host Software | Native Support via Cynthia Bridge (`:47991`) | Notes |
| :--- | :--- | :--- |
| **[Nonary / Vibepollo](https://github.com/Nonary/Vibepollo)** | **Supported (Recommended)** | Full native `libwebrtc` 4K60 streaming, Apollo virtual display support, QR pairing, cover art, and session conflict recovery. |
| **[Nonary / Vibeshine](https://github.com/Nonary/vibeshine)** | **Compatible** *(verify endpoint parity)* | Shares Nonary's native `/api/webrtc/sessions` + scoped Bearer token API without Apollo's virtual-display fork patches. |
| **Stock Apollo** (`ClassicOldSong/Apollo`) | **Not Directly Supported** | Lacks `/api/webrtc/*` endpoints. Drop-in upgrade to **Vibepollo** (keeps Apollo's virtual display features), or use an external WS `:8000` Moonlight-WebRTC gateway (legacy fallback without QR pairing or native Bridge features). |
| **Stock Sunshine** (`LizardByte/Sunshine`) | **Not Directly Supported** | Lacks `/api/webrtc/*` endpoints. Migrate to **Vibepollo** (or use an external WS `:8000` Moonlight-WebRTC gateway). |

---

## Monorepo Architecture & Documentation

| Package | Path | Description | Docs |
| :--- | :--- | :--- | :--- |
| **`@cynthia/tizen`** | `apps/tizen` | Samsung Tizen 6.5–10 Smart TV WebRTC client (`CynthiaTizen.wgt`, `CynthiaPly.Cynthia`) | [`apps/tizen/README.md`](apps/tizen/README.md) |
| **`@cynthia/webos`** | `apps/webos` | LG webOS 6–26 Smart TV WebRTC client (`io.github.cynthiaplay.cynthia`) | `apps/webos` |
| **`@cynthia/web`** | `apps/web` | Standalone browser / PWA WebRTC client (also served via Bridge `/play`) | `apps/web` |
| **`@cynthia/bridge`** | `apps/bridge` | Zero-latency Windows LAN Bridge service (`TCP 47991` → `HTTPS 47990`), LAN discovery, QR pairing & TV Deployer | [`apps/bridge/README.md`](apps/bridge/README.md) |
| **`@cynthia/client-ui`** | `packages/client-ui` | Shared 10-foot TV UI, WebRTC streaming engine, input/gamepad remapping & PlatformAdapter | `packages/client-ui` |
| **`@cynthia/core`** | `packages/core` | Shared WebRTC signaling, protocol types, pairing models, and state helpers | `packages/core` |
| **`apps/android`** | `apps/android` | Native Kotlin Android TV client (`:core-client`, `:ui-tv`, `:app-tv`) | `apps/android` |

```text
┌──────────────────────┐        HTTP :47991 (Discovery, QR Pairing & Signaling)       ┌─────────────────────────┐
│  Samsung Tizen TV    │ ◄──────────────────────────────────────────────────────────► │     Cynthia Bridge      │
│  (CynthiaTizen.wgt)  │                                                              │    (Windows Service)    │
└──────────▲───────────┘                                                              └────────────▲────────────┘
           │                                                                                       │
           │             Direct WebRTC Media & Gamepad Input (4K60 Low-Latency UDP)                │ Loopback TLS
           └──────────────────────────────────────────────────────────────────────────► ┌──────────▼────────────┐
                                                                                        │   Vibepollo Host PC   │
                                                                                        │       (:47990)        │
                                                                                        └───────────────────────┘
```

---

## Key Features

- **Native Vibepollo WebRTC Primary Transport (`:47990` / LAN Bridge `:47991`)**:
  - Direct REST + `libwebrtc` signaling (`POST /api/webrtc/sessions`), RFC 8628-style QR/PIN phone pairing, scoped `Authorization: Bearer <token>` authentication, automatic CSRF handling, and Bearer-authenticated cover art caching.
  - Smart `resume` detection, Active-Session Conflict recovery, automatic virtual-display teardown retries (with attempt-2 `/api/apps/close` escalation), and one-click `Force Close & Restart Service` recovery.
  - Supports all Vibepollo apps (`Desktop`, `Playnite`, `Steam Big Picture`, `Remote Input`, and `Remote Monitor`), `video_pacing_mode` (`latency` / `balanced` / `smoothness`), Instant IDR (`latency_resync`), and Stereo / 5.1 / 7.1 Opus audio channels.
- **Samsung Tizen 6.5–10 Hardened & Automatic Game Mode**:
  - Automatically triggers Samsung **Game Mode** on launch via `http://samsung.com/tv/metadata/use.game.mode` metadata (~150–200 ms display latency reduction with zero manual HDMI menu toggling, provided TV Game Mode is set to **Auto**).
  - Dual-stack LAN discovery using Samsung `network.public` gateway inspection and socket-throttled `/24` scanning so **Scan LAN** completes cleanly without saturating Tizen Chromium sockets.
  - Compiled strictly as a legacy-compatible IIFE bundle (`chrome80`/`chrome85` target) with relative `./` asset paths (no `type="module"`, no `crossorigin`), zero `backdrop-filter`, zero CSS `inset:` / `:has()` / `aspect-ratio`, and zero native HTML `<select>` dropdowns.
  - Hardware-decode friendly: HEVC Main-tier (`tier-flag=0`) SDP enforcement, independent A/V sync stream separation, and all in-stream overlays `display: none !important` during gameplay.
- **One UI Tizen 2026 × Cynthia TV 10-Foot Experience**:
  - 5-column Gaming Hub poster grid, deterministic 2-zone Settings with direct control focus (`Segmented Pills`, `Horizontal Step Sliders`, `Capsule Switches`), and unified monochrome `1.85px`-stroke SVG iconography.
  - **4-Wedge Concentric Radial Menu**: Press `RT` on Hub/Apps (`Settings`, `Controller Profiles`, `Refresh Host`, `Add Host`) or hold `Start` (`0.3s–1.2s`, configurable) / `Start + Select` / `Back` in-stream (`PC Toolbox`, `Stick Mouse`, `Disconnect / Quit`, `Quick Settings`).
  - **Compact Left Quick Settings Drawer** (Telemetry HUD, Bitrate, Video Pacing, Audio Mute, Controller Profile, Instant IDR) and **4-Column PC Shortcut Toolbox** (`WIN`, `ESC`, `F11`, `Task Manager`, `ALT+F4`, `WIN+D`, `SHIFT+TAB`, `WIN+G`, plus Soft Keyboard).
  - **120 Hz Gamepad & 2.4GHz USB Remapper**: Per-controller profiles persisted by `gamepad.id` (auto-detecting **Razer Wolverine V3 Pro 8K**, Xbox, PlayStation, and Nintendo layouts), Hall-effect stick deadzone calibration, rumble gain/swap, velocity-curve **Stick Mouse**, Multi-Controller (P1–P4) toggle, and Xbox 360 / DualShock 4 emulation.

---

## Recommended 4K 60fps Network & Bitrate Settings

| TV Network Connection | Resolution & FPS | Recommended Bitrate | Notes |
| :--- | :--- | :--- | :--- |
| **Wired Ethernet** *(Preferred)* | `3840x2160` @ 60fps | **50 – 55 Mbps** | Full-duplex with near-zero jitter (~0.1 ms) and ~40 Mbps headroom below Samsung's 100 Mbps Ethernet port ceiling for IDR keyframe bursts |
| **5 GHz / 6 GHz Wi-Fi** | `3840x2160` @ 60fps | **35 – 40 Mbps** | Crisp 4K60 while avoiding half-duplex Wi-Fi airtime spikes |
| **Congested Wi-Fi** | `1920x1080` @ 60fps | **20 – 25 Mbps** | Prioritizes locked 60fps frame pacing on crowded wireless channels |

---

## 1. Windows LAN Bridge (`47991 -> 47990`, `@cynthia/bridge`)

Samsung Tizen TVs reject self-signed HTTPS certificates on `https://<pc-ip>:47990` and cannot join Tailscale directly. `@cynthia/bridge` ([full docs](apps/bridge/README.md)) is a lightweight HTTP-to-HTTPS companion service (`http://0.0.0.0:47991` → `https://127.0.0.1:47990`) that terminates Vibepollo's local loopback TLS, adds CORS headers, forwards WebSocket upgrades, serves RFC 8628 QR/4-digit PIN pairing (`/vibepollo-bridge/pair/*` & `GET /pair`), and responds to `GET /vibepollo-bridge/ping` for instant **Scan LAN** discovery. Once gameplay begins, 4K60 WebRTC UDP video/audio/input flows directly between Vibepollo and the TV.

### Option A — One-Click Windows Setup Wizard (Recommended, Zero Node.js)

Download **`Cynthia-Bridge-Setup-x64.exe`** from [GitHub Releases](https://github.com/cynthia-play/cynthia/releases/latest) and run it:
- Installs `Cynthia-Bridge-Windows-x64.exe` into `C:\Program Files\Cynthia-Bridge`.
- Registers and starts a native `services.msc` Windows Service (`CynthiaBridge`) with automatic pre-login startup and 10-second crash recovery.
- Opens TCP port `47991` in Windows Defender Firewall restricted strictly to Private LAN subnets (`LocalSubnet` / RFC1918) and Tailscale (`100.64.0.0/10`).
- Uninstalls cleanly from **Windows Settings → Apps** (removing the service, Firewall rule, and binaries automatically).

### Option B — Portable ZIP / Administrator PowerShell Installer

Run from an **Administrator PowerShell** prompt inside `apps\bridge\` (or the extracted `Cynthia-Bridge-Windows-x64.zip` folder) on your Windows Vibepollo PC:

```powershell
powershell -ExecutionPolicy Bypass -File .\install-windows-lan-bridge.ps1
```

To uninstall later:

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall-windows-lan-bridge.ps1
```

### Option C — Build From Source / Run Manually

```bash
pnpm dev:bridge                # Foreground Node.js mode (:47991)
pnpm build:bridge:exe          # Compile standalone Cynthia-Bridge-Windows-x64.exe
pnpm build:bridge:installer    # Compile Cynthia-Bridge-Setup-x64.exe (requires Inno Setup 6 ISCC.exe)
```

---

## 2. Packaging & Sideloading `CynthiaTizen.wgt` to Samsung TVs

### Sideloading a Release Build (No Tizen Studio Required)
1. On your Samsung TV, open **Apps**, enter `12345` on the remote to open **Developer Mode**, toggle it **ON**, enter your computer's IPv4 address, and hold **Power** for 2–3 seconds to cold-reboot the TV.
2. Download unsigned **`CynthiaTizen.wgt`** from [GitHub Releases](https://github.com/cynthia-play/cynthia/releases/latest).
3. Open **Apps2Samsung** (or **TizenBrew Device Manager** / `tizen install`), select `CynthiaTizen.wgt`, enter your TV's LAN IP, and click **Install**.
4. Launch **Cynthia** on your TV, select **+ Add Host → Scan LAN**, pick your Windows PC (`http://<pc-ip>:47991`), scan the on-screen **QR code** with your phone, and tap **Approve TV**.

### Building `.wgt` and `.ipk` Packages From Source

From the repository root ([full Tizen packaging docs](apps/tizen/README.md)):

```bash
pnpm build:wgt:unsigned  # Cross-platform unsigned public .wgt (zero Tizen SDK) -> apps/tizen/release/CynthiaTizen.wgt
pnpm build:wgt           # Local build (auto-signs if Tizen CLI is on PATH) -> apps/tizen/CynthiaTizen.wgt
pnpm build:ipk           # Cross-platform LG webOS .ipk (io.github.cynthiaplay.cynthia) -> apps/webos/release/
pnpm ship:tv             # Build + sign + deploy to all connected Samsung TVs via sdb
```

---

## 3. Razer Wolverine V3 Pro 8K (2.4GHz USB Dongle) & Controller Calibration

Plug the **Razer Wolverine V3 Pro 8K 2.4GHz USB dongle** (or Xbox / DualSense / Switch Pro / 8BitDo controller) directly into your Samsung TV's USB port or pair via Bluetooth:

1. **Auto-Detection**: Cynthia automatically recognizes Razer/Wolverine USB HID IDs as Xbox-layout controllers and applies the built-in `Razer Wolverine V3 Pro (2.4GHz USB)` preset while enabling the Tizen USB HID guard to block duplicate TV remote key events.
2. **Hall-Effect Deadzone Tuning**: Open **Settings → Controller → Stick Deadzone** (or **Controller Profiles**) to dial inner deadzone (`0%–25%`, default `5%`) and outer deadzone (`75%–100%`) so zero micro-drift reaches games.
3. **In-Stream Controls**:
   - **Hub Radial Menu**: Press `RT` on Hosts / Applications.
   - **In-Stream Radial Menu**: Hold `Start` (`0.5s` default, adjustable `0.3s–1.2s` in **Settings → Controller**) or `Start + Select`, or press Samsung Remote `Back`.
   - **Stick Mouse**: Enable from the Radial Menu's right wedge (`A` = Left Click, `B` = Right Click, `X` = Middle Click, `D-Pad` = Scroll); tune speed (`5–40`) and acceleration curve (`Linear` / `Balanced 1.6x` / `Precision 2.0x`) in **Settings → Controller**.
   - **Audio & Surround**: Use **Settings → Audio** for live **Stream Volume** and **Stereo / 5.1 / 7.1 Surround** Opus output over TV soundbars / eARC.

---

## 4. Developer Workflows & Manual Token Pairing

### Remote Mac Testing over Tailscale (Vite Dev Proxy)

To develop and test in macOS Chrome against your Windows Vibepollo PC over Tailscale without browser CORS or self-signed TLS prompts:

```bash
pnpm install
VIBEPOLLO_URL=https://<your-pc-tailscale-ip>:47990 pnpm dev
```

Open `http://localhost:5173` (or `http://localhost:5173/?tizen=1` to emulate Samsung TV compositor rules). Cynthia automatically seeds a **`Vibepollo (Tailscale Proxy)`** host pointing to `/vibepollo-api`—pair via QR/PIN or paste a scoped Bearer API token in **Host Settings**.

### Manual Scoped Bearer Token Setup (Optional Fallback)

QR/PIN pairing via Cynthia Bridge mints and stores tokens automatically. If you prefer to create a manual token in Vibepollo (`https://localhost:47990` → **Configuration → API Tokens**), grant these scopes:
- `GET /api/webrtc/capabilities`, `GET /api/apps`, `GET /api/apps/*/cover`, `GET /api/session/status`, `GET /api/csrf-token`
- `POST /api/webrtc/sessions`, `POST /api/webrtc/sessions/*/offer`, `GET /api/webrtc/sessions/*/answer`, `GET /api/webrtc/sessions/*/ice`, `POST /api/webrtc/sessions/*/ice`, `DELETE /api/webrtc/sessions/*`
- `POST /api/apps/close` *(quitting apps & virtual-display lock recovery)* and optional `POST /api/restart` *(one-click service restart)*

---

## Roadmap

- **One-Click TV Deployer & Auto-Pair Dashboard (`http://127.0.0.1:47991`)**: Pure-Node `sdb` (`:26101`) Samsung TV discovery & LG webOS SSH/Key-Server auto-pairing, cached multi-TV certificate signing, direct `.wgt`/`.ipk` installation/updates from the Bridge web dashboard, and optional `bootstrap-host.json` zero-config pre-pairing.

---

## License & Attribution

**Cynthia** is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) for the full license text.

This project builds upon the architecture, protocol documentation, and open-source inspiration of:
- **[OpenstreamCo / Monlight-Tizen-WebRtc-Client](https://github.com/OpenstreamCo/Monlight-Tizen-WebRtc-Client)** (GPL-3.0) — Tizen 6.5 (`chrome85`) WebRTC receiver pipeline, durable Tizen storage, and Direct WebRTC v2 protocol.
- **[tsoas / moonlight-webrtc-tizen](https://github.com/tsoas/moonlight-webrtc-tizen)** (GPL-3.0) — Moonlight WebRTC Gateway protocol reference and virtual display launch hints.
- **[Nonary / Vibepollo](https://github.com/Nonary/Vibepollo)** (GPL-3.0) — Native host `libwebrtc` streaming backend (`/api/webrtc/sessions`), scoped API token auth, and virtual display integration.
- **[The-Fried-Fish / VoidLink](https://github.com/The-Fried-Fish/VoidLink-previously-moonlight-zwm)** (GPL-3.0) — 10-foot UX mechanics, Radial Menu, PC Shortcut Toolbox, and controller calibration patterns.
