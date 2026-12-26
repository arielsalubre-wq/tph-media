# TPH MEDIA

A simple presentation app for churches and media teams — put **lyrics** and
**Bible verses** on screen, import **any Bible version from XML**, and run
**backgrounds** with loop and speed settings. One FastAPI process with a plain
HTML/CSS/JS UI (no Node build), shipped as a **desktop application**.

| Module | What it does |
|---|---|
| **Song Library** | Write/paste lyrics with `[Verse 1]` / `[Chorus]` markers — they become slides automatically. |
| **Bible** | Import any translation from XML (Zefania, OSIS or TPH format), manage versions, project a passage. |
| **Media** | The background and video library: import images and clips, set **loop** and **speed**, search, filter and bulk delete. |
| **Slides** | The deck editor: build PowerPoint-style slide decks with text, images, media and Bible verses. |
| **Present** | Control screen + projector output window, both polling one server-side state. |
| **Drive sync** | Pull lyrics, Bible XML, backgrounds and fonts from a shared Google Drive folder into the local library. |
| **Clock** | Always-on date/time in Philippine time (Asia/Manila, 12-hour) on the Present control screen. `GET /api/time` returns the same values. |

## Quick start

```powershell
cd TPH_MEDIA
pip install -r requirements.txt        # fastapi, uvicorn, sqlalchemy, pywebview

python seed.py                         # optional: demo lyrics, a Bible, backgrounds
python desktop.py                      # the app window opens on its own
```

On Windows you can also double-click **`TPH MEDIA.bat`** (uses `pythonw`, so no
console appears). `python seed.py --reset` wipes the demo data first.

### Desktop options

```powershell
python desktop.py --maximized          # start maximised
python desktop.py --port 8000          # pin the port (default: any free port)
python desktop.py --debug              # WebView developer tools
python desktop.py --browser            # no native window: default browser instead
```

Inside the app:

- *Open output screen* opens the projector view as a **separate native
  window** (a new tab in a browser). Control and output poll the same
  server-side state, so they stay in sync within a second.
- Control keyboard: **→ / Space** next · **←** previous · **B** black screen ·
  **Home** first slide.
- Closing the last window stops the embedded server.

