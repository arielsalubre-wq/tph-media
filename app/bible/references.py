"""Bible reference parsing: ``John 3:16-18, 20`` in, verse keys out."""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.bible.books import Book, match_book
from app.errors import ValidationError

# Longest verse range we will accept inside one chapter (Psalm 119 has 176).
_MAX_VERSE = 200

_CROSS_CHAPTER = re.compile(r"^(\d+)\s*:\s*(\d+)\s*[-–—]\s*(\d+)\s*:\s*(\d+)$")
_VERSE_RANGE = re.compile(r"^(\d+)\s*:\s*(\d+)\s*[-–—]\s*(\d+)$")
_SINGLE_VERSE = re.compile(r"^(\d+)\s*:\s*(\d+)$")
_CHAPTER_RANGE = re.compile(r"^(\d+)\s*[-–—]\s*(\d+)$")
_BARE = re.compile(r"^(\d+)$")


@dataclass(frozen=True)
class Span:
    """An inclusive run of verses. Verse ``1..N`` for a whole chapter."""

    start_chapter: int
    start_verse: int
    end_chapter: int
    end_verse: int

    @property
    def is_whole_chapter(self) -> bool:
        return (
            self.start_chapter == self.end_chapter
            and self.start_verse == 1
            and self.end_verse >= _MAX_VERSE
        )

    @property
    def is_whole_chapters(self) -> bool:
        return self.start_verse == 1 and self.end_verse >= _MAX_VERSE

    def label(self, book_name: str) -> str:
        if self.start_chapter == self.end_chapter:
            if self.is_whole_chapter:
                return f"{book_name} {self.start_chapter}"
            if self.start_verse == self.end_verse:
                return f"{book_name} {self.start_chapter}:{self.start_verse}"
            return (
                f"{book_name} {self.start_chapter}:{self.start_verse}-{self.end_verse}"
            )
        if self.is_whole_chapters:
            return f"{book_name} {self.start_chapter}-{self.end_chapter}"
        return (
            f"{book_name} {self.start_chapter}:{self.start_verse}-"
            f"{self.end_chapter}:{self.end_verse}"
        )


@dataclass(frozen=True)
class ParsedReference:
    book: Book
    spans: tuple[Span, ...]

    @property
    def label(self) -> str:
        return ", ".join(span.label(self.book.name) for span in self.spans)

    @property
    def is_chapters_only(self) -> bool:
        return all(span.is_whole_chapters for span in self.spans)


def split_book_and_body(raw: str) -> tuple[str, str] | None:
    """Split ``"1 John 1:9"`` into ``("1 John", "1:9")``.

    The chapter number is the first digit that follows a letter, which keeps
    the leading digit of books such as "1 John" or "1Cor" inside the name.
    Returns ``None`` when the reference has no numbers at all (a whole book).
    """
    text = " ".join(raw.split())
    for index, char in enumerate(text):
        if not char.isdigit():
            continue
        if index == 0:
            continue
        previous = text[index - 1]
        if previous.isalpha():
            return text[:index].strip(), text[index:].strip()
        if previous.isspace() and any(c.isalpha() for c in text[:index]):
            return text[:index].strip(), text[index:].strip()
    return None


def _whole_book_ref(book: Book) -> ParsedReference:
    return ParsedReference(
        book=book, spans=(Span(1, 1, book.chapters, _MAX_VERSE),)
    )


def parse_reference(reference: str) -> ParsedReference:
    """Parse a passage reference such as ``John 3:16-18, 20`` or ``Psalm 23``.

    Raises ``ValidationError`` with a human-readable message — these bubble up
    to the API, so the screen tells a volunteer exactly what went wrong.
    """
    raw = " ".join((reference or "").split())
    if not raw:
        raise ValidationError("Enter a passage, for example John 3:16.")

    parts = split_book_and_body(raw)
    if parts is None:
        if raw[0].isdigit():
            raise ValidationError(
                f"'{raw}' is missing a book name — try 'John 3:16' instead."
            )
        book = match_book(raw)
        return _whole_book_ref(book)

    book_name, body = parts
    book = match_book(book_name)

    spans: list[Span] = []
    current_chapter = 0
    verse_context = False

    for chunk in body.split(","):
        piece = chunk.strip()
        if not piece:
            continue

        if match := _CROSS_CHAPTER.match(piece):
            c1, v1, c2, v2 = (int(match.group(i)) for i in range(1, 5))
            span = Span(c1, v1, c2, v2)
            current_chapter, verse_context = c2, True
        elif match := _VERSE_RANGE.match(piece):
            c1, v1, v2 = (int(match.group(i)) for i in range(1, 4))
            chapter = current_chapter or c1
            span = Span(chapter, v1, chapter, v2)
            current_chapter, verse_context = chapter, True
        elif match := _SINGLE_VERSE.match(piece):
            c1, v1 = int(match.group(1)), int(match.group(2))
            span = Span(c1, v1, c1, v1)
            current_chapter, verse_context = c1, True
        elif match := _CHAPTER_RANGE.match(piece):
            c1, c2 = int(match.group(1)), int(match.group(2))
            span = Span(c1, 1, c2, _MAX_VERSE)
            current_chapter, verse_context = c2, False
        elif match := _BARE.match(piece):
            value = int(match.group(1))
            if verse_context and current_chapter:
                # "John 3:16, 18" — the bare number is a verse in chapter 3.
                span = Span(current_chapter, value, current_chapter, value)
            else:
                span = Span(value, 1, value, _MAX_VERSE)
                current_chapter, verse_context = value, False
        else:
            raise ValidationError(
                f"'{piece}' is not a verse number — use forms like "
                "3:16, 3:16-18 or 3-4."
            )

        spans.append(span)

    if not spans:
        raise ValidationError(f"'{reference}' does not name any verses.")

    for span in spans:
        _validate_span(span, book)

    return ParsedReference(book=book, spans=tuple(spans))


