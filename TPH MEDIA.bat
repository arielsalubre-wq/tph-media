@echo off
setlocal EnableExtensions
rem ==========================================================================
rem  TPH MEDIA - double-click launcher
rem
rem  Starts ONE local process. desktop.py runs the Python backend and serves
rem  every file the app is made of from app\static:
rem
rem    *.py   app\, app\routers\, app\services\   -> the backend and API
rem    *.html app\static\*.html                     -> the pages
rem    *.js   app\static\js\*.js                    -> the page scripts
rem    *.css  app\static\css\*.css                  -> the styles
rem
rem  Nothing is fetched from another server: the pages and scripts come from
rem  this same process on http://127.0.0.1:8799, and no separate dev server,
rem  build step or internet connection is used.
rem
rem  The app is restarted on every launch so the window always shows the
rem  latest code, and its output is kept in tphmedia-launcher.log.
rem ==========================================================================
cd /d "%~dp0"

set "PORT=8799"
set "LOG=%~dp0tphmedia-launcher.log"

rem --- 1. find Python: project venv, parent venv, then PATH ----------------
set "PY="
if exist ".venv\Scripts\python.exe" set "PY=.venv\Scripts\python.exe"
if not defined PY if exist "..\.venv\Scripts\python.exe" set "PY=..\.venv\Scripts\python.exe"
if not defined PY for /f "delims=" %%I in ('where python 2^>nul') do if not defined PY set "PY=%%I"
if not defined PY (
    echo Python was not found.
    echo Install Python 3, or create .venv and install requirements.txt.
    pause
    exit /b 1
)

rem pythonw is the same interpreter without a console window
set "PYW="
if /i "%PY%"=="python" (
    set "PYW=pythonw"
) else (
    for %%I in ("%PY%") do if exist "%%~dpIpythonw.exe" set "PYW=%%~dpIpythonw.exe"
)
if not defined PYW set "PYW=%PY%"

rem --- 2. check the packages the app imports -------------------------------
"%PY%" -c "import fastapi, uvicorn, sqlalchemy, pydantic_settings, webview" >nul 2>&1
if errorlevel 1 (
    echo Missing Python packages.
    echo Run:  "%PY%" -m pip install -r requirements.txt
    pause
    exit /b 1
)

rem --- 3. close the copy that is still running -----------------------------
rem An old window keeps the interface it loaded when it started, which looks
rem like the launcher "not having the changes". Only this app's own copies
rem are touched (the desktop.py processes below, and the packaged exe),
rem never other Python programs.
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('python.exe','pythonw.exe') -and $_.CommandLine -match 'desktop\.py' } | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p) { $p.CloseMainWindow() | Out-Null } }" >nul 2>&1
rem The packaged exe (dist\TPH MEDIA.exe) is the same app on a random free
rem port, so neither the desktop.py match above nor the port kill below
rem reaches it: close it gracefully too, or its window keeps showing the
rem interface it loaded when it started (without the Service List's
rem Replace passage button, for example) next to the fresh one.
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process -Name 'TPH MEDIA' -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null }" >nul 2>&1
timeout /t 2 /nobreak >nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('python.exe','pythonw.exe') -and $_.CommandLine -match 'desktop\.py' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process -Name 'TPH MEDIA' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue" >nul 2>&1

rem Free the pinned port as well. An older server (or the packaged exe) still
rem holding 8799 would answer the new window with the interface it loaded when
rem it started, which looks like the launcher "not having the changes".
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }" >nul 2>&1
timeout /t 1 /nobreak >nul

rem --- 4. start the app ----------------------------------------------------
rem desktop.py reads the current .py modules and app\static serves the
rem current .html/.js/.css files, so every edit is live on the next launch.
start "" "%PYW%" desktop.py --port %PORT% 1>"%LOG%" 2>&1

rem --- 5. make sure it really came up --------------------------------------
powershell -NoProfile -Command "for ($i = 0; $i -lt 40; $i++) { if (Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue) { exit 0 }; Start-Sleep -Milliseconds 500 }; exit 1" >nul 2>&1
if errorlevel 1 (
    echo.
    echo TPH MEDIA did not start on port %PORT%.
    if exist "%LOG%" (
        echo ---- tphmedia-launcher.log ----
        type "%LOG%"
        echo ------------------------------
    )
    echo Starting it once with a console window so the error is visible...
    "%PY%" desktop.py --port %PORT%
    pause
    exit /b 1
)

rem --- 6. confirm the server that came up serves the CURRENT present.js ----
rem The Service List's Replace passage button lives in present.js (loaded
rem by present.html as ?v=188). If an older copy were still answering on
rem the port, the fresh window would open without it and look like the
rem update never landed — note it in the launcher log instead of failing
rem silently. Best effort only: this never blocks the launch.
powershell -NoProfile -Command "try { $js = (Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/static/js/present.js?v=189' -TimeoutSec 5).Content; if ($js -match 'Replace passage') { Add-Content -Path '%LOG%' -Value 'present.js check OK: Replace passage found (v189)' } else { Add-Content -Path '%LOG%' -Value 'WARNING: served present.js has no Replace passage - an old copy may still be answering on this port' } } catch { Add-Content -Path '%LOG%' -Value ('present.js check failed: ' + $_.Exception.Message) }" >nul 2>&1

rem Started fine - close this launcher window.
endlocal
exit /b 0
