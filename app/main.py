"""Application factory for TPH MEDIA."""

from __future__ import annotations

import gzip
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import Settings, get_settings
from app.database import Database
from app.errors import AppError
from app.routers import (
    backgrounds,
    bible,
    drive,
    fonts,
    lyrics,
    meta,
    music,
    present,
    sermons,
    setlists,
)
from app.routers import (
    settings as settings_router,
)
from app.services.builtin_backgrounds import ensure_builtin_backgrounds
from app.services.settings import LiveSettings

logger = logging.getLogger("tphmedia")

STATIC_DIR = Path(__file__).parent / "static"

# Every page the single process serves: route -> template file.
PAGES = {
    "/": "present.html",
    "/present": "present.html",
    "/songs": "songs.html",
    "/slides": "deck.html",
    "/deck": "deck.html",
    "/media": "media.html",
    "/settings": "settings.html",
    # the persistent MP3 player window (desktop shell): music keeps
    # playing there while the main window moves between tabs
    "/mp3": "mp3.html",
}


def _policy(path: str) -> tuple[bool, str | None]:
    """(worth gzipping, Cache-Control) for a request path.

    ``/static/js`` and ``/static/css`` are always revalidated. They change in
    place while the app is edited, and a cached copy kept for an hour is
    exactly what made an edited interface look like it "did not change" (the
    ``?v=`` numbers are hand-written and easy to forget). ETag/Last-Modified
    turn the revalidation into a cheap 304, so this costs almost nothing.
    The page shells are never cached either.
    """
    if path.startswith("/static/js/") or path.startswith("/static/css/"):
        return True, "no-cache"
    if path in ("/", "/present", "/songs", "/slides", "/deck", "/media", "/settings"):
        return True, "no-cache"
    if path.startswith("/static/"):
        return False, "no-cache"
    # /media (video the codec already compressed) and the byte-range stream
    # under /api are left completely alone.
    return False, None


def _wants_gzip(scope: Scope) -> bool:
    for name, value in scope.get("headers", []):
        if name.lower() == b"accept-encoding":
            return b"gzip" in value.lower()
    return False


def _header(message: Message, name: str) -> str:
    raw = name.lower().encode("latin-1")
    for key, value in message.get("headers", []):
        if key.lower() == raw:
            return value.decode("latin-1")
    return ""


def _set_header(message: Message, name: str, value: str) -> None:
    raw = name.lower().encode("latin-1")
    headers = message["headers"]
    headers[:] = [(k, v) for k, v in headers if k.lower() != raw]
    headers.append((raw, value.encode("latin-1")))


# Deflate once per version of a file, not once per request: the ETag /
# Last-Modified that StaticFiles already sends identifies the file exactly.
_gzip_cache: dict = {}
_GZIP_MIN = 512  # smaller than this and the framing costs more than it saves


