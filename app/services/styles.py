"""Per-slide look overrides carried into the deck.

Both content types can pin a text size, a font and a background to a single
slide: the editors keep those three keys next to the slide's content, and
the deck builders copy them onto the projected slide with
:func:`apply_style`. The output applies them only while that slide is on
screen — anything unset falls back to the song/sermon value, then the app
settings.
"""

from __future__ import annotations

import json
import re

STYLE_KEYS = ("text_size", "font", "background_id")
_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{3,8}$")


def apply_style(slide: dict, style: object) -> None:
    """Copy the per-slide overrides from ``style`` into the deck ``slide``.

    ``style`` may be ``None`` or anything unparsable (old data, hand-edited
    JSON) — then nothing happens. Unset keys are simply absent from the
    slide, which the output reads as "use the default".
    """
    if not isinstance(style, dict):
        return
    for key in STYLE_KEYS:
        value = style.get(key)
        if value is not None:
            slide[key] = value


# A song's own slide settings (the lyric editor's Slides panel) are one value
# for the whole song — the slides are generated from the text, so there is no
# way to tell them apart ahead of time. They ride in the same ``look`` dict
# the sermon editor uses, so the output reads them through one code path.
SONG_LOOK_KEYS = {
    "text_pos": "pos",
    "text_align": "align",
    "line_height": "lh",
    "transition_speed": "trs",
    "text_color": "bc",
    "box_x": "bx",
    "box_y": "by",
    # the per-song box behind every line rides in the same look, so every
    # builder (the deck and the slide preview) gets it from one place
    "line_background": "lbg",
}


def apply_song_look(slides: list[dict], song: object) -> None:
    """Stamp every slide with the song's own look and background.

    ``song`` may be ``None`` or anything unparsable — then nothing happens.
    A section-level ``background_id`` already on a slide wins, because that
    is the more specific override.
    """
    if song is None:
        return
    get = song.get if isinstance(song, dict) else lambda key, default=None: getattr(song, key, default)

    background_id = get("background_id")
    if background_id:
        for slide in slides:
            slide.setdefault("background_id", background_id)

    # The Song Editor's per-slide look lives in editor_state. Saves that
    # predate the lbg/lnoff/align look keys (and the sample library) put
    # the line box, the alignment, the line spacing and the placed text box
    # only there: the editor drew them while the projector fell back to
    # song/Presentation defaults. Fill whichever of those keys the slide's
    # look is missing, per slide, when the editor slides line up 1:1 with
    # the deck slides; anything already on the slide still wins over this
    # older copy.
    editor_state = get("editor_state")
    if isinstance(editor_state, str):
        try:
            editor_state = json.loads(editor_state)
        except (TypeError, ValueError):
            editor_state = None
    if isinstance(editor_state, dict):
        editor_slides = editor_state.get("slides")
        if isinstance(editor_slides, list) and len(editor_slides) == len(slides):
            for slide, saved in zip(slides, editor_slides):
                if not isinstance(saved, dict):
                    continue
                style = saved.get("style") if isinstance(saved.get("style"), dict) else {}
                merged = dict(slide.get("look") or {})
                changed = False
                box = style.get("box") if isinstance(style.get("box"), dict) else None
                if box and "on" in box and "lbg" not in merged and "lnoff" not in merged:
                    if box.get("on"):
                        color = box.get("color")
                        merged["lbg"] = color if isinstance(color, str) and _HEX_COLOR_RE.match(color) else "#000000"
                    else:
                        merged["lnoff"] = True
                    changed = True
                if merged.get("align") is None and style.get("align") in ("left", "center", "right", "justify"):
                    merged["align"] = style["align"]
                    changed = True
                if merged.get("pos") is None and style.get("pos") in ("top", "center", "bottom"):
                    merged["pos"] = style["pos"]
                    changed = True
                # the editor's line spacing, too: slides saved before lh rode
                # in the look preview at the editor default (1.4) but
                # projected at the Presentation preference — carry the
                # previewed spacing onto the deck so both draw the same
                lh = style.get("lineHeight")
                if (
                    merged.get("lh") is None
                    and isinstance(lh, (int, float))
                    and not isinstance(lh, bool)
                    and 0.6 <= lh <= 5
                ):
                    merged["lh"] = lh
                    changed = True
                # and a per-slide size the older save left only in
                # editor_state: the projector reads bs, so without this the
                # slide projects at the song's text_size while the editor
                # canvas showed its own saved size
                size = style.get("size")
                song_size = get("text_size")
                size_differs = song_size is None or not (
                    isinstance(song_size, (int, float))
                    and not isinstance(song_size, bool)
                    and int(size) == int(song_size)
                ) if isinstance(size, (int, float)) else False
                if (
                    merged.get("bs") is None
                    and isinstance(size, (int, float))
                    and not isinstance(size, bool)
                    and 12 <= size <= 500
                    and size_differs
                ):
                    merged["bs"] = int(size)
                    changed = True
                if "boxes" not in merged:
                    saved_boxes = saved.get("boxes")
                    if isinstance(saved_boxes, list) and saved_boxes:
                        mapped = []
                        for entry in saved_boxes[:8]:
                            if not isinstance(entry, dict):
                                continue
                            item = {}
                            for source_key, target_key in (("x", "bx"), ("y", "by"), ("w", "bw"), ("h", "bh")):
                                value = entry.get(source_key)
                                if isinstance(value, (int, float)) and not isinstance(value, bool):
                                    item[target_key] = value
                            box_lines = entry.get("lines")
                            if isinstance(box_lines, list):
                                item["lines"] = [
                                    line for line in box_lines if isinstance(line, str)
                                ][:20]
                            if entry.get("align") in ("left", "center", "right", "justify"):
                                item["align"] = entry["align"]
                            box_style = entry.get("style")
                            if isinstance(box_style, dict):
                                allowed = ("size", "font", "color", "spacing", "lineHeight", "bold", "italic", "underline", "case", "align", "pos")
                                clean_style = {k: box_style[k] for k in allowed if k in box_style}
                                if clean_style:
                                    item["style"] = clean_style
                            box_anim = entry.get("anim")
                            if isinstance(box_anim, dict):
                                clean_anim = {
                                    k: box_anim[k]
                                    for k in ("i", "o", "sp", "cu", "uu", "pl")
                                    if k in box_anim
                                }
                                if clean_anim:
                                    item["anim"] = clean_anim
                            if item:
                                mapped.append(item)
                        if mapped:
                            merged["boxes"] = mapped
                            changed = True
                placed = saved.get("box") if isinstance(saved.get("box"), dict) else None
                if placed:
                    for source_key, target_key in (("x", "bx"), ("y", "by"), ("w", "bw"), ("h", "bh")):
                        value = placed.get(source_key)
                        if (
                            target_key not in merged
                            and isinstance(value, (int, float))
                            and not isinstance(value, bool)
                        ):
                            merged[target_key] = value
                            changed = True
                if changed:
                    slide["look"] = merged

    look = {target: get(source) for source, target in SONG_LOOK_KEYS.items() if get(source) is not None}
    for slide in slides:
        merged = dict(slide.get("look") or {})
        for key, value in look.items():
            # a per-slide decision already on the slide wins over the
            # song-wide one (the editor's own box/alignment must not be
            # overwritten by the song's legacy columns); the song-wide
            # look only fills what the slide leaves unset
            if key == "lbg" and "lnoff" in merged:
                continue
            merged.setdefault(key, value)
        slide["look"] = merged
