; Cynthia Vibepollo LAN Bridge — Inno Setup 6 Windows Installer
; Produces a single-file double-click setup wizard: Cynthia-Bridge-Setup-x64.exe

#ifndef MyAppVersion
  #define MyAppVersion "0.1.0"
#endif

[Setup]
AppId={{8F6B4E2D-5C9A-4E71-9B18-4D2A7E9C4791}}
AppName=Cynthia Vibepollo LAN Bridge
AppVersion={#MyAppVersion}
AppVerName=Cynthia Vibepollo LAN Bridge {#MyAppVersion}
AppPublisher=Cynthia Play
AppPublisherURL=https://github.com/cynthia-play/cynthia
AppSupportURL=https://github.com/cynthia-play/cynthia/issues
AppUpdatesURL=https://github.com/cynthia-play/cynthia/releases
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DefaultDirName={autopf}\Cynthia-Bridge
DisableProgramGroupPage=yes
PrivilegesRequired=admin
OutputDir=..\dist
OutputBaseFilename=Cynthia-Bridge-Setup-x64
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\assets\favicon.ico
CloseApplications=no
UninstallDisplayName=Cynthia Vibepollo LAN Bridge
UninstallDisplayIcon={app}\assets\favicon.ico

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\dist\Cynthia-Bridge-Windows-x64.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\install-windows-lan-bridge.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\uninstall-windows-lan-bridge.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\README.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\assets\CynthiaTizen.wgt"; DestDir: "{app}\assets"; Flags: ignoreversion
Source: "..\dist\assets\CynthiaTizen.wgt.sha256"; DestDir: "{app}\assets"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\dist\assets\CynthiaTizen.wgt.json"; DestDir: "{app}\assets"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\dist\assets\favicon.ico"; DestDir: "{app}\assets"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\dist\assets\emblem-transparent-512.png"; DestDir: "{app}\assets"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\dist\assets\fonts\*.woff2"; DestDir: "{app}\assets\fonts"; Flags: ignoreversion skipifsourcedoesntexist

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{app}\install-windows-lan-bridge.ps1"" -InstallDir ""{app}"""; StatusMsg: "Registering CynthiaBridge Windows Service and configuring Firewall (TCP 47991)..."; Flags: runhidden waituntilterminated
Filename: "http://127.0.0.1:47991/admin"; Description: "Open Cynthia Bridge Dashboard to install Cynthia on your Samsung TV"; Flags: postinstall shellexec skipifsilent

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""{app}\uninstall-windows-lan-bridge.ps1"" -InstallDir ""{app}"" -KeepFiles"; RunOnceId: "RemoveCynthiaBridgeService"; Flags: runhidden waituntilterminated

[UninstallDelete]
Type: files; Name: "{app}\CynthiaBridgeService.exe"
Type: files; Name: "{app}\service-config.ini"
Type: files; Name: "{app}\assets\CynthiaTizen.wgt"
Type: files; Name: "{app}\assets\CynthiaTizen.wgt.sha256"
Type: files; Name: "{app}\assets\CynthiaTizen.wgt.json"
Type: dirifempty; Name: "{app}\assets"
Type: dirifempty; Name: "{app}"

[Code]
// Stop any running CynthiaBridge service before extracting updated binaries
// during in-place upgrades so Windows releases file handles cleanly without
// triggering Restart Manager prompts.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Result := '';
  Exec(ExpandConstant('{sys}\sc.exe'), 'stop CynthiaBridge', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(1500);
end;
