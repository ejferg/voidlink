# VoidLink Bridge (`@voidlink/bridge`)

**VoidLink Bridge** is a lightweight companion Windows background service (`TCP 47991`) that sits alongside **Vibepollo** (`:47990`) on your gaming PC to make discovering, pairing, and streaming to **Samsung Tizen Smart TVs** effortless.

Once installed, it runs silently as a native Windows Service (`VoidLinkBridge`) with minimal ongoing maintenance and no added streaming latency.

---

## Why VoidLink Bridge Is Needed

Samsung Smart TVs run web applications inside a locked-down Tizen Chromium runtime (`file://` widget origin) with strict security rules that block standard Moonlight/Sunshine browser workflows:

1. **Self-Signed HTTPS Certificate Rejection:** Vibepollo's native management and API endpoints on `:47990` use a local self-signed TLS certificate. Unlike desktop browsers, Samsung Tizen WebViews provide no UI prompt to "trust" a self-signed host certificate—meaning direct `fetch()` and WebRTC signaling calls from a TV widget fail silently at the TLS handshake.
2. **Fast, Reliable LAN Auto-Discovery:** Scanning a `/24` network against self-signed HTTPS endpoints stalls Tizen's outbound socket pool. VoidLink Bridge exposes a lightweight, CORS-enabled HTTP discovery endpoint (`/vibepollo-bridge/ping`) on port `47991` so pressing **Scan LAN** on your TV finds your gaming PC in under a second across IPv4 and dual-stack networks.
3. **Couch-Friendly QR Code Pairing:** Instead of displaying a 4-digit PIN that forces you to walk back to your PC desk and log into `:47990`, VoidLink Bridge coordinates an RFC 8628-style device pairing flow—displaying a scannable **QR code directly on your TV** so you can tap **Approve** from your phone in seconds.
4. **No Added Streaming Latency:** VoidLink Bridge only brokers discovery, pairing, and local API signaling (`127.0.0.1:47990`). Once a game launches, the actual **4K 60fps WebRTC video, audio, and controller data channels flow directly over UDP between Vibepollo and your Samsung TV**.

```text
┌──────────────────────┐        HTTP :47991 (Discovery, QR Pairing & Signaling)       ┌─────────────────────────┐
│  Samsung Tizen TV    │ ◄──────────────────────────────────────────────────────────► │     VoidLink Bridge     │
│  (VoidLinkTizen.wgt) │                                                              │    (Windows Service)    │
└──────────▲───────────┘                                                              └────────────▲────────────┘
           │                                                                                       │
           │             Direct WebRTC Media & Gamepad Input (4K60 Low-Latency UDP)                │ Loopback TLS
           └──────────────────────────────────────────────────────────────────────────► ┌──────────▼────────────┐
                                                                                        │   Vibepollo Host PC   │
                                                                                        │       (:47990)        │
                                                                                        └───────────────────────┘
```

---

## Quick Setup (End Users)

### Prerequisites
* **Windows 10 / 11 (x64)** gaming PC running **Vibepollo** (listening on port `47990`).
* **Samsung Tizen Smart TV** (2022+ / Tizen 6.5 or newer recommended) connected to the same local network via wired Ethernet (`50–55 Mbps` recommended) or 5 GHz Wi-Fi (`40 Mbps` recommended).
* Windows network profile set to **Private** so Windows Firewall permits local LAN UDP WebRTC traffic.

### Step 1 — Install VoidLink Bridge on Windows
1. Download **`VoidLink-Bridge-Setup-x64.exe`** (and `SHA256SUMS.txt`) from the latest [GitHub Release](../../releases/latest).
2. Run `VoidLink-Bridge-Setup-x64.exe` as Administrator.
   * **Windows Defender SmartScreen Note:** Open-source builds are not signed with a commercial EV certificate yet. If prompted with *"Windows protected your PC"*, click **More info → Run anyway** (you can verify the file hash against `SHA256SUMS.txt` first).
3. The installer automatically:
   * Installs VoidLink Bridge to `C:\Program Files\VoidLink-Bridge`
   * Registers and starts the **`VoidLinkBridge`** Windows Service (configured to start automatically on boot)
   * Creates the inbound Windows Firewall rule **`VoidLink-Bridge (TCP-In 47991)`**

*(Prefer a portable setup without an installer? Download `VoidLink-Bridge-Windows-x64.zip` from the release assets, extract it anywhere, and run the binary directly.)*

### Step 2 — Verify the Service Is Running
Open PowerShell (or visit `http://127.0.0.1:47991/vibepollo-bridge/ping` in your browser):

