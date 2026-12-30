# VoidLink Tizen (`@voidlink/tizen`)

**VoidLink Tizen** is a native Samsung Smart TV client (`VoidLinkTizen.wgt`) built for low-latency **4K 60fps WebRTC game streaming** from a **Vibepollo** host PC paired with **VoidLink Bridge**.

Designed specifically for the 10-foot living-room experience, it supports Samsung TV remotes and Bluetooth/USB gamepads, triggers Samsung **Game Mode** automatically on launch, and streams directly from your PC with no extra HDMI dongle or set-top box required.

---

## Key Features

* **4K 60fps Low-Latency WebRTC Playback:** Tuned specifically for Samsung Tizen's Chromium hardware decoder with aggressive jitter-buffer / playout pacing for frame-tight fighting games and beat-'em-ups.
* **Automatic Samsung Game Mode:** Declares `http://samsung.com/tv/metadata/use.game.mode` in `config.xml` so compatible Samsung TVs automatically bypass heavy picture post-processing (~150–200 ms latency savings) the moment VoidLink opens.
* **Fast Dual-Stack LAN Discovery:** Uses Samsung's `network.public` gateway/IP inspection alongside throttled outbound socket pooling so **Scan LAN** discovers VoidLink Bridge (`:47991`) in under a second without exhausting Tizen's WebView connection queue.
* **Couch-Friendly QR Code Pairing:** Pair your TV by scanning an on-screen QR code with your phone and tapping **Approve**—no typing IP addresses or rushing back to your PC desk to enter a 4-digit PIN.
* **Live Telemetry HUD:** Optional on-screen overlay showing resolution, FPS, bitrate, RTT/jitter, and packet loss for quick network tuning.

---

## Compatibility & Recommended Bitrates

* **Supported TVs:** Samsung Smart TVs running **Tizen 6.5 or newer** (2022–2026+ models recommended).
* **Host PC:** Windows 10/11 gaming PC running **Vibepollo** (`:47990`) + **[VoidLink Bridge](../bridge/README.md)** (`:47991`).
* **Controllers:** Bluetooth or USB gamepads paired directly to the Samsung TV (Xbox, PlayStation DualShock/DualSense, 8BitDo, etc.), plus full Samsung TV remote navigation in menus.

| TV Network Connection | Recommended Resolution | Recommended Bitrate | Why |
| :--- | :--- | :--- | :--- |
| **Wired Ethernet** *(Preferred)* | `3840x2160` (4K) @ 60fps | **50 – 55 Mbps** | Full-duplex, near-zero jitter (~0.1 ms), and leaves ~40 Mbps headroom below Samsung's 100 Mbps Ethernet port ceiling for IDR keyframe bursts |
| **5 GHz / 6 GHz Wi-Fi** | `3840x2160` (4K) @ 60fps | **35 – 40 Mbps** | Balances sharp 4K image quality against Wi-Fi half-duplex airtime spikes |
| **Congested Wi-Fi** | `1920x1080` (1080p) @ 60fps | **20 – 25 Mbps** | Prioritizes locked 60fps frame pacing on busy wireless channels |

---

## Quick Setup (End Users)

### Step 1 — Enable Developer Mode on Your Samsung TV
1. Turn on your Samsung TV and open the **Apps** screen from the Smart Hub.
2. On a standard remote, press **`1` `2` `3` `4` `5`** (on a SolarCell remote without number buttons, open the on-screen number pad/`123` menu and enter `12345`).
3. Toggle **Developer Mode** to **ON**.
4. Enter the **IPv4 address** of the computer you are sideloading from and click **OK**.
5. **Cold-reboot the TV:** Hold down the **Power** button on the remote for ~2–3 seconds until the TV turns completely off and restarts with the Samsung/Knox logo.

### Step 2 — Sideload `VoidLinkTizen.wgt`
1. Download the unsigned **`VoidLinkTizen.wgt`** from the latest [GitHub Release](../../releases/latest).
   * *Why unsigned?* Samsung TVs require `.wgt` packages to be signed with a Samsung Distributor Certificate tied to your specific TV's DUID. Public releases ship unsigned (`author-signature.xml` and `signature*.xml` omitted) so your sideload tool signs it cleanly with your own certificate.
2. Install `VoidLinkTizen.wgt` to your TV's IP address using any of the standard Tizen sideloaders:
   * **Apps2Samsung** *(GUI — Windows/macOS/Linux)*
   * **TizenBrew Device Manager**
   * **Tizen Studio Device Manager / CLI** (`tizen install -n VoidLinkTizen.wgt -t <TV_NAME>`)
   * *(Coming soon: One-click direct TV deployment & auto-pairing from the local VoidLink Bridge dashboard at `http://127.0.0.1:47991`.)*

