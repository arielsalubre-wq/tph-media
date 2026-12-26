"""The live presentation: build a deck, then drive it from any window.

One row (``present_state``) holds everything: the loaded deck (JSON), the
current slide, the blank flag and the chosen background. The control window
and the output window both poll ``GET /api/present/state`` and post updates,
so they can never disagree about what is on screen.
"""

from __future__ import annotations

import json
import mimetypes
import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_session
from app.errors import NotFoundError, ValidationError
from app.models import Background, Lyric, PresentState, Sermon, utcnow
from app.schemas import PresentLoad, PresentUpdate
from app.serializers import background_to_dict, load_section_styles, state_to_dict
from app.services.deck_edit import edit_slide, move_slide
from app.services.lyrics import lyric_slides
from app.services.scripture import scripture_slides
from app.services.sermons import deck_slides
from app.services.sermons import loads as load_sermon_slides

router = APIRouter(prefix="/api/present", tags=["present"])

STATE_ID = 1

# "Clear screen": hide the words but keep the background. It is live-only
# (this is a single-process desktop app), so it lives in memory, not in the
# database, and starts off after every restart or new Go Live.
_clear = {"on": False}

# Video playback for a slide that is a video (live-only, like ``_clear``).
# The control screen posts here; the projector window polls it with the state
# and plays / pauses / seeks its own <video>, with sound. ``seq`` goes up each
# time a seek or restart is requested so the projector applies it exactly once.
_media = {"playing": True, "muted": False, "volume": 1.0, "seek": 0.0, "seq": 0}


def _media_restart() -> None:
    """A new slide (or a new Go Live): the video starts again from 0:00, playing."""
    _media.update(playing=True, seek=0.0)
    _media["seq"] += 1


class MediaUpdate(BaseModel):
    """Partial update for the playing video. Absent fields are left alone."""

    playing: bool | None = None
    muted: bool | None = None
    volume: float | None = Field(default=None, ge=0, le=1)
    seek: float | None = Field(default=None, ge=0, le=100_000)  # seconds
    restart: bool | None = None


class PresentUpdateWithClear(PresentUpdate):
    """PresentUpdate plus the clear-screen flag."""

    clear: bool | None = None


def _state_dict(state: PresentState) -> dict:
    data = state_to_dict(state)
    data["clear"] = _clear["on"]
    data["media"] = dict(_media)
    return data


def _state(session: Session) -> PresentState:
    state = session.get(PresentState, STATE_ID)
    if state is None:
        state = PresentState(id=STATE_ID)
        session.add(state)
        session.flush()
    return state


def _require_sermon(state: PresentState) -> None:
    """Live slide tools (move, delete, edit) only work on a sermon deck."""
    if state.source_kind != "sermon":
        raise ValidationError("Slides can only be moved, edited or removed in a sermon.")


def _resolve_backgrounds(session: Session, slides: list[dict]) -> list[dict]:
    """Swap each slide's ``background_id`` for the full background dict.

    A dangling id (the background was deleted later) simply drops the
    override, so the slide falls back to the state background — the deck
    never carries a reference the output cannot render.
    """
    cache: dict[int, Background | None] = {}
    for slide in slides:
        bg_id = slide.pop("background_id", None)
        if not bg_id:
            continue
        if bg_id not in cache:
            cache[bg_id] = session.get(Background, bg_id)
        background = cache[bg_id]
        if background is not None:
            slide["background"] = background_to_dict(background)
    return slides


@router.get("/state")
def get_state(session: Session = Depends(get_session)) -> dict:
    return _state_dict(_state(session))


@router.post("/load")
def load_deck(
    payload: PresentLoad,
    request: Request,
    session: Session = Depends(get_session),
) -> dict:
    """Build slides from a lyric or a scripture reference and go live."""
    settings = request.app.state.settings
    state = _state(session)

    if payload.kind == "lyric":
        if payload.lyric_id is None:
            raise ValidationError("Pick a lyric to present.")
        lyric = session.get(Lyric, payload.lyric_id)
        if lyric is None:
            raise NotFoundError("That lyric does not exist.")
        slides = lyric_slides(
            lyric.lyrics,
            lines_per_slide=lyric.lines_per_slide or settings.lines_per_slide,
            title=lyric.title,
            section_styles=load_section_styles(lyric.section_styles),
            by_stanza=lyric.slide_mode == "stanza",
        )
        slides = _resolve_backgrounds(session, slides)
        state.source_kind = "lyric"
        state.source_id = lyric.id
        state.font_scale = lyric.text_size
        state.title = lyric.title
        state.reference = ""
        state.version_code = None
    elif payload.kind == "sermon":
        if payload.sermon_id is None:
            raise ValidationError("Pick a sermon to present.")
        sermon = session.get(Sermon, payload.sermon_id)
        if sermon is None:
            raise NotFoundError("That sermon does not exist.")
        slides = deck_slides(load_sermon_slides(sermon.slides), title=sermon.title)
        slides = _resolve_backgrounds(session, slides)
        state.source_kind = "sermon"
        state.source_id = sermon.id
        state.font_scale = sermon.text_size
        state.title = sermon.title
        state.reference = ""
        state.version_code = None
    else:  # scripture
        if not (payload.reference or "").strip():
            raise ValidationError("Type a reference like 'John 3:16-17'.")
        slides, found = scripture_slides(
            session,
            payload.reference.strip(),
            code=payload.version,
            verses_per_slide=payload.verses_per_slide or settings.verses_per_slide,
            settings=settings,
        )
        state.source_kind = "scripture"
        state.source_id = None
        state.font_scale = None
        state.title = found["reference"]
        state.reference = found["reference"]
        state.version_code = found["version"]["code"]

    state.deck = json.dumps({"slides": slides})
    state.slide_index = 0
    state.blank = False
    _clear["on"] = False
    _media_restart()
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


