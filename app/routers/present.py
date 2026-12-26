"""The live presentation: build a deck, then drive it from any window.

One row (``present_state``) holds everything: the loaded deck (JSON), the
current slide, the blank flag and the chosen background. The control window
and the output window both poll ``GET /api/present/state`` and post updates,
so they can never disagree about what is on screen.
"""

from __future__ import annotations

import hashlib
import json
import mimetypes
import time
import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_session
from app.errors import ConflictError, NotFoundError, ValidationError
from app.models import Background, Lyric, PresentState, Sermon, utcnow
from app.schemas import PresentLoad, PresentUpdate
from app.serializers import (
    background_to_dict,
    dump_slide_backgrounds,
    dump_slide_looks,
    dump_slide_texts,
    load_section_styles,
    load_slide_backgrounds,
    load_slide_looks,
    load_slide_texts,
    lyric_to_dict,
    state_to_dict,
)
from app.services.deck_edit import apply_text_overrides, clean_lines, edit_slide, move_slide
from app.services.lyrics import lyric_slides
from app.services.scripture import scripture_slides
from app.services.sermons import deck_slides
from app.services.sermons import loads as load_sermon_slides
from app.services.styles import apply_song_look, apply_style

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
_media = {
    "playing": True,
    "muted": False,
    "volume": 1.0,
    "seek": 0.0,
    "seq": 0,
    # The projector writes its own playhead here every half-second (a
    # heartbeat) so the small Live-output tile on the control screen can stay
    # locked to the same frame instead of drifting. ``pos_at`` is the server
    # clock when the playhead was sampled, letting a reader extrapolate the
    # position forward by the time that has passed since.
    "position": 0.0,
    "pos_at": 0.0,
}


def _media_restart() -> None:
    """A new slide (or a new Go Live): the video starts again from 0:00, playing."""
    _media.update(playing=True, seek=0.0, position=0.0)
    _media["seq"] += 1


class MediaUpdate(BaseModel):
    """Partial update for the playing video. Absent fields are left alone."""

    playing: bool | None = None
    muted: bool | None = None
    volume: float | None = Field(default=None, ge=0, le=1)
    seek: float | None = Field(default=None, ge=0, le=100_000)  # seconds
    restart: bool | None = None


class MediaPosition(BaseModel):
    """The projector's playhead, posted as a heartbeat to keep the tile in sync."""

    position: float = Field(ge=0, le=100_000)  # seconds



class PresentUpdateWithClear(PresentUpdate):
    """PresentUpdate plus the clear-screen flag and the song-transparent flag."""

    clear: bool | None = None
    # True makes every slide of the loaded song transparent for this
    # presentation (session only — the saved song is untouched); False
    # brings its backgrounds back. Absent = untouched.
    transparent: bool | None = None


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


def _read_staged(state: PresentState) -> dict | None:
    """The deck waiting in preview, or None (nothing staged / unreadable)."""
    if not state.staged:
        return None
    try:
        staged = json.loads(state.staged)
    except (TypeError, ValueError):  # pragma: no cover - defensive
        return None
    return staged if isinstance(staged, dict) else None


def _stage_deck(state: PresentState, fields: dict, slides: list[dict]) -> None:
    """Park a freshly built deck in preview instead of putting it on screen.

    ``fields`` are the source columns (kind, id, title, font size…); the
    staged copy keeps them beside its own slides, and stands on the
    background that is on screen right now so the preview looks like the
    real thing — the Background chooser then edits *this* copy until Go Live.
    """
    staged = dict(fields)
    staged["deck"] = {"slides": slides}
    staged["slide_index"] = 0
    staged["background"] = (
        background_to_dict(state.background) if state.background is not None else None
    )
    state.staged = json.dumps(staged)


def _set_deck_transparent(deck: dict, on: bool) -> dict:
    """Flag a deck JSON dict transparent (or clear the flag), in place.

    The flag rides on the deck itself — ``{"slides": [...], "transparent":
    true}`` — so it travels staged → live at Go Live and the output windows
    read it exactly like the slides. The slides keep their backgrounds; the
    renderer simply paints none while the flag is on.
    """
    if on:
        deck["transparent"] = True
    else:
        deck.pop("transparent", None)
    return deck


def _clear_deck_transparent(deck: dict) -> dict:
    deck.pop("transparent", None)
    return deck


class _DeckTarget:
    """The deck the control screen is actually showing.

    The right-click tools must edit what the operator SEES: while a copy
    waits in preview, the grid, the transport and the slide menus all work
    on that copy, so the server edits it too and Go Live simply commits it.
    Editing the live row instead would put the change where nobody is
    looking — and it would be thrown away the moment the preview goes live.
    """

    def __init__(self, state: PresentState, staged: dict | None):
        self.state = state
        self.staged = staged
        self.from_staged = staged is not None
        if self.from_staged:
            deck = staged.get("deck")
            self.deck = deck if isinstance(deck, dict) else {}
            self.kind = staged.get("source_kind") or "none"
            self.source_id = staged.get("source_id")
        else:
            try:
                deck = json.loads(state.deck or "{}")
            except (TypeError, ValueError):  # pragma: no cover - defensive
                deck = {}
            self.deck = deck if isinstance(deck, dict) else {}
            self.kind = state.source_kind
            self.source_id = state.source_id
        slides = self.deck.get("slides")
        self.slides = slides if isinstance(slides, list) else []

    def commit(self) -> None:
        """Write the edited slides back where they came from."""
        self.deck["slides"] = self.slides
        if self.from_staged:
            self.staged["deck"] = self.deck
            self.state.staged = json.dumps(self.staged)
        else:
            self.state.deck = json.dumps(self.deck)
        self.state.updated_at = utcnow()


def reset_state(session: Session) -> None:
    """App start: nothing is on screen.

    Every window opens empty — no last Sunday's deck on the preview or the
    projector — until the operator loads something. (Clear-screen and video
    playback are already memory-only, so they reset on restart by themselves.)
    """
    state = _state(session)
    state.source_kind = "none"
    state.source_id = None
    state.source_arrangement = None
    state.font_scale = None
    state.title = ""
    state.reference = ""
    state.version_code = None
    state.deck = '{"slides": []}'
    state.slide_index = 0
    state.blank = False
    state.background_id = None
    state.staged = None  # nothing left waiting in preview either
    session.commit()


def _require_editable(kind: str | None) -> None:
    """Live slide tools (move, delete) work on sermons and video queues.

    A lyric or a passage is rebuilt from its source on every load, so editing
    its live deck would only confuse; a sermon deck and a queue of videos are
    live-only lists the operator builds as they go.
    """
    if kind not in ("sermon", "video"):
        raise ValidationError(
            "Slides can only be moved, edited or removed in a PowerPoint "
            "presentation or a video queue."
        )


