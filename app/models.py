"""SQLAlchemy models for TPH MEDIA — deliberately small.

One app, five ideas: lyrics, sermons, Bible versions, backgrounds, and the
live presentation state shared by every open window.
"""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    PrimaryKeyConstraint,
    String,
    Text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

MEDIA_TYPES = ("image", "video")
SOURCE_KINDS = ("none", "lyric", "scripture", "sermon")


def utcnow() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    pass


# ---------------------------------------------------------------------------
# Scripture (schema identical to the proven WorshipTools importer)
# ---------------------------------------------------------------------------


class BibleVersion(Base):
    """One imported Bible translation."""

    __tablename__ = "bible_versions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(16), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(128))
    language: Mapped[str] = mapped_column(String(16), default="en")
    source_format: Mapped[str] = mapped_column(String(16), default="generic")
    filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    verse_count: Mapped[int] = mapped_column(Integer, default=0)
    book_count: Mapped[int] = mapped_column(Integer, default=0)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    imported_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    verses: Mapped[list[Verse]] = relationship(
        back_populates="version", cascade="all, delete-orphan", passive_deletes=True
    )


class Verse(Base):
    """A single verse of an imported version."""

    __tablename__ = "verses"
    __table_args__ = (
        PrimaryKeyConstraint("version_id", "book", "chapter", "verse"),
        {"sqlite_autoincrement": False},
    )

    version_id: Mapped[int] = mapped_column(
        ForeignKey("bible_versions.id", ondelete="CASCADE"), index=True
    )
    book: Mapped[int] = mapped_column(Integer)  # 1..66
    chapter: Mapped[int] = mapped_column(Integer)
    verse: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)

    version: Mapped[BibleVersion] = relationship(back_populates="verses")


# ---------------------------------------------------------------------------
# Lyrics
# ---------------------------------------------------------------------------


class Lyric(Base):
    """A song or worship lyric: text with ``[Verse 1]``-style section markers."""

    __tablename__ = "lyrics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200), index=True)
    author: Mapped[str | None] = mapped_column(String(200), nullable=True)
    lyrics: Mapped[str] = mapped_column(Text, default="")
    # Per-song override of the global "lines per slide" setting (NULL = keep
    # using the setting). Added after first release — see ADDED_COLUMNS.
    lines_per_slide: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # "stanza" = each blank-line-separated stanza becomes one whole slide;
    # NULL / "lines" keeps the usual `lines_per_slide` chunking.
    slide_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # per-song text size on the output (50–200%); NULL follows the app setting
    text_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Per-slide look overrides as a JSON list aligned with the [section]
    # blocks in `lyrics`: [{"text_size", "font", "background_id"}, ...].
    section_styles: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Backgrounds pinned to SINGLE slides by right-click > "Set background":
    # a JSON map of slide index -> background id, e.g. {"2": 7}. Slides not
    # in the map follow the song's own background_id below. Added after first
    # release — see ADDED_COLUMNS.
    slide_backgrounds: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Per-slide look saved from the control screen's right-click > Edit (text
    # size, font, position): a JSON map of slide index -> {"bs", "font", "pos"},
    # e.g. {"2": {"bs": 200}}. Without this the edit only lived in the deck on
    # screen and the next load rebuilt the old look. Added after first release
    # — see ADDED_COLUMNS.
    slide_looks: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Per-song slide settings (the lyric editor's Slides panel): every slide
    # of this song shares them, because the slides are generated from the
    # text and cannot be told apart ahead of time. NULL follows the app
    # setting / the general background. Added after first release — see
    # ADDED_COLUMNS.
    background_id: Mapped[int | None] = mapped_column(
        ForeignKey("backgrounds.id", ondelete="SET NULL"), nullable=True
    )
    line_height: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Per-song slide-change speed in seconds; NULL follows the Settings value
    transition_speed: Mapped[float | None] = mapped_column(Float, nullable=True)
    text_pos: Mapped[str | None] = mapped_column(String(16), nullable=True)
    text_align: Mapped[str | None] = mapped_column(String(16), nullable=True)
    text_color: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # Per-song solid box behind the projected lines; "" = no box
    line_background: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Per-slide wording pinned from the control screen. Deliberately NOT part
    # of `lyrics`: editing a projected slide must never delete pasted words.
    slide_texts: Mapped[str | None] = mapped_column(Text, nullable=True)
    # free placement of the words on the stage, as a % from its top-left
    box_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    box_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    # The Song Editor's own state as JSON: tags, presenter notes, per-slide
    # styling / animation, arrangements and the background drafts that have no
    # column of their own. The projected look still rides in the fields above;
    # this only keeps the editor exactly as the operator left it. Added after
    # first release — see ADDED_COLUMNS.
    editor_state: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=utcnow, onupdate=utcnow
    )