@router.post("/state")
def update_state(
    payload: PresentUpdateWithClear,
    session: Session = Depends(get_session),
) -> dict:
    """Apply a partial update: next/prev slide, blank, clear, background."""
    state = _state(session)
    fields = payload.model_fields_set
    slides = json.loads(state.deck).get("slides", [])

    if "slide_index" in fields and payload.slide_index is not None:
        before = state.slide_index
        if slides:
            state.slide_index = max(0, min(payload.slide_index, len(slides) - 1))
        else:
            state.slide_index = 0
        if state.slide_index != before:
            _media_restart()

    if "blank" in fields and payload.blank is not None:
        state.blank = payload.blank

    if "clear" in fields and payload.clear is not None:
        _clear["on"] = payload.clear

    if "background_id" in fields:
        if payload.background_id is None:
            state.background_id = None
        else:
            if session.get(Background, payload.background_id) is None:
                raise NotFoundError("That background does not exist.")
            state.background_id = payload.background_id

    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


@router.post("/media")
def update_media(payload: MediaUpdate, session: Session = Depends(get_session)) -> dict:
    """Play / pause / mute / volume / seek / restart the video on screen."""
    fields = payload.model_fields_set
    if "playing" in fields and payload.playing is not None:
        _media["playing"] = payload.playing
    if "muted" in fields and payload.muted is not None:
        _media["muted"] = payload.muted
    if "volume" in fields and payload.volume is not None:
        _media["volume"] = payload.volume
    if "seek" in fields and payload.seek is not None:
        _media["seek"] = payload.seek
        _media["seq"] += 1
    if payload.restart:
        _media_restart()
    return _state_dict(_state(session))


class VideoLoad(BaseModel):
    background_id: int = Field(ge=1)


@router.post("/video")
def load_video(payload: VideoLoad, session: Session = Depends(get_session)) -> dict:
    """Put one imported video live, with sound. It is a one-slide deck whose
    slide carries the video as its own background (see the Video card)."""
    background = session.get(Background, payload.background_id)
    if background is None:
        raise NotFoundError("That video does not exist.")
    info = background_to_dict(background)
    if info.get("media_type") != "video":
        raise ValidationError("Pick a video file.")
    slide = {
        "kind": "video",
        "reference": info.get("name") or "Video",
        "lines": [],
        "verses": [],
        "notes": "",
        "look": {},
        "background": info,
    }
    state = _state(session)
    state.source_kind = "video"
    state.source_id = background.id
    state.font_scale = None
    state.title = slide["reference"]
    state.reference = ""
    state.version_code = None
    state.deck = json.dumps({"slides": [slide]})
    state.slide_index = 0
    state.blank = False
    _clear["on"] = False
    _media_restart()
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


# ---------------------------------------------------------------- big video files
# A movie can be many gigabytes, so it is NOT imported or copied: the file is
# played straight from where it lives on this computer. It is served with HTTP
# Range support (seeking / streaming), and only the file that is in the live
# deck can be fetched, never an arbitrary path.

VIDEO_EXTENSIONS = {".mp4", ".m4v", ".mov", ".webm", ".mkv", ".ogv"}
_CHUNK = 1024 * 1024


class VideoFileLoad(BaseModel):
    path: str = Field(min_length=1, max_length=1024)


def _clean_path(raw: str) -> Path:
    # Explorer's "Copy as path" wraps the path in quotes.
    return Path(raw.strip().strip('"').strip("'")).expanduser()


@router.post("/video-file")
def load_video_file(payload: VideoFileLoad, session: Session = Depends(get_session)) -> dict:
    """Put a video file from this computer live (any size, played in place)."""
    path = _clean_path(payload.path)
    if not path.is_file():
        raise NotFoundError("That file was not found. Check the path.")
    if path.suffix.lower() not in VIDEO_EXTENSIONS:
        raise ValidationError(
            "Choose a video file (" + ", ".join(sorted(VIDEO_EXTENSIONS)) + "). "
            "MP4 (H.264 video + AAC sound) plays best."
        )
    token = uuid.uuid4().hex
    name = path.stem
    slide = {
        "kind": "video",
        "reference": name,
        "lines": [],
        "verses": [],
        "notes": "",
        "look": {},
        "file_token": token,
        "file_path": str(path),
        "background": {
            "id": f"file-{token[:8]}",
            "name": name,
            "media_type": "video",
            "url": f"/api/present/file/{token}",
            "loop": False,
            "speed": 1.0,
        },
    }
    state = _state(session)
    state.source_kind = "video"
    state.source_id = None
    state.font_scale = None
    state.title = name
    state.reference = ""
    state.version_code = None
    state.deck = json.dumps({"slides": [slide]})
    state.slide_index = 0
    state.blank = False
    _clear["on"] = False
    _media_restart()
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


