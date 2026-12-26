"""Backgrounds: upload, loop/speed settings, validation, deletion."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models import Background
from tests.conftest import TINY_MP4, TINY_PNG


def _stored_path(settings: Settings, filename: str) -> Path:
    return Path(settings.media_dir) / "backgrounds" / filename


def test_powerpoint_slides_have_their_own_source_filter(app, client, upload_background):
    upload_background(name="Sunrise")
    with app.state.db.session() as session:
        session.add(
            Background(
                name="Deck - 1 Title",
                filename="deck-slide.jpg",
                media_type="image",
                loop=False,
                source="pptx",
            )
        )
        session.commit()

    slides = client.get("/api/backgrounds?source=pptx").json()["backgrounds"]
    assert [row["name"] for row in slides] == ["Deck - 1 Title"]
    assert all(row["source"] == "pptx" and not row["as_background"] for row in slides)

    library = client.get("/api/backgrounds?source=library").json()["backgrounds"]
    assert [row["name"] for row in library] == ["Sunrise"]


def test_upload_image_gets_image_defaults(upload_background, settings: Settings):
    bg = upload_background(name="Sunrise")
    assert bg["media_type"] == "image"
    assert bg["loop"] is True
    assert bg["speed"] == settings.image_speed  # zoom seconds, not a rate
    assert bg["url"].startswith("/media/backgrounds/")
    assert _stored_path(settings, bg["filename"]).is_file()


def test_upload_video_gets_video_defaults(upload_background, settings: Settings):
    bg = upload_background("clip.mp4", TINY_MP4, name="Motion")
    assert bg["media_type"] == "video"
    assert bg["speed"] == settings.video_speed  # 1x = normal
    assert _stored_path(settings, bg["filename"]).is_file()


def test_loop_and_speed_can_be_set_on_upload(upload_background):
    bg = upload_background("still.png", TINY_PNG, loop=False, speed=45)
    assert bg["loop"] is False
    assert bg["speed"] == 45


def test_unsupported_file_type_is_rejected(client):
    response = client.post(
        "/api/backgrounds?filename=evil.exe", content=b"MZ nonsense"
    )
    assert response.status_code == 422
    assert "not a supported background" in response.json()["detail"]


def test_empty_upload_is_rejected(client):
    response = client.post("/api/backgrounds?filename=none.png", content=b"")
    assert response.status_code == 422


def test_patch_name_loop_and_speed(client, upload_background):
    bg = upload_background()

    patched = client.patch(
        f"/api/backgrounds/{bg['id']}", json={"name": "New name", "loop": False}
    ).json()
    assert patched["name"] == "New name"
    assert patched["loop"] is False

    patched = client.patch(f"/api/backgrounds/{bg['id']}", json={"speed": 90}).json()
    assert patched["speed"] == 90


def test_speed_patch_reaches_the_live_and_staged_decks(
    client, app, upload_background
):
    """Speeding up a background clip reaches the decks already showing it:
    their frozen background copies are refreshed in place, so the
    projector's next poll applies the new rate without a re-cue."""
    import json

    from app.models import PresentState

    video = upload_background("clip.mp4", TINY_MP4)
    frozen = {**video, "speed": 1.0, "loop": True}
    deck = {"slides": [{"kind": "lyric", "lines": ["x"], "background": dict(frozen)}]}
    staged = {
        "deck": {"slides": [{"kind": "lyric", "lines": ["y"], "background": dict(frozen)}]},
        "background": dict(frozen),
    }
    with app.state.db.session() as session:
        state = session.get(PresentState, 1) or PresentState(id=1)
        state.deck = json.dumps(deck)
        state.staged = json.dumps(staged)
        session.add(state)
        session.commit()

    patched = client.patch(
        f"/api/backgrounds/{video['id']}", json={"speed": 2.5, "loop": False}
    ).json()
    assert patched["speed"] == 2.5

    state = client.get("/api/present/state").json()
    live_bg = state["deck"]["slides"][0]["background"]
    assert live_bg["speed"] == 2.5
    assert live_bg["loop"] is False
    staged_bg = state["staged"]["deck"]["slides"][0]["background"]
    assert staged_bg["speed"] == 2.5
    assert state["staged"]["background"]["speed"] == 2.5


