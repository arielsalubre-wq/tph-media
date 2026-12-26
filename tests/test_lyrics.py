"""Lyrics: CRUD, validation and slide building."""

from __future__ import annotations


def test_create_list_and_get(client, make_lyric):
    created = make_lyric(title="Amazing Grace")
    assert created["title"] == "Amazing Grace"

    listed = client.get("/api/lyrics").json()["lyrics"]
    assert [item["title"] for item in listed] == ["Amazing Grace"]

    fetched = client.get(f"/api/lyrics/{created['id']}").json()
    assert fetched["author"] == "Author"
    assert "[Chorus]" in fetched["lyrics"]


def test_title_is_required(client):
    response = client.post("/api/lyrics", json={"title": "", "lyrics": ""})
    assert response.status_code == 422


def test_update_and_delete(client, make_lyric):
    lyric = make_lyric(title="Old Title")
    updated = client.patch(
        f"/api/lyrics/{lyric['id']}",
        json={"title": "New Title", "author": None, "lyrics": "[Verse 1]\nHi"},
    ).json()
    assert updated["title"] == "New Title"
    assert updated["author"] is None

    assert client.delete(f"/api/lyrics/{lyric['id']}").status_code == 200
    assert client.get(f"/api/lyrics/{lyric['id']}").status_code == 404


def test_missing_lyric_is_404(client):
    assert client.get("/api/lyrics/999").status_code == 404
    assert client.delete("/api/lyrics/999").status_code == 404


def test_sections_become_slides(client, make_lyric):
    lyric = make_lyric(
        title="Test Song",
        lyrics="[Verse 1]\nA\nB\n\n[Chorus]\nC\nD\nE",
    )
    payload = client.get(f"/api/lyrics/{lyric['id']}/slides").json()
    assert payload["total"] == 2
    assert payload["slides"][0]["reference"] == "Verse 1"
    assert payload["slides"][0]["lines"] == ["A", "B"]
    assert payload["slides"][1]["reference"] == "Chorus"
    assert payload["slides"][1]["lines"] == ["C", "D", "E"]


def test_long_sections_split_by_lines_per_slide(client, make_lyric):
    lyric = make_lyric(title="Long", lyrics="[Verse 1]\n1\n2\n3\n4\n5\n6\n7")
    payload = client.get(
        f"/api/lyrics/{lyric['id']}/slides?lines_per_slide=3"
    ).json()
    assert payload["total"] == 3
    assert payload["slides"][0]["lines"] == ["1", "2", "3"]
    # continuation slides carry no repeated label
    assert payload["slides"][1]["reference"] == ""


def test_lyric_without_markers_still_makes_a_slide(client, make_lyric):
    lyric = make_lyric(title="Plain", lyrics="Just a line\nand another")
    payload = client.get(f"/api/lyrics/{lyric['id']}/slides").json()
    assert payload["total"] == 1
    assert payload["slides"][0]["reference"] == "Plain"
    assert payload["slides"][0]["lines"] == ["Just a line", "and another"]


def test_empty_lyric_makes_one_empty_slide(client, make_lyric):
    lyric = make_lyric(title="Empty", lyrics="")
    payload = client.get(f"/api/lyrics/{lyric['id']}/slides").json()
    assert payload["total"] == 1
    assert payload["slides"][0]["lines"] == []


def test_per_song_lines_override_reaches_preview_and_presenter(client, make_lyric):
    lyric = make_lyric(title="T", lyrics="[Verse 1]\nA\nB\nC\nD")
    # app default (5): the whole section stays on one slide
    assert client.get(f"/api/lyrics/{lyric['id']}/slides").json()["total"] == 1

    patched = client.patch(
        f"/api/lyrics/{lyric['id']}",
        json={
            "title": "T",
            "author": None,
            "lyrics": lyric["lyrics"],
            "lines_per_slide": 1,
        },
    ).json()
    assert patched["lines_per_slide"] == 1

    # preview now splits per line …
    preview = client.get(f"/api/lyrics/{lyric['id']}/slides").json()
    assert preview["total"] == 4
    # … but an explicit query parameter still wins …
    assert (
        client.get(f"/api/lyrics/{lyric['id']}/slides?lines_per_slide=2").json()[
            "total"
        ]
        == 2
    )
    # … and so does the override on the presenter
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    assert state["total"] == 4


