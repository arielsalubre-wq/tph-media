"""The build's version counter stops at 20 per segment instead of growing."""

from __future__ import annotations

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("bump_version", ROOT / "assets" / "bump_version.py")
bump = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(bump)


def test_patch_bumps_until_twenty():
    assert bump.next_version((1, 1, 17)) == (1, 1, 18)
    assert bump.next_version((1, 1, 19)) == (1, 1, 20)


def test_twenty_rolls_over_to_the_next_segment():
    assert bump.next_version((0, 0, 20)) == (0, 1, 0)
    assert bump.next_version((0, 1, 20)) == (0, 2, 0)
    assert bump.next_version((0, 20, 20)) == (1, 0, 0)
    assert bump.next_version((2, 20, 20)) == (3, 0, 0)
