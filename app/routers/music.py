"""Local MP3 playback: stream a music file from this computer in place.

There is no music library any more — the floating MP3 player picks files
from disk (the native picker in the desktop shell, or the browser's file
input) and plays them straight from their paths through the endpoint
below. Nothing is copied into the app's media folder and nothing is
stored in the database; the playlist itself lives in the Presentation
page's localStorage (see static/js/music.js).
"""

from __future__ import annotations

import mimetypes
from pathlib import Path

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse

from app.errors import NotFoundError
from app.services.media import AUDIO_TYPES, audio_type

router = APIRouter(prefix="/api/music", tags=["music"])

_MEDIA_TYPES = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".flac": "audio/flac",
}


@router.get("/file")
def stream_music_file(path: str = Query(..., max_length=1024)) -> FileResponse:
    """Play one local audio file (by its full path) in place.

    Only known audio extensions are served, and the file must exist.
    Range requests are handled by FileResponse, so seeking works.
    """
    # Explorer's "Copy as path" wraps the path in quotes.
    clean = Path(path.strip().strip('"').strip("'")).expanduser()
    if clean.suffix.lower() not in AUDIO_TYPES:
        # raises the same ValidationError the old importer used
        audio_type(clean.name)
    if not clean.is_file():
        raise NotFoundError("That music file was not found. Check the path.")
    media_type = _MEDIA_TYPES.get(clean.suffix.lower()) or mimetypes.guess_type(clean.name)[0]
    return FileResponse(clean, media_type=media_type or "application/octet-stream")