def _require_slide_edit(kind: str | None) -> None:
    """Editing ONE slide also works for a song and for a Bible passage.

    A song's background, line spacing and per-slide look are saved back with
    it (and fan out / stick per slide as appropriate), so that edit is not
    lost on the next load — unlike move/delete, which stay sermon/queue only
    because a song's slides are rebuilt from its text. A passage keeps its
    view options on the live deck for the same reason: only its wording is
    fixed, the look (font, size, position, background, line spacing) is not.
    """
    if kind not in ("sermon", "video", "lyric", "scripture"):
        raise ValidationError(
            "Slides can only be edited in a presentation, a song, "
            "a Bible passage or a video queue."
        )


def _slide_video_key(slide: dict) -> str | None:
    """What makes a queued video slide *that same video*, for duplicate checks.

    Imported videos are identified by their background id; big files played in
    place carry no background row, so their absolute path is the identity.
    A non-video slide has no key and never counts as a duplicate.
    """
    background = slide.get("background") or {}
    if slide.get("kind") != "video":
        return None
    if isinstance(background.get("id"), int):
        return f"bg:{background['id']}"
    if slide.get("file_path"):
        return f"file:{slide['file_path']}"
    return None


def _queue_slide(state: PresentState, session: Session, slide: dict) -> bool:
    """Append a slide behind the live deck without touching what is on screen.

    Returns False when the deck is empty — there is nothing to queue behind,
    so the caller should load the slide as usual. A slide whose video is
    already waiting in the queue is refused, so the same clip can never pile
    up twice (matched on the imported background id, or on the file path for
    big files played in place).
    """
    deck = json.loads(state.deck)
    slides = deck.get("slides", [])
    if not slides:
        return False
    wanted = _slide_video_key(slide)
    if wanted is not None and any(_slide_video_key(s) == wanted for s in slides):
        raise ConflictError(f"“{slide.get('reference') or 'That video'}” is already in the queue.")
    slides.append(slide)
    deck["slides"] = slides
    state.deck = json.dumps(deck)
    state.updated_at = utcnow()
    session.commit()
    return True


# ---------------------------------------------------------------- deck payload
# A slide made in the Deck Editor travels as a small JSON tree: positioned
# objects (text boxes, pictures, countdowns), a background and its effects.
# It is drawn by the output instead of the plain text fields, so the design
# the operator built in the editor is exactly what reaches the projector.
_DECK_OBJECT_TYPES = ("text", "image", "countdown")
_TEXT_STYLE_KEYS = {
    "fontFamily", "fontSize", "lineHeight", "letterSpacing", "color",
    "textAlign", "vAlign", "textTransform", "fontWeight", "fontStyle",
    "textDecoration", "shadow", "glow", "outline", "background",
}


def _deck_number(value, low: float, high: float, default: float = 0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, number))


def _deck_text_style(raw: dict) -> dict:
    """Keep only the handful of text properties the output knows how to draw."""
    style: dict = {}
    for key in _TEXT_STYLE_KEYS:
        if key not in raw:
            continue
        value = raw[key]
        if isinstance(value, bool):
            style[key] = value
        elif isinstance(value, (int, float)):
            style[key] = _deck_number(value, -1000, 1000)
        elif isinstance(value, str):
            style[key] = value[:200]
        elif isinstance(value, dict):
            style[key] = {
                str(k)[:40]: v
                for k, v in list(value.items())[:30]
                if isinstance(v, (str, int, float, bool))
            }
    return style


def _deck_primitive_map(raw: dict, limit: int = 30) -> dict:
    """Flat key → primitive map (countdown line design, transition…)."""
    out: dict = {}
    for key, value in list(raw.items())[:limit]:
        if isinstance(value, bool) or isinstance(value, (int, float)):
            out[str(key)[:40]] = value
        elif isinstance(value, str):
            out[str(key)[:40]] = value[:200]
    return out


def _sanitize_deck_object(raw: dict) -> dict | None:
    kind = raw.get("type")
    if kind not in _DECK_OBJECT_TYPES:
        return None
    obj = {
        "id": str(raw.get("id") or "")[:80],
        "type": kind,
        "x": _deck_number(raw.get("x"), -10_000, 10_000),
        "y": _deck_number(raw.get("y"), -10_000, 10_000),
        "w": _deck_number(raw.get("w"), 1, 10_000, 100),
        "h": _deck_number(raw.get("h"), 1, 10_000, 100),
    }
    if kind == "text":
        obj["html"] = str(raw.get("html") or "")[:200_000]
        if isinstance(raw.get("style"), dict):
            obj["style"] = _deck_text_style(raw["style"])
    elif kind == "image":
        src = str(raw.get("src") or "")
        # Only media this app can actually serve: library / live-file URLs,
        # a blob the editor made, or an inline data: URL.
        if src.startswith(("/api/", "data:image/", "data:video/", "blob:", "http://127.0.0.1", "http://localhost")):
            obj["src"] = src[:4_000_000]
        obj["isVideo"] = bool(raw.get("isVideo"))
    else:  # countdown
        for key in ("title", "subtitle", "target", "timerMode", "showOn"):
            if isinstance(raw.get(key), str):
                obj[key] = raw[key][:200]
        obj["duration"] = _deck_number(raw.get("duration"), 0, 86_400)
        obj["overtime"] = bool(raw.get("overtime"))
        if isinstance(raw.get("fontSizes"), dict):
            obj["fontSizes"] = {
                k: _deck_number(v, 1, 1000)
                for k, v in raw["fontSizes"].items()
                if k in ("title", "time", "subtitle")
            }
        if isinstance(raw.get("background"), dict):
            bg = raw["background"]
            obj["background"] = {
                "source": str(bg.get("source") or "")[:20],
                "value": str(bg.get("value") or "")[:2000],
            }
        if isinstance(raw.get("design"), dict):
            obj["design"] = {
                k: _deck_primitive_map(v)
                for k, v in raw["design"].items()
                if k in ("title", "time", "subtitle") and isinstance(v, dict)
            }
    return obj


def _sanitize_deck_payload(raw) -> dict | None:
    """Validate the Deck Editor's slide tree; ``None`` when nothing is left."""
    if not isinstance(raw, dict):
        return None
    out: dict = {}
    if raw.get("id") is not None:
        out["id"] = str(raw.get("id"))[:80]
    objects = raw.get("objects")
    if isinstance(objects, list):
        cleaned = [
            _sanitize_deck_object(obj)
            for obj in objects[:200]
            if isinstance(obj, dict)
        ]
        out["objects"] = [obj for obj in cleaned if obj]
    if isinstance(raw.get("background"), str):
        out["background"] = raw["background"][:4000]
    media = raw.get("bgMedia")
    if isinstance(media, dict):
        out["bgMedia"] = {
            "kind": media.get("kind") if media.get("kind") in ("image", "video", "loop") else "image",
            "url": str(media.get("url") or "")[:4_000_000],
            "name": str(media.get("name") or "")[:200],
        }
    if raw.get("bgFit") in ("inherit", "fit", "cover", "stretch"):
        out["bgFit"] = raw["bgFit"]
    if isinstance(raw.get("bgAdjust"), dict):
        out["bgAdjust"] = {
            k: _deck_number(v, 0, 400)
            for k, v in raw["bgAdjust"].items()
            if k in ("brightness", "contrast", "saturation", "hue")
        }
    if isinstance(raw.get("notes"), str):
        out["notes"] = raw["notes"][:20_000]
    for key in ("transition", "animation"):
        if not isinstance(raw.get(key), dict):
            continue
        try:
            text = json.dumps(raw[key], ensure_ascii=False)
        except (TypeError, ValueError):
            continue
        if len(text) <= 20_000:
            out[key] = json.loads(text)
    return out or None


