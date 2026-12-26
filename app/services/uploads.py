"""Streaming uploads: take an import off the wire without stopping the app.

The whole desktop app — projector, control screen and preview — is served by
ONE event loop (see ``desktop.start_server``). Anything that blocks that loop
freezes every window at once: the projected video is streamed from this same
server, so writing a 500 MB upload to disk on the loop stops it mid-frame and
the state polls queue up behind the write.

Importers therefore hand their body to :func:`stream_upload`, which reads it
chunk by chunk and writes through anyio's worker threads. The loop keeps
serving the live deck while the bytes land on disk, and memory stays bounded
because the whole file is never held at once.
"""

from __future__ import annotations

from pathlib import Path

import anyio
from fastapi import Request

from app.errors import PayloadTooLargeError, ValidationError


async def stream_upload(
    request: Request,
    path: Path,
    *,
    limit: int,
    too_large: str,
    empty: str,
) -> int:
    """Write the request body to ``path`` and return the bytes written.

    Every failure — too large, empty, a connection dropped half way — removes
    the partial file first, so a refused import never leaves debris behind.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    written = 0
    try:
        async with await anyio.open_file(path, "wb") as handle:
            async for chunk in request.stream():
                if not chunk:
                    continue
                written += len(chunk)
                if written > limit:
                    raise PayloadTooLargeError(too_large)
                await handle.write(chunk)
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    if written == 0:
        path.unlink(missing_ok=True)
        raise ValidationError(empty)
    return written
