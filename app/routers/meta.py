"""Health and app metadata."""

from __future__ import annotations

import os
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request

router = APIRouter(prefix="/api", tags=["meta"])

PH_TIME = ZoneInfo("Asia/Manila")

# Shown in Settings ▸ Application; one name for the whole product.
DEVELOPER = "TPH Church"


@router.get("/time")
def philippine_time() -> dict:
    """Current Philippine date/time in 12-hour form (UTC+8, no DST)."""
    now = datetime.now(PH_TIME)
    hour12 = now.hour % 12 or 12
    return {
        "date": f"{now.strftime('%A, %B')} {now.day}, {now.year}",
        "time": (
            f"{hour12}:{now.minute:02d}:{now.second:02d} "
            f"{'AM' if now.hour < 12 else 'PM'}"
        ),
        "hour": now.hour,
        "minute": now.minute,
        "second": now.second,
        "timezone": "Asia/Manila",
        "iso": now.isoformat(),
    }


@router.get("/health")
def health(request: Request) -> dict:
    settings = request.app.state.settings
    return {
        "status": "ok",
        "app": settings.app_name,
        "version": settings.version,
        "database": settings.database_url.split("://", 1)[0],
    }


def _folder_size(root: Path) -> int:
    """Bytes used by every file under ``root`` (a missing folder is 0)."""
    total = 0
    for dirpath, _dirnames, filenames in os.walk(root):
        for name in filenames:
            try:
                total += os.path.getsize(os.path.join(dirpath, name))
            except OSError:  # pragma: no cover - file vanished mid-walk
                continue
    return total


def _storage_used(request: Request) -> int:
    """Media library + SQLite database (WAL and shared-memory files too)."""
    settings = request.app.state.settings
    total = _folder_size(Path(settings.media_dir))
    database = getattr(request.app.state, "db", None)
    if database is not None:
        path = database.engine.url.database
        if path and path != ":memory:":
            for candidate in (Path(path), Path(f"{path}-wal"), Path(f"{path}-shm")):
                try:
                    total += candidate.stat().st_size
                except OSError:
                    continue
    return total


def _build_tag() -> str:
    """The exe's build date, or ``Development`` when running from source.

    ``assets/bump_version.py`` advances the version on every exe build, so
    the date beside it is only a friendly hint of how old the install is.
    """
    if not getattr(sys, "frozen", False):
        return "Development"
    try:
        stamp = os.path.getmtime(sys.executable)
    except OSError:  # pragma: no cover - executable should always exist
        return "Unknown"
    return datetime.fromtimestamp(stamp, PH_TIME).strftime("%Y.%m.%d")


@router.get("/about")
def about(request: Request) -> dict:
    """Version, build, disk usage and developer for Settings ▸ Application."""
    settings = request.app.state.settings
    return {
        "app": settings.app_name,
        "version": settings.version,
        "build": _build_tag(),
        "storage_used": _storage_used(request),
        "developer": DEVELOPER,
    }
