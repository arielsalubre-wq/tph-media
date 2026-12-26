"""Dict representations returned by every endpoint."""

from __future__ import annotations

import json
import re
from datetime import datetime

from app.models import (
    Background,
    BibleVersion,
    Font,
    Lyric,
    PresentState,
    Sermon,
)
from app.services import sermons as sermon_service
from app.services.builtin_backgrounds import builtin_slug
from app.services.media import is_background


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def version_to_dict(version: BibleVersion) -> dict:
    return {
        "id": version.id,
        "code": version.code,
        "name": version.name,
        "language": version.language,
        "source_format": version.source_format,
        "verse_count": version.verse_count,
        "book_count": version.book_count,
        "is_default": version.is_default,
        "imported_at": _iso(version.imported_at),
    }


def load_section_styles(raw: str | None) -> list | None:
    """Parse the lyric's stored per-section style list; unreadable = unset."""
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):  # pragma: no cover - defensive
        return None
    return data if isinstance(data, list) else None


def load_editor_state(raw: str | None) -> dict | None:
    """Parse the Song Editor's stored state; unreadable = unset.

    It is the editor's private notebook (tags, notes, per-slide styles,
    arrangements), so a damaged row simply reopens with the defaults instead
    of breaking the song.
    """
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):  # pragma: no cover - defensive
        return None
    return data if isinstance(data, dict) else None


def load_slide_backgrounds(raw: str | None) -> dict[int, int] | None:
    """Parse the lyric's per-slide background pins; unreadable = unset.

    A dangling entry (hand-edited JSON, an id that never existed) is simply
    dropped — the slide then follows the song's own background again.
    """
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):  # pragma: no cover - defensive
        return None
    if not isinstance(data, dict):
        return None
    clean: dict[int, int] = {}
    for key, value in data.items():
        try:
            index, bg_id = int(key), int(value)
        except (TypeError, ValueError):
            continue
        if 0 <= index <= 9999 and bg_id >= 1:
            clean[index] = bg_id
    return clean or None


# The per-slide look carries the keys the Edit dialog and the Song Editor
# own, in the same shorthand the deck's ``look`` dict uses (see
# services.deck_edit).
LOOK_KEYS = ("bs", "font", "pos")
LOOK_POSITIONS = ("top", "center", "bottom")
# CSS fragments a saved look may carry (a text-shadow, a gradient). Only the
# characters a filter value consists of are allowed through — no semicolons,
# braces, quotes or url() — so a stored value can only ever paint, never
# break out of its style attribute.
CSS_FRAGMENT = re.compile(r"[0-9a-zA-Z#.,() %_-]+")
ANIM_NAMES = {
    "none", "fade", "slide up", "slide down", "slide left", "slide right",
    "zoom in", "zoom out", "word fade", "word rise", "line reveal",
    "type on", "character cascade", "pulse", "shimmer", "blur in", "shake",
    "bounce", "roll", "skate", "clarify", "ascend", "shift", "merge",
    "blur grow", "grow", "shrink", "spin in", "flip in", "float up",
    "wipe", "dissolve", "word blur grow", "word zoom", "word slide",
    "word bounce", "word flip",
}


