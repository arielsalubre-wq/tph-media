"""Bible XML import: sniff the format, parse it, hand back clean verses.

Three shapes are understood, and which one is present is detected from the
document itself so a volunteer never has to pick a format from a dropdown:

``zefania``   ``<XMLBIBLE>`` / ``<BIBLEBOOK>`` / ``<CHAPTER>`` / ``<VERS>``
              — the most common downloadable ``.xml`` Bible.
``osis``      ``<osis><osisText>`` with ``<div type="book">`` and ``<verse>``,
              both container verses and ``sID``/``eID`` milestone verses.
``generic``   ``<bible><book><chapter><verse>``, WorshipTools' own format.
"""

from __future__ import annotations

import html.entities
import re
import xml.etree.ElementTree as ET
from collections.abc import Iterable
from dataclasses import dataclass, field

from app.bible.books import BOOK_COUNT, Book, book_by_number, resolve_book
from app.errors import ValidationError

ZEFANIA = "zefania"
OSIS = "osis"
GENERIC = "generic"

# Tags whose content is apparatus (footnotes, headers), not scripture.
_SKIP_TAGS = {"note", "notes", "br", "pb", "milestone", "header", "work"}

# Named entities that appear in real-world "XML" files but are illegal in XML.
_VALID_ENTITIES = {"amp", "lt", "gt", "quot", "apos"}


class BibleImportError(ValidationError):
    """Raised when an uploaded file cannot be read as a Bible."""


@dataclass
class VerseRecord:
    book: int
    chapter: int
    verse: int
    text: str


@dataclass
class ParsedBible:
    code: str
    name: str
    language: str = "en"
    source_format: str = GENERIC
    verses: list[VerseRecord] = field(default_factory=list)
    skipped_books: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def verse_count(self) -> int:
        return len(self.verses)

    @property
    def book_count(self) -> int:
        return len({verse.book for verse in self.verses})

    @property
    def chapter_count(self) -> int:
        return len({(verse.book, verse.chapter) for verse in self.verses})

    @property
    def first_verse(self) -> str:
        if not self.verses:
            return ""
        first = self.verses[0]
        return f"{first.book} {first.chapter}:{first.verse}"


# ---------------------------------------------------------------------------
# Text helpers
# ---------------------------------------------------------------------------


def local_name(tag: object) -> str:
    """``{http://...}verse`` -> ``verse`` (compared case-insensitively)."""
    return tag.rsplit("}", 1)[-1].lower() if isinstance(tag, str) else str(tag)


def normalize_whitespace(text: str) -> str:
    return " ".join(text.replace("\xa0", " ").split())


def filename_stem(filename: str) -> str:
    return filename.replace("\\", "/").rsplit("/", 1)[-1].rsplit(".", 1)[0]


def _collect_text(elem: ET.Element) -> str:
    """All visible text under ``elem``, minus footnotes and line-break tags."""
    parts: list[str] = []

    def walk(node: ET.Element) -> None:
        if node.text:
            parts.append(node.text)
        for child in node:
            name = local_name(child.tag)
            if name in _SKIP_TAGS:
                if child.tail:
                    parts.append(child.tail)
                continue
            walk(child)
            if child.tail:
                parts.append(child.tail)

    walk(elem)
    return normalize_whitespace("".join(parts))


def decode_xml(raw: bytes | str) -> str:
    """Decode an uploaded file, honouring byte-order marks."""
    if isinstance(raw, str):
        return raw.removeprefix("﻿").removeprefix("﻿")
    if raw.startswith(b"\xff\xfe") or raw.startswith(b"\xfe\xff"):
        return raw.decode("utf-16")
    if raw.startswith(b"\xef\xbb\xbf"):
        raw = raw[3:]
    for encoding in ("utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")  # pragma: no cover


def sanitize_xml(text: str) -> str:
    """Make hand-edited worship files parseable.

    Strips the control characters XML forbids and rewrites HTML named entities
    (``&nbsp;``, ``&mdash;`` ...) that editors love to leave behind.
    """
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)
    # A decoded string must not still declare an encoding for ElementTree.
    text = re.sub(
        r"(<\?xml[^>]*?)\s+encoding\s*=\s*['\"][^'\"]*['\"]",
        r"\1",
        text,
        count=1,
    )

    def replace(match: re.Match[str]) -> str:
        name = match.group(1)
        if name in _VALID_ENTITIES:
            return match.group(0)
        value = html.entities.html5.get(f"{name};")
        if value is None:
            return ""
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    return re.sub(r"&([a-zA-Z][a-zA-Z0-9]{1,31});", replace, text)


