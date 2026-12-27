Live controller + WebRTC stream test over USB-C and Tailscale works end-to-end!

Proceed to Milestone 4 (.wgt Packaging, Windows LAN Bridge Autostart Helper, and GPL-3.0 Documentation):

1. **`.wgt` Packaging Script (`scripts/build-wgt.sh` + `npm run build:wgt`):**
   - Run the production Vite `chrome85` build in `./client/`, verify `dist/config.xml` and `dist/icon.png` sit at the archive root, and support both packaging paths automatically:
     a) **Signed Tizen CLI path (if `tizen` CLI is on PATH):** Run `tizen package -t wgt` to produce a signed `VoidLinkTizen.wgt` at the repo root.
     b) **Apps2Samsung-ready `.wgt` fallback (if Tizen Studio isn't installed on this Mac):** Package `./client/dist/*` directly at the ZIP root (no parent folder wrapper, zero `.DS_Store` or `__MACOSX` entries) as `VoidLinkTizen.wgt` so Apps2Samsung (*Custom WGT*) can sign and sideload it directly to the TVs in one step.
2. **Windows 24/7 Autostart Helper for `vibepollo-lan-bridge.mjs`:**
   - Add `scripts/install-windows-lan-bridge.ps1` to register `node scripts/vibepollo-lan-bridge.mjs` as a silent background Windows Scheduled Task at boot/logon and open TCP port `47991` for Private LAN + Tailscale (`100.64.0.0/10`) in Windows Defender Firewall on the Vibepollo host PC.
3. **README & `GPL-3.0` Attribution (`README.md`, `LICENSE`):**
   - Include `GPL-3.0` license and credits for `OpenstreamCo/Monlight-Tizen-WebRtc-Client`, `tsoas/moonlight-webrtc-tizen`, `Nonary/Vibepollo`, and `VoidLink`.
   - Document concise setup steps for the scoped Vibepollo Bearer API token, Windows LAN bridge (`47991 -> 47990`), remote Mac + Tailscale dev proxy, and Samsung TV `.wgt` sideloading + Razer Wolverine V3 Pro 8K 2.4GHz USB dongle calibration.

Run `npm run build:wgt` and verify the final `VoidLinkTizen.wgt` root layout when finished.