"""Demo content: three lyrics, a sample sermon, a sample Bible and two
generated backgrounds.

Kept inside the package so both ``python seed.py`` and the packaged desktop
app (``TPH MEDIA.exe --seed``) can load it.

    python seed.py            # add anything missing
    python seed.py --reset    # wipe the database (and demo media) first
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from app.config import Settings
from app.database import Database
from app.models import Background, Lyric, Sermon
from app.routers.bible import _perform_import

SAMPLE_DIR = Path(__file__).resolve().parent.parent / "sample_data"

LYRICS = [
    {
        "title": "Amazing Grace",
        "author": "John Newton (1779)",
        "lyrics": (
            "[Verse 1]\n"
            "Amazing grace how sweet the sound\n"
            "That saved a wretch like me\n"
            "I once was lost but now am found\n"
            "Was blind but now I see\n\n"
            "[Verse 2]\n"
            "'Twas grace that taught my heart to fear\n"
            "And grace my fears relieved\n"
            "How precious did that grace appear\n"
            "The hour I first believed\n\n"
            "[Chorus]\n"
            "My chains are gone I've been set free\n"
            "My God my Savior has ransomed me\n"
            "And like a flood His mercy reigns\n"
            "Unending love amazing grace"
        ),
    },
    {
        "title": "Holy Holy Holy",
        "author": "Reginald Heber (1826)",
        "lyrics": (
            "[Verse 1]\n"
            "Holy holy holy Lord God Almighty\n"
            "Early in the morning our song shall rise to Thee\n"
            "Holy holy holy merciful and mighty\n"
            "God in three persons blessed Trinity\n\n"
            "[Verse 2]\n"
            "Holy holy holy though the darkness hide Thee\n"
            "Though the eye of sinful man Thy glory may not see\n"
            "Only Thou art holy there is none beside Thee\n"
            "Perfect in power in love and purity"
        ),
    },
    {
        "title": "Psalm 23 (The Lord Is My Shepherd)",
        "author": "Traditional",
        "lyrics": (
            "[Verse 1]\n"
            "The Lord is my shepherd I shall not want\n"
            "He makes me lie down in green pastures\n"
            "He leads me beside still waters\n"
            "He restores my soul\n\n"
            "[Verse 2]\n"
            "Even though I walk through the valley of the shadow of death\n"
            "I will fear no evil for You are with me\n"
            "Your rod and Your staff they comfort me"
        ),
    },
]

SERMONS = [
    {
        "title": "Grace That Finds Us",
        "speaker": "Pastor Example",
        "slides": [
            {
                "heading": "Grace That Finds Us",
                "body": "A Sunday message from Romans\nRomans 5:20",
                "notes": (
                    "Welcome the room, then state the big idea: grace always "
                    "runs faster than sin."
                ),
            },
            {
                "heading": "1. We All Fall",
                "body": "For all have sinned\nand fall short of the glory of God",
                "notes": "Romans 3:23 — keep it brief, then let the room sit with it.",
            },
            {
                "heading": "2. Grace Runs Faster",
                "body": "Where sin increased,\ngrace increased all the more",
                "notes": "Romans 5:20 — illustration: flood waters over the mountains.",
            },
            {
                "heading": "3. Received, Not Earned",
                "body": (
                    "For it is by grace you have been saved,"
                    "\nand this is not from ourselves"
                ),
                "notes": "Ephesians 2:8-9 — invite people to receive it quietly.",
            },
            {
                "heading": "Go and Find Someone Else",
                "body": "Grace found you first\nNow go and pass it on",
                "notes": "Pray, then announce the next step (connect cards).",
            },
        ],
    },
]

# Two SVG gradients — no image library needed, and they scale to any screen.
BACKGROUNDS = [
    (
        "night-sky.svg",
        "Night Sky",
        """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900">
  <defs>
    <radialGradient id="s" cx="30%" cy="20%" r="120%">
      <stop offset="0%" stop-color="#1b2a52"/>
      <stop offset="55%" stop-color="#101828"/>
      <stop offset="100%" stop-color="#05070d"/>
    </radialGradient>
  </defs>
  <rect width="1600" height="900" fill="url(#s)"/>
</svg>
""",
        True,
        30.0,
    ),
    (
        "sunrise.svg",
        "Sunrise",
        """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2b1a4d"/>
      <stop offset="55%" stop-color="#8a3b12"/>
      <stop offset="100%" stop-color="#f0b429"/>
    </linearGradient>
  </defs>
  <rect width="1600" height="900" fill="url(#g)"/>
</svg>
""",
        True,
        24.0,
    ),
]


def seed(settings: Settings | None = None, *, reset: bool = False) -> list[str]:
    """Load demo data and return human-readable summary lines."""
    settings = settings or Settings()
    database = Database(settings.database_url)
    if reset:
        database.drop_all()
        backgrounds_dir = Path(settings.media_dir) / "backgrounds"
        for filename, _name, _svg, _loop, _speed in BACKGROUNDS:
            old = backgrounds_dir / filename
            if old.is_file():
                old.unlink()
    database.create_all()

    summary: list[str] = []

    # --- Bible ------------------------------------------------------------
    bible_file = SAMPLE_DIR / "tph_sample.xml"
    if bible_file.is_file():
        try:
            result = _perform_import(
                database,
                settings,
                bible_file.read_bytes(),
                bible_file.name,
                "KJV",
                "King James Version",
                True,
            )
            summary.append(
                f"Bible: {result['version']['code']} — {result['verses']} verses, "
                f"{result['books']} books ({result['format']})"
            )
        except Exception as exc:  # already imported / bad file
            summary.append(f"Bible: skipped ({exc})")

    # --- Lyrics -------------------------------------------------------------
    with database.session() as session:
        existing = {lyric.title for lyric in session.query(Lyric).all()}
        added = 0
        for entry in LYRICS:
            if entry["title"] in existing:
                continue
            session.add(Lyric(**entry))
            added += 1
        session.commit()
    summary.append(f"Lyrics: {added} added")

    # --- Sermons ------------------------------------------------------------
    with database.session() as session:
        existing = {sermon.title for sermon in session.query(Sermon).all()}
        added = 0
        for entry in SERMONS:
            if entry["title"] in existing:
                continue
            session.add(
                Sermon(
                    title=entry["title"],
                    speaker=entry["speaker"],
                    slides=json.dumps(entry["slides"], ensure_ascii=False),
                )
            )
            added += 1
        session.commit()
    summary.append(f"Sermons: {added} added")

    # --- Backgrounds ---------------------------------------------------------
    media_dir = Path(settings.media_dir) / "backgrounds"
    media_dir.mkdir(parents=True, exist_ok=True)
    with database.session() as session:
        known = {bg.filename for bg in session.query(Background).all()}
        added = 0
        for filename, name, svg, loop, speed in BACKGROUNDS:
            if filename in known:
                continue
            (media_dir / filename).write_text(svg, encoding="utf-8")
            session.add(
                Background(
                    name=name,
                    filename=filename,
                    media_type="image",
                    loop=loop,
                    speed=speed,
                )
            )
            added += 1
        session.commit()
    summary.append(f"Backgrounds: {added} added")

    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Seed TPH MEDIA with demo data.")
    parser.add_argument("--reset", action="store_true", help="wipe the database first")
    args = parser.parse_args(argv)

    print("TPH MEDIA seeded:")
    for line in seed(reset=args.reset):
        print(f"  - {line}")
    return 0
