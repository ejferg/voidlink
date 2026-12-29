VoidLink Vibepollo Bridge (Windows x64)
=======================================

Zero-dependency HTTP-to-HTTPS LAN Bridge + RFC 8628 QR/4-Digit PIN TV Pairing
service for Samsung Tizen TVs (port 47991 -> Vibepollo https://127.0.0.1:47990).

Quick Install (Windows 10 / 11 — No Node.js Required with .exe)
---------------------------------------------------------------
1. Extract this folder anywhere on your Windows Vibepollo PC.
2. Open PowerShell as Administrator in this folder and run:

     powershell -ExecutionPolicy Bypass -File .\install-windows-lan-bridge.ps1

   This automatically:
   - Installs VoidLink-Bridge-Windows-x64.exe into C:\Program Files\VoidLink-Bridge
   - Compiles and registers a real auto-starting Windows Service (`VoidLinkBridge`)
     visible in services.msc (restarts automatically on failure, runs before login)
   - Opens TCP port 47991 in Windows Defender Firewall strictly for Private LAN
     (LocalSubnet / RFC1918) and Tailscale (100.64.0.0/10)
   - Verifies http://127.0.0.1:47991/vibepollo-bridge/ping and prints your TV URLs

3. On your Samsung TV, open VoidLink -> Add Host -> Scan LAN to auto-detect this PC
   and pair via QR code or 4-digit PIN.

Optional Parameters
-------------------
  -Port 47991
  -UpstreamTarget "https://127.0.0.1:47990"
  -BridgeToken "<scoped-token>"   (saves C:\ProgramData\VoidLink-Bridge\bridge-token.json
                                   with restricted SYSTEM/Admin ACLs for One-Tap pairing)
  -UseNode                        (use node.exe + vibepollo-lan-bridge.mjs instead of .exe)

Uninstall
---------
  powershell -ExecutionPolicy Bypass -File .\uninstall-windows-lan-bridge.ps1
  (Add -PurgeData to also remove C:\ProgramData\VoidLink-Bridge logs & bridge-token.json)
