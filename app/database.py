"""Database engine / session plumbing.

The engine is created per application instance instead of at import time so
tests can spin up isolated databases.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from fastapi import Request
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.models import Base


def _is_sqlite(url: str) -> bool:
    return url.startswith("sqlite")


def _is_memory_sqlite(url: str) -> bool:
    return url.startswith("sqlite") and (":memory:" in url or url.endswith("sqlite://"))


def build_engine(url: str, echo: bool = False) -> Engine:
    kwargs: dict[str, Any] = {"echo": echo, "future": True}
    if _is_sqlite(url):
        # SQLite connections are not shareable across threads by default, but
        # FastAPI runs sync endpoints in a threadpool.
        kwargs["connect_args"] = {"check_same_thread": False}
    if _is_memory_sqlite(url):
        # Keep one connection alive so the in-memory database survives.
        kwargs["poolclass"] = StaticPool
    engine = create_engine(url, **kwargs)

    if _is_sqlite(url):

        @event.listens_for(engine, "connect")
        def _set_sqlite_pragma(dbapi_connection, _record) -> None:  # noqa: ANN001
            cursor = dbapi_connection.cursor()
            # Enforce declared foreign keys and use a real ISO timestamp.
            cursor.execute("PRAGMA foreign_keys=ON")
            # Wait up to 5s for a lock instead of failing: up to four windows
            # poll while another writes.
            cursor.execute("PRAGMA busy_timeout=5000")
            if not _is_memory_sqlite(url):
                # WAL: readers never block the writer (and vice versa), which
                # is exactly the control/preview/monitor/projector pattern.
                cursor.execute("PRAGMA journal_mode=WAL")
                # NORMAL skips the fsync per commit while WAL is on: every
                # next/prev, blank and Go Live is a commit, and waiting for
                # the disk each time is what makes those feel sluggish. The
                # database cannot be corrupted by a power cut this way — at
                # worst the very last write is lost.
                cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.close()

    return engine


class Database:
    """Owns the engine and hands out sessions."""

    def __init__(self, url: str, echo: bool = False) -> None:
        self.url = url
        self.engine = build_engine(url, echo=echo)
        self.session_factory = sessionmaker(
            bind=self.engine, autoflush=False, expire_on_commit=False, future=True
        )

    def create_all(self) -> None:
        Base.metadata.create_all(self.engine)
        # create_all() never alters existing tables, so apply additive
        # migrations here — before anything selects from or inserts into them.
        ensure_columns(self.engine)

    def drop_all(self) -> None:
        Base.metadata.drop_all(self.engine)

    @contextmanager
    def session(self) -> Iterator[Session]:
        session = self.session_factory()
        try:
            yield session
        finally:
            session.close()


def get_session(request: Request) -> Iterator[Session]:
    """FastAPI dependency yielding a request-scoped session."""
    database: Database = request.app.state.db
    with database.session() as session:
        yield session


# Additive migrations, applied by create_all() after the schema is in place.
ADDED_COLUMNS: dict[str, dict[str, str]] = {
    "lyrics": {
        "lines_per_slide": "INTEGER",
        "slide_mode": "TEXT",
        "text_size": "INTEGER",
        "section_styles": "TEXT",
        # right-click > "Set background": one slide -> one background id
        "slide_backgrounds": "TEXT",
        # right-click > "Edit": one slide -> its own text size / font / position
        "slide_looks": "TEXT",
        "background_id": "INTEGER",
        "line_height": "REAL",
        "transition_speed": "REAL",
        "text_pos": "TEXT",
        "text_align": "TEXT",
        "text_color": "TEXT",
        "line_background": "TEXT",
        "slide_texts": "TEXT",
        "box_x": "REAL",
        "box_y": "REAL",
        # the Song Editor's own JSON state (tags, notes, styles, arrangements)
        "editor_state": "TEXT",
    },
    "sermons": {"text_size": "INTEGER"},
    # The DEFAULT fills every existing row, so anything imported before the
    # marker existed keeps reading as a library background.
    "backgrounds": {
        "source": "TEXT DEFAULT 'library'",
        "duration": "REAL",
        # 1 = part of the pack that ships with the app (see builtin_backgrounds)
        "builtin": "BOOLEAN DEFAULT 0",
    },
    # ``staged`` = the deck waiting in preview until Go Live (NULL = none).
    "present_state": {
        "source_id": "INTEGER",
        "source_arrangement": "INTEGER",
        "font_scale": "INTEGER",
        "staged": "TEXT",
    },
}


def ensure_columns(engine: Engine) -> None:
    """Add any ADDED_COLUMNS entries an existing database is still missing."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    for table, columns in ADDED_COLUMNS.items():
        if table not in tables:
            continue  # brand-new tables arrive complete via create_all()
        existing = {column["name"] for column in inspector.get_columns(table)}
        missing = {name: ddl for name, ddl in columns.items() if name not in existing}
        if not missing:
            continue
        with engine.begin() as connection:
            for name, ddl in missing.items():
                connection.execute(
                    text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")
                )
