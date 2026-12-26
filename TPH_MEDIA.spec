# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller build for the TPH MEDIA desktop app.

Build with::

    python -m PyInstaller TPH_MEDIA.spec

or simply double-click / run ``build_exe.bat``. The result is an onedir
build in ``dist\\TPH MEDIA\\`` (``TPH MEDIA.exe`` + ``_internal\\``): the
app starts without unpacking a 100+ MB archive on every launch, which
made the old one-file build take tens of seconds to open.
"""

from PyInstaller.utils.hooks import collect_all

datas = [
    # pages, css and js served by FastAPI from app/static
    ("app/static", "app/static"),
    # demo Bible XML for ``TPH MEDIA.exe --seed``
    ("sample_data", "sample_data"),
]
binaries = []
hiddenimports = [
    # uvicorn resolves its logging/loop/protocol modules by string name
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.http.httptools_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "anyio._backends._asyncio",
    "h11",
    "click",
    "websockets",
    # Google Drive sync (imports happen lazily inside drive_sync)
    "googleapiclient.discovery",
    "googleapiclient.http",
    "google_auth_oauthlib.flow",
    "google.oauth2.service_account",
    "google.oauth2.credentials",
]

# pywebview picks its platform backend lazily — ship the whole package.
webview_datas, webview_binaries, webview_hidden = collect_all("webview")
datas += webview_datas
binaries += webview_binaries
hiddenimports += webview_hidden

a = Analysis(
    ["desktop.py"],
    pathex=["."],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    # Dev-machine leftovers that third-party imports mention optionally
    # (IPython/jupyter/matplotlib/pandas/pytest chains): never imported by
    # the running app, and excluding them keeps ~60 MB out of the bundle.
    excludes=[
        "tkinter",
        "matplotlib",
        "pandas",
        "IPython",
        "ipykernel",
        "jedi",
        "parso",
        "jupyter_client",
        "jupyter_core",
        "notebook",
        "nbformat",
        "nbconvert",
        "pytest",
        "_pytest",
        "iniconfig",
        "pluggy",
    ],
    noarchive=False,
)

# googleapiclient ships discovery schemas for ~600 Google APIs (~105 MB);
# this app builds only the Drive v3 service. Keep its schema (so Drive
# works offline) and drop the rest.
def _keep_discovery_doc(entry):
    dest = str(entry[0]).replace("\\", "/")
    if "/discovery_cache/documents/" not in dest:
        return True
    return dest.rsplit("/", 1)[-1] in ("drive.v2.json", "drive.v3.json")


a.datas = [entry for entry in a.datas if _keep_discovery_doc(entry)]

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,  # onedir: binaries stay in _internal\,
                            # nothing is unpacked at launch
    name="TPH MEDIA",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,          # windowed app: no console flash
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon="assets/tph.ico",
    version="assets/file_version_info.txt",
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="TPH MEDIA",
)