def test_song_override_validates_and_clears(client, make_lyric):
    lyric = make_lyric(title="T", lyrics="[Verse]\nA")
    base = {"title": "T", "author": None, "lyrics": lyric["lyrics"]}

    assert (
        client.patch(
            f"/api/lyrics/{lyric['id']}",
            json={**base, "lines_per_slide": 0},
        ).status_code
        == 422
    )
    cleared = client.patch(
        f"/api/lyrics/{lyric['id']}",
        json={**base, "lines_per_slide": None},
    ).json()
    assert cleared["lines_per_slide"] is None


def test_existing_database_gains_the_column(tmp_path):
    """create_all() never alters tables — ensure_columns() does."""
    from sqlalchemy import create_engine, inspect, text

    from app.database import ensure_columns

    engine = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE lyrics (id INTEGER PRIMARY KEY, title TEXT NOT NULL,"
                " author TEXT, lyrics TEXT, created_at DATETIME, updated_at DATETIME)"
            )
        )
        connection.execute(
            text(
                "CREATE TABLE present_state (id INTEGER PRIMARY KEY,"
                " source_kind TEXT, title TEXT, reference TEXT, version_code TEXT,"
                " deck TEXT, slide_index INTEGER, blank BOOLEAN,"
                " background_id INTEGER, updated_at DATETIME)"
            )
        )
        connection.execute(
            text(
                "CREATE TABLE sermons (id INTEGER PRIMARY KEY, title TEXT NOT NULL,"
                " speaker TEXT, slides TEXT, created_at DATETIME, updated_at DATETIME)"
            )
        )

    ensure_columns(engine)
    inspector = inspect(engine)
    lyric_cols = {column["name"] for column in inspector.get_columns("lyrics")}
    sermon_cols = {column["name"] for column in inspector.get_columns("sermons")}
    state_cols = {column["name"] for column in inspector.get_columns("present_state")}
    assert "lines_per_slide" in lyric_cols
    assert "text_size" in lyric_cols
    assert "section_styles" in lyric_cols
    assert "editor_state" in lyric_cols
    assert "text_size" in sermon_cols
    assert "source_id" in state_cols
    assert "font_scale" in state_cols
    ensure_columns(engine)  # idempotent — a second run changes nothing


def test_lyric_text_size_round_trip_and_validation(client):
    """Per-song text size: set it, clear it back to the app default, and
    reject sizes outside 50–200%."""
    base = {"title": "Sized Song", "lyrics": "[Verse 1]\nLine"}
    created = client.post("/api/lyrics", json={**base, "text_size": 125}).json()
    assert created["text_size"] == 125

    cleared = client.patch(
        f"/api/lyrics/{created['id']}", json={**base, "text_size": None}
    ).json()
    assert cleared["text_size"] is None

    assert (
        client.post("/api/lyrics", json={**base, "text_size": 10}).status_code == 422
    )
    assert (
        client.post("/api/lyrics", json={**base, "text_size": 501}).status_code == 422
    )