def load_slide_looks(raw: str | None) -> dict[int, dict] | None:
    """Parse the lyric's per-slide look overrides; unreadable = unset.

    Anything that could not have come out of the Edit dialog — a bad size, an
    unknown position, a stray key — is dropped, so a damaged row degrades to
    "that slide follows the song" instead of projecting nonsense.
    """
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):  # pragma: no cover - defensive
        return None
    if not isinstance(data, dict):
        return None
    clean: dict[int, dict] = {}
    for key, value in data.items():
        try:
            index = int(key)
        except (TypeError, ValueError):
            continue
        if not (0 <= index <= 9999) or not isinstance(value, dict):
            continue
        look: dict = {}
        size = value.get("bs")
        if isinstance(size, (int, float)) and not isinstance(size, bool) and 12 <= size <= 500:
            look["bs"] = int(size)
        font = value.get("font")
        if isinstance(font, str):
            font = font.strip()
            if font and len(font) <= 64 and not any(ch in "\"'\\;{}<>" for ch in font):
                look["font"] = font
        pos = value.get("pos")
        if pos in LOOK_POSITIONS:
            look["pos"] = pos
        head = value.get("ps")
        if isinstance(head, (int, float)) and not isinstance(head, bool) and 12 <= head <= 500:
            look["ps"] = int(head)
        if value.get("align") in ("left", "center", "right", "justify"):
            look["align"] = value["align"]
        for key in ("bc", "pc", "lbg", "olc", "bgc"):
            colour = value.get(key)
            if isinstance(colour, str) and re.fullmatch(r"#[0-9a-fA-F]{3,8}", colour):
                look[key] = colour
        lh = value.get("lh")
        if isinstance(lh, (int, float)) and not isinstance(lh, bool) and 0.6 <= lh <= 5:
            look["lh"] = lh
        if value.get("lnoff") is True:
            look["lnoff"] = True
        # --- Song Editor style extras -------------------------------------
        def _num(key, low, high, source=value, out=look):
            raw = source.get(key)
            ok = isinstance(raw, (int, float)) and not isinstance(raw, bool)
            if ok and low <= raw <= high:
                out[key] = raw

        _num("ls", -20, 60)
        for key in ("bold", "it", "ul"):
            if value.get(key) is True:
                look[key] = True
        if value.get("case") in ("upper", "lower", "title", "sentence"):
            look["case"] = value["case"]
        tsh = value.get("tsh")
        if isinstance(tsh, str):
            tsh = tsh.strip()
            if tsh and len(tsh) <= 240 and CSS_FRAGMENT.fullmatch(tsh):
                look["tsh"] = tsh
        _num("olw", 0, 8)
        _num("bx", 0, 100)
        _num("by", 0, 100)
        _num("bw", 1, 100)
        _num("bh", 1, 100)
        bgg = value.get("bgg")
        if isinstance(bgg, str):
            bgg = bgg.strip()
            clean_bgg = (
                bgg and len(bgg) <= 320 and CSS_FRAGMENT.fullmatch(bgg)
                and "url" not in bgg.lower()
            )
            if clean_bgg:
                look["bgg"] = bgg
        if value.get("bgfit") in ("inherit", "cover", "fit", "stretch"):
            look["bgfit"] = value["bgfit"]
        if value.get("bgeff") in ("off", "slow-zoom", "drift"):
            look["bgeff"] = value["bgeff"]
        adj = value.get("bgadj")
        if isinstance(adj, dict):
            clean_adj: dict = {}
            for key, low, high in (
                ("brightness", 0, 200),
                ("contrast", 0, 200),
                ("saturation", 0, 200),
                ("hue", -360, 360),
            ):
                raw = adj.get(key)
                ok = isinstance(raw, (int, float)) and not isinstance(raw, bool)
                if ok and low <= raw <= high:
                    clean_adj[key] = raw
            if clean_adj:
                look["bgadj"] = clean_adj
        anim = value.get("anim")
        if isinstance(anim, dict):
            clean_anim: dict = {}
            for key in ("i", "o"):
                name = anim.get(key)
                if isinstance(name, str) and name.strip().lower() in ANIM_NAMES:
                    clean_anim[key] = name.strip()
            if anim.get("sp") in ("slow", "medium", "fast", "custom"):
                clean_anim["sp"] = anim["sp"]
            custom = anim.get("cu")
            if (
                isinstance(custom, str) and len(custom) <= 12
                and re.fullmatch(r"[0-9.]*", custom)
            ):
                clean_anim["cu"] = custom
            if anim.get("uu") in ("s", "ms"):
                clean_anim["uu"] = anim["uu"]
            if anim.get("pl") in ("once", "loop", "hold", "alternate"):
                clean_anim["pl"] = anim["pl"]
            nxt = anim.get("an")
            ok_next = isinstance(nxt, (int, float)) and not isinstance(nxt, bool)
            if ok_next and 0 <= nxt <= 3600:
                clean_anim["an"] = nxt
            if clean_anim:
                look["anim"] = clean_anim
        # --- extra text boxes (Song Editor "Textbox" additions) ----------
        boxes = value.get("boxes")
        if isinstance(boxes, list) and boxes:
            clean_boxes: list = []
            for entry in boxes[:8]:
                if not isinstance(entry, dict):
                    continue
                item: dict = {}
                valid = True
                for key, low, high in (("bx", 0, 100), ("by", 0, 100), ("bw", 1, 100), ("bh", 1, 100)):
                    raw = entry.get(key)
                    if isinstance(raw, (int, float)) and not isinstance(raw, bool) and low <= raw <= high:
                        item[key] = raw
                    elif key in ("bw", "bh"):
                        valid = False
                        break
                    else:
                        item[key] = 0
                if not valid:
                    continue
                lines = entry.get("lines")
                if isinstance(lines, list):
                    item["lines"] = [line[:300] for line in lines[:20] if isinstance(line, str)]
                if entry.get("align") in ("left", "center", "right", "justify"):
                    item["align"] = entry["align"]
                box_style = entry.get("style")
                if isinstance(box_style, dict):
                    clean_style: dict = {}
                    ssize = box_style.get("size")
                    if isinstance(ssize, (int, float)) and not isinstance(ssize, bool) and 12 <= ssize <= 500:
                        clean_style["size"] = int(ssize)
                    sfont = box_style.get("font")
                    if isinstance(sfont, str):
                        sfont = sfont.strip()
                        if sfont and len(sfont) <= 64 and not any(ch in "\"'\\;{}<>" for ch in sfont):
                            clean_style["font"] = sfont
                    for key in ("color",):
                        colour = box_style.get(key)
                        if isinstance(colour, str) and re.fullmatch(r"#[0-9a-fA-F]{3,8}", colour):
                            clean_style[key] = colour
                    for key in ("bold", "italic", "underline"):
                        if box_style.get(key) is True:
                            clean_style[key] = True
                    for key, low, high in (("spacing", -20, 60), ("lineHeight", 0.6, 5)):
                        raw = box_style.get(key)
                        if isinstance(raw, (int, float)) and not isinstance(raw, bool) and low <= raw <= high:
                            clean_style[key] = raw
                    if box_style.get("case") in ("upper", "lower", "title", "sentence"):
                        clean_style["case"] = box_style["case"]
                    if box_style.get("align") in ("left", "center", "right", "justify"):
                        clean_style["align"] = box_style["align"]
                    if box_style.get("pos") in ("top", "center", "bottom"):
                        clean_style["pos"] = box_style["pos"]
                    if clean_style:
                        item["style"] = clean_style
                box_anim = entry.get("anim")
                if isinstance(box_anim, dict):
                    clean_anim2: dict = {}
                    for key in ("i", "o"):
                        nm = box_anim.get(key)
                        if isinstance(nm, str) and nm.strip().lower() in ANIM_NAMES:
                            clean_anim2[key] = nm.strip()
                    if box_anim.get("sp") in ("slow", "medium", "fast", "custom"):
                        clean_anim2["sp"] = box_anim["sp"]
                    custom = box_anim.get("cu")
                    if isinstance(custom, str) and len(custom) <= 12 and re.fullmatch(r"[0-9.]*", custom):
                        clean_anim2["cu"] = custom
                    if box_anim.get("uu") in ("s", "ms"):
                        clean_anim2["uu"] = box_anim["uu"]
                    if box_anim.get("pl") in ("once", "loop", "hold", "alternate"):
                        clean_anim2["pl"] = box_anim["pl"]
                    if clean_anim2:
                        item["anim"] = clean_anim2
                clean_boxes.append(item)
            if clean_boxes:
                look["boxes"] = clean_boxes
        if look:
            clean[index] = look
    return clean or None


