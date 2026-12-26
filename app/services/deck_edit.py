"""Edit the *live* deck: reword / re-position a slide, or move it.

Pure functions on the deck's slide dicts (no database, no web framework), so
the rules are easy to test. They only change what is on screen right now -
the saved song, sermon or passage is untouched, and loading it again brings
the original back.
"""

from __future__ import annotations

import re

POSITIONS = ("top", "center", "bottom")
ALIGNMENTS = ("left", "center", "right", "justify")
MIN_SIZE, MAX_SIZE = 12, 500          # px at 1080p, same range as the sermon editor
MIN_LINE_HEIGHT, MAX_LINE_HEIGHT = 0.6, 5.0   # same range as the sermon editor
FONT_FORBIDDEN = set("\"'\\;{}<>")   # a family lands in CSS - keep it boring


def clean_lines(text: str) -> list[str]:
    """Text box -> projected lines (no leading/trailing blank lines)."""
    lines = [line.rstrip() for line in (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    return lines


def edit_slide(
    slide: dict,
    *,
    reference: str | None = None,
    text: str | None = None,
    pos: str | None = None,
    font: str | None = None,
    size: int | None = None,
    head_size: int | None = None,
    align: str | None = None,
    color: str | None = None,
    head_color: str | None = None,
    line_height: float | None = None,
    line_bg_off: bool | None = None,
) -> None:
    """Apply an edit in place. ``None`` leaves a field alone.

    * ``reference``   - the heading / label.
    * ``text``        - the words, one line per line (not for Bible slides).
    * ``pos``         - ``top`` / ``center`` / ``bottom``; ``""`` goes back to
                        the default from Settings.
    * ``font``        - a font family for this slide; ``""`` = the default font.
    * ``size``        - text size in px (12-500); ``0`` = the default size.
    * ``head_size``   - heading size in px (12-500); ``0`` = the default.
    * ``align``       - left / center / right / justify; ``""`` = the default.
    * ``line_height`` - space between the lines (0.6-5); ``0`` = the default.

    Raises ``ValueError`` for an edit that cannot be applied.
    """
    if text is not None and slide.get("verses"):
        raise ValueError("Bible verses can't be reworded here - edit the heading or position only.")
    if pos is not None and pos != "" and pos not in POSITIONS:
        raise ValueError("Position must be top, center or bottom.")

    if font is not None:
        font = font.strip()
        if len(font) > 64 or any(ch in FONT_FORBIDDEN for ch in font):
            raise ValueError("That font name is not allowed.")
    if size is not None and size != 0 and not MIN_SIZE <= size <= MAX_SIZE:
        raise ValueError(f"Text size must be between {MIN_SIZE} and {MAX_SIZE}.")
    if head_size is not None and head_size != 0 and not MIN_SIZE <= head_size <= MAX_SIZE:
        raise ValueError(f"Heading size must be between {MIN_SIZE} and {MAX_SIZE}.")
    if align is not None and align != "" and align not in ALIGNMENTS:
        raise ValueError("Alignment must be left, center, right or justify.")
    for value in (color, head_color):
        if value and not re.fullmatch(r"#[0-9a-fA-F]{3,8}", value):
            raise ValueError("Colours must be #rgb or #rrggbb.")
    if line_height is not None and line_height != 0 and not MIN_LINE_HEIGHT <= line_height <= MAX_LINE_HEIGHT:
        raise ValueError(
            f"Line spacing must be between {MIN_LINE_HEIGHT} and {MAX_LINE_HEIGHT}."
        )

    if reference is not None:
        slide["reference"] = reference.strip()
    if text is not None:
        slide["lines"] = clean_lines(text)
    if (
        pos is not None
        or font is not None
        or size is not None
        or head_size is not None
        or align is not None
        or color is not None
        or head_color is not None
        or line_height is not None
        or line_bg_off is not None
    ):
        look = slide.get("look") if isinstance(slide.get("look"), dict) else {}
        if pos is not None:
            if pos:
                look["pos"] = pos
            else:
                look.pop("pos", None)
        if font is not None:
            if font:
                look["font"] = font
            else:
                look.pop("font", None)
        if size is not None:
            if size:
                look["bs"] = size      # "bs" = the words' size, as the sermon editor stores it
            else:
                look.pop("bs", None)
        if head_size is not None:
            if head_size:
                look["ps"] = head_size  # "ps" = the pointer/heading's size
            else:
                look.pop("ps", None)
        if align is not None:
            if align:
                look["align"] = align
            else:
                look.pop("align", None)
        if line_bg_off is not None:
            if line_bg_off:
                look["lnoff"] = True
            else:
                look.pop("lnoff", None)
        if color is not None:
            if color:
                look["bc"] = color
            else:
                look.pop("bc", None)
        if head_color is not None:
            if head_color:
                look["pc"] = head_color
            else:
                look.pop("pc", None)
        if line_height is not None:
            if line_height:
                look["lh"] = line_height
            else:
                look.pop("lh", None)
        slide["look"] = look


def apply_text_overrides(slides: list[dict], overrides: dict[int, dict] | None) -> None:
    """Put manually edited slide wording back onto a freshly built deck.

    Song edits are pinned by slide index, not spliced into the source lyrics,
    so rebuilding the song can never drop or duplicate the pasted words.
    """
    if not overrides:
        return
    for index, entry in overrides.items():
        if not (0 <= index < len(slides)) or not isinstance(entry, dict):
            continue
        slide = slides[index]
        if isinstance(entry.get("text"), str):
            slide["lines"] = clean_lines(entry["text"])
        if isinstance(entry.get("reference"), str):
            slide["reference"] = entry["reference"]


def move_slide(slides: list, current: int, src: int, dst: int) -> int:
    """Move ``slides[src]`` so it ends up at index ``dst`` (in place).

    Returns where the slide that was on screen (``current``) is afterwards,
    so the projector keeps showing the same slide.
    """
    count = len(slides)
    if not (0 <= src < count and 0 <= dst < count):
        raise IndexError("slide index out of range")
    if src == dst:
        return current
    slides.insert(dst, slides.pop(src))
    if current == src:
        return dst
    if src < current <= dst:
        return current - 1
    if dst <= current < src:
        return current + 1
    return current