def test_speed_bounds_are_per_media_type(client, upload_background):
    image = upload_background()
    video = upload_background("clip.mp4", TINY_MP4)

    # an image speed is seconds — 0.5 s makes no sense and is refused
    assert client.patch(
        f"/api/backgrounds/{image['id']}", json={"speed": 0.5}
    ).status_code == 422
    # a video rate of 12x is refused, 0.5x is fine
    assert client.patch(
        f"/api/backgrounds/{video['id']}", json={"speed": 12}
    ).status_code == 422
    ok = client.patch(f"/api/backgrounds/{video['id']}", json={"speed": 0.5}).json()
    assert ok["speed"] == 0.5


def test_only_short_clips_are_offered_as_a_background(
    client, upload_background
):
    """A background video has to be short enough to loop behind the words.

    Past MAX_BACKGROUND_SECONDS it is still a clip — the Videos library and
    Present ▸ Video keep it — but the Backgrounds tab and every background
    picker drop it.
    """
    from app.services.media import MAX_BACKGROUND_SECONDS

    photo = upload_background()
    short = upload_background("short.mp4", TINY_MP4, name="Short", duration=30)
    long = upload_background(
        "long.mp4", TINY_MP4, name="Long", duration=MAX_BACKGROUND_SECONDS + 60
    )

    assert short["duration"] == 30
    assert short["as_background"] is True
    assert long["duration"] == MAX_BACKGROUND_SECONDS + 60
    assert long["as_background"] is False
    assert photo["as_background"] is True

    # what the Backgrounds tab and the background pickers ask for
    library = client.get("/api/backgrounds?source=library").json()["backgrounds"]
    assert {row["id"] for row in library} == {photo["id"], short["id"]}

    # what the Videos tab asks for: every clip, any length
    clips = client.get("/api/backgrounds?kind=video").json()["backgrounds"]
    assert {row["id"] for row in clips} == {short["id"], long["id"]}


def test_a_clip_of_unknown_length_stays_a_background_until_measured(
    client, upload_background
):
    """Rows written before lengths were recorded must not vanish — the
    Backgrounds tab measures them once and writes the answer back."""
    mystery = upload_background("mystery.mp4", TINY_MP4, name="Mystery")
    assert mystery["duration"] is None
    assert mystery["as_background"] is True
    library = client.get("/api/backgrounds?source=library").json()["backgrounds"]
    assert mystery["id"] in {row["id"] for row in library}

    # measured later (a long one): the rule now applies and it drops out
    client.patch(f"/api/backgrounds/{mystery['id']}", json={"duration": 600})
    library = client.get("/api/backgrounds?source=library").json()["backgrounds"]
    assert mystery["id"] not in {row["id"] for row in library}
    assert mystery["id"] in {
        row["id"] for row in client.get("/api/backgrounds?kind=video").json()["backgrounds"]
    }


def test_a_photo_has_no_length_even_if_the_client_sends_one(
    client, upload_background
):
    photo = upload_background(duration=99)
    assert photo["duration"] is None
    assert photo["as_background"] is True


def test_kind_filter_separates_photos_from_clips(client, upload_background):
    """Backgrounds asks for kind=image, Videos for kind=video — and a clip
    imported from Present ▸ Video belongs to the video library too."""
    photo = upload_background()
    clip = upload_background("clip.mp4", TINY_MP4)
    queued = client.post(
        "/api/backgrounds?filename=queued.mp4&name=From Present&source=queue",
        content=TINY_MP4,
    )
    assert queued.status_code == 201, queued.text
    queued_id = queued.json()["id"]

    images = client.get("/api/backgrounds?kind=image").json()["backgrounds"]
    videos = client.get("/api/backgrounds?kind=video").json()["backgrounds"]
    assert [row["id"] for row in images] == [photo["id"]]
    # the one video library holds both groups
    assert {row["id"] for row in videos} == {clip["id"], queued_id}

    # source and kind are independent and stack
    library_clips = client.get(
        "/api/backgrounds?source=library&kind=video"
    ).json()["backgrounds"]
    assert [row["id"] for row in library_clips] == [clip["id"]]
    queued_clips = client.get(
        "/api/backgrounds?source=queue&kind=video"
    ).json()["backgrounds"]
    assert [row["id"] for row in queued_clips] == [queued_id]

    # an unknown medium is a client mistake, not an empty library
    assert client.get("/api/backgrounds?kind=banana").status_code == 422