def dump_slide_backgrounds(pins: dict | None) -> str | None:
    """Serialise per-slide background pins; empty stays NULL (not set)."""
    if not pins:
        return None
    return json.dumps({str(index): bg_id for index, bg_id in pins.items()})


def dump_slide_looks(looks: dict | None) -> str | None:
    """Serialise per-slide look overrides; empty stays NULL (not set).

    A slide whose look has come back to the defaults drops out entirely, so
    "reset" leaves no record behind to override the song next time.
    """
    if not looks:
        return None
    clean: dict[str, dict] = {}
    for index, look in looks.items():
        if not isinstance(look, dict):
            continue
        # bx/by of 0 is a real placement (flush with the stage edge), not an
        # unset default — dropping it let the song-wide box_x/box_y win live
        entry = {
            key: value
            for key, value in look.items()
            if value not in (None, "") and (value != 0 or key in ("bx", "by"))
        }
        if entry:
            clean[str(index)] = entry
    return json.dumps(clean, ensure_ascii=False) if clean else None


def load_slide_texts(raw: str | None) -> dict[int, dict]:
    """Per-song slide wording pinned from the Present screen.

    Kept apart from the pasted lyrics on purpose: reword one slide on the
    control screen and the Library song keeps every word it was given. Each
    entry may hold ``text`` and the ``reference`` shown next to the slide.
    """
    if not raw:
        return {}
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    if not isinstance(data, dict):
        return {}
    clean: dict[int, dict] = {}
    for key, value in data.items():
        try:
            index = int(key)
        except (TypeError, ValueError):
            continue
        if not (0 <= index <= 9999):
            continue
        entry: dict = {}
        if isinstance(value, str):  # old text-only form
            entry["text"] = value
        elif isinstance(value, dict):
            if isinstance(value.get("text"), str):
                entry["text"] = value["text"]
            if isinstance(value.get("reference"), str):
                entry["reference"] = value["reference"]
        if entry:
            clean[index] = entry
    return clean


def dump_slide_texts(entries: dict | None) -> str | None:
    """Serialise pinned slide wording; empty stays NULL (not set)."""
    if not entries:
        return None
    clean: dict[str, dict] = {}
    for index, entry in entries.items():
        if not isinstance(index, int) or not (0 <= index <= 9999):
            continue
        if isinstance(entry, str):
            entry = {"text": entry}
        if not isinstance(entry, dict):
            continue
        saved = {}
        if isinstance(entry.get("text"), str):
            saved["text"] = entry["text"]
        if isinstance(entry.get("reference"), str):
            saved["reference"] = entry["reference"]
        if saved:
            clean[str(index)] = saved
    return json.dumps(clean, ensure_ascii=False) if clean else None