def test_section_styles_round_trip_and_validate(client):
    """Per-slide look overrides (size/font/background) save with the lyric,
    survive a reload, and reject anything the output could not render."""
    base = {
        "title": "Styled Song",
        "lyrics": "[Verse 1]\nLine\n\n[Chorus]\nSing",
        "section_styles": [
            {"text_size": 130, "font": "Georgia", "background_id": None},
            {"text_size": None, "font": None, "background_id": None},
        ],
    }
    created = client.post("/api/lyrics", json=base).json()
    assert created["section_styles"][0] == {
        "text_size": 130,
        "font": "Georgia",
        "background_id": None,
    }
    fetched = client.get(f"/api/lyrics/{created['id']}").json()
    assert fetched["section_styles"] == created["section_styles"]

    # an empty font select means "back to the app default"
    cleared = client.patch(
        f"/api/lyrics/{created['id']}",
        json={**base, "section_styles": [{"font": ""}, None]},
    ).json()
    assert cleared["section_styles"][0]["font"] is None
    assert cleared["section_styles"][1] is None

    # invalid values never reach the database
    assert (
        client.post(
            "/api/lyrics",
            json={**base, "section_styles": [{"font": 'Evil"Font'}]},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/lyrics",
            json={**base, "section_styles": [{"text_size": 10}]},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/lyrics",
            json={**base, "section_styles": [{"background_id": 0}]},
        ).status_code
        == 422
    )


def test_section_styles_reach_the_deck_in_order(client, make_lyric, upload_background):
    """Each deck slide carries its section's overrides; a background id is
    swapped for the full background dict, and a dangling id just drops out."""
    background = upload_background(name="Meadow")
    lyric = make_lyric(
        title="Deck Song",
        lyrics="[Verse 1]\nA\n\n[Chorus]\nB",
        section_styles=[
            {"text_size": 130, "font": "Georgia", "background_id": background["id"]},
            {"text_size": 75, "font": None, "background_id": None},
        ],
    )
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    first, second = state["deck"]["slides"]
    assert first["text_size"] == 130
    assert first["font"] == "Georgia"
    assert first["background"]["id"] == background["id"]
    assert first["background"]["media_type"] == "image"
    assert first["background"]["url"].startswith("/media/backgrounds/")
    assert second["text_size"] == 75
    assert "font" not in second
    assert "background" not in second

    # a background deleted after the fact: the override vanishes gracefully
    orphaned = client.patch(
        f"/api/lyrics/{lyric['id']}",
        json={
            "title": lyric["title"],
            "author": lyric["author"],
            "lyrics": lyric["lyrics"],
            "section_styles": [{"background_id": 99_999}, {"background_id": None}],
        },
    ).json()
    assert orphaned["section_styles"][0]["background_id"] == 99_999
    reloaded = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    assert "background" not in reloaded["deck"]["slides"][0]


def test_chunked_sections_share_one_style(client, make_lyric):
    """When lines_per_slide splits a section, every chunk keeps that
    section's look."""
    lyric = make_lyric(
        title="Long Verse",
        lyrics="[Verse 1]\nA\nB\n\n[Chorus]\nC",
        lines_per_slide=1,
        section_styles=[{"text_size": 115}, {"text_size": None}],
    )
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    sizes = [slide.get("text_size") for slide in state["deck"]["slides"]]
    assert sizes == [115, 115, None]


def test_editor_state_round_trip(client, make_lyric):
    """The Song Editor's own JSON (tags, notes, per-slide styles) saves with
    the song, survives a reload, and can be cleared again."""
    lyric = make_lyric(title="Editor Song", lyrics="[Verse 1]\nLine")
    state = {
        "version": 1,
        "tags": ["worship", "fast"],
        "notes": "Cue: chorus after the second verse",
        "slides": [{"style": {"size": 120, "bold": True}}],
        "arrangements": [{"name": "Original", "order": []}],
    }
    saved = client.patch(
        f"/api/lyrics/{lyric['id']}",
        json={
            "title": lyric["title"],
            "author": lyric["author"],
            "lyrics": lyric["lyrics"],
            "editor_state": state,
        },
    ).json()
    assert saved["editor_state"] == state
    assert client.get(f"/api/lyrics/{lyric['id']}").json()["editor_state"] == state

    cleared = client.patch(
        f"/api/lyrics/{lyric['id']}",
        json={
            "title": lyric["title"],
            "author": lyric["author"],
            "lyrics": lyric["lyrics"],
            "editor_state": None,
        },
    ).json()
    assert cleared["editor_state"] is None
