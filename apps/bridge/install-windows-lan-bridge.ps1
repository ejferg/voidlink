#Requires -Version 5.1
<#
.SYNOPSIS
  Installs the VoidLink Vibepollo LAN Bridge as a real auto-starting Windows
  Service (`VoidLinkBridge` in services.msc) and configures a Private LAN /
  Tailscale Windows Defender Firewall rule on TCP 47991.

.DESCRIPTION
  Run from an elevated (Administrator) PowerShell prompt on your Windows Vibepollo PC
  (or invoked automatically by VoidLink-Bridge-Setup-x64.exe):
    powershell -ExecutionPolicy Bypass -File .\install-windows-lan-bridge.ps1

  - Automatically detects `VoidLink-Bridge-Windows-x64.exe` next to this script
    for a true zero-Node installation (falls back to `node.exe` +
    `vibepollo-lan-bridge.mjs` only if `-UseNode` is specified or no `.exe` is present).
  - Safe for in-place execution when files are already extracted directly into
    `$InstallDir` (e.g. via Inno Setup `{app}`): skips self-copy when source and
    destination resolve to the same full path.
  - Compiles a tiny inline .NET `ServiceBase` supervisor (`VoidLinkBridgeService.exe`)
    via built-in Windows PowerShell `Add-Type` so `VoidLinkBridge` runs natively
    under Windows SCM (`services.msc`) before user login with 10s crash recovery.
#>

[CmdletBinding()]
param(
  [int]$Port = 47991,
  [string]$UpstreamTarget = "https://127.0.0.1:47990",
  [string]$InstallDir = "$env:ProgramFiles\VoidLink-Bridge",
  [string]$DataDir = "$env:ProgramData\VoidLink-Bridge",
  [string]$BridgeToken = "",
  [switch]$UseNode,
  [switch]$OpenDashboard
)

$ErrorActionPreference = "Stop"

# Verify Administrator privileges
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error "Please run this script from an Administrator PowerShell prompt."
  exit 1
}

