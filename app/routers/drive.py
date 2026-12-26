"""Google Drive sync endpoints: inspect config and pull content on demand."""

from __future__ import annotations

import threading
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.database import get_session
from app.errors import ConflictError, ValidationError
from app.services import drive_export, drive_sync
from app.services import settings as settings_service

router = APIRouter(prefix="/api/drive", tags=["drive"])

# Two windows could press Sync at once: one import at a time, no duplicates.
_sync_lock = threading.Lock()


def _config(request: Request, session: Session) -> tuple[Any, str, str]:
    live = request.app.state.settings
    base = getattr(live, "base", live)
    values = settings_service.effective(session, base)
    folder = str(values.get("drive_folder_id") or base.drive_folder_id or "").strip()
    credentials = str(
        values.get("drive_credentials") or base.drive_credentials or ""
    ).strip()
    return base, folder, credentials


# Kept as module-level names so tests can swap in fake clients.
def build_client(credentials_path: str) -> drive_sync.DriveClient:
    return drive_sync.build_client(credentials_path)


def build_upload_client(credentials_path: str) -> drive_export.ExportClient:
    return drive_export.build_upload_client(credentials_path)


@router.get("/status")
def drive_status(request: Request, session: Session = Depends(get_session)) -> dict:
    base, folder, credentials = _config(request, session)
    state = drive_sync.load_state(drive_sync.state_path(base))
    return {
        "configured": bool(folder and credentials),
        "folder_id": folder,
        "credentials": credentials,
        "last_sync": state.get("last_sync"),
    }


@router.post("/sync")
async def sync_drive(request: Request) -> dict:
    """Download changed Drive files into the local library.

    Runs entirely in a worker thread: the projector keeps polling localhost
    while a large background is downloading. A per-file failure is reported
    in the result instead of failing the whole sync.
    """
    if not _sync_lock.acquire(blocking=False):
        raise ConflictError("A Google Drive sync is already running.")
    try:
        with request.app.state.db.session() as session:
            base, folder, credentials = _config(request, session)
        if not folder:
            raise ValidationError(
                "Enter the shared folder ID or link in Settings ▸ Google Drive Sync."
            )
        if not credentials:
            raise ValidationError(
                "Enter the path to your Google credentials JSON in Settings."
            )
        folder_id = drive_sync.normalize_folder_id(folder)
        client = await run_in_threadpool(build_client, credentials)
        return await run_in_threadpool(
            drive_sync.sync_folder,
            request.app.state.db,
            base,
            client,
            folder_id,
            drive_sync.state_path(base),
        )
    finally:
        _sync_lock.release()


@router.post("/export")
async def export_drive(
    request: Request,
    update_existing: bool = Query(default=True),
) -> dict:
    """Upload the whole local library into the shared Drive folder.

    Lyrics become text files, Bible versions become importable XML, and the
    stored background/font/music files are copied as-is. Same-named files are
    updated, so running this twice does not duplicate anything.
    """
    if not _sync_lock.acquire(blocking=False):
        raise ConflictError("A Google Drive sync is already running.")
    try:
        with request.app.state.db.session() as session:
            base, folder, credentials = _config(request, session)
        if not folder:
            raise ValidationError(
                "Enter the shared folder ID or link in Settings ▸ Google Drive Sync."
            )
        if not credentials:
            raise ValidationError(
                "Enter the path to your Google credentials JSON in Settings."
            )
        folder_id = drive_sync.normalize_folder_id(folder)
        client = await run_in_threadpool(build_upload_client, credentials)
        return await run_in_threadpool(
            drive_export.export_library,
            request.app.state.db,
            base,
            client,
            folder_id,
            update_existing=update_existing,
        )
    finally:
        _sync_lock.release()