def lyric_to_dict(lyric: Lyric) -> dict:
    return {
        "id": lyric.id,
        "title": lyric.title,
        "author": lyric.author,
        "lyrics": lyric.lyrics,
        "lines_per_slide": lyric.lines_per_slide,
        "slide_mode": lyric.slide_mode,
        "text_size": lyric.text_size,
        "section_styles": load_section_styles(lyric.section_styles),
        # one background pinned to one slide (right-click > Set background)
        "slide_backgrounds": load_slide_backgrounds(lyric.slide_backgrounds),
        # one look pinned to one slide (right-click > Edit)
        "slide_looks": load_slide_looks(lyric.slide_looks),
        # manual slide edits: pinned on the song, never in `lyrics` itself
        "slide_texts": load_slide_texts(lyric.slide_texts),
        # per-song slide settings from the lyric editor's Slides panel
        "background_id": lyric.background_id,
        "line_height": lyric.line_height,
        "transition_speed": lyric.transition_speed,
        "text_pos": lyric.text_pos,
        "text_align": lyric.text_align,
        "text_color": lyric.text_color,
        "line_background": lyric.line_background,
        "box_x": lyric.box_x,
        "box_y": lyric.box_y,
        # the Song Editor's own state (tags, notes, per-slide styles, …)
        "editor_state": load_editor_state(lyric.editor_state),
        "created_at": _iso(lyric.created_at),
        "updated_at": _iso(lyric.updated_at),
    }


def sermon_to_dict(sermon: Sermon) -> dict:
    slides = sermon_service.loads(sermon.slides)
    return {
        "id": sermon.id,
        "title": sermon.title,
        "speaker": sermon.speaker,
        "text_size": sermon.text_size,
        "slides": slides,
        "slide_count": len(slides),
        "created_at": _iso(sermon.created_at),
        "updated_at": _iso(sermon.updated_at),
    }


def background_to_dict(background: Background) -> dict:
    # A shipped entry has no file under media/: its artwork is generated by
    # the built-in pack router, so its URL points there instead.
    shipped = bool(background.builtin) and builtin_slug(background.filename)
    return {
        "id": background.id,
        "name": background.name,
        "filename": background.filename,
        "media_type": background.media_type,
        "loop": background.loop,
        "speed": background.speed,
        # NULL (a row written before the marker existed) reads as the library.
        "source": background.source or "library",
        "duration": background.duration,
        # Part of the pack that ships with the app (see builtin_backgrounds).
        "builtin": bool(background.builtin),
        # Is this row on offer as a background? The Backgrounds tab and every
        # background picker show exactly these — see MAX_BACKGROUND_SECONDS.
        "as_background": is_background(
            background.media_type, background.duration, background.source
        ),
        "url": (
            f"/api/backgrounds/builtin/{background.filename}"
            if shipped
            else f"/media/backgrounds/{background.filename}"
        ),
        "created_at": _iso(background.created_at),
    }


def state_to_dict(state: PresentState) -> dict:
    try:
        deck = json.loads(state.deck)
    except (TypeError, ValueError):  # pragma: no cover - defensive
        deck = {"slides": []}
    return {
        "source_kind": state.source_kind,
        "source_id": state.source_id,
        "title": state.title,
        "reference": state.reference,
        "version_code": state.version_code,
        "font_scale": state.font_scale,
        "deck": deck,
        "total": len(deck.get("slides", [])),
        "slide_index": state.slide_index,
        "blank": state.blank,
        "background": (
            background_to_dict(state.background)
            if state.background is not None
            else None
        ),
        # The deck waiting in preview (None = the preview follows the live
        # row). Same shape as the fields above plus its own ``total``, so a
        # window can read it exactly like the live state.
        "staged": _staged_to_dict(state.staged),
        "updated_at": _iso(state.updated_at),
    }


def _staged_to_dict(raw: str | None) -> dict | None:
    if not raw:
        return None
    try:
        staged = json.loads(raw)
    except (TypeError, ValueError):  # pragma: no cover - defensive
        return None
    if not isinstance(staged, dict):  # pragma: no cover - defensive
        return None
    slides = (staged.get("deck") or {}).get("slides") or []
    staged["total"] = len(slides)
    staged.setdefault("slide_index", 0)
    staged.setdefault("background", None)
    return staged


def font_to_dict(font: Font) -> dict:
    return {
        "id": font.id,
        "family": font.family,
        "filename": font.filename,
        "size": font.size,
        "url": f"/media/fonts/{font.filename}",
        "uploaded_at": _iso(font.uploaded_at),
    }
