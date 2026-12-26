"""Sermons: build a talk slide by slide, then project it like any deck."""

from __future__ import annotations

SLIDES = [
    {"heading": "Introduction", "body": "Line one\nLine two", "notes": "Say hello"},
    {"heading": "Point 1", "body": "Big idea", "notes": ""},
]


def test_create_and_list_sermons(client, make_sermon):
    sermon = make_sermon()
    assert sermon["slide_count"] == 2
    assert sermon["speaker"] == "Pastor Test"
    listed = client.get("/api/sermons").json()["sermons"]
    assert [item["title"] for item in listed] == ["Test Sermon"]


def test_sermon_slides_round_trip(client, make_sermon):
    """Headings, bodies and notes survive a save → read cycle untouched."""
    sermon = make_sermon()
    fetched = client.get(f"/api/sermons/{sermon['id']}").json()
    assert fetched["slides"] == SLIDES
    assert fetched["title"] == "Test Sermon"


def test_update_sermon(client, make_sermon):
    sermon = make_sermon()
    response = client.patch(
        f"/api/sermons/{sermon['id']}",
        json={
            "title": "Renamed Talk",
            "speaker": None,
            "slides": [{"heading": "Only", "body": "One slide", "notes": ""}],
        },
    )
    assert response.status_code == 200
    assert response.json()["title"] == "Renamed Talk"
    assert response.json()["slide_count"] == 1
    assert response.json()["speaker"] is None


def test_delete_sermon(client, make_sermon):
    sermon = make_sermon()
    assert client.delete(f"/api/sermons/{sermon['id']}").status_code == 200
    assert client.get("/api/sermons").json()["sermons"] == []
    assert client.get(f"/api/sermons/{sermon['id']}").status_code == 404


def test_sermon_validation(client):
    # empty title
    assert (
        client.post("/api/sermons", json={"title": "", "slides": SLIDES}).status_code
        == 422
    )
    # no slides at all
    assert (
        client.post(
            "/api/sermons", json={"title": "No slides", "slides": []}
        ).status_code
        == 422
    )
    # slides are required
    assert client.post("/api/sermons", json={"title": "Missing"}).status_code == 422


def test_unknown_sermon_is_404(client):
    assert client.get("/api/sermons/999").status_code == 404
    assert client.delete("/api/sermons/999").status_code == 404
    assert (
        client.patch(
            "/api/sermons/999", json={"title": "x", "slides": SLIDES}
        ).status_code
        == 404
    )


def test_load_sermon_into_the_presenter(client, make_sermon):
    sermon = make_sermon()
    state = client.post(
        "/api/present/load", json={"kind": "sermon", "sermon_id": sermon["id"]}
    ).json()
    assert state["source_kind"] == "sermon"
    assert state["title"] == "Test Sermon"
    assert state["total"] == 2
    assert state["slide_index"] == 0

    first = state["deck"]["slides"][0]
    assert first["kind"] == "sermon"
    assert first["reference"] == "Introduction"  # heading = on-screen label
    assert first["lines"] == ["Line one", "Line two"]
    assert first["notes"] == "Say hello"  # rides along for the control screen
    assert first["verses"] == []

    # stepping works and clamps like every other deck
    state = client.post("/api/present/state", json={"slide_index": 99}).json()
    assert state["slide_index"] == 1


def test_empty_body_lines_are_trimmed(client, make_sermon):
    sermon = make_sermon(
        title="Trimmed", slides=[{"heading": "H", "body": "\n  Hello  \n\n", "notes": ""}]
    )
    state = client.post(
        "/api/present/load", json={"kind": "sermon", "sermon_id": sermon["id"]}
    ).json()
    assert state["deck"]["slides"][0]["lines"] == ["  Hello"]


def test_load_sermon_errors(client, make_sermon):
    # no id
    assert client.post("/api/present/load", json={"kind": "sermon"}).status_code == 422
    # missing sermon
    assert (
        client.post(
            "/api/present/load", json={"kind": "sermon", "sermon_id": 999}
        ).status_code
        == 404
    )
    # unknown kind is still rejected
    assert client.post("/api/present/load", json={"kind": "banana"}).status_code == 422


def test_sermon_preview_matches_the_output(client, make_sermon):
    sermon = make_sermon()
    preview = client.get(f"/api/sermons/{sermon['id']}/preview").json()
    assert preview["title"] == "Test Sermon"
    assert preview["total"] == 2
    assert preview["slides"][0]["reference"] == "Introduction"
    assert preview["slides"][0]["notes"] == "Say hello"


def test_sermon_text_size_round_trip(client):
    """Per-sermon text size: set it, clear it, and validate the range."""
    slides = [{"heading": "", "body": "Words", "notes": ""}]
    created = client.post(
        "/api/sermons", json={"title": "Sized Talk", "text_size": 130, "slides": slides}
    ).json()
    assert created["text_size"] == 130

    cleared = client.patch(
        f"/api/sermons/{created['id']}",
        json={"title": "Sized Talk", "text_size": None, "slides": slides},
    ).json()
    assert cleared["text_size"] is None

    assert (
        client.post(
            "/api/sermons",
            json={"title": "Bad", "text_size": 501, "slides": slides},
        ).status_code
        == 422
    )


def test_sermon_slides_carry_per_slide_look_to_the_deck(
    client, make_sermon, upload_background
):
    """Each sermon slide keeps its own size/font/background, only real
    overrides are stored, and the projected deck shows the same look."""
    background = upload_background(name="Stained glass")
    sermon = make_sermon(
        title="Styled Talk",
        slides=[
            {
                "heading": "One",
                "body": "Words",
                "notes": "",
                "text_size": 150,
                "font": "Verdana",
                "background_id": background["id"],
            },
            {"heading": "Two", "body": "More", "notes": ""},
        ],
    )
    stored = sermon["slides"]
    assert stored[0]["text_size"] == 150
    assert stored[0]["font"] == "Verdana"
    # unset overrides are not stored at all — the content shape is unchanged
    assert "text_size" not in stored[1]
    assert set(stored[1]) == {"heading", "body", "notes"}

    state = client.post(
        "/api/present/load", json={"kind": "sermon", "sermon_id": sermon["id"]}
    ).json()
    first, second = state["deck"]["slides"]
    assert first["text_size"] == 150
    assert first["font"] == "Verdana"
    assert first["background"]["id"] == background["id"]
    assert first["background"]["media_type"] == "image"
    assert "text_size" not in second
    assert "background" not in second

    # the same validation the lyric side uses
    assert (
        client.post(
            "/api/sermons",
            json={"title": "Bad", "slides": [{"body": "x", "font": 'Evil"Font'}]},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/sermons/{sermon['id']}",
            json={"title": "Styled Talk", "slides": [{"body": "x", "text_size": 10}]},
        ).status_code
        == 422
    )