def _sanitize_deck_look(raw) -> dict:
    look: dict = {}
    if not isinstance(raw, dict):
        return look
    for key in ("pos", "font", "align", "bc", "pc", "lbg"):
        if isinstance(raw.get(key), str):
            look[key] = raw[key][:200]
    for key in ("bs", "ps", "bx", "by"):
        if raw.get(key) is not None:
            look[key] = _deck_number(raw[key], 0, 10_000)
    if raw.get("lh") is not None:
        look["lh"] = _deck_number(raw["lh"], 0.6, 5)
    if raw.get("lnoff") is not None:
        look["lnoff"] = bool(raw["lnoff"])
    return look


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


# Four windows poll /state every 300-500 ms, and every poll used to rebuild
# the reply from scratch: parse the stored deck and the staged copy out of
# JSON, re-serialize all of it, re-hash it. Worse, the ETag hashed that
# serialization — so the projector's playhead heartbeat (``media.position`` /
# ``media.pos_at``, written twice a second for as long as a clip plays)
# changed the ETag on every beat, and *no* window ever got a 304 while a
# video ran: each one got the whole body instead, four times over.
#
# The playhead is a pure read-back: it changes no identity. So the cache key
# below is every input the reply is built from except the playhead, the ETag
# is that key, and one hit answers from bytes already serialized. The body
# still carries the playhead (only the small Live-output tile reads it), so
# it is refreshed when the heartbeat moves it — at most twice a second while
# a clip plays, never at rest — instead of on every poll from every window.
#
# One slot holding a whole ``(key, position, pos_at, body, etag)`` tuple,
# replaced in a single assignment: the endpoints run on a threadpool, and a
# torn write would let one window read a key from one state and a body from
# another.
_state_cache: list = [None]


def _state_key(state: PresentState) -> str:
    """Digest of everything that shapes the reply, minus the playhead.

    ``deck`` and ``staged`` are compared as the stored JSON *text*: the same
    text always yields the same slides, and reading it costs nothing where
    parsing it would cost loading the whole deck.
    """
    payload = {
        "kind": state.source_kind,
        "source": state.source_id,
        "title": state.title,
        "reference": state.reference,
        "version": state.version_code,
        "scale": state.font_scale,
        "deck": state.deck,
        "index": state.slide_index,
        "blank": state.blank,
        "staged": state.staged,
        "at": state.updated_at.isoformat() if state.updated_at else None,
        "background": (
            background_to_dict(state.background)
            if state.background is not None
            else None
        ),
        "clear": _clear["on"],
        "media": {k: v for k, v in _media.items() if k not in ("position", "pos_at")},
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), default=str)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()