class Sermon(Base):
    """A sermon presentation: ordered slides, each with heading, body, notes.

    ``slides`` holds a JSON list (kept as text so a whole talk stays one
    row):

        [{"heading": "Introduction", "body": "…", "notes": "…"}]
    """

    __tablename__ = "sermons"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200), index=True)
    speaker: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # per-sermon text size on the output (50–200%); NULL follows the app setting
    text_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    slides: Mapped[str] = mapped_column(Text, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=utcnow, onupdate=utcnow
    )


# ---------------------------------------------------------------------------
# Backgrounds
# ---------------------------------------------------------------------------


class Background(Base):
    """An image or video shown behind the words.

    ``loop`` and ``speed`` are interpreted per media type:

    * image — ``speed`` is the length in seconds of a slow zoom that loops
      while the background is on screen (loop off = static picture);
    * video — ``speed`` is the playback rate (1.0 = normal), ``loop``
      replays it from the start when it ends.
    """

    __tablename__ = "backgrounds"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    filename: Mapped[str] = mapped_column(String(255), unique=True)
    media_type: Mapped[str] = mapped_column(String(8), default="image")
    loop: Mapped[bool] = mapped_column(Boolean, default=True)
    speed: Mapped[float] = mapped_column(Float, default=1.0)
    # Where the file came from: "library" = the Background library (what every
    # background picker offers), "queue" = a clip imported from Present ▸
    # Video (kept out of the library and out of every background setting).
    source: Mapped[str] = mapped_column(String(16), default="library")
    # Clip length in seconds (videos only; NULL = not measured yet, which is
    # every row written before this column existed). A background video has
    # to be short enough to loop behind the words — see MAX_BACKGROUND_SECONDS.
    duration: Mapped[float | None] = mapped_column(Float, nullable=True, default=None)
    # Part of the pack that ships with the app: its picture is generated on
    # request instead of stored under media/backgrounds, and it cannot be
    # deleted like an import.
    builtin: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


# ---------------------------------------------------------------------------
# Presentations (Service Setlists saved from the Present page)
# ---------------------------------------------------------------------------


class Setlist(Base):
    """A saved Service Setlist: the Present page's ordered service.

    ``payload`` holds the whole service object as JSON (one row per
    service)::

        {"date": "2026-11-12", "name": "Sunday Service", "items": [...]}

    ``name`` and ``date`` are also lifted into their own columns so the
    Library can list setlists without parsing every payload.
    """

    __tablename__ = "setlists"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200), index=True)
    date: Mapped[str | None] = mapped_column(String(10), nullable=True)
    payload: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=utcnow, onupdate=utcnow
    )


# ---------------------------------------------------------------------------
# Settings and fonts (the Settings tab)
# ---------------------------------------------------------------------------


class AppSetting(Base):
    """One runtime override from the Settings tab, stored as JSON text.

    Anything not stored here falls back to the environment defaults in
    ``app.config.Settings``, so the app still boots with zero configuration.
    """

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(Text)  # JSON-encoded
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=utcnow, onupdate=utcnow
    )


class Font(Base):
    """An imported font file under ``media/fonts/``, available to the output."""

    __tablename__ = "fonts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    family: Mapped[str] = mapped_column(String(64))
    filename: Mapped[str] = mapped_column(String(255), unique=True)
    size: Mapped[int] = mapped_column(Integer, default=0)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


# ---------------------------------------------------------------------------
# Live presentation
# ---------------------------------------------------------------------------


class PresentState(Base):
    """The single row every window polls: what is on screen right now.

    The deck is stored as JSON text (list of slide dicts) so loading a lyric
    or a passage is one row update and one insert-free read.
    """

    __tablename__ = "present_state"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)  # always 1
    source_kind: Mapped[str] = mapped_column(String(16), default="none")
    # id of the lyric/sermon behind the deck (NULL for scripture / nothing);
    # lets the control screen rebuild a live deck right after an edit
    source_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # which saved arrangement of a song is projected (NULL = the full song)
    source_arrangement: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # text size the loaded source asked for; NULL = follow the app setting
    font_scale: Mapped[int | None] = mapped_column(Integer, nullable=True)
    title: Mapped[str] = mapped_column(String(200), default="")
    reference: Mapped[str] = mapped_column(String(200), default="")
    version_code: Mapped[str | None] = mapped_column(String(16), nullable=True)
    deck: Mapped[str] = mapped_column(Text, default='{"slides": []}')
    slide_index: Mapped[int] = mapped_column(Integer, default=0)
    blank: Mapped[bool] = mapped_column(Boolean, default=False)
    background_id: Mapped[int | None] = mapped_column(
        ForeignKey("backgrounds.id", ondelete="SET NULL"), nullable=True
    )
    # The deck staged in preview, waiting for Go Live: JSON holding the same
    # source fields as this row plus its own slides and background. The
    # projector never reads it — NULL (nothing staged) means the preview
    # simply follows what is live.
    staged: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=utcnow, onupdate=utcnow
    )

    background: Mapped[Background | None] = relationship()