If pywebview cannot start a window (e.g. WebView2 runtime missing), the app
says so in a dialog and falls back to the system browser so the service can
still run; `--browser` forces that mode. The Windows installer carries the
official WebView2 bootstrapper when it is present under `installer\runtime\`,
so a machine without the runtime gets it installed silently.

## Build a Windows `.exe`

```powershell
pip install -r requirements-dev.txt     # includes pyinstaller + pillow
build_exe.bat                           # or: python -m PyInstaller TPH_MEDIA.spec
```

Output: **`dist\TPH MEDIA\TPH MEDIA.exe`** plus its `_internal\` folder — a
folder (onedir) build that opens in seconds because nothing is unpacked at
launch. Copy the whole folder anywhere and double-click the exe; no Python
installation is needed on the target machine. `tphmedia.db` and the `media\`
folder are created in `%APPDATA%\TPH MEDIA` on first run.

```powershell
"dist\TPH MEDIA\TPH MEDIA.exe" --seed          # start with demo lyrics, a Bible, backgrounds
"dist\TPH MEDIA\TPH MEDIA.exe" --seed --reset  # wipe first, then reseed
```

Notes:

- The exe carries a proper icon and version resource (Properties → Details).
- First launch may show Windows SmartScreen ("More info → Run anyway") when the
  build is not code-signed. Signing is supported (see Code signing below).
- Rebuild after changing anything in `app/` or `app/static/`; `build_exe.bat`
  regenerates the icon and runs PyInstaller in one step.

## Build a Windows installer

```powershell
build_exe.bat            # produces dist\TPH MEDIA.exe first
build_installer.bat      # wraps it into dist\TPH-MEDIA-Setup.exe
```

Output: **`dist\TPH-MEDIA-Setup.exe`** — a per-user setup wizard (no admin
rights, no UAC prompt) that installs to `%LocalAppData%\Programs\TPH MEDIA`
and creates Start Menu (and optional Desktop) shortcuts.

Requires [Inno Setup 6](https://jrsoftware.org/isinfo.php):

```powershell
winget install --id JRSoftware.InnoSetup -e
```

Notes:

- **Your data is safe.** Lyrics, Bible versions, settings and imported
  backgrounds live in `%APPDATA%\TPH MEDIA`, which install and upgrade never
  touch. The uninstaller asks explicitly before deleting it and defaults to
  keeping it.
- The setup version is read from `app\__init__.py` at build time, so it always
  matches the exe it wraps.
- Upgrading is just running the new setup over the old install — same `AppId`,
  so Windows lists one entry, not two.
- Uninstall from **Settings → Apps**, the Start Menu, or `%LocalAppData%\Programs\TPH MEDIA\unins000.exe`.
- Same SmartScreen caveat as the exe when unsigned; both the exe and the setup
  can be Authenticode-signed (see below).

## Build a Windows `.msi`

The Inno Setup `.exe` setup above is unchanged; a Windows Installer package can
be built alongside it with WiX Toolset 3 (`candle` / `heat` / `light`):

```powershell
build_exe.bat
build_msi.bat
```

Output: **`dist\TPH-MEDIA-Setup.msi`** — the same per-user install location
(`%LocalAppData%\Programs\TPH MEDIA`), same product identity and upgrade code,
Start Menu shortcut and Add/Remove Programs entry. It installs the application
only: the library in `%APPDATA%\TPH MEDIA` is never touched, so upgrades keep
all user data.

WiX is a build dependency, not vendored: install WiX 3 from
<https://github.com/wixtoolset/wix3/releases> and put `candle.exe`/`heat.exe`/
`light.exe` on `PATH`, in `%WIX%`, or in a local `tools\wix\` folder.

## Code signing

The app exe, the `.exe` setup and the `.msi` can be Authenticode-signed by
`assets\sign_build.ps1`, which the three build scripts call automatically.
Without a certificate it prints a note and skips, so normal builds are
unaffected.

```powershell
$env:TPH_SIGN_CERT = "C:\keys\tph-codesign.pfx"   # or TPH_SIGN_THUMBPRINT
$env:TPH_SIGN_PASSWORD = "<pfx password>"
$env:TPH_SIGN_TIMESTAMP = "http://timestamp.digicert.com"  # optional
build_exe.bat
```

The script signs with SHA-256 and an RFC 3161 timestamp, then verifies each
signature. It requires `signtool.exe` from the Windows SDK Signing Tools.
Certificates and passwords are read from the environment only and are never
written into the source.

## Bible import

Any XML translation, posted as raw bytes — no multipart, works from the UI or
curl:

```bash
curl -X POST "http://127.0.0.1:8000/api/bible/import?filename=kjv.xml&code=KJV" \
     --data-binary @kjv.xml
```

Recognised formats (auto-detected from content):

| Format | Shape |
|---|---|
| **Zefania XML** | `<BIBLE><CHAP><VERS>` |
| **OSIS XML** | `<verse osisID="Jn 3:16">` |
| **TPH generic** | `<bible code><book number><chapter number><verse number>` |

Sample files live in `sample_data/` (`tph_sample.xml`, `zefania_sample.xml`,
`osis_sample.xml`). Re-importing an existing code requires
`replace=true`. The reference parser understands `John 3:16-18`,
`Psalm 23`, `John 3:16, 18` and whole books.

## Google Drive sync (optional)

Use Drive as a **shared content folder**, not as a server. TPH MEDIA pulls
files down on demand and imports them into the same local library the app
always uses — the control and projector windows still talk to localhost, so a
live service never depends on the internet.

### 1. Create credentials

In [Google Cloud Console](https://console.cloud.google.com/), create a project,
enable the **Google Drive API**, and make credentials. Two options:

| Option | Best for | What to download |
|---|---|---|
| **Service account** | A folder shared by the whole worship team | Service-account JSON key. Share the Drive folder with the service-account email as **Viewer**. |
| **OAuth client (Desktop app)** | Your own personal Drive | OAuth client-secret JSON. The first sync opens a browser to sign in; the token is cached beside that file (`.token.json`). |

Keep the JSON somewhere stable, e.g. `%USERPROFILE%\Documents\tph-drive.json`.
The app detects which kind it is from the file's contents. To check a file
before using it:

```powershell
python check_drive_credentials.py "%USERPROFILE%\Documents\tph-drive.json"
python check_drive_credentials.py "%USERPROFILE%\Documents\tph-drive.json" --list
```

The first command reports the key type and (for a service account) the exact
email to share the folder with. `--list` signs in and lists the folders that
key can see, which also proves the Drive API is enabled and sharing worked.

### 2. Point the app at the folder

In **Settings ▸ Google Drive Sync**:

- **Shared folder ID or link** — paste the folder URL
  (`https://drive.google.com/drive/folders/…`) or just its ID. Subfolders are
  included (up to five levels).
