"""Pull church content from a shared Google Drive folder into the library.

Drive is a *source of files*, never a live server for the presenter: nothing
here touches ``present_state`` or the projector's polling path. A sync is run
on demand (before a service), downloads changed files into a local cache, and
hands them to the very same importers the upload buttons use. Once the bytes
are on this PC the app is completely offline-safe.

Two sign-in methods are supported, chosen by the shape of the credentials
JSON: a service-account key (best for a shared team folder) or an OAuth
"Desktop app" client secret (first sync opens a browser and caches a token
next to that file).
"""

from __future__ import annotations

import io
import json
import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol

from sqlalchemy import func, select

from app.config import Settings
from app.database import Database
from app.errors import AppError, ValidationError
from app.models import Background, BibleVersion, Font, Lyric
from app.services.media import (
    IMAGE_TYPES,
    VIDEO_TYPES,
    safe_filename,
    stored_key,
    upload_key,
)
from app.services.media import (
    media_type as detect_media_type,
)

SCOPE = "https://www.googleapis.com/auth/drive.readonly"
LYRIC_TYPES = {".txt", ".md"}
BIBLE_TYPES = {".xml"}
FONT_TYPES = {".ttf", ".otf", ".woff", ".woff2"}
STATE_FILE = ".drive-sync.json"
MAX_DEPTH = 5
LYRIC_LIMIT = 4 * 1024 * 1024
FONT_LIMIT = 24 * 1024 * 1024

FOLDER_RE = re.compile(r"/folders/([A-Za-z0-9_-]+)")
SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
FAMILY_RE = re.compile(r"^[A-Za-z0-9_ \-'.]{1,64}$")
NUMBER_PREFIX_RE = re.compile(r"^\s*\d+\s*[-._)]?\s*")

# --- small pure helpers ----------------------------------------------------


def normalize_folder_id(value: str) -> str:
    """Accept a folder ID or a full ``drive.google.com/drive/folders/…`` link."""
    raw = value.strip()
    match = FOLDER_RE.search(raw)
    if match:
        raw = match.group(1)
    if not re.fullmatch(r"[A-Za-z0-9_-]+", raw):
        raise ValidationError(
            "That does not look like a Google Drive folder ID or share link."
        )
    return raw


def classify(filename: str) -> str | None:
    """Which library does a Drive file belong to, if any?"""
    suffix = Path(filename).suffix.lower()
    if suffix in LYRIC_TYPES:
        return "lyric"
    if suffix in BIBLE_TYPES:
        return "bible"
    if suffix in FONT_TYPES:
        return "font"
    if suffix in IMAGE_TYPES | VIDEO_TYPES:
        return "background"
    return None


def display_title(filename: str) -> str:
    """"01 - Amazing Grace.txt" -> "Amazing Grace"."""
    stem = NUMBER_PREFIX_RE.sub("", Path(filename).stem).strip()
    return (stem or "Untitled")[:200]


def bible_code(filename: str) -> str:
    """A stable version code from the file name (KJV.xml -> KJV)."""
    code = re.sub(r"[^A-Za-z0-9]+", "", Path(filename).stem).upper()[:16]
    return code or "DRIVE"


def state_path(settings: Settings) -> Path:
    base = getattr(settings, "base", settings)
    return Path(base.media_dir) / STATE_FILE


def load_state(path: Path) -> dict[str, Any]:
    """The checksum bookkeeping; a missing or damaged file means a fresh sync."""
    empty: dict[str, Any] = {"version": 1, "files": {}, "last_sync": None}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return empty
    if not isinstance(data, dict) or not isinstance(data.get("files"), dict):
        return empty
    return {
        "version": 1,
        "files": data["files"],
        "last_sync": data.get("last_sync"),
    }


