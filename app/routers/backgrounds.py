"""Backgrounds: import images/videos and keep their loop + speed settings.

Uploads arrive as raw bytes in the request body (``?filename=...``), which
keeps the app dependency-free — no multipart parser needed.
"""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.config import Settings
from app.database import Database, get_session
from app.errors import ConflictError, NotFoundError, ValidationError
from app.models import Background, PresentState
from app.schemas import BackgroundDeleteIn, BackgroundPatch
from app.serializers import background_to_dict
from app.services.builtin_backgrounds import builtin_svg
from app.services.media import (
    MAX_BACKGROUND_SECONDS,
    safe_filename,
    stored_key,
    upload_key,
)
from app.services.media import media_type as detect_media_type
from app.services.uploads import stream_upload

router = APIRouter(prefix="/api/backgrounds", tags=["backgrounds"])


def media_root(request: Request) -> Path:
    root = Path(request.app.state.settings.media_dir)
    (root / "backgrounds").mkdir(parents=True, exist_ok=True)
    return root


def _speed_bounds(media_type: str) -> tuple[float, float]:
    return (3.0, 180.0) if media_type == "image" else (0.25, 4.0)


def _check_speed(media_type: str, speed: float) -> float:
    low, high = _speed_bounds(media_type)
    if not low <= speed <= high:
        unit = "seconds" if media_type == "image" else "x (1 = normal speed)"
        raise ValidationError(
            f"Speed for an {media_type} must be between {low:g} and {high:g} {unit}."
        )
    return round(speed, 3)


@router.get("")
def list_backgrounds(
    request: Request,
    source: str | None = Query(default=None, max_length=16),
    kind: str | None = Query(default=None, max_length=16),
    session: Session = Depends(get_session),
) -> dict:
    """Stored media, optionally narrowed by group (``source``) or by medium
    (``kind``) — the two are independent and can be combined.

    ``source`` picks the group: ``library`` (everything imported through the
    Backgrounds/Videos tabs) or ``queue`` (clips imported from Present ▸
    Video), so background pickers can ask for ``library`` and never see a
    queued clip. The library group is the BACKGROUND set: images plus videos
    short enough to loop behind the words (``MAX_BACKGROUND_SECONDS``) — a
    longer clip is only ever a clip.

    ``kind`` picks the medium: ``image`` feeds the Backgrounds tab's photos
    and ``video`` the Videos tab, which asks for it with no source so clips
    from both groups — long ones included — live in the one video library.
    """
    if kind is not None and kind not in ("image", "video"):
        raise ValidationError("Unknown background kind.")
    stmt = select(Background).order_by(Background.created_at.desc())
    if source:
        stmt = stmt.where(Background.source == source)
    if source == "library":
        # …and the library group is the BACKGROUND set: images plus videos
        # short enough to loop behind the words. NULL duration = a clip from
        # before lengths were measured, which stays listed.
        stmt = stmt.where(
            or_(
                Background.media_type == "image",
                Background.duration.is_(None),
                Background.duration <= MAX_BACKGROUND_SECONDS,
            )
        )
    if kind:
        stmt = stmt.where(Background.media_type == kind)
    rows = session.scalars(stmt)
    return {"backgrounds": [background_to_dict(row) for row in rows]}


