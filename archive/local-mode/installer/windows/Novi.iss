#ifndef SourceRoot
  #error SourceRoot must point to the prepared Windows payload.
#endif
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{F175624D-1825-47E8-A7EF-CE50E1AD7D15}
AppName=Novi
AppVersion={#AppVersion}
AppPublisher=Novi
DefaultDirName={autopf64}\Novi
DefaultGroupName=Novi
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
OutputBaseFilename=Novi-{#AppVersion}-windows-x64-setup
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=Novi Media Server
CloseApplications=yes
RestartApplications=no
#ifdef SignToolName
SignTool={#SignToolName}
SignedUninstaller=yes
#endif

[Files]
Source: "{#SourceRoot}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
Name: "{commonappdata}\Novi"; Permissions: system-full admins-full
Name: "{commonappdata}\Novi\library"; Permissions: system-full admins-full
Name: "{commonappdata}\Novi\logs"; Permissions: system-full admins-full

[Icons]
Name: "{group}\Open Novi"; Filename: "{app}\open-novi.cmd"; WorkingDir: "{app}"
Name: "{commondesktop}\Novi"; Filename: "{app}\open-novi.cmd"; Tasks: desktopicon
Name: "{group}\Novi Data Folder"; Filename: "{commonappdata}\Novi"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: checkedonce

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\configure.ps1"" -InstallRoot ""{app}"" -DataRoot ""{commonappdata}\Novi"""; StatusMsg: "Creating Novi configuration..."; Flags: runhidden waituntilterminated
Filename: "{app}\Novi.Service.exe"; Parameters: "install"; StatusMsg: "Installing the Novi service..."; Flags: runhidden waituntilterminated
Filename: "{app}\Novi.Service.exe"; Parameters: "start"; StatusMsg: "Starting Novi..."; Flags: runhidden waituntilterminated
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Novi Media Server"" dir=in action=allow protocol=TCP localport=3000 profile=private"; StatusMsg: "Allowing Novi on private networks..."; Flags: runhidden waituntilterminated
Filename: "{app}\open-novi.cmd"; Description: "Open Novi"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{app}\Novi.Service.exe"; Parameters: "stop"; Flags: runhidden waituntilterminated skipifdoesntexist; RunOnceId: "StopNoviService"
Filename: "{app}\Novi.Service.exe"; Parameters: "uninstall"; Flags: runhidden waituntilterminated skipifdoesntexist; RunOnceId: "RemoveNoviService"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Novi Media Server"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveNoviFirewallRule"

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  Wrapper: String;
begin
  Result := '';
  Wrapper := ExpandConstant('{app}\Novi.Service.exe');
  if FileExists(Wrapper) then
  begin
    Exec(Wrapper, 'stop', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Exec(Wrapper, 'uninstall', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    MsgBox('Your Novi configuration, database, logs, and media library remain in ' + ExpandConstant('{commonappdata}\Novi') + '.', mbInformation, MB_OK);
end;
