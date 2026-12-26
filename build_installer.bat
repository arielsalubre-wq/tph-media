@echo off
rem Build dist\TPH-MEDIA-Setup.exe — a per-user Windows installer.
rem Requires: Inno Setup 6 (ISCC.exe) and the folder build from build_exe.bat.
cd /d "%~dp0"

set "ISCC="
if exist "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" set "ISCC=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if not defined ISCC if exist "%ProgramFiles%\Inno Setup 6\ISCC.exe" set "ISCC=%ProgramFiles%\Inno Setup 6\ISCC.exe"
if not defined ISCC if exist "%LocalAppData%\Programs\Inno Setup 6\ISCC.exe" set "ISCC=%LocalAppData%\Programs\Inno Setup 6\ISCC.exe"

if not defined ISCC (
  echo Inno Setup 6 not found.
  echo Install it with:
  echo   winget install --id JRSoftware.InnoSetup -e
  exit /b 1
)

if not exist "dist\TPH MEDIA\TPH MEDIA.exe" (
  echo dist\TPH MEDIA\TPH MEDIA.exe not found.
  echo Run build_exe.bat first.
  exit /b 1
)

rem The installer must carry the SAME version as the exe it wraps.
rem assets\bump_version.py bumps app\__init__.py on every exe build, so read
rem it here instead of hardcoding it in the .iss.
set "PY="
if exist ".venv\Scripts\python.exe" set "PY=.venv\Scripts\python.exe"
if not defined PY if exist "..\.venv\Scripts\python.exe" set "PY=..\.venv\Scripts\python.exe"

set "APPVER="
if defined PY (
  for /f "delims=" %%V in ('"%PY%" -c "import app;print(app.__version__)"') do set "APPVER=%%V"
) else (
  for /f "delims=" %%V in ('python -c "import app;print(app.__version__)"') do set "APPVER=%%V"
)
if not defined APPVER (
  echo Could not read the app version from app\__init__.py.
  exit /b 1
)
echo App version: %APPVER%

rem Stage the media library the installer ships with — the imported lyrics,
rem Bible (database) and backgrounds/fonts/logo (media folder). See
rem assets\pack_seed.py; the .iss picks the result up from dist\seed\.
if defined PY (
  "%PY%" assets\pack_seed.py
) else (
  python assets\pack_seed.py
)
if errorlevel 1 (
  echo.
  echo Could not stage the media seed — installer build cancelled.
  exit /b 1
)

"%ISCC%" /DMyAppVersion=%APPVER% installer\TPH_MEDIA.iss
if errorlevel 1 (
  echo.
  echo Installer build FAILED.
  exit /b 1
)
rem Optional Authenticode signing of the setup: no-op without a certificate
rem (see assets\sign_build.ps1).
powershell -NoProfile -ExecutionPolicy Bypass -File assets\sign_build.ps1 "dist\TPH-MEDIA-Setup.exe"
if errorlevel 1 exit /b 1
echo.
echo Installer build OK: %~dp0dist\TPH-MEDIA-Setup.exe  (version %APPVER%)
