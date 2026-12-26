@echo off
rem Build dist\TPH-MEDIA-Setup.msi - the Windows Installer package.
rem Requires: WiX Toolset 3 (candle/heat/light) and the folder build from
rem build_exe.bat. The .exe installer (build_installer.bat) is untouched.
cd /d "%~dp0"

set "WIXBIN="
rem 1) a local tools\wix folder, 2) %WIX% from the WiX installer, 3) PATH
if exist "tools\wix\candle.exe" set "WIXBIN=%~dp0tools\wix"
if not defined WIXBIN if defined WIX if exist "%WIX%bin\candle.exe" set "WIXBIN=%WIX%bin"
if not defined WIXBIN for %%W in (candle.exe) do if exist "%%~$PATH:W" set "WIXBIN=%%~dp$PATH:W"

if not defined WIXBIN (
  echo WiX Toolset 3 not found.
  echo Install it from https://github.com/wixtoolset/wix3/releases
  echo or unpack the binaries into tools\wix\ next to this project.
  exit /b 1
)

if not exist "dist\TPH MEDIA\TPH MEDIA.exe" (
  echo dist\TPH MEDIA\TPH MEDIA.exe not found.
  echo Run build_exe.bat first.
  exit /b 1
)

set "APPVER="
if exist ".venv\Scripts\python.exe" (
  for /f "delims=" %%V in ('".venv\Scripts\python.exe" -c "import app;print(app.__version__)"') do set "APPVER=%%V"
) else if exist "..\.venv\Scripts\python.exe" (
  for /f "delims=" %%V in ('"..\.venv\Scripts\python.exe" -c "import app;print(app.__version__)"') do set "APPVER=%%V"
) else (
  for /f "delims=" %%V in ('python -c "import app;print(app.__version__)"') do set "APPVER=%%V"
)
if not defined APPVER (
  echo Could not read the app version from app\__init__.py.
  exit /b 1
)
echo App version: %APPVER%

if exist "build\msi" rmdir /s /q "build\msi"
mkdir "build\msi"

rem Harvest every file of the onedir build. -gg gives each component a GUID;
rem a MajorUpgrade replaces the previous version, so new GUIDs per release are
rem fine.
"%WIXBIN%\heat.exe" dir "dist\TPH MEDIA" -cg AppFiles -dr INSTALLFOLDER -srd -sreg -scom -sfrag -gg -var var.SourceDir -out "build\msi\AppFiles.wxs"
if errorlevel 1 goto :failed

"%WIXBIN%\candle.exe" -nologo -dVersion=%APPVER% -dSourceDir="%CD%\dist\TPH MEDIA" -out "build\msi\AppFiles.wixobj" "build\msi\AppFiles.wxs"
if errorlevel 1 goto :failed

"%WIXBIN%\candle.exe" -nologo -dVersion=%APPVER% -dSourceDir="%CD%\dist\TPH MEDIA" -out "build\msi\TPH_MEDIA.wixobj" "installer\TPH_MEDIA.wxs"
if errorlevel 1 goto :failed

"%WIXBIN%\light.exe" -nologo -sval -out "dist\TPH-MEDIA-Setup.msi" "build\msi\TPH_MEDIA.wixobj" "build\msi\AppFiles.wixobj"
if errorlevel 1 goto :failed

rem Optional Authenticode signing (no-op without a certificate).
powershell -NoProfile -ExecutionPolicy Bypass -File assets\sign_build.ps1 "dist\TPH-MEDIA-Setup.msi"
if errorlevel 1 exit /b 1

echo.
echo MSI build OK: %~dp0dist\TPH-MEDIA-Setup.msi  (version %APPVER%)
exit /b 0

:failed
echo.
echo MSI build FAILED.
exit /b 1
