"""Stage the media library that build_installer.bat ships with the setup.

A machine that has never run TPH MEDIA before should not start empty: the
setup seeds ``%APPDATA%\\TPH MEDIA`` with the imported library —

* ``dist/seed/tphmedia.db`` — a clean copy of the database holding the
  lyrics, the Bible version + verses and the background records. The
  machine-specific rows are stripped first (``app_settings`` = this
  computer's display / font choices, ``present_state`` = whatever was live
  last), so nobody else's projector settings travel with the installer;
* ``dist/seed/media/`` — the files themselves: backgrounds, fonts, logo
  and music. They come from the CURRENT library in
  ``%APPDATA%\\TPH MEDIA\\media`` when it exists (what the installed app
  actually uses), falling back to the repo ``media/`` for a source run.

``installer/TPH_MEDIA.iss`` copies both into ``%APPDATA%\\TPH MEDIA`` with
``onlyifdoesntexist``, so installing over an existing setup never
overwrites what the user already has, and uninstalling leaves them behind.

Run from the repo root (build_installer.bat does it for you):

    python assets\\pack_seed.py
"""

from __future__ import annotations

import os
import shutil
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# The installed app keeps its data in %APPDATA%\TPH MEDIA — that is where
# the operator's real, current library lives (the exe redirects there), so
# the seed is packed from there when it exists. Source runs (no install)
# keep everything in the repo, which is the fallback.
APPDATA_MEDIA = Path(os.environ.get("APPDATA", "")) / "TPH MEDIA"
SOURCE_DB = APPDATA_MEDIA / "tphmedia.db" if (APPDATA_MEDIA / "tphmedia.db").is_file() else ROOT / "tphmedia.db"
SOURCE_MEDIA = APPDATA_MEDIA / "media" if (APPDATA_MEDIA / "media").is_dir() else ROOT / "media"
SEED_DIR = ROOT / "dist" / "seed"
SEED_DB = SEED_DIR / "tphmedia.db"
SEED_MEDIA = SEED_DIR / "media"
MEDIA_READY = SEED_DIR / "media.ready"  # marker: the .iss keys off this

# Machine-specific rows — never ship another computer's setup. Everything
# else (lyrics, bible, backgrounds, sermons, fonts, setlists) is content
# the church imported and expects to find on the new machine.
STRIP_TABLES = ("app_settings", "present_state")


def pack_database() -> bool:
    """Copy the project DB into the seed, minus the machine-specific rows."""
    if not SOURCE_DB.is_file():
        print(f"pack_seed: {SOURCE_DB} not found — no database in the seed.")
        return False

    SEED_DIR.mkdir(parents=True, exist_ok=True)
    for leftover in (SEED_DB, Path(f"{SEED_DB}-wal"), Path(f"{SEED_DB}-shm")):
        if leftover.exists():
            leftover.unlink()

    # The source database runs in WAL mode. sqlite's backup API reads a
    # consistent snapshot and writes one plain file, so no -wal/-shm side
    # files have to travel with the installer.
    source = sqlite3.connect(SOURCE_DB)
    try:
        seed = sqlite3.connect(SEED_DB)
        try:
            source.backup(seed)
            with seed:
                for table in STRIP_TABLES:
                    try:
                        seed.execute(f"DELETE FROM {table}")  # noqa: S608 - our own table names
                    except sqlite3.OperationalError:
                        pass  # table not present in this database
        finally:
            seed.close()
    finally:
        source.close()

    kept = {}
    check = sqlite3.connect(SEED_DB)
    try:
        for table in ("lyrics", "verses", "bible_versions", "backgrounds"):
            try:
                kept[table] = check.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            except sqlite3.OperationalError:
                kept[table] = 0
    finally:
        check.close()

    size_mb = SEED_DB.stat().st_size / 1024 / 1024
    summary = ", ".join(f"{count} {name}" for name, count in kept.items())
    print(f"pack_seed: database — {size_mb:.1f} MB ({summary}); "
          f"stripped {', '.join(STRIP_TABLES)}.")
    return True


def pack_media() -> bool:
    """Copy every imported file (backgrounds, fonts, logo, music) along."""
    if not SOURCE_MEDIA.is_dir():
        print(f"pack_seed: {SOURCE_MEDIA} not found — no media in the seed.")
        return False

    if SEED_MEDIA.exists():
        shutil.rmtree(SEED_MEDIA)
    if MEDIA_READY.exists():
        MEDIA_READY.unlink()

    files = 0
    total = 0
    for src in SOURCE_MEDIA.rglob("*"):
        if not src.is_file():
            continue
        dst = SEED_MEDIA / src.relative_to(SOURCE_MEDIA)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        files += 1
        total += dst.stat().st_size

    if not files:
        print("pack_seed: media folder is empty — no media in the seed.")
        return False

    MEDIA_READY.write_text("seeded by assets/pack_seed.py\n", encoding="utf-8")
    print(f"pack_seed: media — {files} file(s), {total / 1024 / 1024:.1f} MB.")
    return True


def main() -> int:
    if SEED_DIR.exists():
        shutil.rmtree(SEED_DIR, ignore_errors=True)
    SEED_DIR.mkdir(parents=True, exist_ok=True)

    db = pack_database()
    media = pack_media()

    if db and media:
        print(f"pack_seed: ready under {SEED_DIR}")
    elif not db and not media:
        print("pack_seed: nothing to ship — the installer will carry no library.")
    else:
        print("pack_seed: PARTIAL seed — see messages above.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
