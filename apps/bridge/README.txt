VoidLink Vibepollo LAN Bridge (Windows x64)
===========================================

Zero-dependency HTTP-to-HTTPS LAN Bridge + RFC 8628 QR/4-Digit PIN TV Pairing
service for Samsung Tizen TVs (port 47991 -> Vibepollo https://127.0.0.1:47990).

Option 1 — One-Click Windows Setup Wizard (Recommended, No Node.js Required)
----------------------------------------------------------------------------
1. Download and double-click `VoidLink-Bridge-Setup-x64.exe` from GitHub Releases
   (or GitHub Actions artifacts).
2. Click Next -> Install. The wizard automatically:
   - Installs VoidLink-Bridge-Windows-x64.exe into C:\Program Files\VoidLink-Bridge
   - Registers and starts the native `VoidLinkBridge` Windows Service (services.msc)
     with automatic 10-second crash recovery and pre-login startup
   - Opens TCP port 47991 in Windows Defender Firewall strictly for Private LAN
     (LocalSubnet / RFC1918) and Tailscale (100.64.0.0/10)
   - Offers a Finish-page checkbox to open http://127.0.0.1:47991/pair in your browser
3. Uninstall anytime via Windows Settings -> Apps ("VoidLink Vibepollo LAN Bridge").

Option 2 — Portable ZIP / PowerShell Install (Power Users)
----------------------------------------------------------
Open PowerShell as Administrator in this extracted folder and run:

  powershell -ExecutionPolicy Bypass -File .\install-windows-lan-bridge.ps1

Optional parameters:
  -Port 47991
  -UpstreamTarget "https://127.0.0.1:47990"
  -BridgeToken "<scoped-token>"   (saves C:\ProgramData\VoidLink-Bridge\bridge-token.json
                                   with restricted SYSTEM/Admin ACLs for One-Tap pairing)
  -UseNode                        (use node.exe + vibepollo-lan-bridge.mjs instead of .exe)

Uninstall (Portable):
  powershell -ExecutionPolicy Bypass -File .\uninstall-windows-lan-bridge.ps1
  (Add -PurgeData to also remove C:\ProgramData\VoidLink-Bridge logs & bridge-token.json)
