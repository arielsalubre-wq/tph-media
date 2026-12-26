"""Presentation library: Service Setlists saved from the Present page.

The Present page's Service Setlist lives in the browser; Save posts it
here so it survives a browser cleanup, and the Library's Presentations
tab lists what has been saved (open / delete).
"""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_session
from app.errors import NotFoundError
from app.models import Setlist
from app.schemas import SetlistIn

router = APIRouter(prefix="/api/setlists", tags=["setlists"])


def _items_of(payload: str) -> list:
    """The stored items list; anything unreadable reads as "no items"."""
    try:
        data = json.loads(payload or "{}")
    except json.JSONDecodeError:
        return []
    items = data.get("items") if isinstance(data, dict) else None
    return items if isinstance(items, list) else []


def _to_dict(setlist: Setlist) -> dict:
    items = _items_of(setlist.payload)
    updated = setlist.updated_at
    return {
        "id": setlist.id,
        "name": setlist.name,
        "date": setlist.date or "",
        "items": items,
        "item_count": len(items),
        "updated_at": updated.isoformat(sep=" ", timespec="seconds") if updated else "",
    }


def _store(payload: SetlistIn) -> tuple[str, str | None, str]:
    """Name / date lifted out for listing, the whole service as JSON text."""
    name = (payload.name or "").strip()[:200] or "Untitled service"
    date = (payload.date or "").strip()[:10] or None
    body = json.dumps(
        {"date": date or "", "name": name, "items": payload.items or []},
        ensure_ascii=False,
    )
    return name, date, body


@router.get("")
def list_setlists(session: Session = Depends(get_session)) -> dict:
    rows = session.scalars(
        select(Setlist).order_by(Setlist.updated_at.desc(), Setlist.id.desc())
    )
    return {"setlists": [_to_dict(row) for row in rows]}


@router.post("", status_code=201)
def create_setlist(
    payload: SetlistIn, session: Session = Depends(get_session)
) -> dict:
    name, date, body = _store(payload)
    setlist = Setlist(name=name, date=date, payload=body)
    session.add(setlist)
    session.commit()
    return _to_dict(setlist)


@router.get("/{setlist_id}")
def get_setlist(setlist_id: int, session: Session = Depends(get_session)) -> dict:
    setlist = session.get(Setlist, setlist_id)
    if setlist is None:
        raise NotFoundError("That setlist does not exist.")
    return _to_dict(setlist)


@router.patch("/{setlist_id}")
def update_setlist(
    setlist_id: int,
    payload: SetlistIn,
    session: Session = Depends(get_session),
) -> dict:
    setlist = session.get(Setlist, setlist_id)
    if setlist is None:
        raise NotFoundError("That setlist does not exist.")
    name, date, body = _store(payload)
    setlist.name = name
    setlist.date = date
    setlist.payload = body
    session.commit()
    return _to_dict(setlist)


@router.delete("/{setlist_id}")
def delete_setlist(setlist_id: int, session: Session = Depends(get_session)) -> dict:
    setlist = session.get(Setlist, setlist_id)
    if setlist is None:
        raise NotFoundError("That setlist does not exist.")
    session.delete(setlist)
    session.commit()
    return {"deleted": setlist_id}