@router.get("/state")
def get_state(request: Request, session: Session = Depends(get_session)) -> Response:
    """The live state, with an ETag so unchanged polls answer 304.

    Four windows (control, projector, preview, monitor) poll this every
    300-500 ms; when nothing has changed they revalidate and get an empty 304
    instead of the whole deck again. ``Cache-Control: no-cache`` makes the
    browser revalidate each time rather than trust a stale copy.

    The reply is serialized once and reused until one of the fields it is
    built from actually moves, so a poll that finds nothing new does no JSON
    work at all — and, because the ETag is :func:`_state_key` rather than a
    hash of the bytes, a playing video can no longer churn it.

    That leaves one reader that does need a fresh body every time: the small
    Live-output tile, which reads ``media.position`` to stay locked to the
    projector's frame. It is the only window that skips revalidation (see
    ``fetchState`` in present.js), so it always gets the current playhead
    while everyone else keeps its 304.
    """
    state = _state(session)
    key = _state_key(state)
    position, pos_at = _media.get("position"), _media.get("pos_at")
    entry = _state_cache[0]
    if (
        entry is None
        or entry[0] != key
        or entry[1] != position
        or entry[2] != pos_at
    ):
        body = json.dumps(
            _state_dict(state), ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
        # The ETag is the key itself: a validator for the document *minus*
        # the playhead, so two states that differ only in where the video is
        # share one validator — which is exactly what lets every other
        # window keep its 304 while the clip runs.
        entry = (key, position, pos_at, body, '"' + key + '"')
        _state_cache[0] = entry  # publish whole: readers never see a half-write
    _, _, _, body, etag = entry
    headers = {"ETag": etag, "Cache-Control": "no-cache"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=body, media_type="application/json", headers=headers)


def arrangement_order(editor_state: dict | None, index: int | None) -> list[int]:
    """The slide order of one saved arrangement, or [] for "use them all".

    Arrangements live in the Song Editor's own state: an ordered list of
    slide indices, often a subset (a short version of the song). An unknown
    index, a missing order or a song saved before arrangements existed all
    read as the plain full deck.
    """
    if index is None or not isinstance(editor_state, dict):
        return []
    arrangements = editor_state.get("arrangements")
    if not isinstance(arrangements, list) or not 0 <= index < len(arrangements):
        return []
    entry = arrangements[index]
    order = entry.get("order") if isinstance(entry, dict) else None
    if not isinstance(order, list):
        return []
    clean: list[int] = []
    for at in order:
        try:
            value = int(at)
        except (TypeError, ValueError):
            continue
        if value >= 0:
            clean.append(value)
    return clean


def _build_source(session: Session, request: Request, payload: PresentLoad) -> dict:
    """Everything a Go Live needs: the deck's slides plus the state fields.

    Shared by ``load_deck`` and :func:`refresh_live_deck`, so an edit saved
    in an editor rebuilds the on-screen deck exactly the way Go Live would.
    """
    settings = request.app.state.settings
    fields: dict = {"source_arrangement": None}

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
        # Slides edited by hand on the control screen are pinned to the song
        # as overrides. The pasted lyrics themselves are never rewritten, so
        # no words can be lost here.
        apply_text_overrides(slides, load_slide_texts(lyric.slide_texts))
        # the song's own slide settings (background, line spacing, position,
        # text colour, the box behind its lines) go on every slide; a
        # section's background still wins where set.
        song = lyric_to_dict(lyric)
        apply_song_look(slides, song)
        # …and a background pinned to ONE slide (right-click > "Set
        # background for this slide") wins over both, so that slide stays
        # unique. A pin whose background has since been deleted is skipped:
        # the slide keeps the song's look instead of going bare.
        for at, bg_id in (load_slide_backgrounds(lyric.slide_backgrounds) or {}).items():
            if 0 <= at < len(slides) and session.get(Background, bg_id) is not None:
                slides[at]["background_id"] = bg_id
        # …and a look saved for ONE slide (right-click > "Edit text, font &
        # position": text size, font, position) wins over the song's shared
        # look, so that slide keeps it after any reload or Go Live.
        for at, look in (load_slide_looks(lyric.slide_looks) or {}).items():
            if 0 <= at < len(slides):
                slides[at]["look"] = {**(slides[at].get("look") or {}), **look}
        # A saved arrangement is an ordered subset of the song's slides. It is
        # applied last so every per-slide look above already sits on the slide
        # it belongs to and travels with it into the new order.
        order = arrangement_order(song.get("editor_state"), payload.arrangement)
        if order:
            slides = [slides[at] for at in order if 0 <= at < len(slides)]
        fields.update(
            source_kind="lyric",
            source_id=lyric.id,
            source_arrangement=payload.arrangement,
            font_scale=lyric.text_size,
            title=lyric.title,
            reference="",
            version_code=None,
        )
    elif payload.kind == "sermon":
        # "sermon" is the storage kind for a PowerPoint / slide deck: the
        # Service Setlist's PowerPoint items load through this same path.
        if payload.sermon_id is None:
            raise ValidationError("Pick a presentation to load.")
        sermon = session.get(Sermon, payload.sermon_id)
        if sermon is None:
            raise NotFoundError("That presentation does not exist.")
        slides = deck_slides(load_sermon_slides(sermon.slides), title=sermon.title)
        fields.update(
            source_kind="sermon",
            source_id=sermon.id,
            font_scale=sermon.text_size,
            title=sermon.title,
            reference="",
            version_code=None,
        )
    elif payload.kind == "custom":
        # A slide typed into the Service Setlist. It lives in the setlist item
        # (localStorage), NOT in the sermons table: rebuild the same deck every
        # time the item is cued. The negative sermon_id identifies the item.
        customs = payload.slides
        if customs is None:
            customs = [payload.slide] if payload.slide is not None else []
        if not customs:
            raise ValidationError("That presentation has no slides.")
        slides = []
        for custom in customs:
            slide: dict = {
                "kind": "sermon",
                "reference": custom.reference.strip(),
                "lines": clean_lines(custom.text),
                "verses": [],
                "notes": "",
                "look": {
                    key: value
                    for key, value in {
                        "bs": custom.body_size,
                        "ps": custom.point_size,
                        "align": custom.align,
                        "pos": custom.pos,
                        "lh": custom.line_height,
                    }.items()
                    if value is not None
                },
            }
            if custom.verses:
                slide["verses"] = [
                    {
                        "verse": v.get("verse"),
                        "text": str(v.get("text") or ""),
                    }
                    for v in custom.verses
                    if isinstance(v, dict) and v.get("verse") is not None
                ]
            if custom.font:
                slide["look"]["font"] = custom.font
            if custom.color:
                slide["look"]["bc"] = custom.color
            if custom.head_color:
                slide["look"]["pc"] = custom.head_color
            if custom.line_bg_off:
                slide["look"]["lnoff"] = True
            # A slide built in the Deck Editor brings its whole design: the
            # output draws these objects instead of the plain words above.
            if custom.deck:
                deck = _sanitize_deck_payload(custom.deck)
                if deck:
                    slide["deck"] = deck
            apply_style(slide, custom.model_dump(exclude_none=True))
            if custom.background_file:
                file_path = _clean_path(custom.background_file)
                if file_path.is_file():
                    suffix = file_path.suffix.lower()
                    if suffix in IMAGE_FILE_EXTENSIONS | VIDEO_EXTENSIONS:
                        media = "video" if suffix in VIDEO_EXTENSIONS else "image"
                        token = uuid.uuid4().hex
                        slide["background"] = {
                            "id": f"file-{token[:8]}",
                            "name": file_path.stem,
                            "media_type": media,
                            "url": f"/api/present/file/{token}",
                            "loop": media == "video",
                            "speed": 1.0,
                        }
                        slide["file_token"] = token
                        slide["file_path"] = str(file_path)
                        slide.pop("background_id", None)
            slides.append(slide)
        first = customs[0]
        fields.update(
            source_kind="sermon",
            source_id=payload.sermon_id,
            font_scale=None,
            title=(first.title or first.reference or "New Presentation").strip(),
            reference="",
            version_code=None,
        )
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
        fields.update(
            source_kind="scripture",
            source_id=None,
            font_scale=None,
            title=found["reference"],
            reference=found["reference"],
            version_code=found["version"]["code"],
        )

    # re-apply edits saved on the setlist item to a freshly built deck
    if payload.overrides:
        for at, patch in payload.overrides.items():
            if not 0 <= at < len(slides) or not isinstance(patch, dict):
                continue
            slide = slides[at]
            if "text" in patch:
                slide["lines"] = clean_lines(str(patch["text"] or ""))
            if "reference" in patch:
                slide["reference"] = str(patch["reference"] or "")
            look = slide.get("look") if isinstance(slide.get("look"), dict) else {}
            for key, target in (
                ("size", "bs"), ("head_size", "ps"), ("font", "font"),
                ("align", "align"), ("pos", "pos"), ("color", "bc"),
                ("head_color", "pc"), ("line_height", "lh"),
                ("line_bg_off", "lnoff"),
            ):
                if key in patch:
                    if patch[key] in (None, "", 0, False):
                        look.pop(target, None)
                    else:
                        look[target] = patch[key]
            slide["look"] = look
            if patch.get("background_id") is not None:
                slide["background_id"] = int(patch["background_id"])

    fields["slides"] = _resolve_backgrounds(session, slides)
    return fields


@router.get("/deck")
def preview_deck(
    request: Request,
    kind: str = Query(..., pattern="^(lyric|scripture|sermon)$"),
    lyric_id: int | None = None,
    sermon_id: int | None = None,
    reference: str | None = Query(default=None, max_length=120),
    version: str | None = Query(default=None, max_length=16),
    verses_per_slide: int | None = Query(default=None, ge=1, le=8),
    session: Session = Depends(get_session),
) -> dict:
    """Build an item's slides WITHOUT touching the live state.

    The Service Setlist's centre column shows grouped slide rows for every
    item in the service at once; each row is fetched through here so the
    projector row and the preview stay exactly as they are.
    """
    payload = PresentLoad(
        kind=kind,
        lyric_id=lyric_id,
        sermon_id=sermon_id,
        reference=reference,
        version=version,
        verses_per_slide=verses_per_slide,
    )
    fields = _build_source(session, request, payload)
    slides = fields.pop("slides")
    fields["slides"] = slides
    fields["total"] = len(slides)
    return fields


@router.post("/load")
def load_deck(
    payload: PresentLoad,
    request: Request,
    session: Session = Depends(get_session),
) -> dict:
    """Build slides from a lyric or a scripture reference.

    ``stage=True`` (what the control screen always sends) parks the deck in
    preview; the default writes it straight to the projector row.
    """
    state = _state(session)
    fields = _build_source(session, request, payload)
    slides = fields.pop("slides")
    if payload.stage:
        _stage_deck(state, fields, slides)
        state.updated_at = utcnow()
        session.commit()
        return _state_dict(state)

    for key, value in fields.items():
        setattr(state, key, value)

    # a deck loaded straight to live replaces whatever waited in preview:
    # otherwise the control screen would keep showing the staged deck in the
    # centre column (target() prefers `staged`) while a song plays live.
    state.staged = None
    state.deck = json.dumps({"slides": slides})
    state.slide_index = 0
    state.blank = False
    _clear["on"] = False
    _media_restart()
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


class SlideBackgroundFile(BaseModel):
    """A picture or clip on this computer, used as ONE slide's background."""

    path: str = Field(min_length=1, max_length=1024)


@router.post("/slides/{index}/background-file")
def set_slide_background_file(
    index: int,
    payload: SlideBackgroundFile,
    session: Session = Depends(get_session),
) -> dict:
    """Give a slide a background straight from disk — nothing is imported."""
    state = _state(session)
    target = _DeckTarget(state, _read_staged(state))
    _require_slide_edit(target.kind)
    if not 0 <= index < len(target.slides):
        raise NotFoundError("That slide does not exist.")

    path = _clean_path(payload.path)
    if not path.is_file():
        raise NotFoundError("That file was not found. Check the path.")
    suffix = path.suffix.lower()
    if suffix not in IMAGE_FILE_EXTENSIONS | VIDEO_EXTENSIONS:
        raise ValidationError("Choose an image or a video file.")
    media = "video" if suffix in VIDEO_EXTENSIONS else "image"
    token = uuid.uuid4().hex
    slide = target.slides[index]
    slide["background"] = {
        "id": f"file-{token[:8]}",
        "name": path.stem,
        "media_type": media,
        "url": f"/api/present/file/{token}",
        "loop": media == "video",
        "speed": 1.0,
    }
    slide["file_token"] = token
    slide["file_path"] = str(path)
    slide.pop("background_id", None)  # a library id would override this on reload
    target.commit()
    session.commit()
    return _state_dict(state)


class GoLive(BaseModel):
    """Send the deck waiting in preview to the projector."""

    slide_index: int | None = Field(default=None, ge=0, le=10_000)
    # start the new deck with the words cleared (the song's lead blank slide)
    clear: bool = False


@router.post("/go-live")
def go_live(payload: GoLive, session: Session = Depends(get_session)) -> dict:
    """Commit what the operator has been previewing.

    Source, slides, background and position all come from the staged copy and
    the media restarts with the new presentation. Blank (the black-screen hold
    the operator toggled) is deliberately left exactly as it is.
    """
    state = _state(session)
    staged = _read_staged(state)
    if staged is None:
        raise ValidationError("Nothing is waiting in preview — load something first.")
    slides = (staged.get("deck") or {}).get("slides") or []
    if not slides:
        raise ValidationError("The presentation waiting in preview has no slides.")

    state.source_kind = staged.get("source_kind") or "none"
    state.source_id = staged.get("source_id")
    state.source_arrangement = staged.get("source_arrangement")
    state.font_scale = staged.get("font_scale")
    state.title = staged.get("title") or ""
    state.reference = staged.get("reference") or ""
    state.version_code = staged.get("version_code")
    live_deck: dict = {"slides": slides}
    if (staged.get("deck") or {}).get("transparent"):
        _set_deck_transparent(live_deck, True)
    state.deck = json.dumps(live_deck)
    state.slide_index = max(0, min(payload.slide_index or 0, len(slides) - 1))

    background = staged.get("background")
    background_id = background.get("id") if isinstance(background, dict) else None
    if isinstance(background_id, int) and session.get(Background, background_id) is None:
        background_id = None  # deleted since it was staged: fall back to black
    state.background_id = background_id

    state.staged = None  # preview and projector are the same deck again
    _clear["on"] = payload.clear
    _media_restart()
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


@router.delete("/staged")
def discard_staged(session: Session = Depends(get_session)) -> dict:
    """Throw the preview-staged deck away. The projector is untouched."""
    state = _state(session)
    state.staged = None
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


@router.post("/end")
def end_live(session: Session = Depends(get_session)) -> dict:
    """End the live session: unload the deck and park the projector on the
    logo screen.

    Unlike blanking (the Logo Screen button), this leaves nothing loaded, so
    the service is over rather than paused: the preview is dropped too and a
    video stops instead of playing on behind a blank slide.
    """
    state = _state(session)
    reset_state(session)
    _clear["on"] = False
    _media.update(playing=False, seek=0.0, position=0.0, pos_at=0.0)
    _media["seq"] += 1
    return _state_dict(state)


def refresh_live_deck(
    session: Session, request: Request, kind: str, source_id: int
) -> bool:
    """The song or sermon on screen was saved in its editor: rebuild the deck
    in place, so the change shows up without loading it again.

    Both copies are refreshed — the live one and a staged preview of the same
    source — and each keeps its own position (clamped to the new length), with
    blank / clear / video playback left exactly as they were.
    """
    state = _state(session)
    live = state.source_kind == kind and state.source_id == source_id
    staged = _read_staged(state)
    staged_hit = bool(staged) and staged.get("source_kind") == kind and staged.get("source_id") == source_id
    if not live and not staged_hit:
        return False  # neither on screen nor previewing: nothing to refresh

    # Rebuild the same arrangement the operator is showing (the live copy's
    # while it is live, the staged copy's while it waits in preview).
    arrangement = None
    if live:
        arrangement = state.source_arrangement
    elif staged is not None:
        arrangement = staged.get("source_arrangement")

    payload = PresentLoad(
        kind=kind,
        lyric_id=source_id if kind == "lyric" else None,
        sermon_id=source_id if kind == "sermon" else None,
        arrangement=arrangement,
    )
    fields = _build_source(session, request, payload)
    slides = fields.pop("slides")

    if live:
        for key, value in fields.items():
            setattr(state, key, value)
        # a rebuild must not silently drop a transparent song: keep the flag
        try:
            was_transparent = bool(json.loads(state.deck or "{}").get("transparent"))
        except (TypeError, ValueError):
            was_transparent = False
        new_deck: dict = {"slides": slides}
        if was_transparent:
            _set_deck_transparent(new_deck, True)
        state.deck = json.dumps(new_deck)
        state.slide_index = max(0, min(state.slide_index, len(slides) - 1))

    if staged_hit and staged is not None:
        was_transparent = bool((staged.get("deck") or {}).get("transparent"))
        staged.update(fields)
        new_staged_deck: dict = {"slides": slides}
        if was_transparent:
            _set_deck_transparent(new_staged_deck, True)
        staged["deck"] = new_staged_deck
        staged["slide_index"] = max(
            0, min(int(staged.get("slide_index") or 0), len(slides) - 1)
        )
        state.staged = json.dumps(staged)

    state.updated_at = utcnow()
    session.commit()
    return True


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
        # Moving between slides does NOT restart the media: a slide that is
        # its own video gets a fresh <video> element anyway (it starts at
        # 0:00 on its own), while a background video keeps playing straight
        # through the whole set — no jump back to the start on every click.
        if slides:
            state.slide_index = max(0, min(payload.slide_index, len(slides) - 1))
        else:
            state.slide_index = 0

    if "blank" in fields and payload.blank is not None:
        state.blank = payload.blank

    if "clear" in fields and payload.clear is not None:
        _clear["on"] = payload.clear

    if "background_id" in fields:
        staged = _read_staged(state)
        if staged is not None:
            # A deck is waiting in preview: the chooser picks ITS background,
            # so the projector keeps showing exactly what it has until Go Live.
            # Picking any background (a tile, None, or a saved colour through
            # the same path) turns the deck's transparent flag back off.
            if payload.background_id is None:
                staged["background"] = None
            else:
                background = session.get(Background, payload.background_id)
                if background is None:
                    raise NotFoundError("That background does not exist.")
                staged["background"] = background_to_dict(background)
            staged_deck = staged.get("deck")
            if isinstance(staged_deck, dict):
                _clear_deck_transparent(staged_deck)
            state.staged = json.dumps(staged)
        elif payload.background_id is None:
            state.background_id = None
            live_deck = json.loads(state.deck or "{}")
            if isinstance(live_deck, dict) and "transparent" in live_deck:
                _clear_deck_transparent(live_deck)
                state.deck = json.dumps(live_deck)
        else:
            if session.get(Background, payload.background_id) is None:
                raise NotFoundError("That background does not exist.")
            state.background_id = payload.background_id
            live_deck = json.loads(state.deck or "{}")
            if isinstance(live_deck, dict) and "transparent" in live_deck:
                _clear_deck_transparent(live_deck)
                state.deck = json.dumps(live_deck)

    if "transparent" in fields and payload.transparent is not None:
        # Songs only: the drawer checkerboard makes every slide of the song
        # transparent for this presentation. The saved song keeps its
        # background — this flag lives on the deck copy being shown.
        staged = _read_staged(state)
        if staged is not None:
            if staged.get("source_kind") != "lyric":
                raise ValidationError(
                    "Only a song's slides can be made transparent."
                )
            staged_deck = staged.get("deck")
            if not isinstance(staged_deck, dict):
                staged_deck = {}
            _set_deck_transparent(staged_deck, payload.transparent)
            staged["deck"] = staged_deck
            state.staged = json.dumps(staged)
        else:
            if state.source_kind != "lyric":
                raise ValidationError(
                    "Only a song's slides can be made transparent."
                )
            live_deck = json.loads(state.deck or "{}")
            if not isinstance(live_deck, dict):
                live_deck = {}
            _set_deck_transparent(live_deck, payload.transparent)
            state.deck = json.dumps(live_deck)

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


@router.post("/media/position")
def update_media_position(payload: MediaPosition) -> dict:
    """The projector's playhead heartbeat (used to keep the Live-output tile in sync).

    Deliberately does NOT touch ``seq``/``playing``/``seek``: it is a pure
    read-back of where the real output window is, so the small live monitor can
    match its frame. Only the real output posts here.
    """
    _media["position"] = payload.position
    _media["pos_at"] = time.time()
    return {"ok": True}


class VideoLoad(BaseModel):
    background_id: int = Field(ge=1)
    # True = queue behind the live deck (keep what is on screen); False = load it
    append: bool = False
    # False = load it for preview only; the operator sends Go Live by hand
    stage: bool = False


@router.post("/video")
def load_video(payload: VideoLoad, session: Session = Depends(get_session)) -> dict:
    """Put one imported video live, with sound. It is a one-slide deck whose
    slide carries the video as its own background (see the Video card).

    With ``append=True`` the video is only queued behind the current deck and
    the screen is left alone (nothing is restarted).
    """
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
    if payload.append and _queue_slide(state, session, slide):
        return _state_dict(state)  # queued only — live slide untouched
    if payload.stage:
        # preview first: the clip plays in the small window, and only the Go
        # Live press puts it (and its sound) on the projector
        _stage_deck(
            state,
            {
                "source_kind": "video",
                "source_id": background.id,
                "font_scale": None,
                "title": slide["reference"],
                "reference": "",
                "version_code": None,
            },
            [slide],
        )
        state.updated_at = utcnow()
        session.commit()
        return _state_dict(state)
    state.source_kind = "video"
    state.source_id = background.id
    state.font_scale = None
    state.title = slide["reference"]
    state.reference = ""
    state.version_code = None
    state.staged = None  # going live replaces whatever waited in preview
    state.deck = json.dumps({"slides": [slide]})
    state.slide_index = 0
    state.blank = False
    _clear["on"] = False
    _media_restart()
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


class PictureLoad(BaseModel):
    background_id: int = Field(ge=1)
    # False = load it for preview only; the operator sends Go Live by hand
    stage: bool = False


class PictureFileLoad(BaseModel):
    """An image on this computer, played in place — never imported."""

    path: str = Field(min_length=1, max_length=1024)
    stage: bool = False


IMAGE_FILE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".svg", ".avif"}


