"""Stored sermon slides -> the deck the output already renders.

A sermon is an ordered list of slides kept as one JSON blob:

    {"heading": "1. Grace Runs Faster", "body": "line one\nline two",
     "notes": "speaker-only reminders"}

Converting to the deck shape the presenter understands is deliberately
trivial: ``heading`` becomes the on-screen label (``reference``), ``body``
becomes the projected lines, and ``notes`` ride along in the deck so the
control screen can show them — the output renderer never reads ``notes``.
"""

from __future__ import annotations

import json

from app.services.styles import apply_style


def loads(raw: str | None) -> list[dict]:
    """Parse the stored JSON slides; anything unreadable is "no slides"."""
    try:
        data = json.loads(raw or "[]")
    except (TypeError, ValueError):  # pragma: no cover - defensive
        return []
    return data if isinstance(data, list) else []


def dumps(slides: list[dict]) -> str:
    return json.dumps(slides, ensure_ascii=False)


def deck_slides(slides: list[dict], *, title: str) -> list[dict]:
    """Project stored slides into ``{kind, reference, lines, verses, notes}``.

    Per-slide look overrides (text size, font, background) ride along when
    the stored slide carries them.
    """
    deck: list[dict] = []
    for slide in slides:
        body = str(slide.get("body") or "")
        lines = [line.rstrip() for line in body.splitlines()]
        while lines and not lines[0].strip():
            lines.pop(0)
        while lines and not lines[-1].strip():
            lines.pop()
        deck_slide = {
            "kind": "sermon",
            "reference": str(slide.get("heading") or "").strip(),
            "lines": lines,
            "verses": [],
            "notes": str(slide.get("notes") or "").strip(),
        }
        apply_style(deck_slide, slide)
        # Pointer/phrase look from the sermon editor, handed to the projector
        # as ``look`` (an empty dict when the slide has none).
        look = {
            "ps": slide.get("point_size"),
            "pc": slide.get("point_color"),
            "bs": slide.get("body_size"),
            "bc": slide.get("body_color"),
            "pos": slide.get("text_pos"),
            "align": slide.get("text_align"),
            # line spacing and the free-placed text box (dragged in the editor)
            "lh": slide.get("line_height"),
            "bx": slide.get("box_x"),
            "by": slide.get("box_y"),
        }
        # `is not None` (not truthy): a text box dragged to the left/top edge
        # stores 0 and must survive into the deck.
        deck_slide["look"] = {key: val for key, val in look.items() if val is not None}
        deck.append(deck_slide)
    if not deck:
        deck.append(
            {
                "kind": "sermon",
                "reference": title,
                "lines": [],
                "verses": [],
                "notes": "",
                "look": {},
            }
        )
    return deck
