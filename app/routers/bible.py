"""Bible: import XML translations, browse, look up and search."""

from __future__ import annotations

import time

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, insert, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.bible.books import BOOKS, book_by_number
from app.bible.importer import parse_bible_xml
from app.config import Settings
from app.database import get_session
from app.errors import (
    ConflictError,
    NotFoundError,
    PayloadTooLargeError,
    ValidationError,
)
from app.models import BibleVersion, Verse, utcnow
from app.serializers import version_to_dict
from app.services.scripture import lookup, search

router = APIRouter(prefix="/api/bible", tags=["bible"])


def _settings(request: Request) -> Settings:
    return request.app.state.settings


@router.get("/books")
def canonical_books() -> dict:
    """The 66-book table, for pickers and reference hints."""
    return {
        "books": [
            {
                "number": book.number,
                "name": book.name,
                "osis": book.osis,
                "chapters": book.chapters,
            }
            for book in BOOKS
        ]
    }


@router.get("/versions")
def list_versions(session: Session = Depends(get_session)) -> dict:
    versions = session.scalars(
        select(BibleVersion).order_by(BibleVersion.is_default.desc(), BibleVersion.code)
    )
    return {"versions": [version_to_dict(version) for version in versions]}


@router.post("/import", status_code=201)
async def import_bible(
    request: Request,
    filename: str | None = Query(default=None, max_length=255),
    code: str | None = Query(default=None, max_length=16),
    name: str | None = Query(default=None, max_length=128),
    replace: bool = Query(default=False),
) -> dict:
    """Read a Bible XML file from the request body and store every verse.

    The browser posts the file's bytes directly (no multipart dependency),
    so the same endpoint works from the UI or from ``curl``.
    """
    settings = _settings(request)
    body = await request.body()
    if not body.strip():
        raise ValidationError("The request body is empty — send the XML file contents.")
    limit = settings.max_import_mb * 1024 * 1024
    if len(body) > limit:
        raise PayloadTooLargeError(
            f"That file is larger than the {settings.max_import_mb} MB import limit."
        )

    started = time.perf_counter()
    summary = await run_in_threadpool(
        _perform_import,
        request.app.state.db,
        settings,
        body,
        filename,
        code,
        name,
        replace,
    )
    summary["seconds"] = round(time.perf_counter() - started, 2)
    return summary


def _perform_import(
    database,  # noqa: ANN001 - Database instance, kept out of the signature
    settings: Settings,
    body: bytes,
    filename: str | None,
    code: str | None,
    name: str | None,
    replace: bool,
) -> dict:
    parsed = parse_bible_xml(body, code=code, name=name, filename=filename)
    if not parsed.verses:
        raise ValidationError("That file contains no verses.")

    with database.session() as session:
        existing = session.scalar(
            select(BibleVersion).where(
                func.lower(BibleVersion.code) == parsed.code.lower()
            )
        )
        replaced = False
        was_default = False
        if existing is not None:
            if not replace:
                raise ConflictError(
                    f"{parsed.code} is already imported. Tick 'Replace existing' "
                    "to overwrite it with this file."
                )
            was_default = existing.is_default
            session.delete(existing)
            session.flush()
            replaced = True

        has_default = bool(
            session.scalar(
                select(func.count())
                .select_from(BibleVersion)
                .where(BibleVersion.is_default.is_(True))
            )
        )
        version = BibleVersion(
            code=parsed.code,
            name=parsed.name,
            language=parsed.language,
            source_format=parsed.source_format,
            filename=filename,
            verse_count=len(parsed.verses),
            book_count=parsed.book_count,
            is_default=(not has_default)
            or was_default
            or parsed.code.lower() == settings.default_bible_version.lower(),
            imported_at=utcnow(),
        )
        session.add(version)
        session.flush()

        table = Verse.__table__
        rows = [
            {
                "version_id": version.id,
                "book": verse.book,
                "chapter": verse.chapter,
                "verse": verse.verse,
                "text": verse.text,
            }
            for verse in parsed.verses
        ]
        for start in range(0, len(rows), 2000):
            session.execute(insert(table), rows[start : start + 2000])
        session.commit()

        return {
            "version": version_to_dict(version),
            "verses": len(rows),
            "books": parsed.book_count,
            "chapters": parsed.chapter_count,
            "format": parsed.source_format,
            "replaced": replaced,
            "warnings": parsed.warnings,
        }