def _validate_span(span: Span, book: Book) -> None:
    for chapter in {span.start_chapter, span.end_chapter}:
        if chapter < 1:
            raise ValidationError(f"{book.name} has no chapter {chapter}.")
        if chapter > book.chapters:
            raise ValidationError(
                f"{book.name} has only {book.chapters} chapter"
                f"{'s' if book.chapters != 1 else ''} — chapter {chapter} is too far."
            )
    if span.start_chapter == span.end_chapter and span.start_verse > span.end_verse:
        raise ValidationError(
            f"Verse {span.start_verse} comes after verse {span.end_verse} "
            f"in {book.name} {span.start_chapter}."
        )
    if span.start_verse < 1 or span.end_verse < 1:
        raise ValidationError("Verses start at 1.")
    if span.start_verse > _MAX_VERSE or span.end_verse > _MAX_VERSE:
        worst = max(span.start_verse, span.end_verse)
        raise ValidationError(f"Verse {worst} is out of range.")


def fetch_verses(session, version_id: int, parsed: ParsedReference) -> list[dict]:
    """Load the verses a reference covers, in reading order.

    Returns ``{book, chapter, verse, text, span}`` dicts; missing verses (a
    chapter the translation does not carry, for example) are simply absent.
    """
    from sqlalchemy import select

    from app.models import Verse

    rows: list[dict] = []
    for span_index, span in enumerate(parsed.spans):
        stmt = select(Verse.chapter, Verse.verse, Verse.text).where(
            Verse.version_id == version_id,
            Verse.book == parsed.book.number,
            Verse.chapter >= span.start_chapter,
            Verse.chapter <= span.end_chapter,
        )
        if span.start_chapter == span.end_chapter:
            stmt = stmt.where(
                Verse.verse >= span.start_verse, Verse.verse <= span.end_verse
            )
        else:
            stmt = stmt.where(
                (Verse.chapter > span.start_chapter)
                | (Verse.verse >= span.start_verse),
                (Verse.chapter < span.end_chapter)
                | (Verse.verse <= span.end_verse),
            )
        for chapter, verse, text in session.execute(stmt):
            rows.append(
                {
                    "book": parsed.book.number,
                    "chapter": chapter,
                    "verse": verse,
                    "text": text,
                    "span": span_index,
                }
            )
    rows.sort(key=lambda row: (row["span"], row["chapter"], row["verse"]))
    return rows


def format_verse_reference(book_name: str, first: dict, last: dict) -> str:
    """``John 3:16-17`` from the first and last verse of a group."""
    if first["chapter"] != last["chapter"]:
        return (
            f"{book_name} {first['chapter']}:{first['verse']}-"
            f"{last['chapter']}:{last['verse']}"
        )
    if first["verse"] == last["verse"]:
        return f"{book_name} {first['chapter']}:{first['verse']}"
    return f"{book_name} {first['chapter']}:{first['verse']}-{last['verse']}"


def group_verses(rows: list[dict], per_slide: int, book_name: str) -> list[dict]:
    """Chunk verse rows into on-screen slides.

    Groups never straddle a chapter change, a gap in the reference
    (``3:16-18, 20``) or a new span, however many verses fit.
    """
    per_slide = max(1, per_slide)
    groups: list[dict] = []
    current: list[dict] = []

    for row in rows:
        breaks = bool(current) and (
            len(current) >= per_slide
            or row["span"] != current[-1]["span"]
            or row["chapter"] != current[-1]["chapter"]
            or row["verse"] != current[-1]["verse"] + 1
        )
        if breaks:
            groups.append(_make_group(current, book_name))
            current = []
        current.append(row)

    if current:
        groups.append(_make_group(current, book_name))
    return groups


def _make_group(verses: list[dict], book_name: str) -> dict:
    return {
        "reference": format_verse_reference(book_name, verses[0], verses[-1]),
        "verses": [
            {"chapter": v["chapter"], "verse": v["verse"], "text": v["text"]}
            for v in verses
        ],
    }