def parse_root(raw: bytes | str) -> ET.Element:
    text = sanitize_xml(decode_xml(raw))
    try:
        return ET.fromstring(text)
    except ET.ParseError as exc:
        raise BibleImportError(
            f"That file is not valid XML ({exc}). Export the Bible as UTF-8 XML — "
            "Zefania XML, OSIS, or the WorshipTools <bible> format."
        ) from exc


# ---------------------------------------------------------------------------
# Format detection
# ---------------------------------------------------------------------------


def detect_format(root: ET.Element) -> str:
    tag = local_name(root.tag)
    if tag == "xmlbible":
        return ZEFANIA
    if tag in {"osis", "osistext"}:
        return OSIS
    if tag in {"bible", "scripture", "bibles"}:
        return GENERIC

    # Fall back to sniffing the contents for the less tidy exports.
    for elem in root.iter():
        name = local_name(elem.tag)
        if name == "biblebook":
            return ZEFANIA
        if name in {"vers", "chapter"}:
            return ZEFANIA
        if name == "osistext" or "osisid" in {k.lower() for k in elem.attrib}:
            return OSIS
        if name in {"book", "verse"}:
            return GENERIC
    raise BibleImportError(
        "Unrecognised Bible XML: expected <XMLBIBLE> (Zefania), <osis>, or "
        "<bible><book><chapter><verse>."
    )


# ---------------------------------------------------------------------------
# Metadata
# ---------------------------------------------------------------------------


def _attr(elem: ET.Element, *names: str) -> str | None:
    lowered = {key.lower(): value for key, value in elem.attrib.items()}
    for name in names:
        value = lowered.get(name.lower())
        if value and value.strip():
            return value.strip()
    return None


def _info_value(root: ET.Element, *names: str) -> str | None:
    wanted = {name.lower() for name in names}
    for elem in root.iter():
        if local_name(elem.tag) in {"information", "header", "work"}:
            for child in elem:
                if local_name(child.tag) in wanted and child.text:
                    value = normalize_whitespace(child.text)
                    if value:
                        return value
    return None


def _work_attr(root: ET.Element, *names: str) -> str | None:
    """Read an attribute such as OSIS' ``osisWork`` from <osisText>/<work>."""
    wanted = {"osistext", "work", "bible"}
    for elem in root.iter():
        if local_name(elem.tag) in wanted:
            value = _attr(elem, *names)
            if value:
                return value
    return None


def _slug_code(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "", value).upper()[:16]


def derive_code(*, explicit: str | None, root: ET.Element, filename: str | None) -> str:
    """Work out the short code (KJV, NIV, ...) for an import."""
    if explicit:
        code = _slug_code(explicit)
        if code:
            return code
    for candidate in (
        _attr(root, "code", "id", "osiswork", "identifier"),
        _info_value(root, "identifier"),
        _work_attr(root, "osiswork", "identifier"),
        _attr(root, "name", "title"),
        _info_value(root, "title"),
        filename_stem(filename) if filename else "",
    ):
        if candidate:
            code = _slug_code(candidate)
            if code:
                return code
    return "BIBLE"


def derive_name(*, explicit: str | None, root: ET.Element, filename: str | None) -> str:
    if explicit:
        return explicit.strip()[:128]
    for candidate in (_attr(root, "name", "title"), _info_value(root, "title")):
        if candidate:
            return candidate.strip()[:128]
    if filename:
        return filename_stem(filename)[:128]
    return "Imported Bible"


def derive_language(root: ET.Element) -> str:
    value = _attr(root, "language", "lang") or _info_value(root, "language")
    return (value or "en").strip()[:16]


# ---------------------------------------------------------------------------
# Shared book resolution
# ---------------------------------------------------------------------------


