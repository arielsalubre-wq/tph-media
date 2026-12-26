"""Render PowerPoint slides to images.

Each slide becomes one JPEG exactly as PowerPoint draws it: background,
gradients, shapes, pictures, fonts and text. ``strip_text=True`` renders the
design only (no text).

Engines, tried in this order:

1. Microsoft PowerPoint itself (Windows, needs ``pip install pywin32``) -
   the most faithful: your own fonts, gradients and effects.
2. LibreOffice (free) as a fallback on any computer.

When neither is available ``render_slides`` returns ``None`` so the caller can
explain what to install.
"""

from __future__ import annotations

import io
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE

_WINDOWS_PATHS = (
    r"C:\Program Files\LibreOffice\program\soffice.exe",
    r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
)
TIMEOUT_SECONDS = 180


def find_soffice() -> list[str] | None:
    """Command used to run LibreOffice, or None when it isn't installed.

    Set the ``TPH_SOFFICE`` environment variable to point at a custom path.
    """
    override = os.environ.get("TPH_SOFFICE")
    if override and Path(override).is_file():
        return [override]
    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return [found]
    for path in _WINDOWS_PATHS:
        if Path(path).is_file():
            return [path]
    return None


def _has_text(shape) -> bool:
    if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
        return any(_has_text(child) for child in shape.shapes)
    if getattr(shape, "has_table", False) and shape.has_table:
        return True
    if shape.has_text_frame and shape.text_frame.text.strip():
        return True
    return bool(shape.is_placeholder and shape.has_text_frame)


def _strip_text(deck) -> None:
    """Remove every text-bearing shape; decoration and pictures stay."""
    for slide in deck.slides:
        for shape in list(slide.shapes):
            if _has_text(shape):
                shape._element.getparent().remove(shape._element)


def _rasterize(pdf: Path, out_dir: Path, width_px: int) -> list[bytes]:
    """PDF pages -> PNG bytes. PyMuPDF if installed, else Poppler."""
    try:
        import fitz  # PyMuPDF

        pages: list[bytes] = []
        with fitz.open(pdf) as doc:
            for page in doc:
                zoom = width_px / page.rect.width
                pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom))
                pages.append(pix.tobytes("png"))
        return pages
    except ImportError:
        pass
    pdftoppm = shutil.which("pdftoppm")
    if not pdftoppm:
        raise RuntimeError("Install PyMuPDF (pip install pymupdf) to render slides.")
    subprocess.run(
        [pdftoppm, "-png", "-scale-to-x", str(width_px), "-scale-to-y", "-1",
         str(pdf), str(out_dir / "slide")],
        check=True, timeout=TIMEOUT_SECONDS,
    )
    return [p.read_bytes() for p in sorted(out_dir.glob("slide-*.png"))]


def _to_jpeg(png: bytes, quality: int = 88) -> bytes:
    from PIL import Image

    with Image.open(io.BytesIO(png)) as img:
        out = io.BytesIO()
        img.convert("RGB").save(out, "JPEG", quality=quality, optimize=True)
        return out.getvalue()


def _render_with_powerpoint(src: Path, count: int, width_px: int) -> list[bytes] | None:
    """Export every slide through PowerPoint (COM). None if unavailable."""
    if sys.platform != "win32":
        return None
    try:
        import pythoncom  # type: ignore[import-not-found]
        import win32com.client  # type: ignore[import-not-found]
    except ImportError:
        return None

    pythoncom.CoInitialize()  # this runs in a worker thread
    app = pres = None
    started_here = False
    try:
        try:
            app = win32com.client.Dispatch("PowerPoint.Application")
        except Exception:
            return None  # PowerPoint is not installed
        # Only close PowerPoint afterwards if we were the ones who opened it.
        started_here = app.Presentations.Count == 0
        pres = app.Presentations.Open(
            FileName=str(src), ReadOnly=True, Untitled=False, WithWindow=False
        )
        slide_w = pres.PageSetup.SlideWidth
        slide_h = pres.PageSetup.SlideHeight
        height_px = round(width_px * slide_h / slide_w)
        pages: list[bytes] = []
        for number, slide in enumerate(pres.Slides, start=1):
            out = src.parent / f"ppt_{number}.jpg"
            slide.Export(str(out), "JPG", width_px, height_px)
            pages.append(out.read_bytes())
        if len(pages) != count:
            raise RuntimeError("PowerPoint exported an unexpected number of slides.")
        return pages
    finally:
        try:
            if pres is not None:
                pres.Close()
        except Exception:
            pass
        try:
            if app is not None and started_here:
                app.Quit()
        except Exception:
            pass
        pythoncom.CoUninitialize()


def _render_with_libreoffice(
    src: Path, count: int, width_px: int, cmd: list[str] | None
) -> list[bytes] | None:
    cmd = cmd or find_soffice()
    if cmd is None:
        return None
    work = src.parent
    subprocess.run(
        [*cmd, "--headless", "--convert-to", "pdf", "--outdir", str(work), str(src)],
        check=True, timeout=TIMEOUT_SECONDS,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    pdf = work / "slides.pdf"
    if not pdf.is_file():
        raise RuntimeError("LibreOffice did not produce a PDF.")
    pages = _rasterize(pdf, work, width_px)
    if len(pages) != count:
        raise RuntimeError("Rendered page count does not match the slide count.")
    return [_to_jpeg(p) for p in pages]


def render_slides(
    data: bytes,
    *,
    strip_text: bool = False,
    width_px: int = 1920,
    soffice_cmd: list[str] | None = None,
) -> list[bytes] | None:
    """One JPEG per slide (hidden slides included), or None with no engine.

    Tries PowerPoint first, then LibreOffice. Raises if LibreOffice is the
    only engine and its conversion fails.
    """
    deck = Presentation(io.BytesIO(data))
    count = len(deck.slides)
    for slide in deck.slides:
        # hidden slides are skipped by some exporters; un-hide so pages line up
        slide._element.attrib.pop("show", None)
    if strip_text:
        _strip_text(deck)
    with tempfile.TemporaryDirectory(prefix="tph_pptx_") as tmp:
        src = Path(tmp) / "slides.pptx"
        deck.save(src)
        pages: list[bytes] | None = None
        try:
            pages = _render_with_powerpoint(src, count, width_px)
        except Exception:
            pages = None  # PowerPoint hiccup: fall back to LibreOffice
        if pages is None:
            pages = _render_with_libreoffice(src, count, width_px, soffice_cmd)
        return pages
