#Requires -Version 5.1
<#
.SYNOPSIS
  Removes the VoidLink-Tizen Vibepollo LAN Bridge Windows Scheduled Task and Firewall rule.

.DESCRIPTION
  Run from an elevated (Administrator) PowerShell prompt:
    powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-windows-lan-bridge.ps1
#>

[CmdletBinding()]
param(
  [int]$Port = 47991
)

$ErrorActionPreference = "Stop"

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error "Please run this script from an Administrator PowerShell prompt."
  exit 1
}

$TaskName = "VoidLinkVibepolloLanBridge"
$FirewallRuleName = "VoidLink-Tizen Vibepollo LAN Bridge (TCP $Port)"

$existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existingTask) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Removed Scheduled Task: $TaskName" -ForegroundColor Green
} else {
  Write-Host "Scheduled Task not found (already removed): $TaskName" -ForegroundColor Yellow
}

$fwRules = Get-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue
if ($fwRules) {
  $fwRules | Remove-NetFirewallRule
  Write-Host "Removed Firewall Rule: $FirewallRuleName" -ForegroundColor Green
} else {
  Write-Host "Firewall Rule not found (already removed): $FirewallRuleName" -ForegroundColor Yellow
}

Write-Host "VoidLink-Tizen Vibepollo LAN Bridge uninstalled cleanly." -ForegroundColor Cyan