class _Collector:
    """Deduplicates verses and remembers books the canon table rejected."""

    def __init__(self, parsed: ParsedBible) -> None:
        self.parsed = parsed
        self._seen: set[tuple[int, int, int]] = set()
        self._skipped: dict[str, list[str]] = {}

    def add(self, book: int, chapter: int, verse: int, text: str) -> None:
        text = normalize_whitespace(text)
        if not text or chapter < 1 or verse < 1:
            return
        if not (1 <= book <= BOOK_COUNT):
            return
        key = (book, chapter, verse)
        if key in self._seen:
            return
        self._seen.add(key)
        self.parsed.verses.append(VerseRecord(book, chapter, verse, text))

    def skip(self, label: str, candidates: Iterable[Book] = ()) -> None:
        entry = self._skipped.setdefault(label, [])
        for candidate in candidates:
            if candidate.name not in entry:
                entry.append(candidate.name)

    @property
    def skipped_summaries(self) -> list[str]:
        return [
            f"{label} ({', '.join(names)})" if names else label
            for label, names in self._skipped.items()
        ]


def _resolve_book(
    collector: _Collector, *, number: str | None, name: str | None, order: int
) -> Book | None:
    """Resolve a book element.

    A explicit ``number`` outside 1..66 is skipped rather than silently mapped
    onto another book — deuterocanonical extras must not land in Leviticus.
    """
    numeric: int | None = None
    if number and str(number).strip().lstrip("-").isdigit():
        numeric = int(str(number).strip())

    if numeric is not None:
        book = book_by_number(numeric)
        if book is None:
            collector.skip(name or f"book {numeric}")
            return None
        return book

    if name:
        book, candidates = resolve_book(name=name)
        if book is None:
            collector.skip(name, candidates)
        return book

    if 1 <= order <= BOOK_COUNT:
        return book_by_number(order)
    collector.skip(f"book #{order}")
    return None


# ---------------------------------------------------------------------------
# Nested parsers: Zefania and the WorshipTools generic format
# ---------------------------------------------------------------------------


def _parse_nested(root: ET.Element, parsed: ParsedBible) -> ParsedBible:
    """State-machine parse for strictly nested formats (Zefania, generic)."""
    collector = _Collector(parsed)
    book_tags = {"biblebook", "book", "livre"}
    chapter_tags = {"chapter", "chapitre"}
    verse_tags = {"vers", "verse", "v"}

    current_book: Book | None = None
    current_chapter = 0
    order = 0
    verse_number = 0

    for elem in root.iter():
        tag = local_name(elem.tag)
        if tag in book_tags and elem is not root:
            order += 1
            current_book = _resolve_book(
                collector,
                number=_attr(elem, "number", "n", "id"),
                name=_attr(elem, "name", "bsname", "osisid"),
                order=order,
            )
            current_chapter = 0
            verse_number = 0
        elif tag in chapter_tags:
            raw_chapter = _attr(
                elem, "cnumber", "chapter", "number", "n", "id", "osisid"
            )
            current_chapter = _last_number(raw_chapter) or (current_chapter + 1)
            verse_number = 0
        elif tag in verse_tags and elem is not root:
            if current_book is None or current_chapter < 1:
                continue
            raw_verse = _attr(elem, "number", "vnumber", "verse", "n", "id", "osisid")
            verse_number = _last_number(raw_verse) or (verse_number + 1)
            collector.add(
                current_book.number,
                current_chapter,
                verse_number,
                _collect_text(elem),
            )

    if not parsed.verses:
        raise BibleImportError(
            "No verses were found in that file — it does not look like a Bible."
        )
    parsed.skipped_books = collector.skipped_summaries
    return parsed


def _last_number(value: str | None) -> int | None:
    """``"Gen.1.16"`` -> ``16``, ``"12"`` -> ``12``, ``"Ps 119"`` -> ``119``."""
    if not value:
        return None
    digits = re.findall(r"\d+", value)
    return int(digits[-1]) if digits else None


def _split_osis_ref(ref: str | None) -> tuple[int | None, int | None]:
    """``("Gen.1.16")`` -> ``(chapter 1, verse 16)``; ``("Gen.1")`` -> ``(1, None)``."""
    if not ref:
        return None, None
    parts = ref.split(".")
    chapter = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else None
    verse = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    return chapter, verse


# ---------------------------------------------------------------------------
# OSIS parser: container verses and sID/eID milestone verses
# ---------------------------------------------------------------------------


