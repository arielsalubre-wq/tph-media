"""Sermon presentations: build a talk slide by slide, then project it."""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.database import get_session
from app.errors import NotFoundError, PayloadTooLargeError, ValidationError
from app.models import Background, Sermon
from app.schemas import SermonIn
from app.serializers import sermon_to_dict
from app.routers.backgrounds import media_root
from app.routers.present import refresh_live_deck
from app.services.media import safe_filename
from app.services.sermons import deck_slides, dumps, loads

router = APIRouter(prefix="/api/sermons", tags=["sermons"])


def _stored_slides(payload: SermonIn) -> list[dict]:
    """Serialise slides for storage.

    Per-slide style fields that are unset are dropped, so the stored JSON
    keeps exactly the shape it always had — ``heading``/``body``/``notes``
    plus any real overrides.
    """
    return [slide.model_dump(exclude_none=True) for slide in payload.slides]


@router.get("")
def list_sermons(session: Session = Depends(get_session)) -> dict:
    sermons = session.scalars(select(Sermon).order_by(Sermon.updated_at.desc()))
    return {"sermons": [sermon_to_dict(sermon) for sermon in sermons]}


@router.post("", status_code=201)
def create_sermon(payload: SermonIn, session: Session = Depends(get_session)) -> dict:
    title = payload.title.strip()
    if not title:
        raise ValidationError("A sermon needs a title.")
    sermon = Sermon(
        title=title,
        speaker=(payload.speaker or "").strip() or None,
        text_size=payload.text_size,
        slides=dumps(_stored_slides(payload)),
    )
    session.add(sermon)
    session.commit()
    return sermon_to_dict(sermon)


@router.post("/import-pptx", status_code=201)
async def import_pptx(
    request: Request,
    filename: str = Query(..., max_length=255),
    mode: str = Query(default="design", pattern="^(design|text)$"),
    session: Session = Depends(get_session),
) -> dict:
    """Turn an uploaded PowerPoint (raw bytes in the body) into a new sermon.

    ``mode=design`` (default): every slide is drawn exactly as PowerPoint
    shows it (design, fonts, text) and stored as a background picture; the
    sermon slide just points at it. Needs LibreOffice on this computer.

    ``mode=text``: editable text only, no design.

    Same upload style as the Bible and font importers: the browser posts the
    file's bytes with ``?filename=...`` (no multipart dependency).
    """
    # Imported here, on first use only: python-pptx + lxml cost ~200 ms of
    # startup and are needed solely by this endpoint.
    from app.services.pptx_import import (
        PptxImportError,
        RenderUnavailable,
        parse_pptx,
        parse_pptx_images,
    )

    body = await request.body()
    if not body:
        raise ValidationError("The file is empty.")
    settings = request.app.state.settings
    limit_mb = getattr(settings, "max_import_mb", 50)
    if len(body) > limit_mb * 1024 * 1024:
        raise PayloadTooLargeError(
            f"That file is larger than the {limit_mb} MB import limit."
        )

    if mode == "text":
        try:
            result = await run_in_threadpool(parse_pptx, body, filename=filename)
        except PptxImportError as exc:
            raise ValidationError(str(exc)) from exc
        if not result.slides:
            raise ValidationError("No text was found in that presentation.")
        sermon = Sermon(title=result.title[:200], speaker=None, slides=dumps(result.slides))
        session.add(sermon)
        session.commit()
        return {
            "sermon": sermon_to_dict(sermon),
            "slides": len(result.slides),
            "skipped_empty": result.skipped_empty,
            "mode": "text",
        }

    # --- design mode: one picture per slide -------------------------------
    try:
        title, pictures = await run_in_threadpool(
            parse_pptx_images, body, filename=filename
        )
    except RenderUnavailable as exc:
        raise ValidationError(str(exc)) from exc
    except PptxImportError as exc:
        raise ValidationError(str(exc)) from exc
    except Exception as exc:  # LibreOffice crashed / timed out
        raise ValidationError(
            "The PowerPoint could not be converted. Try again, or import it "
            "as text only."
        ) from exc
    if not pictures:
        raise ValidationError("That presentation has no slides to import.")

    folder = media_root(request) / "backgrounds"
    # Every slide picture is written and every row is inserted off the event
    # loop: a design-mode import can be dozens of files, and the projector's
    # state poll (and the video it streams) shares that loop.
    return await run_in_threadpool(
        _store_pptx_slides,
        request.app.state.db,
        folder,
        pictures,
        title,
        getattr(settings, "image_speed", 8.0),
    )


