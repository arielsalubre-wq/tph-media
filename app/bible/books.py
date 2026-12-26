"""The 66-book Protestant canon: names, codes and lookup helpers."""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.errors import ValidationError

BOOK_COUNT = 66


def normalize_book_token(token: str) -> str:
    """Fold a book name so ``1 Sam.``, ``1 sam`` and ``1Sam`` compare equal."""
    return re.sub(r"[\s.\-_'’]", "", token).strip().lower()


@dataclass(frozen=True)
class Book:
    number: int
    name: str
    osis: str
    chapters: int
    aliases: tuple[str, ...] = ()

    @property
    def keys(self) -> tuple[str, ...]:
        seen = {normalize_book_token(self.name), normalize_book_token(self.osis)}
        seen.update(normalize_book_token(alias) for alias in self.aliases)
        return tuple(seen)


# number, name, OSIS code, chapter count, extra aliases people actually type
BOOKS: tuple[Book, ...] = (
    Book(1, "Genesis", "Gen", 50, ("Ge", "Gn")),
    Book(2, "Exodus", "Exod", 40, ("Ex", "Exo")),
    Book(3, "Leviticus", "Lev", 27, ("Le", "Lv")),
    Book(4, "Numbers", "Num", 36, ("Nu", "Nm", "Nb")),
    Book(5, "Deuteronomy", "Deut", 34, ("Dt", "De")),
    Book(6, "Joshua", "Josh", 24, ("Jos", "Jo")),
    Book(7, "Judges", "Judg", 21, ("Jdg", "Jg")),
    Book(8, "Ruth", "Ruth", 4, ("Ru", "Rth")),
    Book(9, "1 Samuel", "1Sam", 31, ("1Sa", "1 Sm", "1Samuel", "ISamuel")),
    Book(10, "2 Samuel", "2Sam", 24, ("2Sa", "2 Sm", "2Samuel", "IISamuel")),
    Book(11, "1 Kings", "1Kgs", 22, ("1Ki", "1 Kgs", "1Kings", "IKings")),
    Book(12, "2 Kings", "2Kgs", 25, ("2Ki", "2 Kgs", "2Kings", "IIKings")),
    Book(13, "1 Chronicles", "1Chr", 29, ("1Ch", "1 Chron", "1Chronicles")),
    Book(14, "2 Chronicles", "2Chr", 36, ("2Ch", "2 Chron", "2Chronicles")),
    Book(15, "Ezra", "Ezr", 10, ("Ez")),
    Book(16, "Nehemiah", "Neh", 13, ("Ne", "Nehm")),
    Book(17, "Esther", "Esth", 10, ("Est", "Es")),
    Book(18, "Job", "Job", 42, ()),
    Book(19, "Psalms", "Ps", 150, ("Ps", "Psa", "Psalm", "Psalms", "Pss")),
    Book(20, "Proverbs", "Prov", 31, ("Pro", "Pr", "Prv")),
    Book(21, "Ecclesiastes", "Eccl", 12, ("Ecc", "Ec", "Qoh")),
    Book(
        22,
        "Song of Solomon",
        "Song",
        8,
        ("So", "Sos", "SongOfSongs", "SongOfSolomon", "Cant", "Canticles"),
    ),
    Book(23, "Isaiah", "Isa", 66, ("Is", "Isa53")),
    Book(24, "Jeremiah", "Jer", 52, ("Je")),
    Book(25, "Lamentations", "Lam", 5, ("La", "Lamations")),
    Book(26, "Ezekiel", "Ezek", 48, ("Eze", "Ezk")),
    Book(27, "Daniel", "Dan", 12, ("Da", "Dn")),
    Book(28, "Hosea", "Hos", 14, ("Ho")),
    Book(29, "Joel", "Joel", 3, ("Jl")),
    Book(30, "Amos", "Amos", 9, ("Am")),
    Book(31, "Obadiah", "Obad", 1, ("Ob", "Oba")),
    Book(32, "Jonah", "Jonah", 4, ("Jon", "Jnh")),
    Book(33, "Micah", "Mic", 7, ("Mi", "Mc")),
    Book(34, "Nahum", "Nah", 3, ("Na")),
    Book(35, "Habakkuk", "Hab", 3, ("Hb", "Habk")),
    Book(36, "Zephaniah", "Zeph", 3, ("Zep", "Zp")),
    Book(37, "Haggai", "Hag", 2, ("Hg")),
    Book(38, "Zechariah", "Zech", 14, ("Zec", "Zc")),
    Book(39, "Malachi", "Mal", 4, ("Ml")),
    Book(40, "Matthew", "Matt", 28, ("Mt", "Mat")),
    Book(41, "Mark", "Mark", 16, ("Mr", "Mk")),
    Book(42, "Luke", "Luke", 24, ("Lk", "Luk")),
    Book(43, "John", "John", 21, ("Jn", "Joh")),
    Book(44, "Acts", "Acts", 28, ("Ac", "Act")),
    Book(45, "Romans", "Rom", 16, ("Ro", "Rm")),
    Book(46, "1 Corinthians", "1Cor", 16, ("1Co", "1 Cor", "ICorinthians")),
    Book(47, "2 Corinthians", "2Cor", 13, ("2Co", "2 Cor", "IICorinthians")),
    Book(48, "Galatians", "Gal", 6, ("Ga")),
    Book(49, "Ephesians", "Eph", 6, ("Ef")),
    Book(50, "Philippians", "Phil", 4, ("Php", "Pp")),
    Book(51, "Colossians", "Col", 4, ("Co")),
    Book(52, "1 Thessalonians", "1Thess", 5, ("1Th", "1 Th", "1Thes")),
    Book(53, "2 Thessalonians", "2Thess", 3, ("2Th", "2 Th", "2Thes")),
    Book(54, "1 Timothy", "1Tim", 6, ("1Ti", "1 Tim", "1Tm")),
    Book(55, "2 Timothy", "2Tim", 4, ("2Ti", "2 Tim", "2Tm")),
    Book(56, "Titus", "Titus", 3, ("Tit", "Ti")),
    Book(57, "Philemon", "Phlm", 1, ("Phm", "Pm", "Filemon")),
    Book(58, "Hebrews", "Heb", 13, ("He")),
    Book(59, "James", "Jas", 5, ("Jm", "Jas5")),
    Book(60, "1 Peter", "1Pet", 5, ("1Pe", "1 Pt", "1Pt")),
    Book(61, "2 Peter", "2Pet", 3, ("2Pe", "2 Pt", "2Pt")),
    Book(62, "1 John", "1John", 5, ("1Jn", "1 Jn", "1Joh")),
    Book(63, "2 John", "2John", 1, ("2Jn", "2 Jn", "2Joh")),
    Book(64, "3 John", "3John", 1, ("3Jn", "3 Jn", "3Joh")),
    Book(65, "Jude", "Jude", 1, ("Jud")),
    Book(66, "Revelation", "Rev", 22, ("Re", "Apoc", "Apocalypse")),
)