@router.post("/picture-file")
def load_picture_file(payload: PictureFileLoad, session: Session = Depends(get_session)) -> dict:
    """Show a still image straight from disk as a full-screen slide.

    The file is NOT copied into the Background library or the media folder;
    only the tokenized path in the deck can fetch it, exactly like a big
    announcement video. Go Live still has to be pressed to project it.
    """
    path = _clean_path(payload.path)
    if not path.is_file():
        raise NotFoundError("That file was not found. Check the path.")
    if path.suffix.lower() not in IMAGE_FILE_EXTENSIONS:
        raise ValidationError(
            "Choose an image file (" + ", ".join(sorted(IMAGE_FILE_EXTENSIONS)) + ")."
        )
    token = uuid.uuid4().hex
    name = path.stem
    slide = {
        "kind": "image",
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
            "media_type": "image",
            "url": f"/api/present/file/{token}",
            "loop": False,
            "speed": 1.0,
        },
    }
    fields = {
        "source_kind": "image",
        "source_id": None,
        "font_scale": None,
        "title": name,
        "reference": "",
        "version_code": None,
    }
    state = _state(session)
    if payload.stage:
        _stage_deck(state, fields, [slide])
        state.updated_at = utcnow()
        session.commit()
        return _state_dict(state)
    for key, value in fields.items():
        setattr(state, key, value)
    state.staged = None  # going live replaces whatever waited in preview
    state.deck = json.dumps({"slides": [slide]})
    state.slide_index = 0
    state.blank = False
    _clear["on"] = False
    _media_restart()
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