```powershell
Get-Service VoidLinkBridge
Invoke-RestMethod [http://127.0.0.1:47991/vibepollo-bridge/ping](http://127.0.0.1:47991/vibepollo-bridge/ping)
```

To verify your SHA-256 download checksum in PowerShell:

```powershell
Get-FileHash .\VoidLink-Bridge-Setup-x64.exe -Algorithm SHA256
```

### Step 3 — Install & Pair VoidLink on Your Samsung TV
1. Sideload the unsigned **`VoidLinkTizen.wgt`** from the GitHub Release onto your Samsung TV using **Apps2Samsung**, **TizenBrew**, or **Tizen Studio CLI / Device Manager**.
2. Launch **VoidLink** on your Samsung TV (Samsung Game Mode activates automatically via `use.game.mode` app metadata as long as your TV's Game Mode setting is set to **Auto**).
3. Select **Add Host → Scan LAN** — your gaming PC should appear automatically (`http://<PC_LAN_IP>:47991`).
4. Select your PC to display the **Pairing QR Code** on the TV screen.
5. Scan the QR code with your phone camera (connected to the same home Wi-Fi) and tap **Approve TV**.
6. Your TV saves the host token automatically and loads your Vibepollo library for 4K 60fps streaming.

---

## Core HTTP Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/vibepollo-bridge/ping` | `GET` | Lightweight CORS-enabled health check and LAN discovery identity payload |
| `/pair/start` | `POST` | Initiates a short-lived QR device pairing session for a TV client |
| `/pair/*` | `GET` / `POST` | Handles phone approval UI, polling status, and Vibepollo token exchange |

---

## Service Management & Troubleshooting

Run these commands in an **Administrator PowerShell** window:

| Task | Command |
| :--- | :--- |
| Check service status | `Get-Service VoidLinkBridge` |
| Start service | `Start-Service VoidLinkBridge` |
| Restart service | `Restart-Service VoidLinkBridge` |
| Stop service | `Stop-Service VoidLinkBridge` |
| Verify firewall rule | `Get-NetFirewallRule -DisplayName "*VoidLink*"` |
| Uninstall | **Windows Settings → Apps → Installed Apps → VoidLink Bridge** |

### Common Troubleshooting Checks
* **TV `Scan LAN` does not find the PC:**
  * Confirm the TV and gaming PC are on the same LAN subnet (not isolated on a Guest Wi-Fi network or separate VLAN without routing).
  * Test opening `http://<PC_LAN_IP>:47991/vibepollo-bridge/ping` from your phone's browser on Wi-Fi. If it times out, check that third-party antivirus/firewall software isn't blocking `TCP 47991`.
* **PC appears in `Scan LAN`, but QR pairing fails:**
  * Ensure **Vibepollo** is actively running on the host PC (`https://localhost:47990`) so VoidLink Bridge can communicate with it over loopback.
* **Game launches on PC, but TV shows a black screen or drops connection:**
  * Open **Windows Settings → Network & Internet** and switch your active Ethernet/Wi-Fi profile from **Public** to **Private** so Windows Firewall allows Vibepollo's inbound/outbound WebRTC UDP media traffic.
* **High display latency on TV:**
  * Ensure **Settings → Connection / General → Game Mode Settings** on your Samsung TV is set to **Auto** (not **Off**) so VoidLink's `use.game.mode` flag automatically bypasses TV picture post-processing.

---

## Roadmap: Local Web Dashboard (`http://127.0.0.1:47991`)

Planned upcoming enhancements for VoidLink Bridge include a loopback-only (`127.0.0.1`) management dashboard providing:
* **One-Click Samsung TV Deployment:** Pure-Node `sdb` (`:26101`) discovery, cached multi-TV Samsung Author/Distributor certificate signing, and direct `.wgt` installation/updates without installing Tizen Studio or Java.
* **Zero-Config Pre-Pairing:** Optional `bootstrap-host.json` injection during TV deployment so newly installed TVs wake up pre-paired to your gaming PC out of the box.

---

## Local Development (Monorepo)

Run from the repository root (`voidlink/`):

```bash
# Install workspace dependencies
pnpm install

# Build shared core package & start Bridge in dev mode
pnpm --filter @voidlink/core build
pnpm --filter @voidlink/bridge dev
```

Typecheck, test, and build production artifacts:

```bash
pnpm --filter @voidlink/bridge typecheck
pnpm --filter @voidlink/bridge test
pnpm --filter @voidlink/bridge build
```