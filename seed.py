"""Seed TPH MEDIA with demo content (see ``app.demo`` for the data).

    python seed.py            # add anything missing
    python seed.py --reset    # wipe the database (and demo media) first
"""

from __future__ import annotations

from app.demo import main

if __name__ == "__main__":
    raise SystemExit(main())
