"""Pydantic request bodies."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

# A font family lands in a CSS rule (the output quotes it again anyway), so
# anything that could break out of the quotes is rejected here.
FONT_NAME_PATTERN = r"""^[^"'\\]{1,64}$"""

# A #rgb / #rrggbb colour picked in the sermon editor.
HEX_COLOR_PATTERN = r"^#[0-9a-fA-F]{3,8}$"


class SlideStyleFields(BaseModel):
    """Optional per-slide look: text size, font and background.

    Every field NULL means "follow the song/sermon, then the app settings".
    Shared by the lyric section styles and the sermon slides so both content
    types validate identically.
    """

    text_size: int | None = Field(default=None, ge=20, le=500)
    font: str | None = Field(default=None, max_length=64, pattern=FONT_NAME_PATTERN)
    background_id: int | None = Field(default=None, ge=1)

    @field_validator("font", mode="before")
    @classmethod
    def font_blank_means_default(cls, value: object) -> object:
        """An empty select submits "" — store that as NULL instead."""
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value


class SlideStyleIn(SlideStyleFields):
    """One lyric section's look overrides (positional, not id-keyed)."""


class BgAdjustIn(BaseModel):
    """Brightness/contrast/saturation/hue for one slide's background."""

    brightness: float | None = Field(default=None, ge=0, le=200)
    contrast: float | None = Field(default=None, ge=0, le=200)
    saturation: float | None = Field(default=None, ge=0, le=200)
    hue: float | None = Field(default=None, ge=-360, le=360)


class AnimLookIn(BaseModel):
    """One slide's text-in animation (the Song Editor's Motion pane)."""

    i: str | None = Field(default=None, max_length=24)
    o: str | None = Field(default=None, max_length=24)
    sp: Literal["slow", "medium", "fast", "custom"] | None = None
    cu: str | None = Field(default=None, max_length=12, pattern=r"^[0-9.]*$")
    uu: Literal["s", "ms"] | None = None
    pl: Literal["once", "loop", "hold", "alternate"] | None = None
    an: float | None = Field(default=None, ge=0, le=3600)


class ExtraBoxStyleIn(BaseModel):
    """An extra box's own style overrides (unset fields follow the slide)."""

    size: float | None = Field(default=None, ge=12, le=500)
    font: str | None = Field(default=None, max_length=64, pattern=FONT_NAME_PATTERN)
    color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    spacing: float | None = Field(default=None, ge=-20, le=60)
    lineHeight: float | None = Field(default=None, ge=0.6, le=5)
    bold: bool | None = None
    italic: bool | None = None
    underline: bool | None = None
    case: Literal["upper", "lower", "title", "sentence", ""] | None = None
    align: Literal["left", "center", "right", "justify"] | None = None
    pos: Literal["top", "center", "bottom"] | None = None

    @field_validator("size", "spacing", "lineHeight", mode="before")
    @classmethod
    def _clamp_ranges(cls, value: object, info: object) -> object:
        """Out-of-range numbers clamp instead of rejecting the whole save."""
        if not isinstance(value, (int, float)) or isinstance(value, bool):
            return value
        ranges = {"size": (12, 500), "spacing": (-20, 60), "lineHeight": (0.6, 5)}
        lo, hi = ranges[getattr(info, "field_name", "")]
        return min(hi, max(lo, value))

    @field_validator("font", mode="before")
    @classmethod
    def font_blank_means_default(cls, value: object) -> object:
        """An empty select submits "" — store that as NULL instead."""
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value


class ExtraBoxIn(BaseModel):
    """One extra text box on a song slide (Song Editor "Textbox" additions)."""

    bx: float | None = Field(default=None, ge=0, le=100)
    by: float | None = Field(default=None, ge=0, le=100)
    bw: float | None = Field(default=None, ge=1, le=100)
    bh: float | None = Field(default=None, ge=1, le=100)
    align: Literal["left", "center", "right", "justify"] | None = None
    lines: list[str] | None = Field(default=None, max_length=20)
    style: ExtraBoxStyleIn | None = None
    anim: AnimLookIn | None = None


class SlideLookIn(BaseModel):
    """One slide's own look, saved from the control screen's Edit dialog
    and from the Song Editor.

    Only the keys the operator actually changed are stored; the rest fall
    back to the song's shared look, then the app settings. The keys are the
    same ones the deck's ``look`` dict uses, so a saved entry is merged
    straight back onto the slide on the next build — including the colour,
    alignment and spacing, and the
    Song Editor's full style (letter spacing, bold/italic/underline, case,
    text shadow/glow, outline, line box, placed text box and background
    colour/gradient/fit/adjust/effect/animation).
    """

    bs: int | None = Field(default=None, ge=12, le=500)
    font: str | None = Field(default=None, max_length=64, pattern=FONT_NAME_PATTERN)
    pos: Literal["top", "center", "bottom"] | None = None
    ps: int | None = Field(default=None, ge=12, le=500)
    align: Literal["left", "center", "right", "justify"] | None = None
    bc: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    pc: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    lh: float | None = Field(default=None, ge=0.6, le=5.0)
    lnoff: bool | None = None
    # Song Editor style extras (see serializers.load_slide_looks).
    ls: float | None = Field(default=None, ge=-20, le=60)
    bold: bool | None = None
    it: bool | None = None
    ul: bool | None = None
    case: Literal["upper", "lower", "title", "sentence"] | None = None
    tsh: str | None = Field(default=None, max_length=240, pattern=r"^[^;{}<>]+$")
    olw: float | None = Field(default=None, ge=0, le=8)
    olc: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    lbg: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    bx: float | None = Field(default=None, ge=0, le=100)
    by: float | None = Field(default=None, ge=0, le=100)
    bw: float | None = Field(default=None, ge=1, le=100)
    bh: float | None = Field(default=None, ge=1, le=100)
    bgc: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    bgg: str | None = Field(default=None, max_length=320, pattern=r"^[^;{}<>]+$")
    bgfit: Literal["inherit", "cover", "fit", "stretch"] | None = None
    bgeff: Literal["off", "slow-zoom", "drift"] | None = None
    bgadj: BgAdjustIn | None = None
    anim: AnimLookIn | None = None
    boxes: list[ExtraBoxIn] | None = Field(default=None, max_length=8)

    @field_validator("font", mode="before")
    @classmethod
    def font_blank_means_default(cls, value: object) -> object:
        """An empty select submits "" — store that as NULL instead."""
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value


class LyricIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    author: str | None = Field(default=None, max_length=200)
    lyrics: str = Field(default="", max_length=200_000)
    # Per-song slide length; NULL keeps the app-wide setting. Lyrics only —
    # capped at 5 lines a slide (sermons build their slides by hand and the
    # Bible splits by verses, so neither is affected).
    lines_per_slide: int | None = Field(default=None, ge=1, le=5)
    # "stanza" splits one slide per stanza instead of chunking by line count.
    slide_mode: Literal["lines", "stanza"] | None = None
    # Per-song text size in px (20–500); NULL keeps the app-wide setting.
    text_size: int | None = Field(default=None, ge=20, le=500)
    # Per-song slide settings (the lyric editor's Slides panel). Every slide
    # of the song shares them: the slides come out of the text, so there is
    # no way to tell them apart ahead of time. NULL keeps the app default.
    background_id: int | None = Field(default=None, ge=1)
    line_height: float | None = Field(default=None, ge=0.6, le=5.0)
    # Per-song slide-change speed in seconds; 0 = instant, NULL = Settings.
    transition_speed: float | None = Field(default=None, ge=0.0, le=5.0)
    text_pos: Literal["top", "center", "bottom"] | None = None
    text_align: Literal["left", "center", "right", "justify"] | None = None
    text_color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    line_background: str | None = Field(
        default=None, pattern=r"^(#[0-9a-fA-F]{3,8})?$"
    )
    # Free placement of the slide's text box, as a % of the stage measured
    # from its top-left corner. NULL = the usual centred layout.
    box_x: float | None = Field(default=None, ge=0.0, le=100.0)
    box_y: float | None = Field(default=None, ge=0.0, le=100.0)
    # Per-slide look overrides, aligned with the [section] blocks in `lyrics`.
    section_styles: list[SlideStyleIn | None] | None = Field(
        default=None, max_length=500
    )
    # Backgrounds pinned to single slides (right-click > "Set background"):
    # slide index -> background id. Slides not listed follow the song's own
    # background, so one slide can differ from every other.
    slide_backgrounds: dict[int, int] | None = Field(default=None, max_length=2000)
    # Per-slide look saved from the control screen (right-click > Edit):
    # slide index -> {bs, font, pos}. Slides not listed follow the song.
    slide_looks: dict[int, SlideLookIn] | None = Field(default=None, max_length=2000)
    # The Song Editor's own JSON state (tags, notes, per-slide styles,
    # animations, arrangements, background drafts). Only the editor reads it;
    # the projected look rides in the fields above.
    editor_state: dict | None = None

    @field_validator("slide_looks", mode="before")
    @classmethod
    def slide_looks_sane(cls, value: object) -> object:
        """JSON object keys are strings: normalise them to slide indexes.

        An empty entry (nothing actually overridden) is dropped rather than
        stored, so "back to default" never leaves a hollow record behind.
        """
        if value is None:
            return None
        if not isinstance(value, dict):
            raise ValueError("slide_looks must map a slide index to a look.")
        clean: dict[int, object] = {}
        for key, look in value.items():
            try:
                index = int(key)
            except (TypeError, ValueError) as exc:
                raise ValueError("slide_looks keys must be slide numbers.") from exc
            if not 0 <= index <= 9999:
                raise ValueError(f"slide_looks entry out of range: {key!r}")
            if look is None:
                continue
            if not isinstance(look, dict):
                raise ValueError("slide_looks values must be objects.")
            clean[index] = look
        return clean or None

    @field_validator("slide_backgrounds", mode="before")
    @classmethod
    def slide_backgrounds_sane(cls, value: object) -> object:
        """JSON object keys are strings: normalise them to slide indexes.

        An index must sit inside a deck and an id must be able to name a
        background; anything else would pin slides that cannot exist.
        """
        if value is None:
            return None
        if not isinstance(value, dict):
            raise ValueError("slide_backgrounds must map a slide index to a background id.")
        clean: dict[int, int] = {}
        for key, background in value.items():
            try:
                index, bg_id = int(key), int(background)
            except (TypeError, ValueError) as exc:
                raise ValueError(
                    "slide_backgrounds keys and values must be numbers."
                ) from exc
            if not 0 <= index <= 9999 or not 1 <= bg_id <= 10_000_000:
                raise ValueError(
                    f"slide_backgrounds entry out of range: {key!r} -> {background!r}"
                )
            clean[index] = bg_id
        return clean or None


class SermonSlideIn(SlideStyleFields):
    """One projected slide: a heading label, the words, speaker notes — and
    the optional per-slide look overrides (text size, font, background)."""

    heading: str = Field(default="", max_length=200)
    body: str = Field(default="", max_length=50_000)
    notes: str = Field(default="", max_length=50_000)
    # Pointer (the heading, shown big) and phrases (the body) look, per slide.
    # NULL = default size / white / the sermon's general position.
    point_size: int | None = Field(default=None, ge=12, le=500)
    point_color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    body_size: int | None = Field(default=None, ge=12, le=500)
    body_color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    text_pos: Literal["top", "center", "bottom"] | None = None
    # Horizontal alignment of this slide's words (NULL = app-wide setting).
    text_align: Literal["left", "center", "right", "justify"] | None = None
    # Line spacing between the slide's lines (NULL = the CSS default).
    line_height: float | None = Field(default=None, ge=0.6, le=5.0)
    # Free placement of the slide's text box (dragged in the sermon editor),
    # as a % of the stage from its top-left corner; NULL = centred as usual.
    box_x: float | None = Field(default=None, ge=0.0, le=100.0)
    box_y: float | None = Field(default=None, ge=0.0, le=100.0)


class SermonIn(BaseModel):
    """A sermon presentation: an ordered list of slides."""

    title: str = Field(min_length=1, max_length=200)
    speaker: str | None = Field(default=None, max_length=200)
    # Per-sermon text size in px (20–500); NULL keeps the app-wide setting.
    text_size: int | None = Field(default=None, ge=20, le=500)
    slides: list[SermonSlideIn] = Field(min_length=1, max_length=200)


class SetlistIn(BaseModel):
    """A whole Service Setlist as the Present page keeps it: the service's
    name and date plus its ordered items (song, passage, deck, video, file,
    image, countdown — each a flat object with a ``type`` and an id / ref)."""

    name: str = Field(default="", max_length=200)
    date: str = Field(default="", max_length=10)
    items: list[dict] = Field(default_factory=list, max_length=500)


class BackgroundPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    loop: bool | None = None
    speed: float | None = Field(default=None, ge=0.25, le=180.0)
    # Clip length in seconds: measured by the Backgrounds tab for rows
    # imported before durations were recorded (see readVideoDuration).
    duration: float | None = Field(default=None, ge=0.0, le=86400.0)


class CustomSlideIn(BaseModel):
    """A one-off slide typed in the Service Setlist, not saved to a library.

    It travels with the setlist item, so the same words and look come back
    whenever the item is cued again — nothing is written to the sermons table.
    """

    title: str = Field(default="", max_length=200)
    reference: str = Field(default="", max_length=200)
    text: str = Field(default="", max_length=50_000)
    font: str | None = Field(default=None, max_length=64, pattern=FONT_NAME_PATTERN)
    body_size: int | None = Field(default=None, ge=12, le=500)
    point_size: int | None = Field(default=None, ge=12, le=500)
    align: Literal["left", "center", "right", "justify"] | None = None
    pos: Literal["top", "center", "bottom"] | None = None
    background_id: int | None = Field(default=None, ge=1)
    background_file: str | None = Field(default=None, max_length=1024)
    color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    head_color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    line_bg_off: bool | None = None
    # Sent Scripture selections carry real verse records so the projector
    # draws the same header / verse numbers as a normal passage.
    verses: list[dict] | None = Field(default=None, max_length=200)
    line_height: float | None = Field(default=None, ge=0.6, le=5.0)
    # A slide made in the Deck Editor: its positioned objects, background and
    # effects, exactly as the editor stores them. The projector draws this
    # instead of the plain text fields when it is present.
    deck: dict | None = None


class PresentLoad(BaseModel):
    """Build the deck from a lyric, a sermon, a scripture reference or an
    inline custom slide.

    ``stage=True`` parks it in the preview instead of the projector row —
    that is what the control screen always sends, so the operator presses
    Go Live to put anything on screen. The default stays live so plain API
    callers (and the tests) keep going straight out.
    """

    kind: str = Field(pattern="^(lyric|scripture|sermon|custom)$")
    lyric_id: int | None = None
    sermon_id: int | None = None
    # kind="custom": the slide travels inside the request (negative sermon_id
    # identifies the setlist item, so it can never collide with a saved deck).
    slide: CustomSlideIn | None = None
    # A custom-slide item can grow from one slide to a whole set of empty
    # slides; the service sends the whole list once it has more than one.
    slides: list[CustomSlideIn] | None = Field(default=None, max_length=200)
    reference: str | None = Field(default=None, max_length=120)
    version: str | None = Field(default=None, max_length=16)
    verses_per_slide: int | None = Field(default=None, ge=1, le=8)
    # Slide edits made from the control screen, keyed by slide index. They
    # travel with the setlist item so re-cueing the song restores them.
    overrides: dict[int, dict] | None = Field(default=None, max_length=200)
    # Which arrangement of the song to project (an index into its saved
    # editor_state arrangements). None = the song's normal slide order.
    arrangement: int | None = Field(default=None, ge=0)
    stage: bool = False


class PresentUpdate(BaseModel):
    """Partial update of the live state.

    Only the keys actually present in the body are applied — pydantic's
    ``model_fields_set`` tells us which those are, so ``{"background_id":
    null}`` can clear the background while an absent key leaves it alone.
    """

    slide_index: int | None = Field(default=None, ge=0, le=10_000)
    blank: bool | None = None
    background_id: int | None = None


class BackgroundDeleteIn(BaseModel):
    """Bulk delete for the Slides library (missing ids are harmless)."""

    ids: list[int]


class AppSettingsIn(BaseModel):
    """Partial update for the Settings tab — only sent keys are applied.

    Absent keys leave the current value alone (``model_fields_set`` in the
    router tells them apart from explicit ``null``/``false``).
    """

    # Bible settings
    default_bible_version: str | None = Field(default=None, max_length=16)
    verses_per_slide: int | None = Field(default=None, ge=1, le=8)
    # Presentation settings — how a song breaks into slides (lyrics only, max 5)
    lines_per_slide: int | None = Field(default=None, ge=1, le=3)
    # Display settings (the output/projector window)
    output_display: int | None = Field(default=None, ge=0, le=15)
    output_fullscreen: bool | None = None
    # Low-end PCs: the small monitors hold a still frame instead of playing
    # their own copy of the video (read by the output windows, not the server).
    performance_mode: bool | None = None
    # Settings ▸ Performance: how background videos are decoded and which
    # graphics chip the desktop shell prefers. Both are applied at launch.
    video_decoding: Literal["cpu", "gpu"] | None = None
    graphics_processor: Literal["automatic", "high", "power_saving"] | None = None
    # Seconds the output takes to change slides in total (0 = instant cut), per kind.
    transition_speed_lyric: float | None = Field(default=None, ge=0.0, le=5.0)
    transition_speed_sermon: float | None = Field(default=None, ge=0.0, le=5.0)
    transition_speed_bible: float | None = Field(default=None, ge=0.0, le=5.0)
    # Where the words sit on the projector screen.
    output_text_position: str | None = Field(
        default=None, pattern="^(top|middle|bottom)$"
    )
    # Fonts settings
    font_body: str | None = Field(default=None, max_length=64)
    font_label: str | None = Field(default=None, max_length=64)
    font_scale: int | None = Field(default=None, ge=50, le=500)
    # Text size in px (1080p-based; the output scales it to the screen).
    font_size: int | None = Field(default=None, ge=20, le=500)
    # Where the words sit on the projector, per kind of content.
    font_size_lyric: int | None = Field(default=None, ge=20, le=500)
    font_size_sermon: int | None = Field(default=None, ge=20, le=500)
    font_size_bible: int | None = Field(default=None, ge=20, le=500)
    text_position_lyric: Literal["top", "center", "bottom"] | None = None
    text_position_sermon: Literal["top", "center", "bottom"] | None = None
    text_position_bible: Literal["top", "center", "bottom"] | None = None
    # Horizontal alignment of the words on the projector, per kind.
    text_align_lyric: Literal["left", "center", "right", "justify"] | None = None
    text_align_sermon: Literal["left", "center", "right", "justify"] | None = None
    text_align_bible: Literal["left", "center", "right", "justify"] | None = None
    # The passage reference printed above a Bible slide ("Joshua 1:8(NKJV)").
    # "inherit" keeps it in line with the Bible words; a size of 0 keeps the
    # automatic size (62% of the words) it has always had.
    bible_head_align: Literal["inherit", "left", "center", "right"] | None = None
    bible_head_size: int | None = Field(default=None, ge=0, le=500)
    # Where the passage reference sits relative to the verse text.
    bible_head_position: Literal["top", "bottom"] | None = None
    # Colour of that passage line. "" = the gold accent it has always had.
    bible_head_color: str | None = Field(
        default=None, pattern=r"^(#[0-9a-fA-F]{3,8})?$"
    )
    # Scripture formatting panel (the floating panel on the Scripture tab).
    # Font family for the projected passage ("" = the general font).
    scripture_font: str | None = Field(default=None, max_length=64)
    # Colour of the projected Scripture words ("" = the stylesheet white).
    scripture_text_color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    # Named presets for the words' shadow / glow / outline.
    scripture_shadow: Literal["none", "soft", "strong"] | None = None
    scripture_glow: Literal["none", "soft", "medium", "strong"] | None = None
    # Glow colour (the soft halo around the words) and the outline's stroke.
    scripture_glow_color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    # Outline width: legacy names or a pixel width ("24px").
    scripture_outline: str | None = Field(
        default=None, pattern=r"^(none|thin|medium|thick|\d{1,2}px)$"
    )
    scripture_stroke_color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    # 0 = auto (shrink to fit); 1-5 caps how many lines a passage may use.
    scripture_max_lines: int | None = Field(default=None, ge=0, le=5)
    # Reference line: drop the version code, and the verse numbers in the text.
    scripture_hide_version: bool | None = None
    scripture_show_verse_numbers: bool | None = None
    # Display-only letter case for Scripture everywhere it is shown (reader,
    # search, recent passages, projector, minis). "original" keeps the
    # translation's own capitalisation; the stored verses are never changed.
    scripture_case: Literal[
        "original", "upper", "lower", "sentence", "title"
    ] | None = None
    # Backdrop for Scripture slides: any CSS background (colour, gradient or
    # image). "" = keep the normal background.
    scripture_background: str | None = Field(default=None, max_length=512)
    # A solid box behind every projected line (lyrics, sermons, Bible).
    # "" = off, no box at all.
    line_background: str | None = Field(default=None, pattern=r"^(#[0-9a-fA-F]{3,8})?$")
    # 0 = keep the stylesheet default; otherwise 0.6-5.0 for lyric lines
    line_spacing: float | None = Field(default=None, ge=0.0, le=5.0)
    # opacity of the box behind projected lines (0-100)
    line_background_opacity: int | None = Field(default=None, ge=0, le=100)
    # App appearance: follow the OS (system), or force dark / light.
    theme_mode: Literal["dark", "light", "system"] | None = None
    # Text shadow on the projector words (blur / distance in px, strength in %).
    text_shadow_on: bool | None = None
    text_shadow_color: str | None = Field(default=None, pattern=HEX_COLOR_PATTERN)
    text_shadow_blur: int | None = Field(default=None, ge=0, le=100)
    text_shadow_distance: int | None = Field(default=None, ge=0, le=100)
    text_shadow_opacity: int | None = Field(default=None, ge=0, le=100)
    # Projector screen: shape of the text area and the space above / below the
    # words (% of the screen height). Backgrounds and videos always fill it.
    screen_aspect: Literal["16:9", "16:10", "4:3", "custom"] | None = None
    # Custom output size: the stage ratio is width / height. The reference
    # uses small number pairs (16 × 9) which resolve to the same 16:9 ratio.
    screen_width: int | None = Field(default=None, ge=1, le=100000)
    screen_height: int | None = Field(default=None, ge=1, le=100000)
    # Scripture can use its own stage shape; "inherit" follows screen_aspect.
    scripture_aspect: Literal["inherit", "16:9", "4:3"] | None = None
    # How backdrops change between slides, and how long the change takes.
    background_transition: Literal["none", "dissolve", "fade"] | None = None
    background_transition_ms: int | None = Field(default=None, ge=0, le=3000)
    background_fit: Literal["auto", "cover", "contain", "stretch"] | None = None
    # Appearance: colour style of the UI icons, and operator UI zoom.
    icon_theme: Literal["emerald", "midnight", "amber", "rose", "prism"] | None = None
    interface_scale: int | None = Field(default=None, ge=80, le=140)
    # Auto fit: each control window picks the largest scale (80–140) that
    # still has no sideways scroll, instead of using the fixed scale above.
    interface_scale_auto: bool | None = None
    margin_top: int | None = Field(default=None, ge=0, le=30)
    margin_bottom: int | None = Field(default=None, ge=0, le=30)
    # left/right margins as % of the projector stage WIDTH (top/bottom are % of its height)
    margin_left: int | None = Field(default=None, ge=0, le=30)
    margin_right: int | None = Field(default=None, ge=0, le=30)
    # Video looping (toggled from the video card, read by the projector):
    # loop_video repeats the video on screen, loop_queue cycles through the
    # queued videos and wraps back to the first.
    loop_video: bool | None = None
    loop_queue: bool | None = None
    # Settings ▸ Audio: the floating MP3 player on the Presentation tab,
    # and which output device each kind of sound plays on. A device id is
    # the browser's opaque MediaDevices id; "" = the Windows default device.
    mp3_widget_enabled: bool | None = None
    audio_output_audience: str | None = Field(default=None, max_length=512)
    audio_output_mp3: str | None = Field(default=None, max_length=512)
    # Google Drive content sync. A full share link is accepted as well as a
    # bare folder ID; credentials is a local path to the Google JSON key.
    drive_folder_id: str | None = Field(default=None, max_length=512)
    drive_credentials: str | None = Field(default=None, max_length=512)
    # Keyboard shortcut remaps from Settings ▸ Keyboard Shortcuts:
    # { action id: ["Ctrl+P", ...] }. An action missing here uses its default.
    keybindings: dict[str, list[str]] | None = None
