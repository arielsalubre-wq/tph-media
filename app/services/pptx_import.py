"""PowerPoint (.pptx) -> stored sermon slides.

Two ways in:

* ``parse_pptx``        - editable text slides (``heading`` / ``body`` /
                          ``notes``); pictures and designs are not carried.
* ``parse_pptx_images`` - every slide rendered exactly as PowerPoint draws it
                          (needs PowerPoint or LibreOffice); the slide is a picture.

Old ``.ppt`` files are not supported - save them as ``.pptx`` first.
"""

from __future__ import annotations

import io
from dataclasses import dataclass, field

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE, PP_PLACEHOLDER
from pptx.util import Emu

MAX_BYTES = 50 * 1024 * 1024  # refuse absurd uploads

# Placeholders that are slide furniture, not content.
_SKIP_PLACEHOLDERS = {
    PP_PLACEHOLDER.SLIDE_NUMBER,
    PP_PLACEHOLDER.FOOTER,
    PP_PLACEHOLDER.DATE,
    PP_PLACEHOLDER.HEADER,
}
_TITLE_TYPES = {PP_PLACEHOLDER.TITLE, PP_PLACEHOLDER.CENTER_TITLE}


class PptxImportError(ValueError):
    """The upload could not be read as a PowerPoint file."""


@dataclass
class ImportResult:
    title: str
    slides: list[dict] = field(default_factory=list)
    skipped_empty: int = 0


def _clean(text: str) -> str:
    # PowerPoint uses \x0b (vertical tab) for soft line breaks.
    return text.replace("\x0b", "\n").replace("\r", "\n")


def _placeholder_type(shape):
    try:
        if shape.is_placeholder:
            return shape.placeholder_format.type
    except Exception:  # pragma: no cover - defensive
        pass
    return None


def _walk(shapes):
    """Yield every shape, descending into groups, in reading order."""
    ordered = sorted(
        shapes,
        key=lambda s: (
            Emu(s.top or 0).emu if s.top is not None else 0,
            Emu(s.left or 0).emu if s.left is not None else 0,
        ),
    )
    for shape in ordered:
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from _walk(shape.shapes)
        else:
            yield shape


def _shape_lines(shape) -> list[str]:
    lines: list[str] = []
    if shape.has_text_frame:
        for para in shape.text_frame.paragraphs:
            text = _clean("".join(run.text for run in para.runs) or para.text)
            lines.extend(part.rstrip() for part in text.split("\n"))
    elif getattr(shape, "has_table", False) and shape.has_table:
        for row in shape.table.rows:
            cells = [_clean(c.text).replace("\n", " ").strip() for c in row.cells]
            line = "  |  ".join(c for c in cells if c)
            if line:
                lines.append(line)
    return lines


def _trim(lines: list[str]) -> list[str]:
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    return lines


def _slide_to_dict(slide, number: int) -> dict | None:
    heading = ""
    body: list[str] = []
    title_shape = slide.shapes.title if slide.shapes.title is not None else None

    for shape in _walk(slide.shapes):
        ptype = _placeholder_type(shape)
        if ptype in _SKIP_PLACEHOLDERS:
            continue
        is_title = (title_shape is not None and shape.shape_id == title_shape.shape_id) \
            or ptype in _TITLE_TYPES
        lines = _trim(_shape_lines(shape))
        if not lines:
            continue
        if is_title and not heading:
            heading = " ".join(s.strip() for s in lines if s.strip())
        else:
            if body:
                body.append("")  # blank line between separate text boxes
            body.extend(lines)

    # No title placeholder: promote a short first line to the heading.
    if not heading and body and len(body[0]) <= 60 and len(body) > 1:
        heading = body.pop(0).strip()
        while body and not body[0].strip():
            body.pop(0)

    notes = ""
    if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
        notes = _clean(slide.notes_slide.notes_text_frame.text).strip()

    body = _trim(body)
    if not (heading or body or notes):
        return None  # picture-only / blank slide
    return {
        "heading": heading or f"Slide {number}",
        "body": "\n".join(body),
        "notes": notes,
    }


