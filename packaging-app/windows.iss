[Setup]
AppId=DocuMindDesktop
AppName=DocuMind
AppVersion=0.4.0-beta.2+13
DefaultDirName={localappdata}\Programs\DocuMind
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=..\assets\DocuMind.ico
UninstallDisplayIcon={app}\DocuMind.exe
OutputDir=..\release
OutputBaseFilename=DocuMind-Windows-x64-Setup
Compression=lzma2/fast
[Files]
Source: "..\build\runtime\DocuMind\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Icons]
Name: "{userprograms}\DocuMind"; Filename: "{app}\DocuMind.exe"
[Run]
Filename: "{app}\DocuMind.exe"; Description: "Launch DocuMind"; Flags: nowait postinstall skipifsilent
