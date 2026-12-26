"""Bump the app version, called by build_exe.bat before PyInstaller runs.

One version, three places it has to agree:
  - app/__init__.py          __version__  (the Python package)
  - app/config.py            settings.version, which /api/health serves and
                             the top bar renders as "TPH MEDIA x.y.z"
  - assets/file_version_info.txt  the Windows Properties -> Details pane

This increments the patch number in app/__init__.py, then rewrites the
version strings (and the 4-part filevers tuple) in the resource file, so
every rebuild of the exe reports a version the operator has never seen.

Each segment stops at 20, so the numbers never grow unbounded:
0.0.19 -> 0.0.20 -> 0.1.0 -> ... -> 0.20.0 -> 1.0.0.
"""

from __future__ import annotations

import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
INIT = os.path.join(ROOT, "app", "__init__.py")
RESOURCE = os.path.join(HERE, "file_version_info.txt")

VERSION_RE = re.compile(r'__version__\s*=\s*"(\d+)\.(\d+)\.(\d+)"')


def read_version() -> tuple[int, int, int] | None:
    try:
        with open(INIT, encoding="utf-8") as fh:
            m = VERSION_RE.search(fh.read())
    except OSError:
        return None
    return tuple(int(g) for g in m.groups()) if m else None  # type: ignore[return-value]


def next_version(current: tuple[int, int, int]) -> tuple[int, int, int]:
    """Bump the patch, rolling the segment above it once it reaches 20."""
    major, minor, patch = current
    if patch < 20:
        return (major, minor, patch + 1)
    if minor < 20:
        return (major, minor + 1, 0)
    return (major + 1, 0, 0)


def write_version(major: int, minor: int, patch: int) -> None:
    with open(INIT, encoding="utf-8") as fh:
        text = fh.read()
    text, n = VERSION_RE.subn(f'__version__ = "{major}.{minor}.{patch}"', text, count=1)
    if not n:
        raise SystemExit(f"could not find __version__ in {INIT}")
    with open(INIT, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)


def write_resource(version: str) -> None:
    """Keep the Windows version resource in step with __version__."""
    if not os.path.exists(RESOURCE):
        return
    with open(RESOURCE, encoding="utf-8") as fh:
        text = fh.read()
    four = ",".join(list(version.split(".")) + ["0"])
    text = re.sub(r"filevers=\([^)]*\)", f"filevers=({four})", text)
    text = re.sub(r"prodvers=\([^)]*\)", f"prodvers=({four})", text)
    text = re.sub(
        r"StringStruct\('FileVersion', '[^']*'\)",
        f"StringStruct('FileVersion', '{version}')",
        text,
    )
    text = re.sub(
        r"StringStruct\('ProductVersion', '[^']*'\)",
        f"StringStruct('ProductVersion', '{version}')",
        text,
    )
    with open(RESOURCE, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)


def main() -> int:
    current = read_version()
    if current is None:
        print("bump_version: no __version__ found, leaving version alone")
        return 0
    new = next_version(current)
    version = ".".join(str(p) for p in new)
    write_version(*new)
    write_resource(version)
    print(f"version: {'.'.join(map(str, current))} -> {version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