@router.get("/builtin/{filename}", include_in_schema=False)
def serve_builtin_background(filename: str) -> Response:
    """The artwork of one shipped background, drawn on demand as SVG.

    Same URL shape the serializer hands out, so an <img>, a CSS background
    and the projector all load it without knowing it is not a stored file.
    """
    svg = builtin_svg(filename)
    if svg is None:
        raise NotFoundError("That built-in background does not exist.")
    return Response(
        content=svg,
        media_type="image/svg+xml",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.post("", status_code=201)
async def import_background(
    request: Request,
    filename: str = Query(..., max_length=255),
    name: str | None = Query(default=None, max_length=200),
    loop: bool = Query(default=True),
    speed: float | None = Query(default=None, ge=0.0, le=1000.0),
    duration: float | None = Query(default=None, ge=0.0, le=86400.0),
    source: str = Query(default="library", max_length=16),
) -> dict:
    """Store an uploaded background file and its playback settings.

    ``source=queue`` marks a clip imported from Present ▸ Video: it is stored
    like any other file but stays out of the Background library and out of
    every background picker.

    ``duration`` is the clip's length in seconds, read by the browser from
    the file itself before the upload starts. It is what decides whether a
    video may be a background (``MAX_BACKGROUND_SECONDS``) — a long clip is
    imported happily, it just never shows up in Backgrounds.

    Everything that could take time — reading every row for the duplicate
    check, writing the file, inserting it — runs off the event loop: this
    endpoint is called while a video may be on screen, and a block here would
    freeze the projector (see ``app.services.uploads``).
    """
    if source not in ("library", "queue"):
        raise ValidationError("Unknown background source.")
    settings: Settings = request.app.state.settings
    media_type = detect_media_type(filename, "background")
    if media_type != "video":
        duration = None  # only a clip has a length

    limit = settings.max_media_mb * 1024 * 1024
    root = media_root(request)
    stored = safe_filename(filename)

    # Already in the library? Refuse the copy instead of storing a second
    # copy of the same photo/video. Keys are compared in the shared helpers,
    # which normalise the original name the same way ``safe_filename`` does;
    # the DISPLAY name is checked too, because a renamed background no longer
    # matches its original file name. The file is only written once the
    # import is accepted, so a refused import leaves nothing behind.
    original = upload_key(filename)
    display = (name or Path(filename).stem or "Background").strip()[:200]
    existing = await run_in_threadpool(_find_duplicate, request.app.state.db, original, display)
    if existing is not None:
        # Importing a queued clip into the library simply moves it across —
        # the file is already stored, so nothing is copied twice.
        if source == "library" and existing["source"] == "queue":
            return await run_in_threadpool(_promote_to_library, request.app.state.db, existing["id"])
        raise ConflictError(
            f"That {media_type} (“{display}”) is already in your backgrounds.",
            data={"existing_id": existing["id"]},
        )

    if speed is None:
        speed = settings.image_speed if media_type == "image" else settings.video_speed
    speed = _check_speed(media_type, speed)

    target = root / "backgrounds" / stored
    await stream_upload(
        request,
        target,
        limit=limit,
        too_large=f"That file is larger than the {settings.max_media_mb} MB limit.",
        empty="The file is empty.",
    )
    try:
        return await run_in_threadpool(
            _store_background,
            request.app.state.db,
            Background(
                name=display,
                filename=stored,
                media_type=media_type,
                loop=loop,
                speed=speed,
                duration=duration,
                source=source,
            ),
        )
    except BaseException:
        target.unlink(missing_ok=True)  # the row never landed: drop the file
        raise


def _find_duplicate(database: Database, original: str, display: str) -> dict | None:
    """The library row this upload duplicates, if any (off the event loop)."""
    with database.session() as session:
        # Only real library/queue items can collide: a PowerPoint render
        # (source="pptx") lives behind its own slide and never blocks an import,
        # and a shipped built-in is not an uploaded file either.
        for row in session.scalars(select(Background)).all():
            if row.builtin or row.source not in ("library", "queue"):
                continue
            if (
                stored_key(row.filename) == original
                or row.name.casefold() == display.casefold()
            ):
                return {"id": row.id, "source": row.source or "library"}
    return None


def _promote_to_library(database: Database, background_id: int) -> dict:
    """Move a queued clip into the Background library (a DB write)."""
    with database.session() as session:
        row = session.get(Background, background_id)
        if row is None:  # deleted between the check and the move
            raise NotFoundError("That background no longer exists.")
        row.source = "library"
        session.commit()
        return background_to_dict(row)


def _store_background(database: Database, background: Background) -> dict:
    """Insert the uploaded row (a DB write, off the event loop)."""
    with database.session() as session:
        session.add(background)
        session.commit()
        return background_to_dict(background)


def _sync_present_backgrounds(session: Session, background: Background) -> None:
    """Carry a loop/speed edit into the decks already on screen.

    Slide backgrounds are dict copies frozen into the deck JSON when the
    deck was built, so patching the library row alone would leave the
    projector playing at the old rate until the next cue. Walk the live
    and staged decks and refresh every copy of this background in place —
    the output's next poll then applies the new rate without a restart.
    """
    def sync(node: object) -> bool:
        touched = False
        if isinstance(node, dict):
            bg = node.get("background")
            if isinstance(bg, dict) and bg.get("id") == background.id:
                bg["speed"] = background.speed
                bg["loop"] = background.loop
                touched = True
            for value in node.values():
                touched = sync(value) or touched
        elif isinstance(node, list):
            for value in node:
                touched = sync(value) or touched
        return touched

    changed = False
    for state in session.scalars(select(PresentState)).all():
        for attr in ("deck", "staged"):
            raw = getattr(state, attr, None)
            if not raw:
                continue
            try:
                data = json.loads(raw)
            except ValueError:  # pragma: no cover - defensive
                continue
            if sync(data):
                setattr(state, attr, json.dumps(data))
                changed = True
    if changed:
        session.commit()


@router.patch("/{background_id}")
def update_background(
    background_id: int,
    payload: BackgroundPatch,
    session: Session = Depends(get_session),
) -> dict:
    background = session.get(Background, background_id)
    if background is None:
        raise NotFoundError("That background does not exist.")

    fields = payload.model_fields_set
    if "name" in fields and payload.name:
        background.name = payload.name.strip()[:200] or background.name
    if "loop" in fields and payload.loop is not None:
        background.loop = payload.loop
    if "speed" in fields and payload.speed is not None:
        background.speed = _check_speed(background.media_type, payload.speed)
    if "duration" in fields and payload.duration is not None:
        # how the Backgrounds tab measures clips imported before lengths
        # were recorded (see readVideoDuration in app.js)
        background.duration = round(payload.duration, 3)
    session.commit()
    if "speed" in fields or "loop" in fields:
        _sync_present_backgrounds(session, background)
    return background_to_dict(background)


@router.post("/bulk-delete")
def delete_backgrounds(
    payload: BackgroundDeleteIn,
    request: Request,
    session: Session = Depends(get_session),
) -> dict:
    """Delete a marked set in one request.

    A row that is already gone is counted as missing, not an error: "select
    all, delete" must not stop halfway because one file was removed earlier.
    """
    ids = list(dict.fromkeys(payload.ids))[:2000]
    removed: list[tuple[int, str]] = []
    missing = 0
    protected = 0
    for background_id in ids:
        background = session.get(Background, background_id)
        if background is None:
            missing += 1
            continue
        if background.builtin:
            # shipped artwork has no file to remove and comes back on the next
            # start: skip it instead of pretending the delete worked
            protected += 1
            continue
        for state in session.scalars(
            select(PresentState).where(PresentState.background_id == background_id)
        ):
            state.background_id = None
        removed.append((background_id, background.filename))
        session.delete(background)
    session.commit()

    root = media_root(request) / "backgrounds"
    for _, filename in removed:
        path = root / filename
        if path.is_file():
            path.unlink()
    return {
        "deleted": len(removed),
        "missing": missing,
        "protected": protected,
        "ids": [i for i, _ in removed],
    }


@router.delete("/{background_id}")
def delete_background(
    background_id: int,
    request: Request,
    session: Session = Depends(get_session),
) -> dict:
    background = session.get(Background, background_id)
    if background is None:
        raise NotFoundError("That background does not exist.")
    if background.builtin:
        raise ConflictError("Built-in backgrounds can't be deleted.")

    # Stop showing it, then drop the row and the file.
    for state in session.scalars(
        select(PresentState).where(PresentState.background_id == background_id)
    ):
        state.background_id = None
    session.delete(background)
    session.commit()

    path = media_root(request) / "backgrounds" / background.filename
    if path.is_file():
        path.unlink()
    return {"deleted": background_id}
