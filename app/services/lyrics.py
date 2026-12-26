"""Turn lyric text into on-screen slides.

The lyric format is the same one every church already uses:

    [Verse 1]
    Amazing grace how sweet the sound
    That saved a wretch like me

    [Chorus]
    ...

Plain header lines work too — ``Chorus:`` / ``Pre-Chorus`` / ``Bridge``
(section name alone on its line) are detected automatically, so pasted
songs section themselves without brackets.

Sections become slides; a blank line inside a section starts a new slide, and
long slides are chunked to ``lines_per_slide``.
"""

from __future__ import annotations

import re

from app.services.styles import apply_style

SECTION_RE = re.compile(r"^\s*\[([^\[\]]+)\]\s*$")
# A plain section header on a line of its own: "Verse 1:", "Chorus",
# "Pre-Chorus", "Bridge 2" … The WHOLE line must be the header (plus an
# optional number and colon) so a lyric line that merely starts with the
# word is never swallowed.
HEADER_RE = re.compile(
    r"^\s*(?:intro|outro|verse|chorus|pre[\s-]?chorus|post[\s-]?chorus|"
    r"bridge|refrain|tag|interlude|instrumental|hook)"
    r"(?:[\s.:\-]*\d+[a-z]?)?\s*[:.]?\s*$",
    re.IGNORECASE,
)


def _section_name(raw: str) -> str:
    """Clean a marker/header line into a label: 'VERSE 1:' -> 'VERSE 1'."""
    return raw.strip().rstrip(":.;").strip() or "Section"


def split_sections(text: str) -> list[dict]:
    """Split lyrics into named sections.

    Both ``[Verse 1]``-marked lines and plain ``Chorus:``-style header
    lines start a section. Bare repeated "Verse" lines are numbered
    (Verse 1, Verse 2, …) the way the editor's tag buttons do.
    """
    sections: list[dict] = [{"name": "", "lines": []}]
    for line in (text or "").splitlines():
        marker = SECTION_RE.match(line)
        header = None if marker else HEADER_RE.match(line)
        if marker or header:
            name = _section_name(marker.group(1) if marker else line)
            sections.append({"name": name, "lines": []})
            continue
        sections[-1]["lines"].append(line)

    verse_no = 0
    for section in sections:
        name = section["name"]
        if re.fullmatch(r"verse", name, re.IGNORECASE):
            verse_no += 1
            section["name"] = f"Verse {verse_no}"
            continue
        numbered = re.fullmatch(r"verse\s*(\d+)[a-z]?", name, re.IGNORECASE)
        if numbered:
            verse_no = int(numbered.group(1))

    cleaned: list[dict] = []
    for section in sections:
        lines = section["lines"]
        while lines and not lines[0].strip():
            lines.pop(0)
        while lines and not lines[-1].strip():
            lines.pop()
        if not lines and cleaned:
            continue
        cleaned.append({"name": section["name"], "lines": lines})
    if cleaned and not cleaned[0]["lines"] and len(cleaned) > 1:
        cleaned.pop(0)
    return cleaned


def _paragraphs(lines: list[str]) -> list[list[str]]:
    """Split lines on blank lines: each non-empty group is its own slide."""
    groups: list[list[str]] = []
    current: list[str] = []
    for line in lines:
        if line.strip():
            current.append(line)
        elif current:
            groups.append(current)
            current = []
    if current:
        groups.append(current)
    return groups


def lyric_slides(
    text: str,
    *,
    lines_per_slide: int = 5,
    title: str = "",
    section_styles: list | None = None,
    by_stanza: bool = False,
) -> list[dict]:
    """Build slide dicts: ``{reference, lines, verses, kind}``.

    ``by_stanza`` keeps each blank-line-separated stanza whole on one slide;
    otherwise stanzas are chunked to ``lines_per_slide``.
    ``section_styles`` is a positional list of per-section overrides (see
    ``services.styles``): entry ``i`` styles every slide produced by
    section ``i`` of ``split_sections(text)``.
    """
    # Lyrics are capped at 5 lines a slide, whatever an old row or override
    # asks for (sermons and the Bible never come through here).
    per = max(1, min(5, int(lines_per_slide)))
    styles = section_styles if isinstance(section_styles, list) else []
    slides: list[dict] = []
    for index, section in enumerate(split_sections(text)):
        label = section["name"] or title or "Lyrics"
        lines = section["lines"]
        style = styles[index] if index < len(styles) else None
        first = True
        for paragraph in _paragraphs(lines):
            chunks = (
                [paragraph]
                if by_stanza
                else [paragraph[start : start + per] for start in range(0, len(paragraph), per)]
            )
            for chunk in chunks:
                reference = label if first else ""
                first = False
                slide = {
                    "kind": "lyric",
                    "reference": reference,
                    "lines": [line.rstrip() for line in chunk],
                    "verses": [],
                }
                apply_style(slide, style)
                slides.append(slide)
    if not slides:
        slides.append(
            {"kind": "lyric", "reference": title or "Lyrics", "lines": [], "verses": []}
        )
    return slides