_BY_NUMBER: dict[int, Book] = {book.number: book for book in BOOKS}

_BY_KEY: dict[str, Book] = {}
for _book in BOOKS:
    for _key in _book.keys:
        _BY_KEY.setdefault(_key, _book)


def book_by_number(number: int) -> Book | None:
    """Return the canonical book for ``1..66`` (``None`` for anything else)."""
    return _BY_NUMBER.get(number)


def resolve_book(
    *, number: int | None = None, name: str | None = None, order: int | None = None
) -> tuple[Book | None, list[Book]]:
    """Resolve a book from an XML attribute.

    Returns ``(book, candidates)``. ``book`` is ``None`` when nothing matched,
    in which case ``candidates`` holds the near-misses for a helpful message.
    """
    if number is not None:
        book = _BY_NUMBER.get(int(number))
        if book is not None:
            return book, []
    if name:
        book = match_book(name, strict=True)
        if book is not None:
            return book, []
        candidates = suggest_books(name)
        return None, candidates
    if order is not None and 1 <= order <= BOOK_COUNT:
        return _BY_NUMBER[order], []
    return None, []


def suggest_books(token: str) -> list[Book]:
    """Books whose name, code or alias starts with the token, best match first."""
    needle = normalize_book_token(token)
    if not needle:
        return []
    starts = [
        book for book in BOOKS if any(key.startswith(needle) for key in book.keys)
    ]
    exact = [book for book in starts if needle in book.keys]
    return (exact + starts)[:6]


def match_book(token: str, *, strict: bool = False) -> Book | None:
    """Look a book up by name, OSIS code or common alias.

    With ``strict`` an unknown token simply returns ``None``; otherwise it
    raises a ``ValidationError`` that lists the close matches, so a volunteer
    typing ``Judh`` is told about Jude instead of getting a blank screen.
    """
    key = normalize_book_token(token)
    if not key:
        return None
    book = _BY_KEY.get(key)
    if book is not None:
        return book
    # Unique prefix match: "mat" -> Matthew, "psa" -> Psalms.
    prefix = [
        candidate
        for candidate in BOOKS
        if any(k.startswith(key) for k in candidate.keys)
    ]
    if len(prefix) == 1:
        return prefix[0]
    if strict:
        return None
    suggestions = suggest_books(token)
    if suggestions:
        names = ", ".join(book.name for book in suggestions)
        raise ValidationError(f"Unknown book '{token}'. Did you mean: {names}?")
    raise ValidationError(f"Unknown book '{token}'. Try a name like 'John' or 'Psalm'.")
