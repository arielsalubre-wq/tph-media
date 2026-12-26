@echo off
rem Build dist\TPH MEDIA\TPH MEDIA.exe — a folder (onedir) Windows build.
rem A folder build opens in seconds; a one-file build unpacks ~126 MB on
rem every launch, which took ~30 s before the window even appeared.
cd /d "%~dp0"

set "PY="
if exist ".venv\Scripts\python.exe" set "PY=.venv\Scripts\python.exe"
if not defined PY if exist "..\.venv\Scripts\python.exe" set "PY=..\.venv\Scripts\python.exe"

if defined PY (
  "%PY%" -m pip install -q pyinstaller pillow
  if errorlevel 1 exit /b 1
  "%PY%" assets\make_icon.py
  if errorlevel 1 exit /b 1
  "%PY%" assets\bump_version.py
  if errorlevel 1 exit /b 1
  "%PY%" -m PyInstaller --clean --noconfirm TPH_MEDIA.spec
) else (
  python -m pip install -q pyinstaller pillow
  if errorlevel 1 exit /b 1
  python assets\make_icon.py
  if errorlevel 1 exit /b 1
  python assets\bump_version.py
  if errorlevel 1 exit /b 1
  python -m PyInstaller --clean --noconfirm TPH_MEDIA.spec
)

if errorlevel 1 (
  echo.
  echo Build FAILED.
  exit /b 1
)
rem Optional Authenticode signing: no-op unless a certificate is configured
rem in the environment (see assets\sign_build.ps1).
powershell -NoProfile -ExecutionPolicy Bypass -File assets\sign_build.ps1 "dist\TPH MEDIA\TPH MEDIA.exe"
if errorlevel 1 exit /b 1
echo.
echo Build OK: %~dp0dist\TPH MEDIA\TPH MEDIA.exe
