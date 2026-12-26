"""Settings tab: display, Bible, presentation and font preferences."""

from __future__ import annotations

import re
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.database import get_session
from app.errors import ValidationError
from app.models import BibleVersion
from app.schemas import AppSettingsIn
from app.services import settings as settings_service
from app.services.media import media_type as detect_media_type
from app.services.media import safe_filename
from app.services.uploads import stream_upload

router = APIRouter(prefix="/api/settings", tags=["settings"])

# Font family names are pasted into CSS, so keep them boring.
FONT_NAME_RE = re.compile(r"^[A-Za-z0-9_ \-'.]{1,64}$")


@router.get("")
def get_settings(request: Request, session: Session = Depends(get_session)) -> dict:
    base = request.app.state.settings
    env = getattr(base, "base", base)  # LiveSettings exposes the raw defaults
    return {"settings": settings_service.effective(session, env)}


@router.patch("")
def update_settings(
    payload: AppSettingsIn,
    request: Request,
    session: Session = Depends(get_session),
) -> dict:
    base = request.app.state.settings
    env = getattr(base, "base", base)
    fields = payload.model_fields_set

    # --- Bible -------------------------------------------------------------
    if "default_bible_version" in fields:
        code = (payload.default_bible_version or "").strip()
        if code:
            version = session.scalar(
                select(BibleVersion).where(
                    func.lower(BibleVersion.code) == code.lower()
                )
            )
            if version is None:
                raise ValidationError(
                    f"'{code}' is not imported — import it on the Bible tab first."
                )
            for other in session.scalars(select(BibleVersion)):
                other.is_default = other.id == version.id
        else:  # clear the flag; lookups then fall back to the newest import
            for other in session.scalars(select(BibleVersion)):
                other.is_default = False

    # --- everything else is a stored override ------------------------------
    for key, value in payload.model_dump().items():
        if key == "default_bible_version" or key not in fields:
            continue
        if (
            key in ("font_body", "font_label", "scripture_font")
            and value
            and not FONT_NAME_RE.match(value)
        ):
            raise ValidationError(
                "Font names may only use letters, numbers, spaces, dots and dashes."
            )
        if value is not None:
            settings_service.store_override(session, key, value)

    session.commit()
    return {"settings": settings_service.effective(session, env)}


@router.post("/logo", status_code=201)
async def upload_logo(
    request: Request,
    filename: str = Query(..., max_length=255),
) -> dict:
    """Set the logo screen: raw bytes in the body, one file at a time.

    The new picture streams in as ``.part`` first and only replaces the
    current logo once every byte has arrived — a failed or oversized upload
    leaves the logo that was already on screen exactly as it was. All of it
    runs off the event loop so a big picture never stops the projector
    (see ``app.services.uploads``).
    """
    base = request.app.state.settings
    detect_media_type(filename, "logo screen")  # validates the extension

    root = Path(base.media_dir) / "logo"
    root.mkdir(parents=True, exist_ok=True)
    part = root / f".{uuid.uuid4().hex}.part"
    await stream_upload(
        request,
        part,
        limit=base.max_media_mb * 1024 * 1024,
        too_large=f"That file is larger than the {base.max_media_mb} MB limit.",
        empty="The file is empty.",
    )
    try:
        await run_in_threadpool(_replace_logo, root, part, safe_filename(filename, "logo"))
    except BaseException:
        part.unlink(missing_ok=True)
        raise
    logo = await run_in_threadpool(settings_service.logo_info, base.media_dir)
    return {"logo": logo}


def _replace_logo(root: Path, part: Path, stored: str) -> None:
    """Drop the old logo(s), then move the freshly uploaded one into place."""
    for old in root.iterdir():
        if old.is_file() and old != part:
            old.unlink()
    part.rename(root / stored)


@router.delete("/logo")
def clear_logo(request: Request) -> dict:
    """Remove the logo screen; blanking goes back to plain black."""
    root = Path(request.app.state.settings.media_dir) / "logo"
    if root.is_dir():
        for path in root.iterdir():
            if path.is_file():
                path.unlink()
    return {"logo": None}
