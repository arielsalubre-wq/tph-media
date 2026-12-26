"""Imported fonts: upload a file, list them, feed @font-face to the output.

Uploads arrive as raw bytes with ``?filename=...`` (same pattern as the
Bible and background importers — no multipart dependency).
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.database import Database, get_session
from app.errors import (
    ConflictError,
    NotFoundError,
    ValidationError,
)
from app.models import Font
from app.serializers import font_to_dict
from app.services.uploads import stream_upload

router = APIRouter(prefix="/api/fonts", tags=["fonts"])

FONT_TYPES = {".ttf", ".otf", ".woff", ".woff2"}
FONT_FORMATS = {
    ".ttf": "truetype",
    ".otf": "opentype",
    ".woff": "woff",
    ".woff2": "woff2",
}
SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
FAMILY_RE = re.compile(r"^[A-Za-z0-9_ \-'.]{1,64}$")
MAX_FONT_MB = 24


def fonts_root(request: Request) -> Path:
    root = Path(request.app.state.settings.media_dir) / "fonts"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _family_from(filename: str) -> str:
    stem = Path(filename).stem
    family = SAFE_NAME_RE.sub(" ", stem).strip() or "Imported Font"
    return family[:64]


@router.get("")
def list_fonts(session: Session = Depends(get_session)) -> dict:
    fonts = session.scalars(select(Font).order_by(Font.family))
    return {"fonts": [font_to_dict(font) for font in fonts]}


@router.get("/system")
def list_system_fonts() -> dict:
    """Family names of the fonts installed on this computer.

    The editors list these directly, so any font the operator has installed
    in Windows can be picked without importing it into the app first.
    """
    from app.services.system_fonts import list_system_fonts as installed_fonts

    return {"fonts": installed_fonts()}


@router.get("/styles")
def font_styles(request: Request, session: Session = Depends(get_session)) -> Response:
    """One @font-face per imported font — linked by both pages."""
    blocks = []
    for font in session.scalars(select(Font).order_by(Font.family)):
        suffix = Path(font.filename).suffix.lower()
        blocks.append(
            "@font-face {\n"
            f'  font-family: "{font.family}";\n'
            f'  src: url("/media/fonts/{font.filename}") '
            f'format("{FONT_FORMATS.get(suffix, "truetype")}");\n'
            "  font-display: swap;\n"
            "}"
        )
    return Response(content="\n".join(blocks), media_type="text/css")


@router.post("", status_code=201)
async def import_font(
    request: Request,
    filename: str = Query(..., max_length=255),
    family: str | None = Query(default=None, max_length=64),
) -> dict:
    """Validate, store the file and insert its row — none of it on the loop.

    The event loop also serves the projector's state polls and its video, so
    a font upload must never be the reason those stall (see the module doc
    of ``app.services.uploads``).
    """
    suffix = Path(filename).suffix.lower()
    if suffix not in FONT_TYPES:
        allowed = ", ".join(sorted(FONT_TYPES))
        raise ValidationError(
            f"'{suffix or filename}' is not a font file — use one of: {allowed}."
        )

    name = (family or "").strip() or _family_from(filename)
    if not FAMILY_RE.match(name):
        raise ValidationError(
            "Font names may only use letters, numbers, spaces, dots and dashes."
        )

    database: Database = request.app.state.db
    if await run_in_threadpool(_find_family, database, name):
        raise ConflictError(f"'{name}' is already imported.")

    stem = SAFE_NAME_RE.sub("_", Path(filename).stem).strip("._") or "font"
    stored = f"{uuid.uuid4().hex[:8]}_{stem}{suffix}"
    target = fonts_root(request) / stored
    written = await stream_upload(
        request,
        target,
        limit=MAX_FONT_MB * 1024 * 1024,
        too_large=f"Fonts must be smaller than {MAX_FONT_MB} MB.",
        empty="The file is empty.",
    )
    try:
        return await run_in_threadpool(_store_font, database, name, stored, written)
    except BaseException:
        target.unlink(missing_ok=True)  # the row never landed: drop the file
        raise


def _find_family(database: Database, name: str) -> bool:
    with database.session() as session:
        return session.scalar(select(Font).where(Font.family == name)) is not None


def _store_font(database: Database, name: str, stored: str, size: int) -> dict:
    with database.session() as session:
        font = Font(family=name, filename=stored, size=size)
        session.add(font)
        session.commit()
        return font_to_dict(font)


@router.delete("/{font_id}")
def delete_font(
    font_id: int, request: Request, session: Session = Depends(get_session)
) -> dict:
    font = session.get(Font, font_id)
    if font is None:
        raise NotFoundError("That font is not imported.")
    session.delete(font)
    session.commit()

    path = fonts_root(request) / font.filename
    if path.is_file():
        path.unlink()
    return {"deleted": font_id}