### Step 3 — Pair & Stream
1. Make sure **Vibepollo** and **[VoidLink Bridge](../bridge/README.md)** are running on your Windows gaming PC.
2. Open **VoidLink** from your Samsung TV's **Apps** row.
3. Choose **Add Host → Scan LAN** and select your discovered gaming PC (`http://<PC_LAN_IP>:47991`).
4. Scan the on-screen **QR Code** with your phone (on the same Wi-Fi network) and tap **Approve TV**.
5. Pick a game, grab your controller, and play!

---

## Samsung Game Mode Verification

VoidLink automatically requests Samsung Game Mode via `use.game.mode` metadata—you do **not** need to toggle HDMI Game Mode manually each time you launch the app.

* **One-time TV check:** Confirm **Settings → Connection (or General) → External Device Manager / Game Mode Settings → Game Mode** on your TV is left on **Auto** (the factory default) and **not** globally forced to **Off**.
* **Verify while playing:** Press the **Settings (gear)** button (or hold **Play/Pause** on newer remotes) while VoidLink is open—Picture Mode should display as **Game** (or bring up Samsung's Game Bar).

---

## Tizen Packaging Architecture & Rules

Samsung's Tizen widget installer enforces several strict validation rules that contributors must preserve when modifying `apps/tizen`:

1. **Tizen WebAPIs Script:** `index.html` must load `$WEBAPIS/webapis/webapis.js` so `webapis.network` and TV hardware capabilities are exposed at runtime.
2. **Strict `X.Y.Z` `config.xml` Version Format:** Tizen rejects `.wgt` installs if the `version` attribute in `config.xml` includes a leading `v` or SemVer pre-release suffix (e.g., `v1.0.0` or `1.0.0-rc.1` will fail installation; it must be sanitized to strict `1.0.0` `X.Y.Z` format).
3. **Public-Level Privileges Only:** `config.xml` uses **Public**-level privileges (such as `http://tizen.org/privilege/internet`, `http://tizen.org/privilege/tv.inputdevice`, and `http://developer.samsung.com/privilege/network.public`) so any user can sign and install the app with a standard consumer Samsung Developer certificate. Avoid Partner/Platform-only privileges that cause `[118, -12]` certificate chain rejections on retail TVs.
4. **Flat Root Archive Layout:** Inside `VoidLinkTizen.wgt` (which is a ZIP archive), `config.xml`, `index.html`, and `icon.png` must sit at the **archive root**—never nested inside a `dist/` subfolder.

---

## Troubleshooting

* **`Scan LAN` doesn't detect my gaming PC:**
  * Verify **VoidLink Bridge** is running on your PC (`http://<PC_LAN_IP>:47991/vibepollo-bridge/ping` should load on your phone browser over Wi-Fi).
  * Confirm your TV and PC are on the same LAN subnet (not isolated on Guest Wi-Fi).
  * You can also enter your PC's LAN IPv4 address manually in **Add Host**.
* **`install failed [118, -11] Author certificate not match` when updating:**
  * Tizen requires in-place app updates to be signed with the exact same `author.p12` certificate used for the previous install. Either sign with your original certificate profile or uninstall the existing VoidLink app on the TV once before installing the new build.
* **`install failed [118, -12]` or DUID mismatch:**
  * Your Samsung Distributor Certificate (`distributor.p12`) does not include that TV's DUID yet, or Developer Mode's Host PC IP doesn't match your computer's current LAN IP (remember to cold-reboot the TV after changing Developer Mode settings).
* **Micro-stutter on Wi-Fi at 4K 60fps:**
  * Lower bitrate to `35–40 Mbps` on Wi-Fi, ensure the TV is connected to a 5 GHz/6 GHz band (not 2.4 GHz), or plug into the TV's **Ethernet** port at `50–55 Mbps` for full-duplex, near-zero jitter.

---

## Local Development & Sideloading (Monorepo)

Run from the repository root (`voidlink/`):

```bash
# Install workspace dependencies
pnpm install

# Build shared core package & start Vite dev preview
pnpm --filter @voidlink/core build
pnpm --filter @voidlink/tizen dev
```

Typecheck, test, and build packages:

```bash
pnpm --filter @voidlink/tizen typecheck
pnpm --filter @voidlink/tizen test
pnpm --filter @voidlink/tizen build

# Build unsigned public .wgt (no Tizen Studio SDK required; used by CI releases)
pnpm build:wgt:unsigned

# Build locally signed .wgt & deploy to configured developer TVs (requires local Tizen Studio CLI + cert profile)
pnpm build:wgt
./scripts/deploy-tvs.sh
```