def _parse_osis(root: ET.Element, parsed: ParsedBible) -> ParsedBible:
    collector = _Collector(parsed)
    state: dict[str, object] = {
        "book": None,
        "chapter": 0,
        "verse": 0,
        "open": None,  # (book, chapter, verse) of an unterminated milestone
        "buffer": "",
    }

    def emit(book: Book, chapter: int, verse: int, text: str) -> None:
        collector.add(book.number, chapter, verse, text)

    def flush_open() -> None:
        opened = state["open"]
        if opened is not None:
            book, chapter, verse = opened  # type: ignore[misc]
            emit(book, chapter, verse, str(state["buffer"]))
            state["open"] = None
            state["buffer"] = ""

    def handle_verse(child: ET.Element) -> None:
        book = state["book"]
        if not isinstance(book, Book):
            return
        ref = _attr(child, "osisid", "sid", "n", "id")
        chapter, verse = _split_osis_ref(ref)
        chapter = chapter or int(state["chapter"] or 0)

        if child.get("eID") is not None:
            flush_open()
            return

        is_milestone = child.get("sID") is not None or (
            verse is not None and not _collect_text(child)
        )
        if is_milestone:
            flush_open()
            state["verse"] = verse or int(state["verse"] or 0) + 1
            state["open"] = (book, chapter, int(state["verse"]))
            state["buffer"] = ""
            return

        # Container verse: the text lives inside the element.
        flush_open()
        state["verse"] = verse or int(state["verse"] or 0) + 1
        emit(book, chapter or 1, int(state["verse"]), _collect_text(child))

    def walk(node: ET.Element) -> None:
        for child in node:
            tag = local_name(child.tag)

            if tag in _SKIP_TAGS:
                if state["open"] is not None and child.tail:
                    state["buffer"] = str(state["buffer"]) + child.tail
                continue

            if state["open"] is not None and child.text:
                state["buffer"] = str(state["buffer"]) + child.text

            if tag == "div":
                kind = (child.get("type") or "").lower()
                ref = _attr(child, "osisid", "name", "id")
                if kind == "book" or (kind == "" and ref and "." not in ref):
                    state["book"] = _resolve_osis_book(collector, ref)
                    state["chapter"] = 0
                    state["verse"] = 0
                elif kind == "chapter":
                    chapter, _ = _split_osis_ref(ref)
                    state["chapter"] = chapter or state["chapter"]
                walk(child)
            elif tag == "chapter":
                ref = _attr(child, "osisid", "sid", "n", "id")
                chapter, _ = _split_osis_ref(ref)
                if chapter:
                    state["chapter"] = chapter
                    state["verse"] = 0
                if _collect_text(child):
                    walk(child)
            elif tag == "verse":
                handle_verse(child)
            else:
                walk(child)

            if state["open"] is not None and child.tail:
                state["buffer"] = str(state["buffer"]) + child.tail

    walk(root)
    flush_open()

    if not parsed.verses:
        raise BibleImportError(
            "No verses were found in that OSIS file — check it contains "
            "<verse> elements with text."
        )
    parsed.skipped_books = collector.skipped_summaries
    return parsed


def _resolve_osis_book(collector: _Collector, ref: str | None) -> Book | None:
    if not ref:
        return None
    token = ref.split(".", 1)[0]
    book, candidates = resolve_book(name=token)
    if book is None:
        collector.skip(ref, candidates)
    return book


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def parse_bible_xml(
    raw: bytes | str,
    *,
    code: str | None = None,
    name: str | None = None,
    filename: str | None = None,
) -> ParsedBible:
    """Parse a Bible XML document into a :class:`ParsedBible`."""
    root = parse_root(raw)
    source_format = detect_format(root)

    parsed = ParsedBible(
        code=derive_code(explicit=code, root=root, filename=filename),
        name=derive_name(explicit=name, root=root, filename=filename),
        language=derive_language(root),
        source_format=source_format,
    )

    if source_format == OSIS:
        _parse_osis(root, parsed)
    else:
        _parse_nested(root, parsed)

    parsed.verses.sort(key=lambda v: (v.book, v.chapter, v.verse))
    if parsed.skipped_books:
        parsed.warnings.append(
            "Skipped books outside the 66-book canon: "
            + "; ".join(parsed.skipped_books)
        )
    return parsed
