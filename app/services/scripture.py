"""Scripture lookups: resolve a reference into screen-ready slide groups."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.bible.references import (
    ParsedReference,
    fetch_verses,
    group_verses,
    parse_reference,
)
from app.config import Settings
from app.errors import NotFoundError
from app.models import BibleVersion, Verse


def resolve_version(
    session: Session, code: str | None = None, settings: Settings | None = None
) -> BibleVersion:
    """Find a version by code, falling back to the configured/default one."""
    code = (code or "").strip()
    if code:
        version = session.scalar(
            select(BibleVersion).where(func.lower(BibleVersion.code) == code.lower())
        )
        if version is None:
            available = ", ".join(
                session.scalars(select(BibleVersion.code).order_by(BibleVersion.code))
            )
            raise NotFoundError(
                f"Bible version '{code}' is not imported"
                + (f" — available: {available}." if available else ". Import it first.")
            )
        return version

    if settings is not None and settings.default_bible_version:
        version = session.scalar(
            select(BibleVersion).where(
                func.lower(BibleVersion.code) == settings.default_bible_version.lower()
            )
        )
        if version is not None:
            return version

    version = session.scalar(
        select(BibleVersion).where(BibleVersion.is_default.is_(True))
    )
    if version is not None:
        return version

    version = session.scalar(
        select(BibleVersion).order_by(BibleVersion.imported_at.desc()).limit(1)
    )
    if version is None:
        raise NotFoundError(
            "No Bible is imported yet — open Bible ▸ Import and load an XML file."
        )
    return version


def lookup(
    session: Session,
    reference: str,
    *,
    code: str | None = None,
    verses_per_slide: int = 3,
    settings: Settings | None = None,
) -> dict:
    """Resolve a reference like ``John 3:16-17`` into grouped slides."""
    version = resolve_version(session, code, settings)
    parsed: ParsedReference = parse_reference(reference)
    rows = fetch_verses(session, version.id, parsed)

    if not rows:
        raise NotFoundError(
            f"'{parsed.label}' was not found in {version.code} ({version.name}). "
            "Check the reference or import that translation."
        )

    groups = group_verses(rows, verses_per_slide, parsed.book.name)
    return {
        "version": {"code": version.code, "name": version.name},
        "reference": parsed.label,
        "book": parsed.book.name,
        "verse_count": len(rows),
        "groups": groups,
    }


def scripture_slides(
    session: Session,
    reference: str,
    *,
    code: str | None = None,
    verses_per_slide: int = 3,
    settings: Settings | None = None,
) -> tuple[list[dict], dict]:
    """Slide dicts for the presenter, plus the lookup summary."""
    found = lookup(
        session,
        reference,
        code=code,
        verses_per_slide=verses_per_slide,
        settings=settings,
    )
    slides = [
        {
            "kind": "scripture",
            "reference": group["reference"],
            "lines": [],
            "verses": group["verses"],
        }
        for group in found["groups"]
    ]
    return slides, found


def search(
    session: Session,
    query: str,
    *,
    code: str | None = None,
    limit: int = 40,
    settings: Settings | None = None,
) -> dict:
    """Case-insensitive substring search across one translation."""
    version = resolve_version(session, code, settings)
    needle = query.strip()
    if not needle:
        return {"version": {"code": version.code, "name": version.name}, "matches": []}

    stmt = (
        select(Verse)
        .where(Verse.version_id == version.id, Verse.text.ilike(f"%{needle}%"))
        .order_by(Verse.book, Verse.chapter, Verse.verse)
        .limit(max(1, min(limit, 200)))
    )
    matches = [
        {
            "book": _book_name(verse.book),
            "book_number": verse.book,
            "chapter": verse.chapter,
            "verse": verse.verse,
            "reference": f"{_book_name(verse.book)} {verse.chapter}:{verse.verse}",
            "text": verse.text,
        }
        for verse in session.scalars(stmt)
    ]
    return {
        "version": {"code": version.code, "name": version.name},
        "query": needle,
        "matches": matches,
    }


def _book_name(number: int) -> str:
    from app.bible.books import book_by_number

    book = book_by_number(number)
    return book.name if book else f"Book {number}"