@router.post("/picture")
def load_picture(payload: PictureLoad, session: Session = Depends(get_session)) -> dict:
    """A still image as its own full-screen slide (announcement cards, title
    slides, moments of stillness). It is one slide whose picture IS the
    slide — shown whole, never cropped — and it stages into preview exactly
    like every other load, so only Go Live puts it on the projector.
    """
    background = session.get(Background, payload.background_id)
    if background is None:
        raise NotFoundError("That image does not exist.")
    info = background_to_dict(background)
    if info.get("media_type") != "image":
        raise ValidationError("Pick an image file.")
    slide = {
        "kind": "image",
        "reference": info.get("name") or "Image",
        "lines": [],
        "verses": [],
        "notes": "",
        "look": {},
        "background": info,
    }
    fields = {
        "source_kind": "image",
        "source_id": background.id,
        "font_scale": None,
        "title": slide["reference"],
        "reference": "",
        "version_code": None,
    }
    state = _state(session)
    if payload.stage:
        # preview first — nothing moves on the projector until Go Live
        _stage_deck(state, fields, [slide])
        state.updated_at = utcnow()
        session.commit()
        return _state_dict(state)
    for key, value in fields.items():
        setattr(state, key, value)
    state.staged = None  # going live replaces whatever waited in preview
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
    # True = queue behind the live deck (keep what is on screen); False = load it
    append: bool = False
    # False = load it for preview only; the operator sends Go Live by hand
    stage: bool = False


