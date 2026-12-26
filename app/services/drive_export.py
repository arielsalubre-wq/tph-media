"""Upload the local library to a shared Google Drive folder.

The mirror of :mod:`app.services.drive_sync`: lyrics become ``.txt`` files,
Bible versions become importable TPH XML, and the actual background and
font files are copied into tidy subfolders. Files with the same name are
updated rather than duplicated, so repeated exports are safe.
(MP3 playback files are played from disk in place and never exported.)

Uploads need write access: use a service account shared as **Editor** on the
folder, or an OAuth client that has been granted ``drive.file``.
"""

from __future__ import annotations

import io
import mimetypes
import re
from pathlib import Path
from typing import Any, Protocol
from xml.sax.saxutils import escape

from sqlalchemy import select

from app.bible.books import book_by_number
from app.config import Settings
from app.database import Database
from app.errors import AppError
from app.models import Background, BibleVersion, Font, Lyric, Verse
from app.services import drive_sync

WRITE_SCOPE = "https://www.googleapis.com/auth/drive.file"
CATEGORIES = ("lyrics", "bible", "backgrounds", "fonts")
# PowerPoint slide JPEGs are Background rows with source="pptx". They have
# their own library tab in the app but are deliberately NOT uploaded.
MEDIA_SUBDIR = {
    "backgrounds": "backgrounds",
    "fonts": "fonts",
}
FOLDER_MIME = "application/vnd.google-apps.folder"
INVALID_NAME = re.compile(r'[\\/:*?"<>|\r\n]+')
RESUMABLE_ABOVE = 8 * 1024 * 1024


# --- names and file bodies --------------------------------------------------


def _safe_name(title: str, suffix: str) -> str:
    """A Drive-safe, readable name: ``Amazing Grace.txt``."""
    name = re.sub(r"\s+", " ", INVALID_NAME.sub(" ", title)).strip(" .")
    return f"{(name or 'Untitled')[:120]}{suffix.lower()}"


def _unique(name: str, used: set[str]) -> str:
    if name not in used:
        used.add(name)
        return name
    stem, suffix = Path(name).stem, Path(name).suffix
    index = 2
    while f"{stem} ({index}){suffix}" in used:
        index += 1
    result = f"{stem} ({index}){suffix}"
    used.add(result)
    return result


def lyric_bytes(lyric: Lyric) -> bytes:
    """Just the words, so a later sync round-trips into the same song."""
    return ((lyric.lyrics or "").strip() + "\n").encode("utf-8")


def bible_bytes(version: BibleVersion, verses: list[Verse]) -> bytes:
    """TPH generic XML — the same shape the Bible importer already accepts."""
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        f'<bible code="{escape(version.code)}" '
        f'name="{escape(version.name)}" '
        f'language="{escape(version.language or "en")}">',
    ]
    last_book: int | None = None
    last_chapter: int | None = None
    for verse in sorted(verses, key=lambda row: (row.book, row.chapter, row.verse)):
        if verse.book != last_book:
            if last_book is not None:
                lines.append("    </chapter>")
                lines.append("  </book>")
            book = book_by_number(verse.book)
            name = book.name if book else f"Book {verse.book}"
            lines.append(f'  <book number="{verse.book}" name="{escape(name)}">')
            last_book = verse.book
            last_chapter = None
        if verse.chapter != last_chapter:
            if last_chapter is not None:
                lines.append("    </chapter>")
            lines.append(f'    <chapter number="{verse.chapter}">')
            last_chapter = verse.chapter
        lines.append(
            f'      <verse number="{verse.verse}">{escape(verse.text or "")}</verse>'
        )
    if last_book is not None:
        lines.append("    </chapter>")
        lines.append("  </book>")
    lines.append("</bible>")
    return ("\n".join(lines) + "\n").encode("utf-8")


def _size(body: bytes | Path) -> int:
    return body.stat().st_size if isinstance(body, Path) else len(body)


# --- Drive upload client ----------------------------------------------------


class ExportClient(Protocol):
    def ensure_folder(self, parent_id: str, name: str) -> str: ...

    def files_in(self, folder_id: str) -> dict[str, str]: ...

    def upload(
        self, folder_id: str, name: str, body: bytes | Path, existing_id: str | None
    ) -> str: ...


class GoogleDriveUploadClient:
    """Drive v3 wrapper with the few calls the exporter needs."""

    def __init__(self, service: Any) -> None:
        self._service = service

    def _list(self, folder_id: str, mode: str) -> dict[str, str]:
        query = f"'{folder_id}' in parents and trashed = false"
        if mode == "folders":
            query += f" and mimeType = '{FOLDER_MIME}'"
        else:
            query += f" and mimeType != '{FOLDER_MIME}'"
        found: dict[str, str] = {}
        token: str | None = None
        while True:
            response = (
                self._service.files()
                .list(
                    q=query,
                    fields="nextPageToken, files(id, name)",
                    pageSize=1000,
                    pageToken=token,
                )
                .execute()
            )
            for item in response.get("files", []):
                found[item["name"]] = item["id"]
            token = response.get("nextPageToken")
            if not token:
                break
        return found

    def ensure_folder(self, parent_id: str, name: str) -> str:
        existing = self._list(parent_id, "folders").get(name)
        if existing:
            return existing
        created = (
            self._service.files()
            .create(
                body={
                    "name": name,
                    "mimeType": FOLDER_MIME,
                    "parents": [parent_id],
                },
                fields="id",
            )
            .execute()
        )
        return str(created["id"])

    def files_in(self, folder_id: str) -> dict[str, str]:
        return self._list(folder_id, "files")

    def upload(
        self, folder_id: str, name: str, body: bytes | Path, existing_id: str | None
    ) -> str:
        from googleapiclient.http import MediaIoBaseUpload

        mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
        if mime.startswith("text/"):
            mime += "; charset=utf-8"
        resumable = _size(body) > RESUMABLE_ABOVE
        if isinstance(body, Path):
            with body.open("rb") as handle:
                media = MediaIoBaseUpload(
                    handle, mimetype=mime, resumable=resumable
                )
                return self._send(folder_id, name, media, existing_id)
        media = MediaIoBaseUpload(io.BytesIO(body), mimetype=mime, resumable=resumable)
        return self._send(folder_id, name, media, existing_id)

    def _send(
        self, folder_id: str, name: str, media: Any, existing_id: str | None
    ) -> str:
        if existing_id:
            result = (
                self._service.files()
                .update(
                    fileId=existing_id, media_body=media, fields="id, name"
                )
                .execute()
            )
        else:
            result = (
                self._service.files()
                .create(
                    body={"name": name, "parents": [folder_id]},
                    media_body=media,
                    fields="id, name",
                )
                .execute()
            )
        return str(result["id"])