@router.get("/file/{token}")
def stream_video_file(token: str, request: Request, session: Session = Depends(get_session)):
    """Serve the live deck's video file, with Range support."""
    deck = json.loads(_state(session).deck)
    path = None
    for slide in deck.get("slides", []):
        if slide.get("file_token") == token and slide.get("file_path"):
            path = Path(slide["file_path"])
            break
    if path is None or not path.is_file():
        raise NotFoundError("That video is not available.")

    size = path.stat().st_size
    start, end, status = 0, size - 1, 200
    header = request.headers.get("range", "")
    if header.startswith("bytes="):
        first, _, last = header[6:].split(",")[0].strip().partition("-")
        try:
            if first == "":  # "-N": the last N bytes
                start = max(0, size - int(last))
            else:
                start = int(first)
                end = int(last) if last else size - 1
        except ValueError:
            start, end = 0, size - 1
        end = min(end, size - 1)
        if size == 0 or start > end or start >= size:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
        status = 206

    length = end - start + 1

    def chunks():
        with open(path, "rb") as handle:
            handle.seek(start)
            remaining = length
            while remaining > 0:
                data = handle.read(min(_CHUNK, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data

    headers = {"Accept-Ranges": "bytes", "Content-Length": str(length)}
    if status == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    media_type = mimetypes.guess_type(path.name)[0] or "video/mp4"
    return StreamingResponse(chunks(), status_code=status, media_type=media_type, headers=headers)


class SlideMove(BaseModel):
    from_index: int = Field(ge=0, le=10_000)
    to_index: int = Field(ge=0, le=10_000)


@router.post("/slides/move")
def move_live_slide(
    payload: SlideMove, session: Session = Depends(get_session)
) -> dict:
    """Drag a slide to a new place; the slide on screen stays on screen.

    Declared BEFORE the ``/slides/{index}`` routes: ``{index}`` matches any
    text, so ``/slides/move`` must be registered first to win the match.
    """
    state = _state(session)
    _require_sermon(state)
    deck = json.loads(state.deck)
    slides = deck.get("slides", [])
    try:
        state.slide_index = move_slide(
            slides, state.slide_index, payload.from_index, payload.to_index
        )
    except IndexError as exc:
        raise NotFoundError("That slide does not exist.") from exc
    deck["slides"] = slides
    state.deck = json.dumps(deck)
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


@router.delete("/slides/{index}")
def delete_slide(index: int, session: Session = Depends(get_session)) -> dict:
    """Remove one slide from the live deck (the saved song/sermon is untouched).

    Loading the source again brings the slide back.
    """
    state = _state(session)
    _require_sermon(state)
    deck = json.loads(state.deck)
    slides = deck.get("slides", [])
    if not 0 <= index < len(slides):
        raise NotFoundError("That slide does not exist.")
    if len(slides) == 1:
        raise ValidationError("A presentation needs at least one slide.")
    del slides[index]
    deck["slides"] = slides
    state.deck = json.dumps(deck)
    if index < state.slide_index:
        state.slide_index -= 1  # keep the same slide on screen
    state.slide_index = max(0, min(state.slide_index, len(slides) - 1))
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


class SlideEdit(BaseModel):
    """Reword / re-position one live slide. Absent fields are left alone."""

    reference: str | None = Field(default=None, max_length=200)
    text: str | None = Field(default=None, max_length=50_000)
    # "" = back to the default position from Settings
    pos: Literal["top", "center", "bottom", ""] | None = None
    # a font family for this slide ("" = default) and its text size in px (0 = default)
    font: str | None = Field(default=None, max_length=64)
    size: int | None = Field(default=None, ge=0, le=500)


@router.patch("/slides/{index}")
def edit_live_slide(
    index: int, payload: SlideEdit, session: Session = Depends(get_session)
) -> dict:
    """Edit one slide of the live deck (the saved song/sermon is untouched)."""
    state = _state(session)
    _require_sermon(state)
    deck = json.loads(state.deck)
    slides = deck.get("slides", [])
    if not 0 <= index < len(slides):
        raise NotFoundError("That slide does not exist.")
    try:
        edit_slide(
            slides[index],
            reference=payload.reference,
            text=payload.text,
            pos=payload.pos,
            font=payload.font,
            size=payload.size,
        )
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc
    deck["slides"] = slides
    state.deck = json.dumps(deck)
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)
