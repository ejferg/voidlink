; VoidLink Vibepollo LAN Bridge — Inno Setup 6 Windows Installer
; Produces a single-file double-click setup wizard: VoidLink-Bridge-Setup-x64.exe

#ifndef MyAppVersion
  #define MyAppVersion "0.1.0"
#endif

[Setup]
AppId={{8F6B4E2D-5C9A-4E71-9B18-4D2A7E9C4791}}
AppName=VoidLink Vibepollo LAN Bridge
AppVersion={#MyAppVersion}
AppVerName=VoidLink Vibepollo LAN Bridge {#MyAppVersion}
AppPublisher=VoidLink
AppPublisherURL=https://github.com/ejferg/voidlink
AppSupportURL=https://github.com/ejferg/voidlink/issues
AppUpdatesURL=https://github.com/ejferg/voidlink/releases
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DefaultDirName={autopf}\VoidLink-Bridge
DisableProgramGroupPage=yes
PrivilegesRequired=admin
OutputDir=..\dist
OutputBaseFilename=VoidLink-Bridge-Setup-x64
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
UninstallDisplayName=VoidLink Vibepollo LAN Bridge
UninstallDisplayIcon={app}\VoidLink-Bridge-Windows-x64.exe

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\dist\VoidLink-Bridge-Windows-x64.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\install-windows-lan-bridge.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\uninstall-windows-lan-bridge.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\README.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\assets\VoidLinkTizen.wgt"; DestDir: "{app}\assets"; Flags: ignoreversion
Source: "..\dist\assets\VoidLinkTizen.wgt.sha256"; DestDir: "{app}\assets"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\dist\assets\VoidLinkTizen.wgt.json"; DestDir: "{app}\assets"; Flags: ignoreversion skipifsourcedoesntexist

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{app}\install-windows-lan-bridge.ps1"" -InstallDir ""{app}"""; StatusMsg: "Registering VoidLinkBridge Windows Service and configuring Firewall (TCP 47991)..."; Flags: runhidden waituntilterminated
Filename: "http://127.0.0.1:47991/admin"; Description: "Open VoidLink Dashboard to install VoidLink on your Samsung TV"; Flags: postinstall shellexec skipifsilent

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{app}\uninstall-windows-lan-bridge.ps1"" -InstallDir ""{app}"" -KeepFiles"; RunOnceId: "RemoveVoidLinkBridgeService"; Flags: runhidden waituntilterminated

[UninstallDelete]
Type: files; Name: "{app}\VoidLinkBridgeService.exe"
Type: files; Name: "{app}\service-config.ini"
Type: files; Name: "{app}\assets\VoidLinkTizen.wgt"
Type: files; Name: "{app}\assets\VoidLinkTizen.wgt.sha256"
Type: files; Name: "{app}\assets\VoidLinkTizen.wgt.json"
Type: dirifempty; Name: "{app}\assets"
Type: dirifempty; Name: "{app}"

[Code]
// Stop any running VoidLinkBridge service before extracting updated binaries
// during in-place upgrades so Windows releases file handles cleanly without
// triggering Restart Manager prompts.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Result := '';
  Exec(ExpandConstant('{sys}\sc.exe'), 'stop VoidLinkBridge', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(1500);
end;
