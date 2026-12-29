#Requires -Version 5.1
<#
.SYNOPSIS
  Installs the VoidLink-Tizen Vibepollo LAN Bridge as a silent 24/7 Windows
  Scheduled Task and opens TCP 47991 for Private LAN + Tailscale in Windows Firewall.

.DESCRIPTION
  Run from an elevated (Administrator) PowerShell prompt on your Windows Vibepollo PC:
    powershell -ExecutionPolicy Bypass -File .\install-windows-lan-bridge.ps1
  (from apps\lan-bridge\ or a copied standalone apps\lan-bridge\dist\ folder)
#>

[CmdletBinding()]
param(
  [int]$Port = 47991,
  [string]$UpstreamTarget = "https://127.0.0.1:47990"
)

$ErrorActionPreference = "Stop"

# Verify Administrator privileges
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error "Please run this script from an Administrator PowerShell prompt."
  exit 1
}

$TaskName = "VoidLinkVibepolloLanBridge"
$FirewallRuleName = "VoidLink-Tizen Vibepollo LAN Bridge (TCP $Port)"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BridgeScript = Join-Path $ScriptDir "vibepollo-lan-bridge.mjs"

if (-not (Test-Path $BridgeScript)) {
  Write-Error "Could not find vibepollo-lan-bridge.mjs at: $BridgeScript"
  exit 1
}

$NodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
  Write-Error "node.exe was not found on PATH. Install Node.js 18+ (https://nodejs.org) and re-run."
  exit 1
}
$NodePath = $NodeCmd.Source

Write-Host "Installing VoidLink-Tizen LAN Bridge..." -ForegroundColor Cyan
Write-Host "  Node.js : $NodePath"
Write-Host "  Bridge  : $BridgeScript"
Write-Host "  Port    : TCP $Port -> $UpstreamTarget"

# Stop & remove any existing task before re-registering
$existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existingTask) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}

# Launch silently via hidden PowerShell wrapper so env vars apply cleanly and zero console window appears
$psArgs = "-NoProfile -NonInteractive -WindowStyle Hidden -Command `"`$env:BRIDGE_PORT='$Port'; `$env:VIBEPOLLO_TARGET='$UpstreamTarget'; & '$NodePath' '$BridgeScript'`""
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $psArgs -WorkingDirectory $ScriptDir

$triggerStartup = New-ScheduledTaskTrigger -AtStartup
$triggerLogon = New-ScheduledTaskTrigger -AtLogOn

$principalTask = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
  -TaskName $TaskName `
  -Description "VoidLink-Tizen local HTTP-to-HTTPS reverse proxy (TCP $Port -> Vibepollo $UpstreamTarget) for Samsung Tizen TVs." `
  -Action $action `
  -Trigger @($triggerStartup, $triggerLogon) `
  -Principal $principalTask `
  -Settings $settings `
  -Force | Out-Null

# Open Windows Defender Firewall strictly for Private LAN (LocalSubnet / RFC1918) + Tailscale (100.64.0.0/10)
Get-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue

New-NetFirewallRule `
  -DisplayName $FirewallRuleName `
  -Description "Allows Samsung Tizen TVs on Private LAN and Tailscale clients to reach VoidLink-Tizen Vibepollo LAN Bridge on TCP $Port." `
  -Direction Inbound `
  -Action Allow `
  -Protocol TCP `
  -LocalPort $Port `
  -Profile Private `
  -RemoteAddress @("LocalSubnet", "192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12", "100.64.0.0/10") | Out-Null

# Start the task immediately
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 2

# Verify bridge ping endpoint
try {
  $ping = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/vibepollo-bridge/ping" -TimeoutSec 4
  if ($ping.vibepollo -eq $true) {
    Write-Host "`nSUCCESS: VoidLink-Tizen LAN Bridge is active and responding!" -ForegroundColor Green
    Write-Host "  Hostname: $($ping.hostname)"
    $lanIps = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
      Select-Object -ExpandProperty IPAddress -Unique
    foreach ($ip in $lanIps) {
      Write-Host "  TV URL  : http://${ip}:$Port"
    }
    Write-Host "`nTip: In VoidLink-Tizen on your Samsung TV, open Add Host -> Scan LAN to auto-detect this PC." -ForegroundColor Cyan
  }
} catch {
  Write-Warning "Task started, but local ping on http://127.0.0.1:$Port/vibepollo-bridge/ping did not respond yet. Check Task Scheduler -> $TaskName."
}