def test_bulk_delete_skips_rows_already_gone(client, upload_background, settings: Settings):
    first = upload_background(name="One")
    second = upload_background(name="Two", filename="two.png")
    assert client.delete(f"/api/backgrounds/{first['id']}").status_code == 200

    response = client.post(
        "/api/backgrounds/bulk-delete",
        json={"ids": [first["id"], second["id"]]},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["deleted"] == 1
    assert body["missing"] == 1
    assert not _stored_path(settings, second["filename"]).exists()
    assert client.get("/api/backgrounds?source=library").json()["backgrounds"] == []


def test_delete_removes_row_and_file(client, upload_background, settings: Settings):
    bg = upload_background()
    path = _stored_path(settings, bg["filename"])
    assert path.is_file()

    assert client.delete(f"/api/backgrounds/{bg['id']}").status_code == 200
    assert not path.is_file()
    assert client.get("/api/backgrounds").json()["backgrounds"] == []
    assert client.delete(f"/api/backgrounds/{bg['id']}").status_code == 404


def test_deleting_the_live_background_clears_the_screen(
    client, upload_background
):
    bg = upload_background()
    state = client.post("/api/present/state", json={"background_id": bg["id"]}).json()
    assert state["background"]["id"] == bg["id"]

    client.delete(f"/api/backgrounds/{bg['id']}")
    state = client.get("/api/present/state").json()
    assert state["background"] is None


def test_uploaded_file_is_served_from_media(client, upload_background):
    bg = upload_background()
    response = client.get(bg["url"])
    assert response.status_code == 200
    assert response.content[:4] == TINY_PNG[:4]


def test_builtin_pack_is_seeded_served_and_protected(settings: Settings):
    """The shipped gradient pack joins the library as normal media.

    Its artwork is generated (there is no file under media/), it is served
    from the built-in route, and it cannot be deleted like an import.
    """
    from app.services.builtin_backgrounds import BUILTIN_SPECS

    shipped = settings.model_copy(update={"builtin_backgrounds": True})
    with TestClient(create_app(shipped)) as client:
        rows = client.get("/api/backgrounds?source=library").json()["backgrounds"]
        builtins = [row for row in rows if row["builtin"]]
        assert len(builtins) == len(BUILTIN_SPECS)
        assert {row["name"] for row in builtins} >= {"Aurora Halo", "Midnight Moon"}

        first = builtins[0]
        assert first["url"].startswith("/api/backgrounds/builtin/")
        assert first["source"] == "library"
        assert first["as_background"] is True
        picture = client.get(first["url"])
        assert picture.status_code == 200
        assert picture.headers["content-type"].startswith("image/svg+xml")
        assert picture.content.startswith(b"<svg")

        # unknown artwork is a 404, not an empty picture
        assert client.get("/api/backgrounds/builtin/nope.svg").status_code == 404

        # shipped entries are protected from both delete paths
        assert client.delete(f"/api/backgrounds/{first['id']}").status_code == 409
        bulk = client.post(
            "/api/backgrounds/bulk-delete", json={"ids": [first["id"]]}
        ).json()
        assert bulk["deleted"] == 0
        assert bulk["protected"] == 1

        # …and a restart does not duplicate them
        assert len(client.get("/api/backgrounds").json()["backgrounds"]) == len(
            BUILTIN_SPECS
        )
