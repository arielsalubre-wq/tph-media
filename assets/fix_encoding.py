"""Repair double-encoded UTF-8 text (mojibake) across the source tree.

Some files were saved once with their UTF-8 bytes read as cp1252, so a
proper em dash appears as "—". This walks every text file, and for each
run of non-ASCII characters tries to walk the damage back: re-encode the
characters to the bytes they came from, then decode those bytes as UTF-8.
Only runs that decode cleanly are rewritten, so correct text is untouched.
"""

from __future__ import annotations

import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXTS = (".html", ".css", ".js", ".py", ".json", ".bat", ".spec", ".md", ".txt")
SKIP = ("build", "dist", "__pycache__", ".git", "fix_encoding")

# cp1252 bytes that latin-1 does not map (0x80-0x9F range extras)
CP1252 = {
    0x80: "€", 0x82: "‚", 0x83: "ƒ", 0x84: "„", 0x85: "…",
    0x86: "†", 0x87: "‡", 0x88: "ˆ", 0x89: "‰", 0x8A: "Š",
    0x8B: "‹", 0x8C: "Œ", 0x8E: "Ž", 0x91: "‘", 0x92: "’",
    0x93: "“", 0x94: "”", 0x95: "•", 0x96: "–", 0x97: "—",
    0x98: "˜", 0x99: "™", 0x9A: "š", 0x9B: "›", 0x9C: "œ",
    0x9E: "ž", 0x9F: "Ÿ",
}
REVERSE = {v: k for k, v in CP1252.items()}


def unmojibake(text: str) -> tuple[str, int]:
    """Return (text, replacements) with each recoverable run decoded."""
    out: list[str] = []
    changed = 0
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ord(ch) < 128:
            out.append(ch)
            i += 1
            continue
        j = i
        while j < n and ord(text[j]) >= 128:
            j += 1
        run = text[i:j]
        buf = bytearray()
        ok = True
        for c in run:
            code = ord(c)
            if code < 0x100:
                buf.append(code)
            elif c in REVERSE:
                buf.append(REVERSE[c])
            else:
                ok = False
                break
        if ok:
            try:
                decoded = buf.decode("utf-8")
            except (UnicodeDecodeError, ValueError):
                decoded = None
            # only treat it as damage if the run really contained the
            # tell-tale leading mojibake characters
            if decoded is not None and run[0] in ("â", "Ã", "Â"):
                out.append(decoded)
                changed += 1
                i = j
                continue
        out.append(run)
        i = j
    return "".join(out), changed


def main() -> int:
    total = 0
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP]
        for name in filenames:
            if not name.endswith(EXTS):
                continue
            path = os.path.join(dirpath, name)
            try:
                with open(path, "rb") as fh:
                    raw = fh.read()
                text = raw.decode("utf-8")
            except (UnicodeDecodeError, OSError):
                continue
            fixed, count = unmojibake(text)
            if count and fixed != text:
                with open(path, "wb") as fh:
                    fh.write(fixed.encode("utf-8"))
                rel = os.path.relpath(path, ROOT)
                print(f"fixed {count} run(s): {rel}")
                total += count
    print(f"done: {total} run(s) repaired")
    return 0


if __name__ == "__main__":
    sys.exit(main())
