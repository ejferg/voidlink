#Requires -Version 5.1
<#
.SYNOPSIS
  Cleanly uninstalls the VoidLink Vibepollo Bridge Windows Service (`VoidLinkBridge`),
  any legacy Scheduled Task, Windows Defender Firewall rules, and installed binaries.

.DESCRIPTION
  Run from an elevated (Administrator) PowerShell prompt:
    powershell -ExecutionPolicy Bypass -File .\uninstall-windows-lan-bridge.ps1
    powershell -ExecutionPolicy Bypass -File .\uninstall-windows-lan-bridge.ps1 -PurgeData
#>

[CmdletBinding()]
param(
  [int]$Port = 47991,
  [string]$InstallDir = "$env:ProgramFiles\VoidLink-Bridge",
  [string]$DataDir = "$env:ProgramData\VoidLink-Bridge",
  [switch]$PurgeData
)

$ErrorActionPreference = "Stop"

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error "Please run this script from an Administrator PowerShell prompt."
  exit 1
}

$ServiceName = "VoidLinkBridge"
$LegacyTaskName = "VoidLinkVibepolloLanBridge"
$FirewallRuleName = "VoidLink-Bridge (TCP-In $Port)"
$LegacyFirewallRuleName = "VoidLink-Tizen Vibepollo LAN Bridge (TCP $Port)"

# 1. Stop & remove Windows Service
$existingSvc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existingSvc) {
  if ($existingSvc.Status -ne "Stopped") {
    Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
    $existingSvc.WaitForStatus("Stopped", [TimeSpan]::FromSeconds(15))
  }
  & sc.exe delete $ServiceName | Out-Null
  Write-Host "Removed Windows Service: $ServiceName" -ForegroundColor Green
} else {
  Write-Host "Windows Service not found (already removed): $ServiceName" -ForegroundColor Yellow
}

# 2. Remove legacy Scheduled Task if present
$legacyTask = Get-ScheduledTask -TaskName $LegacyTaskName -ErrorAction SilentlyContinue
if ($legacyTask) {
  Stop-ScheduledTask -TaskName $LegacyTaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $LegacyTaskName -Confirm:$false
  Write-Host "Removed legacy Scheduled Task: $LegacyTaskName" -ForegroundColor Green
}

# 3. Remove current and legacy Windows Firewall rules
foreach ($ruleName in @($FirewallRuleName, $LegacyFirewallRuleName)) {
  $fwRules = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
  if ($fwRules) {
    $fwRules | Remove-NetFirewallRule
    Write-Host "Removed Firewall Rule: $ruleName" -ForegroundColor Green
  }
}

# 4. Remove installed binaries
if (Test-Path $InstallDir) {
  Start-Sleep -Seconds 1
  Remove-Item -Path $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host "Removed install directory: $InstallDir" -ForegroundColor Green
}

if ($PurgeData -and (Test-Path $DataDir)) {
  Remove-Item -Path $DataDir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host "Purged data directory: $DataDir" -ForegroundColor Green
} elseif (Test-Path $DataDir) {
  Write-Host "Preserved data directory ($DataDir). Re-run with -PurgeData to delete logs & bridge-token.json." -ForegroundColor Gray
}

Write-Host "VoidLink Vibepollo Bridge uninstalled cleanly." -ForegroundColor Cyan
