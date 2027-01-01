# VoidLink for Android (`apps/android`) — Fleet Soak Validation Runbook

This runbook governs the 60-minute `assembleRelease` validation gate for Issue `#59` prior to graduating `epic/50-android` into `main`.

## 1. Build Signed Release APKs (Zero Committed Keystores)

Export local signing credentials out-of-band (never commit `*.jks`, `*.keystore`, `local.properties`, or `*.apk`):

```bash
export VOIDLINK_ANDROID_KEYSTORE="/path/to/local/voidlink-release.jks"
export VOIDLINK_ANDROID_KEYSTORE_PASSWORD="..."
export VOIDLINK_ANDROID_KEY_ALIAS="voidlink"
export VOIDLINK_ANDROID_KEY_PASSWORD="..."

(cd apps/android && ./gradlew :core-client:testDebugUnitTest :ui-tv:testDebugUnitTest :app-tv:assembleRelease)
```

Verify both ABI-split release APKs contain R8-minified DEX, `assets/dexopt/baseline.prof`, and native WebRTC `.so` libraries:
- `apps/android/app-tv/build/outputs/apk/release/app-tv-arm64-v8a-release.apk`
- `apps/android/app-tv/build/outputs/apk/release/app-tv-armeabi-v7a-release.apk`

## 2. Deploy Across LAN & Tailscale Fleet via ADB (`:5555`)

```bash
bash apps/android/scripts/deploy-adb.sh --release --launch \
  <shield-2015-pro-1-ip> \
  <shield-2015-pro-2-ip> \
  <shield-2019-cyl-1-ip> \
  <shield-2019-cyl-2-ip> \
  <google-tv-streamer-4k-ip>
```

The deployer auto-detects each device's `ro.product.cpu.abi` (`arm64-v8a` vs `armeabi-v7a`) and pushes the matching split APK over local LAN or Tailscale (`100.x.y.z:5555`).

## 3. Target Fleet 60-Minute Soak Checklist

| Fleet Device | ABI | Profile & Stream Target | Pass Criteria |
| :--- | :--- | :--- | :--- |
| **2× 2015 NVIDIA Shield Pro** | `arm64-v8a` | Local GigE (`100–150 Mbps`, 4K60 HEVC Main10 HDR10, `latency`) + Razer Wolverine V3 Pro 8K 2.4 GHz USB dongle | Zero thermal/frame-pacing collapse, `HDR10` active on HDMI, `MediaCodec` decode `~1–3 ms`, zero leaks over 60 min |
| **2× 2019 NVIDIA Shield Cylinder (2 GB RAM)** | `armeabi-v7a` | Local GigE (`100+ Mbps`, 4K60 HEVC Main10 HDR10) + Shield Bluetooth controller | **Strict `<120 MB` RSS memory ceiling** throughout 60 min (`soak-monitor.sh` 0 violations), Coil cache evicted on stream start, overlays unmounted |
| **1× Google TV Streamer 4K (Android 14)** | `arm64-v8a` | Local GigE + Remote Tailscale WAN (`25–55 Mbps`, `1280` MTU, `balanced`) | `HDR10` hardware decode active, Telemetry HUD shows `100.x.y.z` **Tailscale Direct P2P** (not Relay), controller & `KEYCODE_BACK` Radial Menu responsive |

Run the automated 60-minute RSS monitor on each 2019 Shield Cylinder:

```bash
bash apps/android/scripts/soak-monitor.sh <shield-2019-cyl-ip> 3600 15 120
```

## 4. Bridge-Free `:47990` Resilience Check

1. Pair each device via opportunistic `:47991` QR/PIN (or direct `:47990` login) and confirm TOFU certificate pin is saved.
2. **Completely stop `VoidLinkBridge` (`:47991`) on the Windows host.**
3. Confirm Hub app list, authenticated `RGB_565` cover art, 4K60 HDR10 launch, reconnect, Quick Settings Instant IDR (`latency_resync`), and Watchdog (`OnlineDirect`) all continue operating 100% uninterrupted directly over `:47990`.
