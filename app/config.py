"""Application settings for TPH MEDIA, loaded from the ``TPH_`` environment."""

from __future__ import annotations

from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from . import __version__


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="TPH_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "TPH MEDIA"
    # one version for the whole app: app/__init__.py is the only place it is
    # written, and assets/bump_version.py advances it on every build
    version: str = __version__

    # --- storage -----------------------------------------------------------
    database_url: str = "sqlite:///./tphmedia.db"
    sql_echo: bool = False

    # Imported backgrounds live under <media_dir>/backgrounds and are served
    # from /media.
    media_dir: str = "./media"

    # --- scripture ---------------------------------------------------------
    default_bible_version: str = ""
    verses_per_slide: int = Field(default=3, ge=1, le=8)
    max_import_mb: int = Field(default=64, ge=1, le=512)

    # --- backgrounds -------------------------------------------------------
    max_media_mb: int = Field(default=512, ge=1, le=4096)
    # Seed the built-in gradient background pack into a fresh library. It is
    # normal media once seeded (rename/loop/speed all work); tests turn it off
    # so their lists start empty.
    builtin_backgrounds: bool = True
    # Images: seconds for one slow zoom (loop = keep zooming).
    image_speed: float = Field(default=24.0, ge=3.0, le=180.0)
    # Videos: playback rate, 1.0 = normal.
    video_speed: float = Field(default=1.0, ge=0.25, le=4.0)

    # --- presentation ------------------------------------------------------
    lines_per_slide: int = Field(default=5, ge=1, le=20)

    # Performance mode (Settings ▸ Display): the control screen's small
    # Preview and Live tiles hold a still frame and poll once a second
    # instead of decoding a second and third copy of every video — for
    # low-end PCs with onboard graphics. The projector window is never
    # affected; the browser reads it from GET /api/settings.
    performance_mode: bool = False

    # --- Google Drive content sync -----------------------------------------
    # Optional: a shared folder whose lyrics/Bible XML/backgrounds/fonts are
    # pulled into the local library on demand. The keys can also be edited in
    # Settings; these are just the boot defaults.
    drive_folder_id: str = ""
    drive_credentials: str = ""

    # --- misc --------------------------------------------------------------
    cors_origins: list[str] = Field(default_factory=list)

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
