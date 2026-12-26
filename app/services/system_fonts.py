"""Fonts installed on this computer, read from the OS font files.

The editors offer these families directly: the app always runs on the
machine whose fonts are listed (the desktop shell serves it locally), so a
family name from here can be applied in CSS and the browser will find the
installed font — no importing files into the app any more.

Family names come from each font file's ``name`` table (the Typographic
Family, name ID 16, when the font provides it, else the Family name ID 1),
parsed with the standard library only. Results are cached per process and
the cache key is a cheap fingerprint of the font directories, so a font
installed while the app runs shows up on the next request.
"""

from __future__ import annotations

import os
import struct
import sys
from pathlib import Path

_FONT_SUFFIXES = {".ttf", ".otf", ".ttc"}
_MAX_FILES = 6000

_cache: tuple[tuple, list[str]] | None = None


def _font_dirs() -> list[Path]:
    dirs: list[Path] = []
    if sys.platform == "win32":
        windir = os.environ.get("WINDIR") or r"C:\Windows"
        dirs.append(Path(windir) / "Fonts")
        local = os.environ.get("LOCALAPPDATA")
        if local:
            dirs.append(Path(local) / "Microsoft" / "Windows" / "Fonts")
    elif sys.platform == "darwin":
        dirs += [
            Path("/System/Library/Fonts"),
            Path("/Library/Fonts"),
            Path.home() / "Library" / "Fonts",
        ]
    else:
        dirs += [
            Path("/usr/share/fonts"),
            Path("/usr/local/share/fonts"),
            Path.home() / ".fonts",
            Path.home() / ".local" / "share" / "fonts",
        ]
    return [d for d in dirs if d.is_dir()]


def _scan() -> tuple[tuple, list[Path]]:
    """Every font file under the system dirs, plus a change fingerprint."""
    files: list[Path] = []
    fingerprint: list[tuple[str, int, int]] = []
    for root in _font_dirs():
        for dirpath, _subdirs, names in os.walk(root):
            for name in names:
                if Path(name).suffix.lower() not in _FONT_SUFFIXES:
                    continue
                path = Path(dirpath) / name
                try:
                    stat = path.stat()
                except OSError:
                    continue
                files.append(path)
                fingerprint.append((str(path), stat.st_size, stat.st_mtime_ns))
                if len(files) >= _MAX_FILES:
                    break
    fingerprint.sort()
    return (tuple(fingerprint), files)


# --- sfnt ``name`` table -----------------------------------------------------
#
# Enough of the OpenType spec to read family names: the table directory maps
# tags to offsets, and the name table holds (platform, nameID, string)
# records. ``.ttc`` collections hold several faces back to back.

def _face_family(data: bytes, offset: int) -> str | None:
    if offset + 12 > len(data):
        return None
    (num_tables,) = struct.unpack_from(">H", data, offset + 4)
    name_offset = name_length = None
    for index in range(num_tables):
        record = offset + 12 + index * 16
        if record + 16 > len(data):
            break
        tag = data[record:record + 4]
        _checksum, table_offset, length = struct.unpack_from(">III", data, record + 4)
        if tag == b"name":
            name_offset, name_length = table_offset, length
            break
    if name_offset is None or name_offset + 6 > len(data):
        return None
    name_end = min(len(data), name_offset + (name_length or 0))
    _format, count, string_offset = struct.unpack_from(">HHH", data, name_offset)
    records_at = name_offset + 6
    best: tuple[tuple[int, int, int], str] | None = None
    for index in range(count):
        record = records_at + index * 12
        if record + 12 > name_end:
            break
        platform, _encoding, language, name_id, length, string_at = struct.unpack_from(
            ">HHHHHH", data, record
        )
        if name_id not in (1, 16):
            continue
        start = name_offset + string_offset + string_at
        raw = data[start:start + length]
        if not raw:
            continue
        if platform in (0, 3):
            try:
                text = raw.decode("utf-16-be")
            except (UnicodeDecodeError, ValueError):
                continue
        else:  # platform 1: Macintosh — Roman script in practice
            try:
                text = raw.decode("mac_roman")
            except (UnicodeDecodeError, ValueError):
                text = raw.decode("latin-1", "ignore")
        text = text.strip().strip("\x00").strip()
        if not text:
            continue
        # Prefer the Typographic Family (16) over the legacy one (1), then
        # Windows English strings, then any other Unicode/Mac string.
        platform_rank = (
            0 if (platform == 3 and language == 0x0409)
            else 1 if platform == 3
            else 2 if platform == 0
            else 3
        )
        score = (0 if name_id == 16 else 1, platform_rank, index)
        if best is None or score < best[0]:
            best = (score, text)
    return best[1] if best else None


def _families_in(data: bytes) -> list[str]:
    if data[:4] == b"ttcf" and len(data) >= 12:
        (count,) = struct.unpack_from(">I", data, 8)
        families = []
        for index in range(count):
            at = 4 + index * 4 + 8
            if at + 4 > len(data):
                break
            (face_offset,) = struct.unpack_from(">I", data, at)
            family = _face_family(data, face_offset)
            if family:
                families.append(family)
        return families
    family = _face_family(data, 0)
    return [family] if family else []


def _registry_fallback() -> list[str]:
    """Windows registry font names — only when no font file could be read."""
    if sys.platform != "win32":
        return []
    try:
        import winreg
    except ImportError:  # pragma: no cover - non-Windows Python
        return []
    names: list[str] = []
    suffixes = (" (TrueType)", " (OpenType)")
    fonts_key = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"
    for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        key_path = fonts_key
        try:
            with winreg.OpenKey(hive, key_path) as key:
                index = 0
                while True:
                    try:
                        value_name, _value, _kind = winreg.EnumValue(key, index)
                    except OSError:
                        break
                    index += 1
                    name = value_name.strip()
                    for suffix in suffixes:
                        if name.endswith(suffix):
                            name = name[: -len(suffix)].strip()
                            break
                    if name:
                        names.append(name)
        except OSError:
            continue
    return names


def list_system_fonts() -> list[str]:
    """Sorted, de-duplicated family names of the fonts installed here."""
    global _cache
    fingerprint, files = _scan()
    if _cache is not None and _cache[0] == fingerprint:
        return list(_cache[1])

    seen: dict[str, str] = {}
    for path in files:
        try:
            data = path.read_bytes()
        except OSError:
            continue
        for family in _families_in(data):
            seen.setdefault(family.lower(), family)

    if not seen:
        for family in _registry_fallback():
            seen.setdefault(family.lower(), family)

    fonts = sorted(seen.values(), key=str.lower)
    _cache = (fingerprint, fonts)
    return list(fonts)