def _store_pptx_slides(
    database,  # noqa: ANN001 - Database instance, kept out of the signature
    folder: Path,
    pictures: list,  # noqa: ANN001 - pptx_import.SlidePicture, private type
    title: str,
    image_speed: float,
) -> dict:
    """Write one JPEG per slide, then insert the backgrounds and the sermon.

    Runs in a worker thread. Any failure removes the pictures that were
    already written, so a half-imported deck never leaves orphans on disk
    (the session is closed uncommitted, which rolls the rows back).
    """
    written: list[Path] = []
    try:
        with database.session() as session:
            stored_slides: list[dict] = []
            for picture in pictures:
                stored = safe_filename(f"{title}_slide{picture.number}.jpg")
                path = folder / stored
                path.write_bytes(picture.jpeg)
                written.append(path)
                label = f" - {picture.title}" if picture.title else ""
                background = Background(
                    name=f"{title} - {picture.number}{label}"[:200],
                    filename=stored,
                    media_type="image",
                    loop=False,  # static picture: no slow zoom over a finished slide
                    speed=image_speed,
                    # PowerPoint renders exist only to back their own slide; they
                    # never join the Background library or any picker.
                    source="pptx",
                )
                session.add(background)
                session.flush()  # gives it an id
                # The picture already contains the text, so heading/body stay
                # empty (the output would otherwise draw them on top again).
                # The slide's title rides in the notes so the control screen
                # still tells the slides apart.
                tag = f"Slide {picture.number}" + (f": {picture.title}" if picture.title else "")
                notes = f"{tag}\n{picture.notes}".strip() if picture.notes else tag
                stored_slides.append(
                    {
                        "heading": "",
                        "body": "",
                        "notes": notes,
                        "background_id": background.id,
                    }
                )
            sermon = Sermon(title=title[:200], speaker=None, slides=dumps(stored_slides))
            session.add(sermon)
            session.commit()
            return {
                "sermon": sermon_to_dict(sermon),
                "slides": len(stored_slides),
                "skipped_empty": 0,
                "mode": "design",
            }
    except BaseException:
        for path in written:
            path.unlink(missing_ok=True)
        raise


@router.get("/{sermon_id}")
def get_sermon(sermon_id: int, session: Session = Depends(get_session)) -> dict:
    sermon = session.get(Sermon, sermon_id)
    if sermon is None:
        raise NotFoundError("That sermon does not exist.")
    return sermon_to_dict(sermon)


@router.patch("/{sermon_id}")
def update_sermon(
    sermon_id: int,
    payload: SermonIn,
    request: Request,
    session: Session = Depends(get_session),
) -> dict:
    sermon = session.get(Sermon, sermon_id)
    if sermon is None:
        raise NotFoundError("That sermon does not exist.")
    sermon.title = payload.title.strip() or sermon.title
    sermon.speaker = (payload.speaker or "").strip() or None
    sermon.text_size = payload.text_size
    sermon.slides = dumps(_stored_slides(payload))
    session.commit()
    # if this sermon is what's on screen, rebuild the live deck straight away
    # so an edit shows up on the present screen without Go Live again
    refresh_live_deck(session, request, "sermon", sermon.id)
    return sermon_to_dict(sermon)


@router.delete("/{sermon_id}")
def delete_sermon(sermon_id: int, session: Session = Depends(get_session)) -> dict:
    sermon = session.get(Sermon, sermon_id)
    if sermon is None:
        raise NotFoundError("That sermon does not exist.")
    session.delete(sermon)
    session.commit()
    return {"deleted": sermon_id}


@router.get("/{sermon_id}/preview")
def preview_sermon(sermon_id: int, session: Session = Depends(get_session)) -> dict:
    """How this sermon will project (the same builder the output uses)."""
    sermon = session.get(Sermon, sermon_id)
    if sermon is None:
        raise NotFoundError("That sermon does not exist.")
    slides = deck_slides(loads(sermon.slides), title=sermon.title)
    return {"title": sermon.title, "slides": slides, "total": len(slides)}
