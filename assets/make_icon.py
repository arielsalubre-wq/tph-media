"""Generate ``assets/tph.ico`` — the TPH MEDIA app icon.

Run once (and after any logo change)::

    python assets/make_icon.py

The icon comes straight from the animated logo gif that plays on the
opening splash (``app/static/img/splash.gif``): the frame with the fullest
mark is cropped out of its black canvas and re-composed on a padded black
square, then written at the usual Windows sizes. No fonts, no drawing — the
icon can never drift away from the splash art.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageSequence

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "app" / "static" / "img" / "splash.gif"
OUT = Path(__file__).resolve().parent / "tph.ico"

SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]


def brightest_frame(image: Image.Image) -> Image.Image:
    """The frame with the most lit pixels — i.e. the logo fully drawn."""
    best: Image.Image | None = None
    best_score = -1
    for frame in ImageSequence.Iterator(image):
        rgba = frame.convert("RGBA")
        lit = sum(rgba.convert("L").histogram()[48:])
        if lit > best_score:
            best, best_score = rgba, lit
    if best is None:
        raise SystemExit("the source gif has no frames")
    return best


def logo_on_black(image: Image.Image) -> Image.Image:
    """The mark centred on a black square — a clean Windows icon frame.

    The mark is white, so the black backing is part of the design: without
    it the icon would disappear on a light taskbar.
    """
    mask = image.convert("L").point(lambda pixel: 255 if pixel > 16 else 0)
    box = mask.getbbox() or (0, 0, image.width, image.height)
    region = image.crop(box)
    pad = max(8, max(region.size) // 14)
    side = max(region.size) + 2 * pad
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 255))
    canvas.paste(
        region,
        ((side - region.width) // 2, (side - region.height) // 2),
    )
    return canvas


def main() -> int:
    with Image.open(SOURCE) as gif:
        frame = brightest_frame(gif)
    icon = logo_on_black(frame).resize((256, 256), Image.LANCZOS)
    icon.save(OUT, format="ICO", sizes=SIZES)
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
