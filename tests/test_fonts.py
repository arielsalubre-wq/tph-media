"""Imported fonts: upload, list, @font-face styles, delete — plus the
installed-fonts list the editors now offer instead.

On the endpoint side the fonts are ordinary stored files; on the
system side the family names are read out of the font files installed
on the computer itself.
"""

from __future__ import annotations

import struct

# A plausible TrueType header — the app stores bytes, it never parses them.
FAKE_TTF = b"\x00\x01\x00\x00" + b"\x00" * 128


def test_import_and_list_fonts(client):
    response = client.post(
        "/api/fonts?filename=Recursive-Regular.ttf", content=FAKE_TTF
    )
    assert response.status_code == 201, response.text
    font = response.json()
    assert font["family"] == "Recursive-Regular"
    assert font["size"] == len(FAKE_TTF)
    assert font["url"].startswith("/media/fonts/")

    listed = client.get("/api/fonts").json()["fonts"]
    assert [item["family"] for item in listed] == ["Recursive-Regular"]


def test_import_with_an_explicit_family(client):
    response = client.post(
        "/api/fonts?filename=cool%20font.woff2&family=Cool%20Font",
        content=FAKE_TTF,
    )
    assert response.status_code == 201
    assert response.json()["family"] == "Cool Font"


def test_styles_expose_font_face_and_the_file_is_served(client):
    font = client.post(
        "/api/fonts?filename=Demo.ttf", content=FAKE_TTF
    ).json()

    styles = client.get("/api/fonts/styles")
    assert styles.status_code == 200
    assert styles.headers["content-type"].startswith("text/css")
    assert "@font-face" in styles.text
    assert 'font-family: "Demo"' in styles.text
    assert f'url("/media/fonts/{font["filename"]}")' in styles.text
    assert 'format("truetype")' in styles.text

    # the file itself is served through the media mount
    assert client.get(font["url"]).status_code == 200


def test_font_validation(client):
    # wrong extension
    assert (
        client.post("/api/fonts?filename=notes.txt", content=b"x").status_code
        == 422
    )
    # empty file
    assert (
        client.post("/api/fonts?filename=Real.ttf", content=b"").status_code
        == 422
    )
    # duplicate family (different file, same family name)
    assert (
        client.post("/api/fonts?filename=One.ttf", content=FAKE_TTF).status_code
        == 201
    )
    conflict = client.post("/api/fonts?filename=Two.ttf&family=One", content=FAKE_TTF)
    assert conflict.status_code == 409


def test_delete_font_removes_row_and_file(client):
    font = client.post("/api/fonts?filename=Gone.ttf", content=FAKE_TTF).json()

    assert client.delete(f"/api/fonts/{font['id']}").status_code == 200
    assert client.get("/api/fonts").json()["fonts"] == []
    assert client.get(font["url"]).status_code == 404
    assert client.delete(f"/api/fonts/{font['id']}").status_code == 404


def _font_with_names(names: dict[int, str]) -> bytes:
    """A minimal sfnt whose only table is a name table with the given IDs."""
    strings = b""
    records = b""
    for name_id, text in names.items():
        encoded = text.encode("utf-16-be")
        records += struct.pack(">HHHHHH", 3, 1, 0x0409, name_id, len(encoded), len(strings))
        strings += encoded
    name_table = struct.pack(">HHH", 0, len(names), 6 + len(records)) + records + strings
    header = struct.pack(">IHHHH", 0x00010000, 1, 0, 0, 0)
    record = b"name" + struct.pack(">III", 0, len(header) + 16, len(name_table))
    return header + record + name_table


def test_system_font_name_table_prefers_typographic_family():
    from app.services.system_fonts import _families_in

    data = _font_with_names({1: "Legacy Family", 16: "Preferred Family"})
    assert _families_in(data) == ["Preferred Family"]
    assert _families_in(_font_with_names({1: "Only Legacy"})) == ["Only Legacy"]
    assert _families_in(b"not a font at all") == []


def test_system_fonts_endpoint_lists_installed_families(client):
    response = client.get("/api/fonts/system")
    assert response.status_code == 200, response.text
    fonts = response.json()["fonts"]
    assert all(isinstance(family, str) and family.strip() for family in fonts)
    # sorted case-insensitively, no duplicates under any casing
    assert fonts == sorted(fonts, key=str.lower)
    assert len({family.lower() for family in fonts}) == len(fonts)
