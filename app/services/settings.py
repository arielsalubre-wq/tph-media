"""Runtime settings: environment defaults with Settings-tab overrides.

Routers keep reading ``settings.verses_per_slide`` etc. — ``LiveSettings``
wraps the plain ``config.Settings`` and checks the ``app_settings`` table on
each read, so an edit on the Settings tab applies to the very next request
without restarting anything. Keys that were never edited simply fall through
to the environment defaults.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.config import Settings
from app.database import Database
from app.models import AppSetting, BibleVersion
from app.services.media import IMAGE_TYPES, VIDEO_TYPES

# The only keys the Settings tab may write. Everything else (database_url,
# media_dir, …) stays environment-only and can never reach the database.
STORED_KEYS = (
    "verses_per_slide",
    "lines_per_slide",
    "output_display",
    "output_fullscreen",
    "performance_mode",
    "video_decoding",
    "graphics_processor",
    "transition_speed_lyric",
    "transition_speed_sermon",
    "transition_speed_bible",
    # font_body / font_label / font_size left this list when the Fonts
    # Settings card went away: the editors now pick from the fonts installed
    # on the computer, and a size saved by an old Fonts card must not keep
    # silently overriding the per-kind sizes. Their defaults below still
    # report, so older clients keep reading plain values.
    "font_scale",
    "font_size_lyric",
    "font_size_sermon",
    "font_size_bible",
    "text_position_lyric",
    "text_position_sermon",
    "text_position_bible",
    "text_align_lyric",
    "text_align_sermon",
    "text_align_bible",
    "bible_head_align",
    "bible_head_size",
    "bible_head_color",
    "bible_head_position",
    "scripture_font",
    "scripture_text_color",
    "scripture_shadow",
    "scripture_glow",
    "scripture_glow_color",
    "scripture_outline",
    "scripture_stroke_color",
    "scripture_max_lines",
    "scripture_hide_version",
    "scripture_show_verse_numbers",
    "scripture_case",
    "scripture_background",
    "line_background",
    "line_background_opacity",
    "line_spacing",
    "theme_mode",
    "text_shadow_on",
    "text_shadow_color",
    "text_shadow_blur",
    "text_shadow_distance",
    "text_shadow_opacity",
    "screen_aspect",
    "screen_width",
    "screen_height",
    "scripture_aspect",
    "background_transition",
    "background_transition_ms",
    "background_fit",
    "icon_theme",
    "interface_scale",
    "interface_scale_auto",
    "margin_top",
    "margin_bottom",
    "margin_left",
    "margin_right",
    "loop_video",
    "loop_queue",
    # Settings ▸ Audio: MP3 widget visibility + per-kind output devices
    # (media device ids assigned by the browser; "" = Windows default)
    "mp3_widget_enabled",
    "audio_output_audience",
    "audio_output_mp3",
    # Keyboard shortcut remaps (Settings ▸ Keyboard Shortcuts)
    "keybindings",
    # Google Drive sync (content source only — never the live presenter state)
    "drive_folder_id",
    "drive_credentials",
)

# Backend behaviour actually depends on these two; the rest is read by the
# browser straight from GET /api/settings.
BEHAVIOR_KEYS = frozenset({"verses_per_slide", "lines_per_slide"})


def load_overrides(session: Session) -> dict[str, Any]:
    stored = {
        row.key: json.loads(row.value)
        for row in session.scalars(select(AppSetting))
    }
    return {key: value for key, value in stored.items() if key in STORED_KEYS}


def store_override(session: Session, key: str, value: Any) -> None:
    row = session.get(AppSetting, key)
    encoded = json.dumps(value)
    if row is None:
        session.add(AppSetting(key=key, value=encoded))
    else:
        row.value = encoded  # updated_at refreshes via onupdate


def effective_default_version(session: Session, base: Settings) -> str:
    """The version code a lookup would resolve to right now."""
    if base.default_bible_version:
        return base.default_bible_version
    version = session.scalar(
        select(BibleVersion).where(BibleVersion.is_default.is_(True))
    )
    if version is None:
        version = session.scalar(
            select(BibleVersion).order_by(BibleVersion.imported_at.desc()).limit(1)
        )
    return version.code if version else ""


def logo_info(media_dir: str) -> dict[str, Any] | None:
    """The configured logo-screen file under ``<media_dir>/logo`` (or none).

    The folder itself is the source of truth — one file means "a logo is
    set", no database row to drift out of sync with what's on disk.
    """
    root = Path(media_dir) / "logo"
    if not root.is_dir():
        return None
    for path in sorted(root.iterdir()):
        if not path.is_file():
            continue
        suffix = path.suffix.lower()
        if suffix in IMAGE_TYPES:
            kind = "image"
        elif suffix in VIDEO_TYPES:
            kind = "video"
        else:  # stray non-media file — not a logo we could show
            continue
        return {
            "filename": path.name,
            "media_type": kind,
            "url": f"/media/logo/{path.name}",
        }
    return None


def effective(session: Session, base: Settings) -> dict[str, Any]:
    """Every Settings-tab key with its current value (override > default)."""
    values: dict[str, Any] = {
        "verses_per_slide": base.verses_per_slide,
        "lines_per_slide": base.lines_per_slide,
        "output_display": 0,
        "output_fullscreen": False,
        "performance_mode": False,
        # Settings ▸ Performance: CPU decoding is the steadiest default; the
        # graphics processor follows Windows unless the operator picks one.
        "video_decoding": "cpu",
        "graphics_processor": "automatic",
        "transition_speed_lyric": 0.6,
        "transition_speed_sermon": 0.6,
        "transition_speed_bible": 0.6,
        "font_body": "",
        "font_label": "",
        "font_scale": 100,
        "font_size": 48,
        "font_size_lyric": 48,
        "font_size_sermon": 48,
        "font_size_bible": 48,
        "text_position_lyric": "center",
        "text_position_sermon": "center",
        "text_position_bible": "center",
        "text_align_lyric": "center",
        "text_align_sermon": "center",
        "text_align_bible": "center",
        # Passage reference above a Bible slide: follow the words, auto size
        "bible_head_align": "inherit",
        "bible_head_size": 0,
        "bible_head_color": "",
        # the passage reference sits above the words unless moved below
        "bible_head_position": "top",
        # Scripture formatting panel: defaults keep the look the projector
        # has always had (general font, white words, soft shadow, no glow).
        "scripture_font": "",
        "scripture_text_color": "#ffffff",
        "scripture_shadow": "soft",
        "scripture_glow": "none",
        "scripture_glow_color": "#ffffff",
        "scripture_outline": "none",
        "scripture_stroke_color": "#000000",
        "scripture_max_lines": 0,
        "scripture_hide_version": False,
        "scripture_show_verse_numbers": True,
        # Keep each translation's own capitalisation until the operator picks
        # one of the other cases in Scripture Formatting.
        "scripture_case": "original",
        "scripture_background": "",
        # No box behind the projected lines until one is picked
        "line_background": "",
        "line_background_opacity": 100,
        "line_spacing": 0,
        # Follow the operating system's light/dark choice
        "theme_mode": "system",
        "text_shadow_on": True,
        "text_shadow_color": "#000000",
        "text_shadow_blur": 18,
        "text_shadow_distance": 3,
        "text_shadow_opacity": 90,
        "screen_aspect": "16:9",
        "screen_width": 16,
        "screen_height": 9,
        "scripture_aspect": "inherit",
        "background_transition": "dissolve",
        "background_transition_ms": 180,
        "background_fit": "auto",
        "icon_theme": "amber",
        "interface_scale": 100,
        "interface_scale_auto": False,
        "margin_top": 6,
        "margin_bottom": 6,
        # 8% each side: exactly what the projector used before these existed
        "margin_left": 8,
        "margin_right": 8,
        # Video looping — off until you switch it on in the video card.
        "loop_video": False,
        "loop_queue": False,
        # Audio: the MP3 widget starts shown; both outputs start on the
        # Windows default device until the operator picks one in Settings.
        "mp3_widget_enabled": True,
        "audio_output_audience": "",
        "audio_output_mp3": "",
        # No remaps until the operator edits Settings ▸ Keyboard Shortcuts
        "keybindings": {},
        "drive_folder_id": base.drive_folder_id,
        "drive_credentials": base.drive_credentials,
    }
    values.update(load_overrides(session))
    values["default_bible_version"] = effective_default_version(session, base)
    values["logo"] = logo_info(base.media_dir)
    return values


class LiveSettings:
    """``config.Settings`` with stored tab edits layered on top.

    Attribute reads check the two behaviour keys against the database and
    otherwise fall straight through to the environment defaults.
    """

    def __init__(self, base: Settings, database: Database):
        self._base = base
        self._database = database

    @property
    def base(self) -> Settings:
        return self._base

    def __getattr__(self, name: str) -> Any:
        if name.startswith("_") or name not in BEHAVIOR_KEYS:
            return getattr(self._base, name)
        stored = self._lookup(name)
        return stored if stored is not None else getattr(self._base, name)

    def _lookup(self, key: str) -> Any:
        try:
            with self._database.engine.connect() as connection:
                row = connection.execute(
                    text("SELECT value FROM app_settings WHERE key = :key"),
                    {"key": key},
                ).fetchone()
            return json.loads(row[0]) if row else None
        except Exception:  # pragma: no cover - table missing or bad JSON
            return None