def _clean_path(raw: str) -> Path:
    # Explorer's "Copy as path" wraps the path in quotes.
    return Path(raw.strip().strip('"').strip("'")).expanduser()


@router.post("/video-file")
def load_video_file(payload: VideoFileLoad, session: Session = Depends(get_session)) -> dict:
    """Put a video file from this computer live (any size, played in place).

    With ``append=True`` the file is only queued behind the current deck.
    """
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
    if payload.append and _queue_slide(state, session, slide):
        return _state_dict(state)  # queued only — live slide untouched
    if payload.stage:
        # preview first — nothing moves on the projector until Go Live
        _stage_deck(
            state,
            {
                "source_kind": "video",
                "source_id": None,
                "font_scale": None,
                "title": name,
                "reference": "",
                "version_code": None,
            },
            [slide],
        )
        state.updated_at = utcnow()
        session.commit()
        return _state_dict(state)
    state.source_kind = "video"
    state.source_id = None
    state.font_scale = None
    state.title = name
    state.reference = ""
    state.version_code = None
    state.staged = None  # going live replaces whatever waited in preview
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
    """Serve a deck's video file, with Range support — the live deck or one
    waiting in preview, never an arbitrary path."""
    state = _state(session)
    decks = [json.loads(state.deck)]
    staged = _read_staged(state)
    if staged is not None and staged.get("deck"):
        decks.append(staged["deck"])
    path = None
    for deck in decks:
        for slide in deck.get("slides", []):
            if slide.get("file_token") == token and slide.get("file_path"):
                path = Path(slide["file_path"])
                break
        if path is not None:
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
    _require_editable(state.source_kind)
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


class SlideOrder(BaseModel):
    """The deck's slides in their new order (a permutation of the indexes)."""

    order: list[int] = Field(min_length=1, max_length=10_000)


@router.post("/slides/reorder")
def reorder_slides(
    payload: SlideOrder, session: Session = Depends(get_session)
) -> dict:
    """Rearrange the deck the control screen is showing (Reorder mode).

    Works on the preview copy while one waits, so the drag never reaches the
    projector until Go Live. The slide that was on screen follows its content
    to its new place instead of pointing at whatever landed on that index.
    Declared before the ``/slides/{index}`` routes for the same reason as
    ``/slides/move``.
    """
    state = _state(session)
    target = _DeckTarget(state, _read_staged(state))
    slides = target.slides
    order = payload.order
    if sorted(order) != list(range(len(slides))):
        raise ValidationError("The new order must list every slide exactly once.")
    if target.from_staged:
        current = int(target.staged.get("slide_index") or 0)
    else:
        current = int(state.slide_index or 0)
    target.slides = [slides[i] for i in order]
    target.commit()
    followed = order.index(current) if 0 <= current < len(order) else 0
    if target.from_staged:
        target.staged["slide_index"] = followed
        state.staged = json.dumps(target.staged)
    else:
        state.slide_index = followed
    state.updated_at = utcnow()
    session.commit()
    return _state_dict(state)


@router.delete("/slides/{index}")
def delete_slide(index: int, session: Session = Depends(get_session)) -> dict:
    """Remove one slide from the live deck (the saved song/sermon is untouched).

    Loading the source again brings the slide back.
    """
    state = _state(session)
    _require_editable(state.source_kind)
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
    # the heading's own size in px (0 = default) and its horizontal alignment
    head_size: int | None = Field(default=None, ge=0, le=500)
    align: Literal["left", "center", "right", "justify", ""] | None = None
    # per-slide colours ("" = back to the app default)
    color: str | None = Field(default=None, pattern=r"^(#[0-9a-fA-F]{3,8})?$")
    head_color: str | None = Field(default=None, pattern=r"^(#[0-9a-fA-F]{3,8})?$")
    # a background from the Background library (0 = clear) and line spacing
    # (0 = back to the default) — both also save with the song/sermon
    background_id: int | None = Field(default=None, ge=0, le=10_000_000)
    # True = give ONLY this slide the background (right-click > "Set
    # background for this slide"); without it a song's pick fans out to
    # every slide of the song, as it always has.
    unique_background: bool = False
    line_height: float | None = Field(default=None, ge=0.0, le=5.0)
    # True = hide the global line box on THIS slide only
    line_bg_off: bool | None = None
    # True = keep the edited words as THIS SLIDE's own wording on the song.
    # The pasted lyrics text is never rewritten, so nothing can be deleted
    # from the Library song by a slide edit.
    save_text: bool = False
    # Present-page edits can be deck-only: change what is on screen without
    # rewriting the song / sermon stored in the Library.
    deck_only: bool = False