- **Credentials JSON path** — full path to the JSON from step 1.
- **Save Drive Settings**, then **Sync Now**.

You can also set defaults with `TPH_DRIVE_FOLDER_ID` and
`TPH_DRIVE_CREDENTIALS` (or a `.env` file); the Settings tab wins afterwards.

### 3. What gets synced

| File in Drive | Becomes |
|---|---|
| `.txt`, `.md` | A lyric. A leading `01 - ` is stripped from the title. `[Verse 1]` / `[Chorus]` markers work as usual. |
| `.xml` | A Bible version; the file name becomes its code (`KJV.xml` → `KJV`). Re-syncing replaces that version. |
| Images / videos | A library background (zoom/rate defaults apply). |
| `.ttf`, `.otf`, `.woff`, `.woff2` | An imported font, available in the font pickers. |

Anything else is skipped and listed in the result. Each file is tracked by its
Drive checksum in `<media_dir>/.drive-sync.json`: unchanged files are not
downloaded again, changed lyrics and backgrounds update the same library row,
and one bad file is reported without stopping the rest.

Drive is the source of truth for **words and files**. Slide looks, pinned
backgrounds and text positions you set in the app are preserved when a lyric
is updated. Run sync before the service — not while a song is on screen.

### Uploading the library to Drive

**Upload Library** in the same card does the reverse: it creates subfolders
`lyrics`, `bible`, `backgrounds`, `fonts`, `music` in the shared folder and
copies everything in:

- lyrics → `.txt` files (just the words, so they re-import cleanly)
- Bible versions → TPH-format `.xml`, generated from the stored verses
- backgrounds, fonts and music → the actual stored files

PowerPoint slide images are **not uploaded**; they stay local in the app's
media storage.

Files with the same name are **updated**, not duplicated, so repeat uploads
are safe. Missing media files are reported as skipped.

This needs **write** access, and it must come from the **OAuth client**, not
a service account: Google gives service accounts no storage quota in a personal
My Drive, so they can create folders but uploads fail with
`Service Accounts do not have storage quota`. Use the OAuth JSON as the
credentials path, grant the `drive.file` scope in the browser, and the app
re-authorises automatically if an older read-only token is cached.

## Settings tab

The **Settings** tab holds the day-to-day knobs (edits save to the database
and apply from the next request — no restart):

