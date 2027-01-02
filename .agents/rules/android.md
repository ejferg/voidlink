---
name: android
description: Native Kotlin multi-module architecture (:core-client, :ui-tv, :app-tv), Gradle verification gate, <120 MB 32-bit release RSS guardrails, zero-copy SurfaceView HDR10 rules, and TOFU :47990 / :47991 network boundaries for apps/android.
trigger: glob
globs:
  - "apps/android/**"
---

# Android Client Engineering Rules (`apps/android`)

Every edit inside `apps/android/**` MUST preserve native Kotlin multi-module boundaries, true zero-copy 4K60 HDR10 playback, `<120 MB` release RSS survival on 32-bit 2 GB Shield Cylinder hardware, and strict `:47991` vs. `:47990` TOFU network boundaries.

## 1. 100% Native Multi-Module Boundaries (`:core-client`, `:ui-tv`, `:app-tv`)
* **Zero WebView, zero WASM, zero `moonlight-common-c`.** All protocol, WebRTC, audio, and input code is native Kotlin + prebuilt `org.webrtc` (`io.github.webrtc-sdk:android`, compiled with H.265 RTP depacketization).
* Keep **`:core-client`** strictly UI-agnostic with **zero** Jetpack Compose, `androidx.tv.*`, or Android View/Activity UI dependencies so future `:ui-mobile` / `:app-mobile` targets share `:core-client` without refactoring.
* Keep **`:ui-tv`** dependent only on `:core-client` (consuming immutable state flows & callbacks rather than concrete transport/socket internals).

## 2. Opportunistic Bridge (`:47991`) vs. Direct `:47990` TOFU HTTPS Boundary
* **Android `network_security_config.xml` Subnet Quirk:** Android XML `<domain>` tags do not support CIDR subnets (`100.64.0.0/10` or `192.168.0.0/16`). `apps/android/app-tv/src/main/res/xml/network_security_config.xml` therefore permits cleartext in `<base-config>` so arbitrary LAN IPs, Tailscale `100.x.y.z` IPs, and MagicDNS hostnames work on `:47991`.
* **Mandatory Kotlin Enforcement in `:core-client`:**
  * Restrict cleartext HTTP **exclusively** to `:47991` Bridge discovery (`/vibepollo-bridge/ping`), RFC 8628 QR/PIN pairing (`/vibepollo-bridge/pair/*`), and Remote Host Watchdog probes targeting loopback, RFC1918 private LAN (`10/8`, `172.16/12`, `192.168/16`), Tailscale CGNAT (`100.64.0.0/10`), or `.ts.net` / local MagicDNS hostnames.
  * Enforce **HTTPS-only** (`https://<host>:47990`) for all post-pairing REST, cover art, and WebRTC signaling via a custom `OkHttp` **Trust-On-First-Use (TOFU) X.509 SHA-256 fingerprint manager** (`X509TrustManager` + per-host stored SHA-256 pin).
  * Fail closed on certificate rotation/mismatch and require explicit user re-trust confirmation — NEVER silently accept arbitrary self-signed certificates.
  * Direct `:47990` streaming MUST remain 100% functional when `CynthiaBridge` (`:47991`) is stopped after pairing.

## 3. First-Class Tailscale WAN (`100.64.0.0/10`) ICE & Profiles
* ALWAYS configure `PeerConnectionFactory.Options.networkIgnoreMask = 0` so Android VPN/TUN interfaces (`tun0` / `100.64.0.0/10`) gather direct WireGuard UDP ICE candidates and pair directly with Vibepollo's `100.x.y.z` host candidates without DERP relay fallback.
* Maintain distinct **Local GigE** (`80–150 Mbps`, `latency` pacing, `1500` MTU) and **Remote Tailscale WAN** (`25–55 Mbps`, `balanced` pacing, `1280` WireGuard-safe MTU) profiles alongside 1-click Instant IDR (`latency_resync`) and `TRANSPORT_VPN` status detection.

## 4. 32-Bit 2 GB Shield Cylinder Memory Budget (`<120 MB` Release RSS)
* Ship ABI splits for both **`arm64-v8a`** (2015 Shield Pro, Google TV Streamer 4K) and **`armeabi-v7a`** (2019 Shield Cylinder) with R8 minification (`isMinifyEnabled = true`, `isShrinkResources = true`) and Baseline Profiles enabled for release builds.
* Configure Coil 3 with downsampled `RGB_565` bitmaps and a strict `16–24 MB` memory cache cap on low-RAM devices, and **evict Coil's memory cache** as soon as active streaming starts.
* Completely unmount in-stream Compose overlays (`if (overlayOpen)`) and Telemetry HUD (`if (hudEnabled)`) during active gameplay so zero Compose redraws occur on the video path.

## 5. True Zero-Copy 10-Bit HEVC HDR10 (`1–3 ms` Decode)
* Use maintained prebuilt `org.webrtc` (`io.github.webrtc-sdk:android` with native H.265 depacketization; note M150+ passes `null` for `VideoDecoder.DecodeInfo` over JNI) with a custom `VideoDecoderFactory` configuring `MediaCodec` (`video/hevc`, Main & Main10 `profile-id=2`, `MediaFormat.KEY_LOW_LATENCY = 1` on API 30+) directly against a hardware overlay `SurfaceView.holder.surface`.
* **NEVER** pass active video frames through `SurfaceTextureHelper`, `EglRenderer`, or `SurfaceViewRenderer` 8-bit RGB shaders, which strip 10-bit BT.2020 PQ HDR10 metadata and add frame latency.

## 6. High-Rate Native Input, Verification Gates & Artifact Hygiene
* Capture `KeyEvent` and `MotionEvent` directly from `InputDevice` without 60 Hz throttling (supporting Shield BT controllers and 2.4 GHz Razer Wolverine V3 Pro 8K USB dongles + optional `UsbManager` HID rumble), intercepting in-stream `KEYCODE_BACK` for the Radial Menu while preserving P1–P4 Vibepollo `"input"` DataChannel parity.
* Before every commit touching `apps/android/**`, run inside `apps/android`:
  ```bash
  ./gradlew assembleDebug testDebugUnitTest
  ```
* **NEVER** stage or commit `.gradle/`, `build/`, `local.properties`, `*.jks`, `*.keystore`, `*.apk`, `*.aab`, or raw Vibepollo Bearer tokens. Never hardcode local machine paths (e.g. `/Users/...`) in committed `gradle.properties`.