@router.patch("/slides/{index}")
def edit_live_slide(
    index: int,
    payload: SlideEdit,
    request: Request,
    session: Session = Depends(get_session),
) -> dict:
    """Edit one slide of the deck the control screen is showing.

    Preview first: while a copy waits in preview, THAT is the deck being
    edited (Go Live then commits it as it stands); otherwise the live one.
    A song's manually edited slide wording is pinned to that slide as an
    override, and its look and background pin are saved with the song too, so
    a reload or next Sunday's service brings them back instead of rebuilding
    the old ones. The pasted lyrics text is never touched.
    """
    state = _state(session)
    target = _DeckTarget(state, _read_staged(state))
    _require_slide_edit(target.kind)
    slides = target.slides
    if not 0 <= index < len(slides):
        raise NotFoundError("That slide does not exist.")

    # The song this deck was built from — where a lyric deck's edits land.
    lyric: Lyric | None = None

    def song_row() -> Lyric:
        nonlocal lyric
        if lyric is None:
            lyric = session.get(Lyric, target.source_id) if target.source_id else None
            if lyric is None:
                raise NotFoundError("That song no longer exists.")
        return lyric

    # A song's words belong to the song, but a manually edited SLIDE is a
    # per-slide override, not a rewrite of the pasted lyrics text. Splicing
    # the edit back into `lyrics` used to delete the rest of the song whenever
    # the slide split did not line up with the source text.
    saved_text = None
    if payload.save_text and not payload.deck_only and payload.text is not None:
        if target.kind != "lyric":
            raise ValidationError("Only a song's words can be saved with it.")
        row = song_row()
        saved_text = dict(load_slide_texts(row.slide_texts).get(index) or {})
        saved_text["text"] = payload.text
        if payload.reference is not None:
            saved_text["reference"] = payload.reference

    # resolve the chosen background once (None = leave it, 0 = clear it)
    background_dict = None
    if payload.background_id:
        # an explicit background pick wins over the song-transparent flag:
        # the deck shows its backgrounds again (clearing one slide with 0
        # leaves the flag — and every other slide — as it was)
        _clear_deck_transparent(target.deck)
        background = session.get(Background, payload.background_id)
        if background is None:
            raise NotFoundError("That background no longer exists.")
        background_dict = background_to_dict(background)

    def apply_look(slide: dict) -> None:
        if payload.background_id is not None:
            if background_dict is None:
                slide.pop("background", None)
            else:
                slide["background"] = background_dict
        if payload.line_height is not None:
            edit_slide(slide, line_height=payload.line_height)

    try:
        edit_slide(
            slides[index],
            reference=payload.reference,
            text=payload.text,
            pos=payload.pos,
            font=payload.font,
            size=payload.size,
            head_size=payload.head_size,
            align=payload.align,
            color=payload.color,
            head_color=payload.head_color,
            line_bg_off=payload.line_bg_off,
        )
        apply_look(slides[index])
        # A song's look belongs to EVERY slide of it: the lyric deck is built
        # from the text, so a background / line-spacing pick fans out across
        # the whole deck (the control screen saves it with the song too).
        # `unique_background` opts out — one slide gets its own look instead.
        if target.kind == "lyric" and not payload.unique_background and (
            payload.background_id is not None or payload.line_height is not None
        ):
            for other in slides:
                if other is not slides[index]:
                    apply_look(other)
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc

    # …and save it with the song, so the NEXT build brings it back. Only the
    # look fields the dialog actually changed are sent — an untouched control
    # must not overwrite whatever is already stored for that slide.
    if target.kind == "lyric" and not payload.deck_only:
        look_patch: dict[str, object] = {}
        if payload.size is not None:
            look_patch["bs"] = payload.size or None
        if payload.font is not None:
            look_patch["font"] = payload.font.strip() or None
        if payload.pos is not None:
            look_patch["pos"] = payload.pos or None
        if payload.head_size is not None:
            look_patch["ps"] = payload.head_size or None
        if payload.align is not None:
            look_patch["align"] = payload.align or None
        if payload.color is not None:
            look_patch["bc"] = payload.color or None
        if payload.head_color is not None:
            look_patch["pc"] = payload.head_color or None
        if payload.line_bg_off is not None:
            look_patch["lnoff"] = payload.line_bg_off or None
        if look_patch:
            row = song_row()
            looks = dict(load_slide_looks(row.slide_looks) or {})
            entry = dict(looks.get(index) or {})
            for key, value in look_patch.items():
                if value in (None, ""):
                    entry.pop(key, None)  # back to the song's shared look
                else:
                    entry[key] = value
            if entry:
                looks[index] = entry
            else:
                looks.pop(index, None)
            row.slide_looks = dump_slide_looks(looks)
        # …the same for a background pinned to ONE slide: it used to be a second, separate
        # call the control screen had to remember to make.
        if payload.unique_background and payload.background_id is not None:
            row = song_row()
            pins = dict(load_slide_backgrounds(row.slide_backgrounds) or {})
            if payload.background_id:
                pins[index] = payload.background_id
            else:
                pins.pop(index, None)
            row.slide_backgrounds = dump_slide_backgrounds(pins)

    if saved_text is not None:
        row = song_row()
        texts = load_slide_texts(row.slide_texts)
        texts[index] = saved_text
        row.slide_texts = dump_slide_texts(texts)
    target.commit()
    session.commit()
    return _state_dict(state)


class SlidesReplace(BaseModel):
    """A whole slide list coming back from the Deck Editor."""

    slides: list[dict] = Field(min_length=1, max_length=200)


def _clean_deck_slide(raw: dict) -> dict:
    """One slide of the Deck Editor's result, reduced to what the output reads."""
    lines = raw.get("lines")
    if isinstance(lines, list):
        text = "\n".join(str(line) for line in lines)
    else:
        text = str(lines or "")
    slide: dict = {
        "kind": "sermon",
        "reference": str(raw.get("reference") or "")[:200],
        "lines": clean_lines(text),
        "verses": [],
        "notes": str(raw.get("notes") or "")[:20_000],
        "look": _sanitize_deck_look(raw.get("look")),
    }
    verses = raw.get("verses")
    if isinstance(verses, list):
        slide["verses"] = [
            {"verse": v.get("verse"), "text": str(v.get("text") or "")[:10_000]}
            for v in verses[:200]
            if isinstance(v, dict) and v.get("verse") is not None
        ]
    deck = _sanitize_deck_payload(raw.get("deck"))
    if deck:
        slide["deck"] = deck
    background = raw.get("background")
    if isinstance(background, dict) and background.get("url"):
        slide["background"] = {
            key: background.get(key)
            for key in ("id", "name", "media_type", "url", "loop", "speed")
            if background.get(key) is not None
        }
    return slide


@router.put("/slides")
def replace_live_slides(
    payload: SlidesReplace, session: Session = Depends(get_session)
) -> dict:
    """Replace the slides of the deck on screen (or waiting in preview).

    The Deck Editor hands back the whole list after an edit, so slides it
    added, removed or restyled land exactly as designed. The source fields
    (song, presentation, passage) are left alone.
    """
    state = _state(session)
    target = _DeckTarget(state, _read_staged(state))
    _require_slide_edit(target.kind)
    slides = [_clean_deck_slide(raw) for raw in payload.slides if isinstance(raw, dict)]
    if not slides:
        raise ValidationError("That edit left no slides behind.")
    target.slides = slides
    target.commit()
    state.slide_index = max(0, min(state.slide_index, len(slides) - 1))
    session.commit()
    return _state_dict(state)
