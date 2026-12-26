"""Lyrics library: create, edit, preview and delete lyrics."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_session
from app.errors import NotFoundError, ValidationError
from app.models import Background, Lyric
from app.schemas import LyricIn
from app.serializers import (
    dump_slide_backgrounds,
    dump_slide_looks,
    load_slide_backgrounds,
    load_slide_looks,
    load_slide_texts,
    lyric_to_dict,
)
from app.routers.present import refresh_live_deck
from app.services.deck_edit import apply_text_overrides
from app.services.lyrics import lyric_slides
from app.services.styles import apply_song_look

router = APIRouter(prefix="/api/lyrics", tags=["lyrics"])


def _styles_json(payload_styles: list | None) -> str | None:
    """Serialise the per-section styles; ``None`` stays NULL (not set)."""
    if payload_styles is None:
        return None
    entries = [style.model_dump() if style else None for style in payload_styles]
    return json.dumps(entries, ensure_ascii=False)


def _slide_looks_json(payload_map: dict | None) -> str | None:
    """Serialise the per-slide look overrides; empty stays NULL (not set)."""
    if not payload_map:
        return None
    return dump_slide_looks(
        {
            index: (
                look.model_dump(exclude_none=True)
                if hasattr(look, "model_dump")
                else dict(look or {})
            )
            for index, look in payload_map.items()
        }
    )


def _editor_state_json(state: dict | None) -> str | None:
    """Serialise the Song Editor's state; empty stays NULL (not set)."""
    if not state:
        return None
    return json.dumps(state, ensure_ascii=False)


@router.get("")
def list_lyrics(session: Session = Depends(get_session)) -> dict:
    lyrics = session.scalars(
        # case-insensitive A–Z, then the raw title as a tie-break
        select(Lyric).order_by(func.lower(Lyric.title), Lyric.title)
    )
    return {"lyrics": [lyric_to_dict(lyric) for lyric in lyrics]}


@router.post("", status_code=201)
def create_lyric(payload: LyricIn, session: Session = Depends(get_session)) -> dict:
    title = payload.title.strip()
    if not title:
        raise ValidationError("A lyric needs a title.")
    lyric = Lyric(
        title=title,
        author=(payload.author or "").strip() or None,
        lyrics=payload.lyrics,
        lines_per_slide=payload.lines_per_slide,
        slide_mode=payload.slide_mode,
        text_size=payload.text_size,
        section_styles=_styles_json(payload.section_styles),
        slide_backgrounds=dump_slide_backgrounds(payload.slide_backgrounds),
        slide_looks=_slide_looks_json(payload.slide_looks),
        background_id=payload.background_id,
        line_height=payload.line_height,
        transition_speed=payload.transition_speed,
        text_pos=payload.text_pos,
        text_align=payload.text_align,
        text_color=payload.text_color,
        line_background=payload.line_background or None,
        box_x=payload.box_x,
        box_y=payload.box_y,
        editor_state=_editor_state_json(payload.editor_state),
    )
    session.add(lyric)
    session.commit()
    return lyric_to_dict(lyric)


@router.get("/{lyric_id}")
def get_lyric(lyric_id: int, session: Session = Depends(get_session)) -> dict:
    lyric = session.get(Lyric, lyric_id)
    if lyric is None:
        raise NotFoundError("That lyric does not exist.")
    return lyric_to_dict(lyric)


@router.patch("/{lyric_id}")
def update_lyric(
    lyric_id: int,
    payload: LyricIn,
    request: Request,
    session: Session = Depends(get_session),
) -> dict:
    lyric = session.get(Lyric, lyric_id)
    if lyric is None:
        raise NotFoundError("That lyric does not exist.")
    lyric.title = payload.title.strip() or lyric.title
    lyric.author = (payload.author or "").strip() or None
    lyric.lyrics = payload.lyrics
    lyric.lines_per_slide = payload.lines_per_slide
    lyric.slide_mode = payload.slide_mode
    lyric.text_size = payload.text_size
    lyric.section_styles = _styles_json(payload.section_styles)
    # Per-slide pins and looks belong to the control screen, not to the lyric
    # editor: a save that never mentions them must leave every slide's own
    # background and text size alone rather than quietly clearing them.
    sent = payload.model_fields_set
    if "slide_backgrounds" in sent:
        lyric.slide_backgrounds = dump_slide_backgrounds(payload.slide_backgrounds)
    if "slide_looks" in sent:
        lyric.slide_looks = _slide_looks_json(payload.slide_looks)
    # The lyric editor only submits the fields it actually shows. The rest of
    # the song's look is set from the Present screen and the Backgrounds grid,
    # so a save that never mentions one must leave it alone rather than clear
    # it.
    for name, value in (
        ("background_id", payload.background_id),
        ("line_height", payload.line_height),
        ("transition_speed", payload.transition_speed),
        ("text_pos", payload.text_pos),
        ("text_align", payload.text_align),
        ("text_color", payload.text_color),
        ("box_x", payload.box_x),
        ("box_y", payload.box_y),
    ):
        if name in sent:
            setattr(lyric, name, value)
    if "line_background" in sent:
        lyric.line_background = payload.line_background or None
    if "editor_state" in sent:
        lyric.editor_state = _editor_state_json(payload.editor_state)
    session.commit()
    # if this song is what's on screen, rebuild the live deck straight away
    # so an edit shows up on the present screen without Go Live again
    refresh_live_deck(session, request, "lyric", lyric.id)
    return lyric_to_dict(lyric)


@router.delete("/{lyric_id}")
def delete_lyric(lyric_id: int, session: Session = Depends(get_session)) -> dict:
    lyric = session.get(Lyric, lyric_id)
    if lyric is None:
        raise NotFoundError("That lyric does not exist.")
    session.delete(lyric)
    session.commit()
    return {"deleted": lyric_id}


@router.get("/{lyric_id}/slides")
def preview_slides(
    lyric_id: int,
    request: Request,
    lines_per_slide: int | None = Query(default=None, ge=1, le=3),
    session: Session = Depends(get_session),
) -> dict:
    """How this lyric will break into slides (same builder the output uses)."""
    lyric = session.get(Lyric, lyric_id)
    if lyric is None:
        raise NotFoundError("That lyric does not exist.")
    settings = request.app.state.settings
    # precedence: query parameter > per-song override > app setting
    per = lines_per_slide or lyric.lines_per_slide or settings.lines_per_slide
    slides = lyric_slides(
        lyric.lyrics,
        lines_per_slide=per,
        title=lyric.title,
        by_stanza=lyric.slide_mode == "stanza",
    )
    # show the same manually edited slides the projector will build
    apply_text_overrides(slides, load_slide_texts(lyric.slide_texts))
    # the song's own slide settings preview exactly as they will project
    apply_song_look(slides, lyric_to_dict(lyric))
    # …including a background pinned to a single slide, which beats the song's own
    for at, bg_id in (load_slide_backgrounds(lyric.slide_backgrounds) or {}).items():
        if 0 <= at < len(slides) and session.get(Background, bg_id) is not None:
            slides[at]["background_id"] = bg_id
    # …and a look saved for ONE slide (right-click > "Edit text, font &
    # position") wins over the song's shared look on that slide alone
    for at, look in (load_slide_looks(lyric.slide_looks) or {}).items():
        if 0 <= at < len(slides):
            slides[at]["look"] = {**(slides[at].get("look") or {}), **look}
    return {"title": lyric.title, "slides": slides, "total": len(slides)}