@router.delete("/versions/{version_id}")
def delete_version(
    version_id: int, session: Session = Depends(get_session)
) -> dict:
    version = session.get(BibleVersion, version_id)
    if version is None:
        raise NotFoundError("That Bible version is not imported.")
    code = version.code
    session.delete(version)
    session.commit()
    return {"deleted": code, "id": version_id}


@router.post("/versions/{version_id}/default")
def make_default(version_id: int, session: Session = Depends(get_session)) -> dict:
    version = session.get(BibleVersion, version_id)
    if version is None:
        raise NotFoundError("That Bible version is not imported.")
    for other in session.scalars(select(BibleVersion)):
        other.is_default = other.id == version_id
    session.commit()
    return version_to_dict(version)


@router.get("/versions/{version_id}/outline")
def outline(version_id: int, session: Session = Depends(get_session)) -> dict:
    """Books and chapter numbers present in an imported version."""
    version = session.get(BibleVersion, version_id)
    if version is None:
        raise NotFoundError("That Bible version is not imported.")

    rows = session.execute(
        select(Verse.book, Verse.chapter)
        .where(Verse.version_id == version_id)
        .distinct()
    ).all()
    books: dict[int, list[int]] = {}
    for book_number, chapter in rows:
        books.setdefault(book_number, []).append(chapter)

    outline_books = []
    for book_number in sorted(books):
        book = book_by_number(book_number)
        outline_books.append(
            {
                "number": book_number,
                "name": book.name if book else f"Book {book_number}",
                "chapters": sorted(books[book_number]),
            }
        )
    return {"version": version_to_dict(version), "books": outline_books}


@router.get("/versions/{version_id}/chapters/{book_number}/{chapter}")
def read_chapter(
    version_id: int,
    book_number: int,
    chapter: int,
    session: Session = Depends(get_session),
) -> dict:
    version = session.get(BibleVersion, version_id)
    if version is None:
        raise NotFoundError("That Bible version is not imported.")
    book = book_by_number(book_number)
    if book is None:
        raise ValidationError(f"There is no book number {book_number}.")

    verses = session.scalars(
        select(Verse)
        .where(
            Verse.version_id == version_id,
            Verse.book == book_number,
            Verse.chapter == chapter,
        )
        .order_by(Verse.verse)
    ).all()
    if not verses:
        raise NotFoundError(f"{book.name} {chapter} is not in {version.code}.")

    return {
        "version": version_to_dict(version),
        "book": {"number": book.number, "name": book.name},
        "chapter": chapter,
        "verses": [{"verse": v.verse, "text": v.text} for v in verses],
    }


@router.get("/lookup")
def lookup_reference(
    request: Request,
    ref: str = Query(..., max_length=120, description="e.g. John 3:16-18"),
    version: str | None = Query(default=None, max_length=16),
    verses_per_slide: int = Query(default=None, ge=1, le=8),
    session: Session = Depends(get_session),
) -> dict:
    """Parse a reference and return screen-ready verse groups."""
    settings = _settings(request)
    return lookup(
        session,
        ref,
        code=version,
        verses_per_slide=verses_per_slide or settings.verses_per_slide,
        settings=settings,
    )


@router.get("/search")
def search_verses(
    request: Request,
    q: str = Query(..., min_length=2, max_length=120),
    version: str | None = Query(default=None, max_length=16),
    limit: int = Query(default=40, ge=1, le=200),
    session: Session = Depends(get_session),
) -> dict:
    return search(
        session, q, code=version, limit=limit, settings=_settings(request)
    )
