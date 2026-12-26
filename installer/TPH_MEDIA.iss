; TPH MEDIA — per-user Windows installer
; Compile with:  ISCC.exe installer\TPH_MEDIA.iss
; or simply run: build_installer.bat
;
; Per-user install (no admin / no UAC): everything lands under
;   {localappdata}\Programs\TPH MEDIA
; and the app itself keeps its database + imported media in
;   %APPDATA%\TPH MEDIA
; so uninstalling (or upgrading) never silently destroys user data.
; On first install the setup also SEEDS that data folder with the imported
; library (lyrics, Bible, backgrounds) — see the [Files] section below.

#define MyAppName "TPH MEDIA"
#define MyAppExeName "TPH MEDIA.exe"
#define MyPublisher "TPH MEDIA"

; Version: build_installer.bat passes /DMyAppVersion=x.y.z, read from
; app\__init__.py (assets\bump_version.py bumps it on every exe build), so
; the setup file can never disagree with the exe it wraps. The value below is
; only a fallback for compiling this .iss by hand from the Inno IDE.
#ifndef MyAppVersion
  #define MyAppVersion "1.1.17"
#endif

; WebView2 Evergreen bootstrapper. installer\runtime\MicrosoftEdgeWebView2Setup.exe
; is the official Microsoft installer (kept out of source control when absent):
; when it is there, the setup installs the runtime silently BEFORE launching the
; app, and only if the machine does not already have it.
#define WebView2Setup "runtime\MicrosoftEdgeWebView2Setup.exe"
#if FileExists(AddBackslash(SourcePath) + WebView2Setup)
  #define HaveWebView2Setup
#endif

; Stable AppId: upgrades replace the previous install instead of stacking.
; Changing this string would make Windows treat it as a different product.
#define MyAppId "{{7B3C1E6A-4F2D-4C9B-9A61-2D8E5F0C3A11"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyPublisher}
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes

; Per-user install: never request elevation.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=