| Card | What it controls |
|---|---|
| **Display** | Which screen the output window opens on + fullscreen (`Open output` reads it) |
| **Bible settings** | Default translation, verses per slide, and Scripture **aspect ratio** (`Same as screen` leaves the projector's ratio untouched; 16:9/4:3 apply only while a passage is on screen) |
| **Presentation settings** | Lyric lines per slide (how sections split into slides) |
| **Keyboard Shortcuts** | Remap the Present screen keys (navigation, output, section jumps) with Add / × / ↺ per row or Reset all |
| **Application** | Version, build date, storage used (media + database) and developer (**TPH Church**) |

There is no Fonts Settings card: the song, deck and Scripture editors offer
the fonts **installed on the computer** (family names read from the OS font
files by `GET /api/fonts/system`), so any font installed in Windows can be
picked directly. Fonts imported earlier are still served from
`/media/fonts/…` as `@font-face` rules via `GET /api/fonts/styles` and stay
available in the editors for older songs and decks; the output screen polls
`GET /api/settings` every second, so size edits appear live on the projector.

## Configuration

Environment variables (prefix `TPH_`, or a `.env` file) — these are the boot
defaults; anything the Settings tab edits is stored in the database and wins
from then on:

| Variable | Default | Meaning |
|---|---|---|
| `TPH_DATABASE_URL` | `sqlite:///./tphmedia.db` | any SQLAlchemy URL |
| `TPH_MEDIA_DIR` | `./media` | where background files are stored/served |
| `TPH_DEFAULT_BIBLE_VERSION` | *(empty)* | code to prefer on lookups |
| `TPH_VERSES_PER_SLIDE` | `3` | default grouping for passages |
| `TPH_LINES_PER_SLIDE` | `5` | default lyric lines per slide |
| `TPH_IMAGE_SPEED` | `24.0` | default zoom seconds for new images |
| `TPH_VIDEO_SPEED` | `1.0` | default playback rate for new videos |
| `TPH_MAX_MEDIA_MB` | `512` | upload limit for backgrounds |
| `TPH_MAX_IMPORT_MB` | `64` | upload limit for Bible XML |
| `TPH_DRIVE_FOLDER_ID` | *(empty)* | shared Drive folder ID/link to sync from |
| `TPH_DRIVE_CREDENTIALS` | *(empty)* | path to the service-account or OAuth JSON key |

## Tests

```powershell
pip install -r requirements-dev.txt    # pytest, ruff
python -m pytest -q                    # lyrics, bible import (3 formats), backgrounds, presenter, pages, desktop
python -m ruff check .
```

## Layout

```
TPH_MEDIA/
├── desktop.py            # double-click / python desktop.py → native window
├── TPH MEDIA.bat         # Windows launcher (pythonw, no console)
├── build_exe.bat         # builds dist\TPH MEDIA\ (PyInstaller onedir)
├── build_installer.bat   # wraps it into dist\TPH-MEDIA-Setup.exe (Inno Setup)
├── build_msi.bat         # builds dist\TPH-MEDIA-Setup.msi (WiX Toolset 3)
├── TPH_MEDIA.spec        # PyInstaller build definition
├── installer/
│   ├── TPH_MEDIA.iss     # Inno Setup script (per-user, no admin)
│   ├── TPH_MEDIA.wxs     # WiX source for the MSI
│   └── runtime/          # WebView2 bootstrapper (downloaded, bundled when present)
├── assets/               # app icon generator, version resource, sign_build.ps1
├── app/
│   ├── desktop.py        # pywebview shell: server thread + windows
│   ├── main.py           # app factory, static/media mounts, page routes
│   ├── bible/            # canon table, reference parser, XML importer
│   ├── demo.py           # demo data (used by seed.py and exe --seed)
│   ├── routers/          # lyrics, sermons, bible, backgrounds, fonts, settings, present, meta
│   ├── services/         # lyric slides, scripture lookup, runtime settings
│   └── static/           # present.html, songs.html, media.html, deck.html + css/js (plain scripts)
├── sample_data/          # three sample Bible XML files
├── tests/                # pytest suite
├── check_drive_credentials.py  # validate a Google JSON key / list visible folders
├── seed.py               # demo lyrics, a Bible and two backgrounds
└── pyproject.toml        # pytest + ruff config
```

## Design notes

- **One state row.** The presenter stores the deck, position, blank flag and
  background in a single `present_state` row; control and output windows poll
  `GET /api/present/state` every second and post partial updates, so they can
  never disagree.
- **No build step.** `app/static/js/*.js` are plain scripts sharing globals
  (`TPH`, `qs`, `esc`, `toast`), so editing a page is a file refresh.
- **No multipart.** Bible XML and background files are posted as raw bytes with
  a `?filename=` query — fewer dependencies, curl-friendly.
- **Deck building never crashes.** A missing Bible or lyric returns a clear
  404 message instead of a broken screen.
- **Desktop shell.** `app/desktop.py` boots uvicorn on a free localhost port in
  a daemon thread, waits for `/api/health`, and opens a pywebview window;
  `window.pywebview.api` (`DesktopApi`) opens companion windows. Every path the
  page passes is validated as local — external URLs are refused.
