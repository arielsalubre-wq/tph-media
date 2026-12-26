"""File rules every media uploader shares: backgrounds, the logo screen…

Kept in one place so “what counts as an image/video” and “what does a safe
stored filename look like” cannot drift between routers.
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path

from app.errors import ValidationError

IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"}
VIDEO_TYPES = {".mp4", ".webm", ".ogv", ".ogg", ".mov", ".m4v"}
# Audio the Music player can import and the WebView2 <audio> element plays.
AUDIO_TYPES = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus", ".flac"}
SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")

# A video only counts as a BACKGROUND while it is short enough to loop behind
# the words. Anything longer is a clip: it stays in the Videos library (and in
# Present ▸ Video) but is never offered as a background. Imported by the
# browser, which reads the file's own metadata — see readVideoDuration().
MAX_BACKGROUND_SECONDS = 120.0


def is_background(media: str, duration: float | None, source: str | None) -> bool:
    """Is this stored row on offer as a background?

    Images always are. Videos are, when they belong to the library (a queued
    clip from Present ▸ Video never does) and are short enough. ``duration``
    is NULL for every clip imported before it was measured — those stay
    listed rather than making backgrounds the operator already uses vanish.
    """
    if (source or "library") != "library":
        return False
    if media == "image":
        return True
    return duration is None or duration <= MAX_BACKGROUND_SECONDS


def media_type(filename: str, what: str = "background") -> str:
    """``"image"`` or ``"video"`` for a supported file, else a domain error."""
    suffix = Path(filename).suffix.lower()
    if suffix in IMAGE_TYPES:
        return "image"
    if suffix in VIDEO_TYPES:
        return "video"
    allowed = ", ".join(sorted(IMAGE_TYPES | VIDEO_TYPES))
    raise ValidationError(
        f"'{suffix or filename}' is not a supported {what} — use one of: {allowed}."
    )


def audio_type(filename: str) -> str:
    """``"audio"`` for a supported music file, else a domain error."""
    suffix = Path(filename).suffix.lower()
    if suffix in AUDIO_TYPES:
        return "audio"
    allowed = ", ".join(sorted(AUDIO_TYPES))
    raise ValidationError(
        f"'{suffix or filename}' is not a supported music file — use one of: {allowed}."
    )


def safe_filename(original: str, fallback: str = "background") -> str:
    """A unique on-disk name that never carries user path characters."""
    stem = SAFE_NAME_RE.sub("_", Path(original).stem).strip("._") or fallback
    return f"{uuid.uuid4().hex[:8]}_{stem}{Path(original).suffix.lower()}"


def upload_key(filename: str) -> str:
    """What makes an upload *that same file*, for duplicate checks.

    Two imports of “Fast 1.png” must compare equal even though each one is
    stored under a fresh random prefix and with its spaces turned into
    underscores (see ``safe_filename``) — so the key re-applies exactly that
    normalization to the ORIGINAL name: “Fast 1.png” → ``fast_1.png``.
    """
    path = Path(filename)
    stem = SAFE_NAME_RE.sub("_", path.stem).strip("._")
    return f"{stem.casefold()}{path.suffix.lower()}"


def stored_key(stored: str) -> str:
    """``upload_key`` for a file already on disk: drop the random hash prefix.

    Stored names look like ``ec5c9780_Fast_1.png`` — the first segment is the
    random prefix, never part of the original name.
    """
    path = Path(stored)
    stem = path.stem.split("_", 1)[-1]
    stem = SAFE_NAME_RE.sub("_", stem).strip("._")
    return f"{stem.casefold()}{path.suffix.lower()}"