function Copy-FileIfDistinct {
  param(
    [Parameter(Mandatory = $true)][string]$Source,
    [Parameter(Mandatory = $true)][string]$Destination
  )
  $srcFull = [System.IO.Path]::GetFullPath($Source).TrimEnd('\')
  $dstFull = [System.IO.Path]::GetFullPath($Destination).TrimEnd('\')
  if ($srcFull.Equals($dstFull, [System.StringComparison]::OrdinalIgnoreCase)) {
    return
  }
  Copy-Item -Path $Source -Destination $Destination -Force
}

function Stop-LingeringBridgeProcesses {
  param([string]$TargetDir)
  $normalizedDir = [System.IO.Path]::GetFullPath($TargetDir).TrimEnd('\')
  foreach ($procName in @("VoidLinkBridgeService", "VoidLink-Bridge-Windows-x64")) {
    $procs = Get-Process -Name $procName -ErrorAction SilentlyContinue
    foreach ($p in $procs) {
      try {
        $pPath = $p.Path
        if (-not $pPath -or $pPath.StartsWith($normalizedDir, [System.StringComparison]::OrdinalIgnoreCase)) {
          Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        }
      } catch {
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
      }
    }
  }
}

$ServiceName = "VoidLinkBridge"
$ServiceDisplayName = "VoidLink Vibepollo Bridge"
$LegacyTaskName = "VoidLinkVibepolloLanBridge"
$FirewallRuleName = "VoidLink-Bridge (TCP-In $Port)"
$LegacyFirewallRuleName = "VoidLink-Tizen Vibepollo LAN Bridge (TCP $Port)"

$InstallDir = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$DataDir = [System.IO.Path]::GetFullPath($DataDir).TrimEnd('\')

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SourceExe = Join-Path $ScriptDir "VoidLink-Bridge-Windows-x64.exe"
$SourceMjs = Join-Path $ScriptDir "vibepollo-lan-bridge.mjs"
$SourceToken = Join-Path $ScriptDir "bridge-token.json"

$UseStandaloneExe = (-not $UseNode) -and (Test-Path $SourceExe)
if (-not $UseStandaloneExe) {
  if (-not (Test-Path $SourceMjs)) {
    Write-Error "Could not find VoidLink-Bridge-Windows-x64.exe or vibepollo-lan-bridge.mjs in: $ScriptDir"
    exit 1
  }
  $NodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $NodeCmd) {
    Write-Error "VoidLink-Bridge-Windows-x64.exe was not found and node.exe is not on PATH. Download VoidLink-Bridge-Setup-x64.exe or install Node.js 20+."
    exit 1
  }
  $NodePath = $NodeCmd.Source
}

Write-Host "Installing VoidLink Vibepollo Bridge..." -ForegroundColor Cyan
Write-Host "  Mode       : $(if ($UseStandaloneExe) { 'Standalone Windows Executable (Zero-Node)' } else { 'Node.js Runtime (' + $NodePath + ')' })"
Write-Host "  InstallDir : $InstallDir"
Write-Host "  DataDir    : $DataDir"
Write-Host "  Port       : TCP $Port -> $UpstreamTarget"

# 1. Stop any existing service or legacy scheduled task and release file handles before updating binaries
$existingSvc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existingSvc) {
  if ($existingSvc.Status -ne "Stopped") {
    Write-Host "  Stopping existing $ServiceName service..." -ForegroundColor Yellow
    Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
    try {
      $existingSvc.WaitForStatus("Stopped", [TimeSpan]::FromSeconds(15))
    } catch {
      Write-Warning "Timed out waiting for $ServiceName to stop; terminating lingering bridge processes..."
    }
  }
}

$legacyTask = Get-ScheduledTask -TaskName $LegacyTaskName -ErrorAction SilentlyContinue
if ($legacyTask) {
  Write-Host "  Removing legacy Scheduled Task ($LegacyTaskName)..." -ForegroundColor Yellow
  Stop-ScheduledTask -TaskName $LegacyTaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $LegacyTaskName -Confirm:$false
}

Stop-LingeringBridgeProcesses -TargetDir $InstallDir
Start-Sleep -Milliseconds 500

# 2. Prepare directories and copy binaries/scripts (skipping self-copy when already in InstallDir)
New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
New-Item -ItemType Directory -Path $DataDir -Force | Out-Null

$TokenFilePath = Join-Path $DataDir "bridge-token.json"
$LogFilePath = Join-Path $DataDir "bridge.log"

if ($UseStandaloneExe) {
  $TargetExe = Join-Path $InstallDir "VoidLink-Bridge-Windows-x64.exe"
  Copy-FileIfDistinct -Source $SourceExe -Destination $TargetExe
  $ChildExecutable = $TargetExe
  $ChildArguments = ""
} else {
  $TargetMjs = Join-Path $InstallDir "vibepollo-lan-bridge.mjs"
  Copy-FileIfDistinct -Source $SourceMjs -Destination $TargetMjs
  $SourceDeployerDir = Join-Path $ScriptDir "deployer"
  if (Test-Path $SourceDeployerDir) {
    $TargetDeployerDir = Join-Path $InstallDir "deployer"
    New-Item -ItemType Directory -Path $TargetDeployerDir -Force | Out-Null
    Get-ChildItem -Path $SourceDeployerDir -Filter "*.mjs" -File | ForEach-Object {
      Copy-FileIfDistinct -Source $_.FullName -Destination (Join-Path $TargetDeployerDir $_.Name)
    }
  }
  $ChildExecutable = $NodePath
  $ChildArguments = "`"$TargetMjs`""
}

# Copy bundled offline VoidLinkTizen.wgt asset (when present in distribution folder)
$SourceAssetsDir = Join-Path $ScriptDir "assets"
$SourceWgt = Join-Path $SourceAssetsDir "VoidLinkTizen.wgt"
if (Test-Path $SourceWgt) {
  $TargetAssetsDir = Join-Path $InstallDir "assets"
  New-Item -ItemType Directory -Path $TargetAssetsDir -Force | Out-Null
  foreach ($assetFile in @("VoidLinkTizen.wgt", "VoidLinkTizen.wgt.sha256", "VoidLinkTizen.wgt.json")) {
    $assetSrc = Join-Path $SourceAssetsDir $assetFile
    if (Test-Path $assetSrc) {
      Copy-FileIfDistinct -Source $assetSrc -Destination (Join-Path $TargetAssetsDir $assetFile)
    }
  }
}

# Copy uninstall helper into InstallDir for convenience (skipping self-copy)
$SourceUninstall = Join-Path $ScriptDir "uninstall-windows-lan-bridge.ps1"
if (Test-Path $SourceUninstall) {
  Copy-FileIfDistinct -Source $SourceUninstall -Destination (Join-Path $InstallDir "uninstall-windows-lan-bridge.ps1")
}

# Configure optional bridge-token.json with strict SYSTEM + Administrators ACLs
if (-not [string]::IsNullOrWhiteSpace($BridgeToken)) {
  $tokenJson = (@{ token = $BridgeToken.Trim() } | ConvertTo-Json -Compress)
  [System.IO.File]::WriteAllText($TokenFilePath, $tokenJson, (New-Object System.Text.UTF8Encoding($false)))
} elseif ((Test-Path $SourceToken) -and (-not (Test-Path $TokenFilePath))) {
  Copy-FileIfDistinct -Source $SourceToken -Destination $TokenFilePath
}

if (Test-Path $TokenFilePath) {
  $acl = New-Object System.Security.AccessControl.FileSecurity
  $acl.SetAccessRuleProtection($true, $false)
  $sysRule = New-Object System.Security.AccessControl.FileSystemAccessRule(
    "NT AUTHORITY\SYSTEM", "FullControl", "Allow"
  )
  $adminRule = New-Object System.Security.AccessControl.FileSystemAccessRule(
    "BUILTIN\Administrators", "FullControl", "Allow"
  )
  $acl.SetAccessRule($sysRule)
  $acl.AddAccessRule($adminRule)
  Set-Acl -Path $TokenFilePath -AclObject $acl
  Write-Host "  Secured bridge-token.json with SYSTEM + Administrators ACLs." -ForegroundColor Gray
}

# Write service runtime configuration (plain key=value lines, no secrets stored here)
$ConfigFilePath = Join-Path $InstallDir "service-config.ini"
$configLines = @(
  "Executable=$ChildExecutable"
  "Arguments=$ChildArguments"
  "WorkingDirectory=$InstallDir"
  "BridgePort=$Port"
  "UpstreamTarget=$UpstreamTarget"
  "TokenFile=$TokenFilePath"
  "LogFile=$LogFilePath"
)
[System.IO.File]::WriteAllLines($ConfigFilePath, $configLines, (New-Object System.Text.UTF8Encoding($false)))

# 3. Compile native C# Windows ServiceBase host (VoidLinkBridgeService.exe) via Add-Type
$ServiceWrapperExe = Join-Path $InstallDir "VoidLinkBridgeService.exe"
$ServiceSource = @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Threading;

namespace VoidLinkBridgeHost
{
    public sealed class BridgeService : ServiceBase
    {
        private readonly ManualResetEvent _stopEvent = new ManualResetEvent(false);
        private Thread _workerThread;
        private Process _childProcess;
        private readonly object _procLock = new object();

        public BridgeService()
        {
            ServiceName = "VoidLinkBridge";
            CanStop = true;
            CanShutdown = true;
            AutoLog = true;
        }

        private static Dictionary<string, string> ReadConfig(string path)
        {
            var dict = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (!File.Exists(path)) return dict;
            foreach (var raw in File.ReadAllLines(path))
            {
                var line = raw.Trim();
                if (line.Length == 0 || line.StartsWith("#")) continue;
                int eq = line.IndexOf('=');
                if (eq > 0)
                {
                    dict[line.Substring(0, eq).Trim()] = line.Substring(eq + 1).Trim();
                }
            }
            return dict;
        }

        private static void AppendLog(string logFile, string message)
        {
            if (string.IsNullOrEmpty(logFile)) return;
            try
            {
                var info = new FileInfo(logFile);
                if (info.Exists && info.Length > 2 * 1024 * 1024)
                {
                    string prev = logFile + ".old";
                    if (File.Exists(prev)) File.Delete(prev);
                    File.Move(logFile, prev);
                }
                File.AppendAllText(logFile, "[" + DateTime.UtcNow.ToString("o") + "] " + message + Environment.NewLine);
            }
            catch { }
        }

        protected override void OnStart(string[] args)
        {
            _stopEvent.Reset();
            _workerThread = new Thread(RunSupervisorLoop) { IsBackground = true };
            _workerThread.Start();
        }

        private void RunSupervisorLoop()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string cfgPath = Path.Combine(baseDir, "service-config.ini");

            while (!_stopEvent.WaitOne(0))
            {
                var cfg = ReadConfig(cfgPath);
                string exe = cfg.ContainsKey("Executable") ? cfg["Executable"] : "";
                string args = cfg.ContainsKey("Arguments") ? cfg["Arguments"] : "";
                string workDir = cfg.ContainsKey("WorkingDirectory") ? cfg["WorkingDirectory"] : baseDir;
                string logFile = cfg.ContainsKey("LogFile") ? cfg["LogFile"] : "";

                if (string.IsNullOrEmpty(exe) || !File.Exists(exe))
                {
                    AppendLog(logFile, "ERROR: Bridge executable missing: " + exe);
                    if (_stopEvent.WaitOne(10000)) break;
                    continue;
                }

                try
                {
                    var psi = new ProcessStartInfo
                    {
                        FileName = exe,
                        Arguments = args,
                        WorkingDirectory = workDir,
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true
                    };
                    if (cfg.ContainsKey("BridgePort")) psi.EnvironmentVariables["BRIDGE_PORT"] = cfg["BridgePort"];
                    if (cfg.ContainsKey("UpstreamTarget")) psi.EnvironmentVariables["VIBEPOLLO_TARGET"] = cfg["UpstreamTarget"];
                    if (cfg.ContainsKey("TokenFile")) psi.EnvironmentVariables["BRIDGE_TOKEN_FILE"] = cfg["TokenFile"];

                    var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
                    proc.OutputDataReceived += (s, e) => { if (e.Data != null) AppendLog(logFile, e.Data); };
                    proc.ErrorDataReceived += (s, e) => { if (e.Data != null) AppendLog(logFile, "ERR: " + e.Data); };

                    lock (_procLock) { _childProcess = proc; }
                    AppendLog(logFile, "Starting VoidLink Bridge process...");
                    proc.Start();
                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();

                    while (!proc.WaitForExit(500))
                    {
                        if (_stopEvent.WaitOne(0))
                        {
                            TerminateChild();
                            return;
                        }
                    }

                    AppendLog(logFile, "Bridge process exited with code " + proc.ExitCode + ". Restarting in 10s...");
                }
                catch (Exception ex)
                {
                    AppendLog(logFile, "Supervisor exception: " + ex.Message);
                }
                finally
                {
                    lock (_procLock)
                    {
                        if (_childProcess != null)
                        {
                            try { _childProcess.Dispose(); } catch { }
                            _childProcess = null;
                        }
                    }
                }

                if (_stopEvent.WaitOne(10000)) break;
            }
        }

        private void TerminateChild()
        {
            lock (_procLock)
            {
                if (_childProcess != null)
                {
                    try
                    {
                        if (!_childProcess.HasExited)
                        {
                            _childProcess.Kill();
                            _childProcess.WaitForExit(5000);
                        }
                    }
                    catch { }
                }
            }
        }

        protected override void OnStop()
        {
            _stopEvent.Set();
            TerminateChild();
            if (_workerThread != null && _workerThread.IsAlive)
            {
                _workerThread.Join(6000);
            }
        }

        protected override void OnShutdown()
        {
            OnStop();
        }

        public static void Main()
        {
            ServiceBase.Run(new BridgeService());
        }
    }
}
"@

$InstalledAsService = $false
try {
  if (Test-Path $ServiceWrapperExe) {
    Remove-Item -Path $ServiceWrapperExe -Force -ErrorAction SilentlyContinue
  }
  Add-Type -TypeDefinition $ServiceSource `
    -ReferencedAssemblies @("System.dll", "System.ServiceProcess.dll") `
    -OutputAssembly $ServiceWrapperExe `
    -OutputType ConsoleApplication

  if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
    & sc.exe create $ServiceName binPath= "`"$ServiceWrapperExe`"" start= auto DisplayName= "$ServiceDisplayName" | Out-Null
  } else {
    & sc.exe config $ServiceName binPath= "`"$ServiceWrapperExe`"" start= auto DisplayName= "$ServiceDisplayName" | Out-Null
  }
  & sc.exe description $ServiceName "VoidLink HTTP-to-HTTPS LAN Bridge & RFC 8628 TV Pairing Service (TCP $Port -> Vibepollo $UpstreamTarget)." | Out-Null
  & sc.exe failure $ServiceName reset= 86400 actions= restart/10000/restart/10000/restart/10000 | Out-Null

  Start-Service -Name $ServiceName
  $InstalledAsService = $true
  Write-Host "  Registered & started Windows Service: $ServiceName (services.msc)" -ForegroundColor Green
} catch {
  Write-Warning "Could not compile native ServiceBase wrapper ($($_.Exception.Message)). Falling back to SYSTEM AtStartup Scheduled Task..."
  $taskName = $LegacyTaskName
  $psCmd = "`$env:BRIDGE_PORT='$Port'; `$env:VIBEPOLLO_TARGET='$UpstreamTarget'; `$env:BRIDGE_TOKEN_FILE='$TokenFilePath'; & '$ChildExecutable' $ChildArguments"
  $psArgs = "-NoProfile -NonInteractive -WindowStyle Hidden -Command `"$psCmd`""
  $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $psArgs -WorkingDirectory $InstallDir
  $triggerStartup = New-ScheduledTaskTrigger -AtStartup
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
    -TaskName $taskName `
    -Description "VoidLink Vibepollo Bridge (TCP $Port -> $UpstreamTarget)" `
    -Action $action `
    -Trigger $triggerStartup `
    -Principal $principalTask `
    -Settings $settings `
    -Force | Out-Null
  Start-ScheduledTask -TaskName $taskName
}

# 4. Idempotent Windows Defender Firewall inbound rule (Private LAN + Tailscale only)
Get-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
Get-NetFirewallRule -DisplayName $LegacyFirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue

New-NetFirewallRule `
  -DisplayName $FirewallRuleName `
  -Description "Allows Samsung Tizen TVs on Private LAN and Tailscale clients to reach VoidLink Vibepollo Bridge on TCP $Port." `
  -Direction Inbound `
  -Action Allow `
  -Protocol TCP `
  -LocalPort $Port `
  -Profile Private `
  -RemoteAddress @("LocalSubnet", "192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12", "100.64.0.0/10") | Out-Null

# 5. Verify live health endpoint
$ping = $null
for ($attempt = 1; $attempt -le 10; $attempt++) {
  Start-Sleep -Seconds 1
  try {
    $ping = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/vibepollo-bridge/ping" -TimeoutSec 3
    if ($ping.bridge -eq "ok" -or $ping.vibepollo -eq $true) { break }
  } catch {
    $ping = $null
  }
}

$AdminDashboardUrl = "http://127.0.0.1:$Port/admin"
if ($ping -and ($ping.bridge -eq "ok" -or $ping.vibepollo -eq $true)) {
  Write-Host "`nSUCCESS: VoidLink Vibepollo Bridge is running and healthy!" -ForegroundColor Green
  Write-Host "  Hostname : $($ping.hostname)"
  Write-Host "  Host Mode: $(if ($InstalledAsService) { 'Windows Service (services.msc -> ' + $ServiceName + ')' } else { 'SYSTEM Scheduled Task' })"
  Write-Host "  Admin UI : $AdminDashboardUrl  (Local PC only — TV Deployer & Certificate Wizard)"
  Write-Host "  Logs     : $LogFilePath"
  $lanIps = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
    Select-Object -ExpandProperty IPAddress -Unique
  foreach ($ip in $lanIps) {
    $tag = if ($ip -match "^100\.(6[4-9]|[7-9][0-9]|1[0-1][0-9]|12[0-7])\.") { "Tailscale" } else { "LAN" }
    Write-Host "  TV URL   : http://${ip}:$Port  ($tag)"
    Write-Host "  Pair URL : http://${ip}:$Port/pair"
  }
  Write-Host "`nTip: Open $AdminDashboardUrl on this PC to deploy & auto-pair VoidLink to your Samsung TV." -ForegroundColor Cyan
  if ($OpenDashboard) {
    try {
      Start-Process $AdminDashboardUrl
    } catch {
      Write-Warning "Could not launch browser automatically. Open $AdminDashboardUrl manually."
    }
  }
} else {
  Write-Warning "Service installed, but http://127.0.0.1:$Port/vibepollo-bridge/ping did not respond within 10s. Inspect $LogFilePath or services.msc -> $ServiceName."
}