; One installer per user; let a new version replace the old one.
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
VersionInfoVersion={#MyAppVersion}
VersionInfoProductVersion={#MyAppVersion}
VersionInfoProductTextVersion={#MyAppVersion}
VersionInfoTextVersion={#MyAppVersion}
VersionInfoCompany={#MyPublisher}
VersionInfoDescription={#MyAppName} setup
VersionInfoCopyright={#MyPublisher}

; The app writes nothing to {app} at run time (data lives in %APPDATA%),
; so no admin rights are needed for install or uninstall either.
AppMutex=TPH_MEDIA

; --- Output -------------------------------------------------------------
OutputDir=..\dist
OutputBaseFilename=TPH-MEDIA-Setup
Compression=lzma2/max
SolidCompression=yes
LZMANumBlockThreads=4
WizardStyle=modern
; Show the (unsigned) app's real icon instead of a generic setup icon.
SetupIconFile=..\assets\tph.ico
CloseApplications=yes
RestartApplications=no
DisableReadyMemo=no
; Keep the wizard readable at 100% DPI scaling.
MinVersion=10.0.17763

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; \
  GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
; The folder (onedir) build produced by build_exe.bat: TPH MEDIA.exe plus
; its _internal\ payload, copied wholesale so the installed app opens
; without unpacking anything at launch.
Source: "..\dist\TPH MEDIA\*"; DestDir: "{app}"; \
  Flags: ignoreversion recursesubdirs createallsubdirs

; --- WebView2 runtime bootstrapper --------------------------------------
; Only when the file was placed under installer\runtime. It runs from
; {tmp} after the files are copied and is removed again.
#ifdef HaveWebView2Setup
Source: {#WebView2Setup}; DestDir: "{tmp}"; Flags: deleteafterinstall
#endif

; --- seeded media library ------------------------------------------------
; assets\pack_seed.py (run by build_installer.bat) stages dist\seed\ with
; a cleaned database (lyrics, Bible verses, background records — minus the
; machine-specific settings) and the imported files themselves. Both land
; in %APPDATA%\TPH MEDIA, where the app keeps user data, so a fresh
; install arrives with the library already in place.
;
; onlyifdoesntexist  — an upgrade/reinstall never overwrites what is there
; uninsneveruninstall — uninstalling leaves the library behind; the
;                      uninstaller only removes it if the user explicitly
;                      opts in via CurUninstallStepChanged.
#ifexist "..\dist\seed\tphmedia.db"
Source: "..\dist\seed\tphmedia.db"; DestDir: "{userappdata}\TPH MEDIA"; \
  DestName: "tphmedia.db"; \
  Flags: onlyifdoesntexist uninsneveruninstall
#endif
; media.ready is the marker pack_seed.py drops next to the media folder;
; guarding on it keeps a hand-run ISCC (no seed staged) building fine.
#ifexist "..\dist\seed\media.ready"
Source: "..\dist\seed\media\*"; \
  DestDir: "{userappdata}\TPH MEDIA\media"; \
  Flags: recursesubdirs createallsubdirs onlyifdoesntexist uninsneveruninstall
#endif

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; \
  WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"
Name: "{group}\Uninstall {#MyAppName}"; \
  Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; \
  WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; \
  Tasks: desktopicon

[Run]
#ifdef HaveWebView2Setup
; The runtime first (only if it is missing), so the app entry below always
; finds a working WebView2.
Filename: "{tmp}\MicrosoftEdgeWebView2Setup.exe"; Parameters: "/silent /install"; \
  StatusMsg: "Installing Microsoft Edge WebView2 Runtime…"; \
  Flags: waituntilterminated; Check: NeedsWebView2
#endif
Filename: "{app}\{#MyAppExeName}"; \
  Description: "{cm:LaunchProgram,{#MyAppName}}"; \
  Flags: nowait postinstall skipifsilent

; --------------------------------------------------------------- uninstall
; The app's database and imported backgrounds live in %APPDATA%\TPH MEDIA.
; They are ALWAYS kept unless the user explicitly opts in to deleting them.

[UninstallDelete]
; Sweep any stragglers in the install folder (the app never writes there,
; so this is just housekeeping). User data in %APPDATA% is NOT touched —
; see CurUninstallStepChanged below.
type: filesandordirs; name: "{app}\*"

[Code]
// --- WebView2 runtime check ------------------------------------------------
// The Evergreen runtime registers itself under EdgeUpdate\Clients with this
// fixed product GUID (per-machine or per-user, 64- or 32-bit registry view).
function WebView2Version(): String;
var
  Version: String;
begin
  Version := '';
  if RegQueryStringValue(HKCU,
       'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
       'pv', Version) then
    Result := Version
  else if RegQueryStringValue(HKLM,
       'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
       'pv', Version) then
    Result := Version
  else if RegQueryStringValue(HKLM,
       'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
       'pv', Version) then
    Result := Version
  else
    Result := '';
end;

function NeedsWebView2(): Boolean;
var
  Version: String;
begin
  Version := WebView2Version();
  Result := (Version = '') or (Version = '0.0.0.0');
end;

// Without a bundled bootstrapper, say exactly what is missing instead of
// letting the app fall back to a browser window later.
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
#ifndef HaveWebView2Setup
  if NeedsWebView2() then
    Result := 'Microsoft Edge WebView2 Runtime is required.' + #13#10 + #13#10 +
      'Install it from https://developer.microsoft.com/microsoft-edge/webview2/ ' +
      'and run this setup again.';
#endif
end;

// Ask, at uninstall time, whether to also remove the user's data.
// Default answer is NO — data is never deleted silently.
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataDir: String;
  DeleteData: Boolean;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    DataDir := ExpandConstant('{userappdata}\TPH MEDIA');
    if DirExists(DataDir) then
    begin
      DeleteData := MsgBox(
        'Also delete your TPH MEDIA data?' + #13#10 + #13#10 +
        DataDir + #13#10 + #13#10 +
        'This contains your database (lyrics, Bible versions, settings) ' +
        'and every background you imported.' + #13#10 + #13#10 +
        'Click No to keep it (you can reinstall later and everything ' +
        'will still be there).',
        mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
      if DeleteData then
        DelTree(DataDir, True, True, True);
    end;
  end;
end;