def save_state(path: Path, state: dict[str, Any]) -> None:
    """Write beside the old state, then replace: never leave a half-written file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(path.suffix + ".part")
    part.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    part.replace(path)


def _size_limit(settings: Settings, kind: str) -> int:
    base = getattr(settings, "base", settings)
    if kind == "bible":
        return base.max_import_mb * 1024 * 1024
    if kind == "background":
        return base.max_media_mb * 1024 * 1024
    if kind == "font":
        return FONT_LIMIT
    return LYRIC_LIMIT


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


# --- Drive API client ------------------------------------------------------


class DriveClient(Protocol):
    """The two calls sync_folder needs — easy to fake in tests."""

    def list_files(self, folder_id: str) -> list[dict[str, Any]]: ...

    def download(self, file_id: str) -> bytes: ...


class GoogleDriveClient:
    """Thin wrapper over the Google Drive v3 API."""

    def __init__(self, service: Any) -> None:
        self._service = service

    @property
    def service(self) -> Any:
        return self._service

    def list_files(self, folder_id: str) -> list[dict[str, Any]]:
        """Every file in the folder and its subfolders (breadth-first)."""
        found: list[dict[str, Any]] = []
        seen: set[str] = set()
        queue: list[tuple[str, int]] = [(folder_id, 0)]
        while queue:
            current, depth = queue.pop(0)
            if current in seen:
                continue
            seen.add(current)
            token: str | None = None
            while True:
                response = (
                    self._service.files()
                    .list(
                        q=f"'{current}' in parents and trashed = false",
                        spaces="drive",
                        fields=(
                            "nextPageToken, files(id, name, mimeType, "
                            "md5Checksum, size, modifiedTime)"
                        ),
                        pageSize=1000,
                        pageToken=token,
                    )
                    .execute()
                )
                for item in response.get("files", []):
                    if item.get("mimeType") == "application/vnd.google-apps.folder":
                        if depth < MAX_DEPTH:
                            queue.append((str(item["id"]), depth + 1))
                    else:
                        found.append(item)
                token = response.get("nextPageToken")
                if not token:
                    break
        return found

    def download(self, file_id: str) -> bytes:
        # imported lazily: the rest of the app must run without Google packages
        from googleapiclient.http import MediaIoBaseDownload

        buffer = io.BytesIO()
        request = self._service.files().get_media(fileId=file_id)
        downloader = MediaIoBaseDownload(buffer, request, chunksize=4 * 1024 * 1024)
        done = False
        while not done:
            _, done = downloader.next_chunk()
        return buffer.getvalue()


def oauth_browser() -> str | None:
    """Prefer Brave for the sign-in window when it is installed.

    ``InstalledAppFlow.run_local_server`` takes the name passed to
    ``webbrowser.get``, so register Brave under that name first. Returning
    ``None`` simply keeps whatever browser Windows defaults to.
    """
    import os
    import webbrowser

    override = os.environ.get("TPH_OAUTH_BROWSER", "").strip()
    if override:
        return override
    brave = Path("BraveSoftware/Brave-Browser/Application/brave.exe")
    roots = (
        os.environ.get("PROGRAMFILES", ""),
        os.environ.get("PROGRAMFILES(X86)", ""),
        os.environ.get("LOCALAPPDATA", ""),
    )
    candidates = [Path(root) / brave for root in roots if root]
    for executable in candidates:
        if executable.is_file():
            webbrowser.register(
                "brave", None, webbrowser.BackgroundBrowser(str(executable))
            )
            return "brave"
    return None


def build_client(
    credentials_path: str, scopes: list[str] | None = None
) -> GoogleDriveClient:
    """Sign in with a service account key or an installed-app OAuth client.

    ``scopes`` is overridable so the uploader can ask for write access with
    the same credentials file as the read-only sync.
    """
    scopes = scopes or [SCOPE]
    path = Path(credentials_path).expanduser()
    if not path.is_file():
        raise AppError(
            f"Credentials file not found: {path}. Enter the path to a Google "
            "service-account JSON or OAuth client-secret JSON in Settings."
        )
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise AppError(f"Could not read the credentials file: {exc}") from exc

    try:
        from google.auth.transport.requests import Request
        from googleapiclient.discovery import build
    except ImportError as exc:
        raise AppError(
            "Google Drive sync needs its extra packages. Run: pip install "
            "google-api-python-client google-auth-oauthlib"
        ) from exc

    try:
        if raw.get("type") == "service_account":
            from google.oauth2 import service_account

            credentials = service_account.Credentials.from_service_account_file(
                str(path), scopes=scopes
            )
        else:
            from google.oauth2.credentials import Credentials
            from google_auth_oauthlib.flow import InstalledAppFlow

            token_path = path.with_name(f"{path.stem}.token.json")
            credentials = None
            if token_path.is_file():
                token = Credentials.from_authorized_user_file(str(token_path), scopes)
                # A token from the read-only sync cannot upload: sign in again
                # when the cached scopes are broader than what it was given.
                if not set(scopes).issubset(set(token.scopes or [])):
                    token = None
                credentials = token
            if credentials is None or not credentials.valid:
                if credentials and credentials.expired and credentials.refresh_token:
                    credentials.refresh(Request())
                else:
                    flow = InstalledAppFlow.from_client_secrets_file(str(path), scopes)
                    credentials = flow.run_local_server(
                        port=0, prompt="consent", browser=oauth_browser()
                    )
                token_path.write_text(credentials.to_json(), encoding="utf-8")
        # A dead network or a permission error must fail fast: without a
        # timeout the Google client can sit waiting forever and hold the
        # single-sync lock (which would freeze every later button press).
        import httplib2
        from google_auth_httplib2 import AuthorizedHttp

        http = AuthorizedHttp(credentials, http=httplib2.Http(timeout=30))
        service = build(
            "drive",
            "v3",
            http=http,
            cache_discovery=False,
            num_retries=1,
        )
    except AppError:
        raise
    except Exception as exc:
        raise AppError(f"Could not sign in to Google Drive: {exc}") from exc
    return GoogleDriveClient(service)


# --- importers -------------------------------------------------------------


def _target_exists(database: Database, kind: str, target_id: Any) -> bool:
    if not target_id:
        return False
    model = {
        "lyric": Lyric,
        "bible": BibleVersion,
        "background": Background,
        "font": Font,
    }[kind]
    try:
        with database.session() as session:
            return session.get(model, int(target_id)) is not None
    except (TypeError, ValueError):
        return False


def _import_lyric(
    database: Database, name: str, body: bytes, target_id: Any
) -> tuple[str, int, str]:
    text = body.decode("utf-8-sig", errors="replace").replace("\r\n", "\n").strip()
    if not text:
        raise ValidationError("The file is empty.")
    title = display_title(name)
    with database.session() as session:
        row = session.get(Lyric, int(target_id)) if target_id else None
        if row is None:
            row = session.scalar(
                select(Lyric).where(func.lower(Lyric.title) == title.casefold())
            )
        if row is None:
            # Only the words come from Drive. Per-song slide looks, pinned
            # backgrounds and text edits made in the app stay untouched.
            row = Lyric(title=title, lyrics=text)
            session.add(row)
            status = "imported"
        else:
            row.lyrics = text
            status = "updated"
        session.commit()
        return status, int(row.id), ""


def _import_bible(
    database: Database, settings: Settings, name: str, body: bytes
) -> tuple[str, int, str]:
    # imported here to keep the router/service dependency acyclic
    from app.routers.bible import _perform_import

    code = bible_code(name)
    with database.session() as session:
        exists = (
            session.scalar(
                select(BibleVersion.id).where(
                    func.lower(BibleVersion.code) == code.lower()
                )
            )
            is not None
        )
    summary = _perform_import(
        database,
        getattr(settings, "base", settings),
        body,
        name,
        code,
        display_title(name),
        True,
    )
    warnings = summary.get("warnings") or []
    return (
        "updated" if exists else "imported",
        int(summary["version"]["id"]),
        "; ".join(str(item) for item in warnings[:3]),
    )


def _import_background(
    database: Database, settings: Settings, name: str, body: bytes, target_id: Any
) -> tuple[str, int, str]:
    base = getattr(settings, "base", settings)
    kind = detect_media_type(name, "background")
    limit = base.max_media_mb * 1024 * 1024
    if len(body) > limit:
        raise ValidationError(f"Larger than the {base.max_media_mb} MB media limit.")

    root = Path(base.media_dir) / "backgrounds"
    root.mkdir(parents=True, exist_ok=True)
    stored = safe_filename(name)
    (root / stored).write_bytes(body)
    old_file: str | None = None
    try:
        with database.session() as session:
            row = session.get(Background, int(target_id)) if target_id else None
            if row is None:
                title = display_title(name)
                for candidate in session.scalars(select(Background)).all():
                    if candidate.source not in ("library", "queue"):
                        continue
                    if (
                        stored_key(candidate.filename) == upload_key(name)
                        or candidate.name.casefold() == title.casefold()
                    ):
                        row = candidate
                        break
            if row is None:
                row = Background(
                    name=display_title(name),
                    filename=stored,
                    media_type=kind,
                    loop=True,
                    speed=base.image_speed if kind == "image" else base.video_speed,
                    duration=None,
                    source="library",
                )
                session.add(row)
                status = "imported"
            else:
                old_file = row.filename
                row.filename = stored
                row.name = display_title(name)
                row.media_type = kind
                if kind == "image":
                    row.duration = None
                status = "updated"
            session.commit()
            row_id = int(row.id)
    except BaseException:
        (root / stored).unlink(missing_ok=True)
        raise
    if old_file and old_file != stored:
        (root / old_file).unlink(missing_ok=True)
    return status, row_id, ""


def _import_font(
    database: Database, media_dir: str, name: str, body: bytes, target_id: Any
) -> tuple[str, int, str]:
    suffix = Path(name).suffix.lower()
    if suffix not in FONT_TYPES:
        raise ValidationError("That is not a supported font file.")
    if len(body) > FONT_LIMIT:
        raise ValidationError("Fonts must be smaller than 24 MB.")
    family = SAFE_NAME_RE.sub(" ", Path(name).stem).strip() or "Imported Font"
    family = family[:64]
    if not FAMILY_RE.match(family):
        raise ValidationError(
            "Font names may only use letters, numbers, spaces, dots and dashes."
        )

    root = Path(media_dir) / "fonts"
    root.mkdir(parents=True, exist_ok=True)
    stem = SAFE_NAME_RE.sub("_", Path(name).stem).strip("._") or "font"
    stored = f"{uuid.uuid4().hex[:8]}_{stem}{suffix}"
    (root / stored).write_bytes(body)
    old_file: str | None = None
    try:
        with database.session() as session:
            row = session.get(Font, int(target_id)) if target_id else None
            if row is None:
                row = session.scalar(select(Font).where(Font.family == family))
            if row is None:
                row = Font(family=family, filename=stored, size=len(body))
                session.add(row)
                status = "imported"
            else:
                old_file = row.filename
                row.family = family
                row.filename = stored
                row.size = len(body)
                status = "updated"
            session.commit()
            row_id = int(row.id)
    except BaseException:
        (root / stored).unlink(missing_ok=True)
        raise
    if old_file and old_file != stored:
        (root / old_file).unlink(missing_ok=True)
    return status, row_id, ""


# --- the sync itself -------------------------------------------------------


def sync_folder(
    database: Database,
    settings: Settings,
    client: DriveClient,
    folder_id: str,
    state_file: Path,
) -> dict[str, Any]:
    """Import new/changed files; report every file instead of aborting on one."""
    media_dir = getattr(settings, "base", settings).media_dir
    files = client.list_files(folder_id)
    state = load_state(state_file)
    entries: dict[str, Any] = state["files"]
    counts = {"imported": 0, "updated": 0, "unchanged": 0, "skipped": 0, "failed": 0}
    results: list[dict[str, str]] = []

    for item in sorted(files, key=lambda row: str(row.get("name", "")).casefold()):
        name = str(item.get("name", ""))
        kind = classify(name)
        if kind is None:
            counts["skipped"] += 1
            results.append(
                {
                    "name": name,
                    "kind": "",
                    "status": "skipped",
                    "detail": "Unsupported file type",
                }
            )
            continue

        file_id = str(item.get("id", ""))
        # Native Google files have no MD5; their revision time works as well.
        checksum = str(item.get("md5Checksum") or item.get("modifiedTime") or "")
        prior = entries.get(file_id)
        if (
            prior
            and prior.get("checksum") == checksum
            and prior.get("kind") == kind
            and _target_exists(database, kind, prior.get("target_id"))
        ):
            counts["unchanged"] += 1
            results.append(
                {"name": name, "kind": kind, "status": "unchanged", "detail": ""}
            )
            continue

        try:
            prior_target = prior.get("target_id") if prior else None
            size = item.get("size")
            limit = _size_limit(settings, kind)
            if size is not None and int(size) > limit:
                raise ValidationError("File is too large for this library.")
            body = client.download(file_id)
            if not body:
                raise ValidationError("The file is empty.")
            if len(body) > limit:
                raise ValidationError("File is too large for this library.")

            if kind == "lyric":
                status, target, detail = _import_lyric(
                    database, name, body, prior_target
                )
            elif kind == "bible":
                status, target, detail = _import_bible(database, settings, name, body)
            elif kind == "background":
                status, target, detail = _import_background(
                    database, settings, name, body, prior_target
                )
            else:
                status, target, detail = _import_font(
                    database, media_dir, name, body, prior_target
                )

            entries[file_id] = {
                "checksum": checksum,
                "kind": kind,
                "name": name,
                "target_id": target,
            }
            counts[status] += 1
            results.append(
                {"name": name, "kind": kind, "status": status, "detail": detail}
            )
        except Exception as exc:  # one bad file must not ruin the whole sync
            detail = exc.detail if isinstance(exc, AppError) else str(exc)
            counts["failed"] += 1
            results.append(
                {
                    "name": name,
                    "kind": kind,
                    "status": "failed",
                    "detail": str(detail)[:300],
                }
            )

    last_sync = {"at": _now(), **counts}
    state["files"] = entries
    state["last_sync"] = last_sync
    save_state(state_file, state)
    return {"total": len(files), **counts, "results": results, "last_sync": last_sync}