def parse_pptx(data: bytes, *, filename: str = "") -> ImportResult:
    """Read ``data`` (the bytes of a .pptx) into sermon slides."""
    if not data:
        raise PptxImportError("The file is empty.")
    if len(data) > MAX_BYTES:
        raise PptxImportError("That file is too large (limit 50 MB).")
    if filename.lower().endswith(".ppt"):
        raise PptxImportError(
            "Old .ppt files are not supported - open it in PowerPoint and "
            "use File > Save As > .pptx."
        )
    try:
        deck = Presentation(io.BytesIO(data))
    except Exception as exc:
        raise PptxImportError("That doesn't look like a valid .pptx file.") from exc

    result = ImportResult(title="")
    for number, slide in enumerate(deck.slides, start=1):
        item = _slide_to_dict(slide, number)
        if item is None:
            result.skipped_empty += 1
        else:
            result.slides.append(item)

    props_title = (deck.core_properties.title or "").strip()
    stem = filename.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    stem = stem.rsplit(".", 1)[0].strip()
    first = result.slides[0]["heading"] if result.slides else ""
    result.title = props_title or stem or first or "Imported sermon"
    return result


# --- exact look: every slide as a picture ------------------------------------


class RenderUnavailable(RuntimeError):
    """Neither PowerPoint nor LibreOffice is available to draw the slides."""


@dataclass
class ImageSlide:
    number: int          # 1-based position in the PowerPoint
    jpeg: bytes          # the slide exactly as PowerPoint draws it
    title: str           # slide title ("" when it has none)
    notes: str           # speaker notes
    hidden: bool         # hidden in PowerPoint


def _open(data: bytes, filename: str):
    if not data:
        raise PptxImportError("The file is empty.")
    if len(data) > MAX_BYTES:
        raise PptxImportError("That file is too large (limit 50 MB).")
    if filename.lower().endswith(".ppt"):
        raise PptxImportError(
            "Old .ppt files are not supported - open it in PowerPoint and "
            "use File > Save As > .pptx."
        )
    try:
        return Presentation(io.BytesIO(data))
    except Exception as exc:
        raise PptxImportError("That doesn't look like a valid .pptx file.") from exc


def parse_pptx_images(
    data: bytes,
    *,
    filename: str = "",
    include_hidden: bool = False,
    soffice_cmd: list[str] | None = None,
) -> tuple[str, list[ImageSlide]]:
    """Render every slide to a picture. Returns ``(deck title, slides)``.

    Raises ``RenderUnavailable`` when LibreOffice is missing.
    """
    from app.services.pptx_backgrounds import render_slides  # lazy: optional dep

    deck = _open(data, filename)
    jpegs = render_slides(data, soffice_cmd=soffice_cmd)
    if jpegs is None:
        raise RenderUnavailable(
            "This computer cannot draw the slides as pictures. It needs "
            "Microsoft PowerPoint (run: pip install pywin32) or LibreOffice "
            "(free, libreoffice.org)."
        )

    slides: list[ImageSlide] = []
    for number, (slide, jpeg) in enumerate(zip(deck.slides, jpegs), start=1):
        hidden = slide._element.get("show") == "0"
        if hidden and not include_hidden:
            continue
        info = _slide_to_dict(slide, number)
        title = (info or {}).get("heading", "")
        if title == f"Slide {number}":
            title = ""  # fallback label, not a real title
        notes = (info or {}).get("notes", "")
        slides.append(ImageSlide(number, jpeg, title, notes, hidden))

    stem = filename.rsplit("/", 1)[-1].rsplit("\\", 1)[-1].rsplit(".", 1)[0].strip()
    first = next((s.title for s in slides if s.title), "")
    name = (deck.core_properties.title or "").strip() or stem or first or "Imported sermon"
    return name, slides