def build_upload_client(credentials_path: str) -> GoogleDriveUploadClient:
    client = drive_sync.build_client(credentials_path, scopes=[WRITE_SCOPE])
    return GoogleDriveUploadClient(client.service)


# --- the export itself ------------------------------------------------------


def _payloads(
    database: Database, media_dir: Path
) -> tuple[dict[str, list[tuple[str, bytes | Path]]], list[dict[str, str]]]:
    payloads: dict[str, list[tuple[str, bytes | Path]]] = {
        key: [] for key in CATEGORIES
    }
    skipped: list[dict[str, str]] = []
    used = {key: set() for key in CATEGORIES}

    with database.session() as session:
        for lyric in session.scalars(select(Lyric).order_by(Lyric.title)):
            name = _unique(_safe_name(lyric.title, ".txt"), used["lyrics"])
            payloads["lyrics"].append((name, lyric_bytes(lyric)))

        versions = session.scalars(select(BibleVersion).order_by(BibleVersion.code))
        for version in versions:
            verses = session.scalars(
                select(Verse)
                .where(Verse.version_id == version.id)
                .order_by(Verse.book, Verse.chapter, Verse.verse)
            ).all()
            name = _unique(_safe_name(version.code, ".xml"), used["bible"])
            payloads["bible"].append((name, bible_bytes(version, list(verses))))

        media_rows: list[tuple[str, str, str, str]] = []
        for row in session.scalars(select(Background).order_by(Background.name)):
            if row.source == "pptx" or row.builtin:
                # PowerPoint slides stay local only, and shipped built-ins
                # have no file to copy (they are regenerated in every install)
                continue
            media_rows.append(("backgrounds", row.name, row.filename, "background"))
        for row in session.scalars(select(Font).order_by(Font.family)):
            media_rows.append(("fonts", row.family, row.filename, "font"))

    for category, title, filename, kind in media_rows:
        path = media_dir / MEDIA_SUBDIR[category] / filename
        if not path.is_file():
            skipped.append(
                {
                    "name": title or filename,
                    "kind": kind,
                    "status": "skipped",
                    "detail": "File is missing on this PC.",
                }
            )
            continue
        name = _unique(_safe_name(title, Path(filename).suffix), used[category])
        payloads[category].append((name, path))
    return payloads, skipped


def export_library(
    database: Database,
    settings: Settings,
    client: ExportClient,
    folder_id: str,
    *,
    update_existing: bool = True,
) -> dict[str, Any]:
    """Upload every library item; one failure never aborts the rest.

    ``update_existing=False`` leaves same-named Drive files alone — useful
    for finishing a partially completed upload without re-sending everything.
    """
    base = getattr(settings, "base", settings)
    payloads, skipped = _payloads(database, Path(base.media_dir))
    counts = {
        "created": 0,
        "updated": 0,
        "unchanged": 0,
        "skipped": len(skipped),
        "failed": 0,
    }
    results: list[dict[str, str]] = list(skipped)

    for category in CATEGORIES:
        items = payloads[category]
        try:
            target = client.ensure_folder(folder_id, category)
            existing = client.files_in(target)
        except Exception as exc:
            detail = exc.detail if isinstance(exc, AppError) else str(exc)
            counts["failed"] += len(items)
            for name, _ in items:
                results.append(
                    {
                        "name": name,
                        "kind": category,
                        "status": "failed",
                        "detail": str(detail)[:300],
                    }
                )
            continue

        for name, body in items:
            file_id = existing.get(name)
            if file_id and not update_existing:
                counts["unchanged"] += 1
                results.append(
                    {
                        "name": name,
                        "kind": category,
                        "status": "unchanged",
                        "detail": "",
                    }
                )
                continue
            try:
                client.upload(target, name, body, file_id)
                status = "updated" if file_id else "created"
                counts[status] += 1
                results.append(
                    {"name": name, "kind": category, "status": status, "detail": ""}
                )
            except Exception as exc:
                detail = exc.detail if isinstance(exc, AppError) else str(exc)
                counts["failed"] += 1
                results.append(
                    {
                        "name": name,
                        "kind": category,
                        "status": "failed",
                        "detail": str(detail)[:300],
                    }
                )

    total = sum(len(items) for items in payloads.values()) + len(skipped)
    return {"total": total, **counts, "results": results}