class _TextAssets:
    """Gzip the text the app ships, and say how long a copy may be kept.

    A pure ASGI middleware rather than Starlette's ``GZipMiddleware`` for one
    reason: that one would cheerfully gzip ``/media`` — a background video the
    ``<video>`` element asked for — burning a core to save nothing. Only the
    four text paths in :func:`_policy` are ever buffered; every other
    response is handed straight through untouched, so the byte-range video
    stream under ``/api`` is never held in memory.

    present.js is 179 KB and app.css 97 KB; both come out ~70% smaller, which
    is also ~70% less for the browser to parse on open.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = str(scope.get("path", ""))
        compressible, cache = _policy(path)
        if not compressible and cache is None:
            await self.app(scope, receive, send)
            return
        method = str(scope.get("method", "GET")).upper()
        may_gzip = compressible and method in ("GET", "HEAD") and _wants_gzip(scope)

        if not may_gzip:
            # Nothing to buffer: stamp the header as the reply goes past.
            async def send_stamped(message: Message) -> None:
                if message["type"] == "http.response.start" and cache:
                    _set_header(message, "Cache-Control", cache)
                    if compressible:
                        _set_header(message, "Vary", "Accept-Encoding")
                await send(message)

            await self.app(scope, receive, send_stamped)
            return

        held: list[Message] = []

        async def flush() -> None:
            start = held[0]
            body = b"".join(
                message.get("body", b"")
                for message in held[1:]
                if message["type"] == "http.response.body"
            )
            status = int(start.get("status", 200))
            if cache:
                _set_header(start, "Cache-Control", cache)
            _set_header(start, "Vary", "Accept-Encoding")

            encoding = _header(start, "Content-Encoding")
            content_type = _header(start, "Content-Type")
            if (
                status == 200
                and not encoding
                and len(body) >= _GZIP_MIN
                and (content_type.startswith("text/") or "javascript" in content_type)
            ):
                token = (
                    _header(start, "ETag")
                    or _header(start, "Last-Modified")
                    or f"{path}|{len(body)}"
                )
                packed = _gzip_cache.get(token)
                if packed is None:
                    packed = gzip.compress(body, 6)
                    if len(_gzip_cache) > 64:
                        _gzip_cache.clear()
                    _gzip_cache[token] = packed
                body = packed
                _set_header(start, "Content-Encoding", "gzip")
                _set_header(start, "Content-Length", str(len(body)))

            await send(start)
            await send({"type": "http.response.body", "body": body, "more_body": False})

        async def send_held(message: Message) -> None:
            if message["type"] == "http.response.start":
                held.append(message)
                return
            if message["type"] != "http.response.body":
                await send(message)
                return
            held.append(message)
            if message.get("more_body"):
                return
            await flush()

        await self.app(scope, receive, send_held)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    database = Database(settings.database_url, echo=settings.sql_echo)
    media_dir = Path(settings.media_dir)
    (media_dir / "backgrounds").mkdir(parents=True, exist_ok=True)
    (media_dir / "fonts").mkdir(parents=True, exist_ok=True)
    (media_dir / "logo").mkdir(parents=True, exist_ok=True)
    (media_dir / "music").mkdir(parents=True, exist_ok=True)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        database.create_all()
        # Opening the app starts a fresh service: the preview and the
        # projector open empty, whatever was live last time.
        with database.session() as session:
            present.reset_state(session)
            # The shipped gradient pack is ordinary library media: add any
            # entry this install has never seen (a rename keeps its row).
            if settings.builtin_backgrounds:
                ensure_builtin_backgrounds(session, speed=settings.image_speed)
        try:
            yield
        finally:
            database.engine.dispose()

    app = FastAPI(
        title=settings.app_name,
        version=settings.version,
        summary=(
            "Simple presentation app for lyrics and scripture: Bible XML "
            "import, backgrounds with loop and speed settings."
        ),
        lifespan=lifespan,
    )
    # LiveSettings layers Settings-tab edits over the environment defaults,
    # so routers keep reading `settings.lines_per_slide` and pick up changes
    # on the very next request.
    app.state.settings = LiveSettings(settings, database)
    app.state.db = database

    # Gzip the JS/CSS/HTML and tell the browser how long a copy may be kept.
    # Must be in place before the first request: the stack is built lazily.
    app.add_middleware(_TextAssets)

    @app.exception_handler(AppError)
    async def _app_error_handler(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code, content={"detail": exc.detail, **exc.data}
        )

    app.include_router(meta.router)
    app.include_router(lyrics.router)
    app.include_router(music.router)
    app.include_router(sermons.router)
    app.include_router(bible.router)
    app.include_router(backgrounds.router)
    app.include_router(fonts.router)
    app.include_router(settings_router.router)
    app.include_router(present.router)
    app.include_router(setlists.router)
    app.include_router(drive.router)

    if STATIC_DIR.is_dir():
        app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

        def _page(name: str) -> FileResponse:
            target = STATIC_DIR / name
            if not target.is_file():  # pragma: no cover - defensive
                raise FileNotFoundError(target)
            return FileResponse(target)

        for route, template in PAGES.items():
            app.add_api_route(
                route,
                _make_page(template),
                methods=["GET"],
                include_in_schema=False,
            )

    # Imported backgrounds (images/videos) served as files.
    app.mount("/media", StaticFiles(directory=media_dir), name="media")

    return app


def _make_page(template: str):
    def page() -> FileResponse:
        target = STATIC_DIR / template
        if not target.is_file():  # pragma: no cover - defensive
            raise FileNotFoundError(target)
        return FileResponse(target)

    page.__name__ = f"page_{template.replace('.', '_')}"
    return page


app = create_app()
