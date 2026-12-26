"""The built-in background pack: gradient artwork that ships with the app.

Nothing is stored on disk. Each entry is drawn as a small SVG on request
(served by ``/api/backgrounds/builtin/<slug>.svg``) and seeded into the
Background library as an ordinary image row, so the pickers, the Present
screen and the projector treat it exactly like an imported photo.

The rows are marked ``Background.builtin``: they cannot be deleted, and the
Drive export leaves them behind (there is no file to copy).
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from functools import lru_cache

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Background

WIDTH, HEIGHT = 1280, 720


@dataclass(frozen=True)
class BuiltinSpec:
    """One shipped background: its library name and the colours it is drawn
    from. ``colors[0]`` is the dark base, the rest are accents."""

    slug: str
    name: str
    kind: str
    colors: tuple[str, ...]


BUILTIN_SPECS: tuple[BuiltinSpec, ...] = (
    BuiltinSpec("aurora-halo", "Aurora Halo", "halo", ("#050f14", "#19e3c2", "#2a7fff")),
    BuiltinSpec("golden-horizon", "Golden Horizon", "horizon", ("#0d0803", "#b45a12", "#ffd98a")),
    BuiltinSpec("sunset-horizon", "Sunset Horizon", "horizon", ("#120310", "#b32b56", "#ff8a5c")),
    BuiltinSpec("emerald-mesh", "Emerald Mesh", "mesh", ("#04120b", "#18c98a", "#0c5f8a")),
    BuiltinSpec("rose-mesh", "Rose Mesh", "mesh", ("#150510", "#d94a9b", "#7a3cff")),
    BuiltinSpec("celestial-mesh", "Celestial Mesh", "mesh", ("#050d1c", "#4f7bff", "#29d3ff")),
    BuiltinSpec("still-waters", "Still Waters", "water", ("#03111a", "#0f5c7a", "#56d6ff")),
    BuiltinSpec("radiant-beams", "Radiant Beams", "beams", ("#100d04", "#ffd98a", "#ffb52e")),
    BuiltinSpec("midnight-moon", "Midnight Moon", "moon", ("#040714", "#2b4a8c", "#9fc4ff")),
    BuiltinSpec("jubilee-lines", "Jubilee Lines", "lines", ("#02130e", "#26d98a", "#ffe66b")),
    BuiltinSpec("rising-sun", "Rising Sun", "sun", ("#120602", "#ff8a2a", "#7a1cff")),
    BuiltinSpec("glory-rays", "Glory Rays", "beams", ("#070a19", "#6a7bff", "#b8c6ff")),
    BuiltinSpec("joyful-lines", "Joyful Lines", "lines", ("#021318", "#1fd8c9", "#ffe66b")),
    BuiltinSpec("victory-rays", "Victory Rays", "beams", ("#0a1205", "#9ad92c", "#ffd165")),
    BuiltinSpec("celebration-glimmer", "Celebration Glimmer", "glimmer", ("#120416", "#c44aff", "#ff7ad9")),
    BuiltinSpec("kingdom-embers", "Kingdom Embers", "embers", ("#120301", "#ff5a1e", "#8a2b00")),
    BuiltinSpec("prism-glass", "Prism Glass", "prism", ("#0b0712", "#8a4bff", "#ff5ad9")),
    BuiltinSpec("gold-prism-glass", "Gold Prism Glass", "prism", ("#120d02", "#ffd165", "#ff8a2a")),
    BuiltinSpec("blue-prism-glass", "Blue Prism Glass", "prism", ("#020917", "#2a7fff", "#8ad4ff")),
    BuiltinSpec("mono-prism-glass", "Mono Prism Glass", "prism", ("#08080c", "#e8e8f0", "#5a5a6a")),
    BuiltinSpec("ember-smoke", "Ember Smoke", "smoke", ("#100401", "#ff6a2a", "#5a1a00")),
    BuiltinSpec("azure-smoke", "Azure Smoke", "smoke", ("#020915", "#2a7fff", "#0a3a8a")),
    BuiltinSpec("violet-smoke", "Violet Smoke", "smoke", ("#0d0414", "#a24aff", "#3a0a6a")),
    BuiltinSpec("mono-smoke", "Mono Smoke", "smoke", ("#050507", "#cfcfd8", "#2a2a33")),
)

SPEC_BY_SLUG = {spec.slug: spec for spec in BUILTIN_SPECS}
FILENAME_PREFIX = "builtin-"


def builtin_filename(slug: str) -> str:
    """The unique ``backgrounds.filename`` of a shipped entry."""
    return f"{FILENAME_PREFIX}{slug}.svg"


def builtin_slug(filename: str) -> str | None:
    """The slug behind a stored filename, or None for an ordinary import."""
    if not filename.startswith(FILENAME_PREFIX) or not filename.endswith(".svg"):
        return None
    slug = filename[len(FILENAME_PREFIX) : -4]
    return slug if slug in SPEC_BY_SLUG else None


def ensure_builtin_backgrounds(session: Session, speed: float = 24.0) -> int:
    """Add any missing shipped entries to the library; returns how many.

    Matching is by filename, so a renamed entry is never re-added and the
    settings an operator changed on one (loop, speed) survive restarts.
    """
    known = set(
        session.scalars(
            select(Background.filename).where(Background.builtin.is_(True))
        )
    )
    added = 0
    for spec in BUILTIN_SPECS:
        filename = builtin_filename(spec.slug)
        if filename in known:
            continue
        session.add(
            Background(
                name=spec.name,
                filename=filename,
                media_type="image",
                loop=True,
                speed=speed,
                source="library",
                builtin=True,
            )
        )
        added += 1
    if added:
        session.commit()
    return added


# ---------------------------------------------------------------------------
# Drawing
# ---------------------------------------------------------------------------


def _stops(items: list[tuple[str, str, float | None]]) -> str:
    out = []
    for offset, color, opacity in items:
        extra = "" if opacity is None else f' stop-opacity="{opacity:g}"'
        out.append(f'<stop offset="{offset}" stop-color="{color}"{extra}/>')
    return "".join(out)


def _linear(gid: str, items, x1="0", y1="0", x2="0", y2="1") -> str:
    return (
        f'<linearGradient id="{gid}" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}">'
        f"{_stops(items)}</linearGradient>"
    )


def _radial(gid: str, items, cx="50%", cy="50%", r="60%") -> str:
    return (
        f'<radialGradient id="{gid}" cx="{cx}" cy="{cy}" r="{r}">'
        f"{_stops(items)}</radialGradient>"
    )


def _blur(fid: str, amount: float, extra: str = "") -> str:
    return (
        f'<filter id="{fid}" x="-40%" y="-40%" width="180%" height="180%">'
        f'<feGaussianBlur stdDeviation="{amount:g}"/>{extra}</filter>'
    )


def _svg(defs: str, body: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" '
        f'width="{WIDTH}" height="{HEIGHT}" preserveAspectRatio="xMidYMid slice">'
        f"<defs>{defs}</defs>{body}</svg>"
    )


def _base(dark: str) -> str:
    return f'<rect width="{WIDTH}" height="{HEIGHT}" fill="{dark}"/>'


def _halo(spec: BuiltinSpec) -> tuple[str, str]:
    dark, first, second = spec.colors[:3]
    defs = (
        _radial("sky", [("0%", first, 0.28), ("48%", dark, 1), ("100%", "#000", 1)], r="72%")
        + _radial(
            "ring",
            [("55%", first, 0), ("78%", first, 0.85), ("90%", second, 0.55), ("100%", second, 0)],
            r="50%",
        )
        + _blur("glow", 22)
    )
    body = (
        f'<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>'
        f'<circle cx="640" cy="350" r="310" fill="url(#ring)" opacity=".7" filter="url(#glow)"/>'
        f'<circle cx="640" cy="350" r="218" fill="none" stroke="{first}" stroke-width="2" opacity=".4"/>'
        f'<circle cx="640" cy="350" r="150" fill="none" stroke="{second}" stroke-width="1.5" opacity=".35"/>'
        f'<circle cx="640" cy="350" r="80" fill="{first}" opacity=".14" filter="url(#glow)"/>'
    )
    return defs, body


def _horizon(spec: BuiltinSpec) -> tuple[str, str]:
    dark, deep, bright = spec.colors[:3]
    defs = (
        _linear(
            "sky",
            [("0%", dark, None), ("42%", deep, 0.85), ("52%", bright, 0.9), ("60%", deep, 0.75), ("100%", dark, None)],
        )
        + _radial("sun", [("0%", "#fff8dd", 0.95), ("35%", bright, 0.75), ("100%", bright, 0)], r="50%")
        + _blur("soft", 30)
        + _blur("line", 1.5)
    )
    body = (
        f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>'
        f'<ellipse cx="640" cy="392" rx="520" ry="120" fill="url(#sun)" filter="url(#soft)"/>'
        f'<rect x="80" y="390" width="1120" height="2.5" fill="#fff6d9" opacity=".85" filter="url(#line)"/>'
        f'<rect x="240" y="398" width="800" height="1.2" fill="{bright}" opacity=".5" filter="url(#line)"/>'
    )
    return defs, body


def _mesh(spec: BuiltinSpec) -> tuple[str, str]:
    dark = spec.colors[0]
    accents = spec.colors[1:]
    rng = random.Random(spec.slug)
    defs = _linear("sky", [("0%", dark, None), ("100%", "#000", None)]) + _blur("soft", 70)
    blobs = []
    for index in range(5):
        color = accents[index % len(accents)]
        cx = 220 + rng.random() * 840
        cy = 120 + rng.random() * 480
        rx = 220 + rng.random() * 260
        ry = 150 + rng.random() * 220
        opac = 0.30 + rng.random() * 0.28
        blobs.append(
            f'<ellipse cx="{cx:.0f}" cy="{cy:.0f}" rx="{rx:.0f}" ry="{ry:.0f}" '
            f'fill="{color}" opacity="{opac:.2f}" filter="url(#soft)"/>'
        )
    body = f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>' + "".join(blobs)
    return defs, body


def _water(spec: BuiltinSpec) -> tuple[str, str]:
    dark, deep, bright = spec.colors[:3]
    rng = random.Random(spec.slug)
    defs = (
        _linear("sky", [("0%", "#01070c", None), ("55%", deep, 0.55), ("100%", "#010508", None)])
        + _radial("glow", [("0%", bright, 0.55), ("55%", deep, 0.18), ("100%", deep, 0)], r="50%")
        + _blur("soft", 16)
        + _blur("line", 2.5)
    )
    streaks = []
    for index in range(9):
        y = 360 + index * 28 + rng.random() * 10
        width = 120 + rng.random() * 500
        x = 640 - width / 2 + (rng.random() - 0.5) * 260
        opac = 0.35 - index * 0.03
        streaks.append(
            f'<rect x="{x:.0f}" y="{y:.0f}" width="{width:.0f}" height="2" rx="1" '
            f'fill="{bright}" opacity="{max(opac, 0.05):.2f}" filter="url(#line)"/>'
        )
    body = (
        f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>'
        f'<ellipse cx="640" cy="360" rx="560" ry="120" fill="url(#glow)" filter="url(#soft)"/>'
        + "".join(streaks)
    )
    return defs, body


def _beams(spec: BuiltinSpec) -> tuple[str, str]:
    dark, first, second = spec.colors[:3]
    rng = random.Random(spec.slug)
    defs = (
        _linear("ray", [("0%", second, 0.55), ("60%", first, 0.18), ("100%", first, 0)], x1="0", y1="0", x2="0", y2="1")
        + _radial("core", [("0%", "#fff8dd", 0.5), ("45%", second, 0.22), ("100%", second, 0)], r="50%")
        + _blur("soft", 14)
        + _blur("core-soft", 40)
    )
    rays = []
    for index in range(9):
        width = 26 + rng.random() * 60
        x = 640 + (index - 4) * 74 + (rng.random() - 0.5) * 40
        skew = (index - 4) * 34
        rays.append(
            f'<polygon points="{x:.0f},-80 {x + width:.0f},-80 '
            f'{640 + skew + width * 3:.0f},{HEIGHT} {640 + skew:.0f},{HEIGHT}" '
            f'fill="url(#ray)" opacity=".55" filter="url(#soft)"/>'
        )
    body = (
        f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="{dark}"/>'
        + "".join(rays)
        + '<ellipse cx="640" cy="120" rx="300" ry="180" fill="url(#core)" filter="url(#core-soft)"/>'
    )
    return defs, body


def _moon(spec: BuiltinSpec) -> tuple[str, str]:
    dark, deep, bright = spec.colors[:3]
    rng = random.Random(spec.slug)
    defs = (
        _radial("sky", [("0%", deep, 0.45), ("55%", dark, 1), ("100%", "#000", 1)], cx="50%", cy="42%", r="75%")
        + _radial("moon", [("0%", "#dfeaff", 1), ("55%", bright, 0.9), ("100%", deep, 0)], r="50%")
        + _blur("soft", 26)
        + _blur("ring", 8)
    )
    stars = []
    for _ in range(46):
        x = rng.random() * WIDTH
        y = rng.random() * HEIGHT * 0.75
        r = 0.6 + rng.random() * 1.6
        opac = 0.25 + rng.random() * 0.6
        stars.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{r:.1f}" fill="#dbe7ff" opacity="{opac:.2f}"/>')
    body = (
        f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>'
        + "".join(stars)
        + f'<circle cx="640" cy="330" r="250" fill="none" stroke="{bright}" stroke-width="1.5" opacity=".22" filter="url(#ring)"/>'
        f'<circle cx="640" cy="330" r="330" fill="none" stroke="{bright}" stroke-width="1" opacity=".12" filter="url(#ring)"/>'
        f'<circle cx="640" cy="330" r="128" fill="url(#moon)" filter="url(#soft)"/>'
        f'<circle cx="640" cy="330" r="128" fill="none" stroke="{bright}" stroke-width="1.5" opacity=".5"/>'
    )
    return defs, body


def _lines(spec: BuiltinSpec) -> tuple[str, str]:
    dark, first, second = spec.colors[:3]
    rng = random.Random(spec.slug)
    defs = (
        _linear("sky", [("0%", dark, None), ("100%", "#000", None)])
        + _radial(
            "haze",
            [("0%", first, 0.38), ("55%", first, 0.14), ("100%", first, 0)],
            r="65%",
        )
        + _linear(
            "streak",
            [("0%", first, 0), ("45%", first, 0.95), ("100%", second, 0)],
            x1="0",
            y1="0",
            x2="1",
            y2="0",
        )
        + _blur("soft", 2.5)
        + _blur("haze-soft", 40)
    )
    streaks = []
    for index in range(26):
        y = 24 + index * 26 + rng.random() * 10
        width = 140 + rng.random() * 640
        x = rng.random() * (WIDTH - width)
        opac = 0.4 + rng.random() * 0.5
        height = 3 + rng.random() * 8
        streaks.append(
            f'<rect x="{x:.0f}" y="{y:.0f}" width="{width:.0f}" height="{height:.1f}" rx="{height / 2:.1f}" '
            f'fill="url(#streak)" opacity="{opac:.2f}" filter="url(#soft)"/>'
        )
    body = (
        f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>'
        f'<ellipse cx="640" cy="360" rx="620" ry="360" fill="url(#haze)" filter="url(#haze-soft)"/>'
        + "".join(streaks)
    )
    return defs, body


def _sun(spec: BuiltinSpec) -> tuple[str, str]:
    dark, first, second = spec.colors[:3]
    defs = (
        _radial("sky", [("0%", first, 0.35), ("50%", dark, 1), ("100%", "#000", 1)], cx="50%", cy="100%", r="80%")
        + _radial("sun", [("0%", "#fff3cc", 0.95), ("45%", second, 0.6), ("100%", first, 0)], r="50%")
        + _blur("soft", 34)
    )
    rings = []
    for index, radius in enumerate((220, 300, 390, 490, 600)):
        rings.append(
            f'<circle cx="640" cy="760" r="{radius}" fill="none" stroke="{first}" '
            f'stroke-width="{30 + index * 10}" opacity="{0.32 - index * 0.05:.2f}" filter="url(#soft)"/>'
        )
    body = (
        f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>'
        f'<ellipse cx="640" cy="760" rx="560" ry="430" fill="url(#sun)" filter="url(#soft)"/>'
        + "".join(rings)
    )
    return defs, body


def _glimmer(spec: BuiltinSpec) -> tuple[str, str]:
    dark, first, second = spec.colors[:3]
    rng = random.Random(spec.slug)
    defs = (
        _linear("sky", [("0%", dark, None), ("100%", "#000", None)])
        + _blur("soft", 70)
        + _linear("spark", [("0%", "#fff", 0.9), ("100%", second, 0)], x1="0", y1="0", x2="1", y2="1")
    )
    blobs = []
    for index in range(5):
        color = first if index % 2 == 0 else second
        cx = 180 + rng.random() * 920
        cy = 100 + rng.random() * 520
        rx = 220 + rng.random() * 260
        ry = 140 + rng.random() * 200
        opac = 0.22 + rng.random() * 0.3
        blobs.append(
            f'<ellipse cx="{cx:.0f}" cy="{cy:.0f}" rx="{rx:.0f}" ry="{ry:.0f}" '
            f'fill="{color}" opacity="{opac:.2f}" filter="url(#soft)"/>'
        )
    sparks = []
    for _ in range(18):
        x = rng.random() * WIDTH
        y = rng.random() * HEIGHT
        size = 3 + rng.random() * 10
        sparks.append(
            f'<path d="M{x:.0f} {y - size:.0f} L{x + size * 0.25:.0f} {y:.0f} '
            f'L{x:.0f} {y + size:.0f} L{x - size * 0.25:.0f} {y:.0f} Z" fill="url(#spark)" opacity=".8"/>'
        )
    body = (
        f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>'
        + "".join(blobs)
        + "".join(sparks)
    )
    return defs, body


def _embers(spec: BuiltinSpec) -> tuple[str, str]:
    dark, first, second = spec.colors[:3]
    rng = random.Random(spec.slug)
    defs = (
        _linear("sky", [("0%", "#030101", None), ("55%", dark, None), ("100%", second, 0.55)])
        + _radial("glow", [("0%", first, 0.5), ("100%", first, 0)], r="50%")
        + _blur("soft", 20)
        + _blur("dot", 5)
    )
    dots = []
    for _ in range(34):
        x = rng.random() * WIDTH
        y = 300 + rng.random() * 420
        r = 2 + rng.random() * 9
        opac = 0.2 + rng.random() * 0.6
        color = first if rng.random() < 0.6 else second
        dots.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{r:.1f}" fill="{color}" opacity="{opac:.2f}" filter="url(#dot)"/>')
    body = (
        f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>'
        f'<ellipse cx="640" cy="700" rx="700" ry="260" fill="url(#glow)" filter="url(#soft)"/>'
        + "".join(dots)
    )
    return defs, body


def _prism(spec: BuiltinSpec) -> tuple[str, str]:
    dark, first, second = spec.colors[:3]
    rng = random.Random(spec.slug)
    defs = (
        _linear("sky", [("0%", dark, None), ("100%", "#000", None)])
        + _linear(
            "bar",
            [("0%", "#000", 0.85), ("35%", first, 0.55), ("55%", second, 0.75), ("100%", "#000", 0.9)],
            x1="0",
            y1="0",
            x2="1",
            y2="0",
        )
        + _linear("flash", [("0%", "#fff", 0), ("60%", "#fff", 0.35), ("100%", "#fff", 0)], x1="0", y1="0", x2="1", y2="0")
        + _blur("soft", 2)
    )
    bars = []
    x = -30.0
    while x < WIDTH + 30:
        width = 34 + rng.random() * 64
        opac = 0.35 + rng.random() * 0.55
        bars.append(
            f'<rect x="{x:.0f}" y="0" width="{width:.0f}" height="{HEIGHT}" '
            f'fill="url(#bar)" opacity="{opac:.2f}"/>'
        )
        if rng.random() < 0.55:
            bars.append(
                f'<rect x="{x + width * 0.35:.0f}" y="0" width="{2 + rng.random() * 3:.1f}" '
                f'height="{HEIGHT}" fill="url(#flash)"/>'
            )
        x += width + 4 + rng.random() * 14
    body = f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>' + "".join(bars)
    return defs, body


def _smoke(spec: BuiltinSpec) -> tuple[str, str]:
    dark, first, second = spec.colors[:3]
    rng = random.Random(spec.slug)
    defs = (
        _linear("sky", [("0%", dark, None), ("100%", "#000", None)])
        + _blur("soft", 90)
        + _radial("veil", [("0%", "#fff", 0.28), ("100%", "#fff", 0)], r="50%")
    )
    clouds = []
    for index in range(7):
        color = first if index % 2 == 0 else second
        cx = rng.random() * WIDTH
        cy = 120 + rng.random() * 520
        rx = 240 + rng.random() * 320
        ry = 120 + rng.random() * 200
        opac = 0.18 + rng.random() * 0.3
        clouds.append(
            f'<ellipse cx="{cx:.0f}" cy="{cy:.0f}" rx="{rx:.0f}" ry="{ry:.0f}" '
            f'fill="{color}" opacity="{opac:.2f}" filter="url(#soft)"/>'
        )
    return defs, f'{_base(dark)}<rect width="{WIDTH}" height="{HEIGHT}" fill="url(#sky)"/>' + "".join(clouds)


_RENDERERS = {
    "halo": _halo,
    "horizon": _horizon,
    "mesh": _mesh,
    "water": _water,
    "beams": _beams,
    "moon": _moon,
    "lines": _lines,
    "sun": _sun,
    "glimmer": _glimmer,
    "embers": _embers,
    "prism": _prism,
    "smoke": _smoke,
}


@lru_cache(maxsize=64)
def builtin_svg(filename: str) -> str | None:
    """The artwork for a stored built-in filename, or None if unknown."""
    slug = builtin_slug(filename)
    if slug is None:
        return None
    spec = SPEC_BY_SLUG[slug]
    defs, body = _RENDERERS[spec.kind](spec)
    return _svg(defs, body)
