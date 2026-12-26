"""Scripture handling: canon table, reference parsing and XML import."""

from app.bible.books import BOOKS, Book, book_by_number, match_book, resolve_book
from app.bible.importer import ParsedBible, VerseRecord, parse_bible_xml
from app.bible.references import ParsedReference, parse_reference

__all__ = [
    "BOOKS",
    "Book",
    "ParsedBible",
    "ParsedReference",
    "VerseRecord",
    "book_by_number",
    "match_book",
    "parse_bible_xml",
    "parse_reference",
    "resolve_book",
]
