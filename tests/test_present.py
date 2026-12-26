"""The live presentation: load a deck, drive it, keep the screen in sync."""

from __future__ import annotations


def test_initial_state_is_empty(client):
    state = client.get("/api/present/state").json()
    assert state["source_kind"] == "none"
    assert state["total"] == 0
    assert state["slide_index"] == 0
    assert state["blank"] is False
    assert state["background"] is None


def test_load_lyric_and_step_through(client, make_lyric):
    lyric = make_lyric(
        title="Test Song", lyrics="[Verse 1]\nA\nB\n\n[Chorus]\nC\nD"
    )
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    assert state["source_kind"] == "lyric"
    assert state["title"] == "Test Song"
    assert state["total"] == 2
    assert state["slide_index"] == 0
    assert state["blank"] is False

    state = client.post("/api/present/state", json={"slide_index": 1}).json()
    assert state["slide_index"] == 1

    # clamped at both ends — never falls off the deck
    state = client.post("/api/present/state", json={"slide_index": 99}).json()
    assert state["slide_index"] == 1
    state = client.post("/api/present/state", json={"slide_index": 0}).json()
    assert state["slide_index"] == 0


def test_load_lyric_with_arrangement(client, make_lyric):
    """A saved arrangement projects its own ordered subset of the song."""
    lyric = make_lyric(
        lyrics="[Verse 1]\nA\n\n[Verse 2]\nB\n\n[Chorus]\nC",
        editor_state={"arrangements": [{"name": "Short", "order": [2, 0]}]},
    )
    state = client.post(
        "/api/present/load",
        json={"kind": "lyric", "lyric_id": lyric["id"], "arrangement": 0},
    ).json()
    assert state["source_kind"] == "lyric"
    assert state["total"] == 2
    lines = [slide["lines"] for slide in state["deck"]["slides"]]
    assert lines == [["C"], ["A"]]

    # an arrangement with no order (or an unknown index) keeps the full song
    full = client.post(
        "/api/present/load",
        json={"kind": "lyric", "lyric_id": lyric["id"], "arrangement": 99},
    ).json()
    assert full["total"] == 3


def test_state_persists_between_requests(client, make_lyric):
    """The control window and the output window read the same row."""
    lyric = make_lyric(
        lyrics="[Verse 1]\nA\n\n[Verse 2]\nB\n\n[Verse 3]\nC\n\n[Chorus]\nD"
    )
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]})
    client.post("/api/present/state", json={"slide_index": 3, "blank": True})

    state = client.get("/api/present/state").json()
    assert state["slide_index"] == 3
    assert state["blank"] is True


def test_blank_toggle(client, make_lyric):
    lyric = make_lyric()
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]})
    state = client.post("/api/present/state", json={"blank": True}).json()
    assert state["blank"] is True
    state = client.post("/api/present/state", json={"blank": False}).json()
    assert state["blank"] is False


def test_end_live_unloads_the_deck(client, make_lyric):
    lyric = make_lyric()
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]})
    client.post("/api/present/state", json={"blank": True, "clear": True})

    state = client.post("/api/present/end").json()
    assert state["source_kind"] == "none"
    assert state["total"] == 0
    assert state["slide_index"] == 0
    assert state["blank"] is False
    assert state["clear"] is False
    assert state["staged"] is None
    assert state["media"]["playing"] is False


def test_end_live_drops_a_staged_preview(client, make_lyric):
    lyric = make_lyric()
    client.post(
        "/api/present/load",
        json={"kind": "lyric", "lyric_id": lyric["id"], "stage": True},
    )
    state = client.post("/api/present/end").json()
    assert state["staged"] is None
    assert state["total"] == 0


def test_live_load_drops_a_staged_preview(client, make_lyric):
    """Selecting a song after staging a passage must move the centre column to
    the song: a direct-to-live load replaces the deck waiting in preview."""
    first = make_lyric(title="Staged Song", lyrics="[Verse 1]\nOne")
    second = make_lyric(title="Live Song", lyrics="[Verse 1]\nTwo")
    client.post(
        "/api/present/load",
        json={"kind": "lyric", "lyric_id": first["id"], "stage": True},
    )
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": second["id"]}
    ).json()
    assert state["staged"] is None
    assert state["title"] == "Live Song"


def test_partial_update_leaves_other_fields_alone(client, make_lyric, upload_background):
    bg = upload_background()
    lyric = make_lyric()
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]})
    client.post("/api/present/state", json={"background_id": bg["id"]})

    # a blank update must not clear the background (absent key = untouched)
    state = client.post("/api/present/state", json={"blank": True}).json()
    assert state["background"]["id"] == bg["id"]
    assert state["blank"] is True

    # explicit null clears it
    state = client.post("/api/present/state", json={"background_id": None}).json()
    assert state["background"] is None


def test_song_can_be_made_transparent_for_this_presentation(
    client, make_lyric, upload_background
):
    """The drawer checkerboard flags the deck transparent for the session:
    the slides (and the saved song) keep their background, and turning it
    off restores exactly what was there."""
    bg = upload_background()
    lyric = make_lyric(background_id=bg["id"])
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    assert state["deck"]["slides"][0]["background"]["id"] == bg["id"]
    assert "transparent" not in state["deck"]

    state = client.post("/api/present/state", json={"transparent": True}).json()
    assert state["deck"]["transparent"] is True
    # the slides themselves are untouched — only the renderer skips them
    assert state["deck"]["slides"][0]["background"]["id"] == bg["id"]
    # …and the saved song still has its background
    saved = client.get(f"/api/lyrics/{lyric['id']}").json()
    assert saved["background_id"] == bg["id"]

    state = client.post("/api/present/state", json={"transparent": False}).json()
    assert "transparent" not in state["deck"]


def test_transparent_is_songs_only_and_travels_staged_to_live(
    client, make_lyric, import_bible, upload_background
):
    bg = upload_background()
    client.post(
        "/api/present/load",
        json={"kind": "scripture", "reference": "John 3:16"},
    )
    # a passage deck refuses — the checkerboard never even shows for it
    response = client.post("/api/present/state", json={"transparent": True})
    assert response.status_code == 422

    lyric = make_lyric()
    state = client.post(
        "/api/present/load",
        json={"kind": "lyric", "lyric_id": lyric["id"], "stage": True},
    ).json()
    state = client.post("/api/present/state", json={"transparent": True}).json()
    assert state["staged"]["deck"]["transparent"] is True

    state = client.post("/api/present/go-live", json={}).json()
    assert state["deck"]["transparent"] is True

    # picking a background in the drawer turns transparency back off
    state = client.post(
        "/api/present/state", json={"background_id": bg["id"]}
    ).json()
    assert "transparent" not in state["deck"]
    assert state["background"]["id"] == bg["id"]


def test_transparent_survives_a_song_editor_rebuild(client, make_lyric):
    """Saving the song in its editor rebuilds the live deck in place; the
    session transparent flag rides through the rebuild."""
    lyric = make_lyric()
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]})
    client.post("/api/present/state", json={"transparent": True})

    client.patch(f"/api/lyrics/{lyric['id']}", json={"title": "Renamed Song"})

    state = client.get("/api/present/state").json()
    assert state["title"] == "Renamed Song"
    assert state["deck"]["transparent"] is True


def test_unknown_background_is_404(client):
    response = client.post("/api/present/state", json={"background_id": 4321})
    assert response.status_code == 404


def test_load_scripture_passage(client, import_bible):
    import_bible()
    state = client.post(
        "/api/present/load",
        json={"kind": "scripture", "reference": "John 3:16-17",
              "verses_per_slide": 2},
    ).json()
    assert state["source_kind"] == "scripture"
    assert state["title"] == "John 3:16-17"
    assert state["version_code"] == "KJV"
    assert state["total"] == 1
    slide = state["deck"]["slides"][0]
    assert [v["verse"] for v in slide["verses"]] == [16, 17]
    assert all(v["text"] for v in slide["verses"])


def test_load_scripture_one_verse_per_slide(client, import_bible):
    import_bible()
    state = client.post(
        "/api/present/load",
        json={"kind": "scripture", "reference": "Psalm 23",
              "verses_per_slide": 1},
    ).json()
    assert state["total"] == 6


def test_bible_slides_take_their_view_options(client, import_bible, upload_background):
    """A Bible slide keeps its wording but accepts the view settings the
    Edit dialog offers (font, size, position, background, line spacing)."""
    import_bible()
    bg = upload_background()
    client.post(
        "/api/present/load",
        json={"kind": "scripture", "reference": "John 3:16", "verses_per_slide": 1},
    )

    response = client.patch(
        "/api/present/slides/0",
        json={
            "reference": "John 3:16-17(KJV)",
            "pos": "bottom",
            "font": "Georgia",
            "size": 72,
            "line_height": 1.6,
            "background_id": bg["id"],
        },
    )
    assert response.status_code == 200, response.text
    slide = response.json()["deck"]["slides"][0]
    assert slide["look"]["pos"] == "bottom"
    assert slide["look"]["font"] == "Georgia"
    assert slide["look"]["bs"] == 72
    assert slide["look"]["lh"] == 1.6
    assert slide["background"]["id"] == bg["id"]
    assert slide["reference"] == "John 3:16-17(KJV)"
    # the verses themselves are untouched
    assert [v["verse"] for v in slide["verses"]] == [16]

    # and the look survives a state re-read
    state = client.get("/api/present/state").json()
    assert state["deck"]["slides"][0]["look"]["bs"] == 72


def test_slide_edit_is_pinned_without_rewriting_the_library_lyrics(client, make_lyric):
    """A hand-edited slide is final for THAT song, but the pasted words survive.

    The old code spliced the edited lines back into `lyrics`, which deleted the
    rest of the song when the slide split did not match the source text.
    """
    song = make_lyric(
        lyrics="[Verse 1]\nLine one\nLine two\nLine three\n\n[Chorus]\nSing along",
        lines_per_slide=2,
    )
    original = song["lyrics"]
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]})
    response = client.patch(
        "/api/present/slides/0",
        json={"text": "REWORDED FIRST SLIDE", "size": 120, "save_text": True},
    )
    assert response.status_code == 200, response.text

    saved = client.get(f"/api/lyrics/{song['id']}").json()
    assert saved["lyrics"] == original, "the pasted lyrics must never be rewritten"
    assert saved["slide_texts"]["0"]["text"] == "REWORDED FIRST SLIDE"

    # a fresh build keeps the manual slide AND every line the song still owns
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]}
    ).json()
    slides = state["deck"]["slides"]
    assert slides[0]["lines"] == ["REWORDED FIRST SLIDE"]
    assert slides[0]["look"]["bs"] == 120
    assert any("Sing along" in slide["lines"] for slide in slides[1:])

    # a look-only save never pins wording or touches the source text
    response = client.patch(
        "/api/present/slides/1", json={"size": 90, "save_text": True}
    )
    assert response.status_code == 200, response.text
    saved = client.get(f"/api/lyrics/{song['id']}").json()
    assert saved["lyrics"] == original
    assert "1" not in saved["slide_texts"]


def test_setlist_overrides_restore_an_edited_lyric_slide(client, make_lyric):
    song = make_lyric()
    response = client.post(
        "/api/present/load",
        json={
            "kind": "lyric",
            "lyric_id": song["id"],
            "stage": True,
            "overrides": {"0": {"text": "EDITED FOR THE SERVICE", "size": 120}},
        },
    )
    assert response.status_code == 200, response.text
    slide = response.json()["staged"]["deck"]["slides"][0]
    assert "EDITED FOR THE SERVICE" in slide["lines"]
    assert slide["look"]["bs"] == 120


def test_deck_only_slide_edit_leaves_the_library_song_alone(client, make_lyric):
    song = make_lyric()
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]})
    original = client.get(f"/api/lyrics/{song['id']}").json()["lyrics"]
    response = client.patch(
        "/api/present/slides/0",
        json={"text": "CHANGED ON THE DECK", "size": 120, "deck_only": True},
    )
    assert response.status_code == 200, response.text
    assert client.get(f"/api/lyrics/{song['id']}").json()["lyrics"] == original


def test_custom_slide_is_a_setlist_item_not_a_library_deck(client, upload_background):
    """Type-in slides travel in the setlist item, get staged like any other
    deck, and keep the heading size / alignment / background the operator set."""
    bg = upload_background()
    response = client.post(
        "/api/present/load",
        json={
            "kind": "custom",
            "sermon_id": -12345,
            "stage": True,
            "slide": {
                "title": "Announcement",
                "reference": "This week",
                "text": "Choir practice\nFriday at 7",
                "body_size": 80,
                "point_size": 120,
                "align": "left",
                "pos": "bottom",
                "background_id": bg["id"],
                "line_height": 1.4,
            },
        },
    )
    assert response.status_code == 200, response.text
    staged = response.json()["staged"]
    assert staged["source_kind"] == "sermon"
    assert staged["source_id"] == -12345  # never a real sermon id
    assert staged["title"] == "Announcement"
    slide = staged["deck"]["slides"][0]
    assert slide["reference"] == "This week"
    assert slide["lines"] == ["Choir practice", "Friday at 7"]
    assert slide["look"]["ps"] == 120
    assert slide["look"]["bs"] == 80
    assert slide["look"]["align"] == "left"
    assert slide["look"]["pos"] == "bottom"
    assert slide["look"]["lh"] == 1.4
    assert slide["background"]["id"] == bg["id"]

    # the heading size and alignment can be changed afterwards from the
    # right-click > Edit dialog, without touching any saved presentation
    edit = client.patch(
        "/api/present/slides/0",
        json={"head_size": 150, "align": "right", "reference": "Next week"},
    )
    assert edit.status_code == 200, edit.text
    slide = edit.json()["staged"]["deck"]["slides"][0]
    assert slide["look"]["ps"] == 150
    assert slide["look"]["align"] == "right"
    assert slide["reference"] == "Next week"
    assert client.get("/api/sermons").json()["sermons"] == []


def test_slide_can_hide_the_line_box(client, make_lyric):
    song = make_lyric()
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]})
    response = client.patch("/api/present/slides/0", json={"line_bg_off": True})
    assert response.status_code == 200, response.text
    assert response.json()["deck"]["slides"][0]["look"]["lnoff"] is True


def test_song_can_split_one_slide_per_stanza(client, make_lyric):
    """With stanza mode a whole stanza stays on one slide, however long."""
    lyrics = (
        "[Verse 1]\nline 1\nline 2\nline 3\nline 4\n\n[Chorus]\nline 5\nline 6"
    )
    song = make_lyric(lyrics=lyrics, lines_per_slide=1, slide_mode="stanza")
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]}
    ).json()
    slides = state["deck"]["slides"]
    assert len(slides) == 2
    assert slides[0]["lines"] == ["line 1", "line 2", "line 3", "line 4"]
    assert slides[1]["lines"] == ["line 5", "line 6"]

    saved = client.get(f"/api/lyrics/{song['id']}").json()
    assert saved["slide_mode"] == "stanza"  # wins over the saved 1 line/slide
    preview = client.get(f"/api/lyrics/{song['id']}/slides").json()
    assert [s["lines"] for s in preview["slides"]] == [s["lines"] for s in slides]


def test_shared_look_fans_out_to_every_lyric_slide(client, make_lyric):
    """The "apply to all" action saves on the song; the next build must show
    that look on every slide, not just the one that was edited."""
    song = make_lyric(lyrics="a\nb\n\nc\nd", lines_per_slide=2)
    patched = client.patch(
        f"/api/lyrics/{song['id']}",
        json={
            "title": song["title"],
            "author": song["author"],
            "lyrics": song["lyrics"],
            "lines_per_slide": None,
            "text_size": 200,
            "section_styles": [],
            "line_background": "",
            "text_color": "#ff0000",
            "text_pos": "top",
            "text_align": "left",
            "line_height": 1.8,
            "slide_looks": {},
        },
    )
    assert patched.status_code == 200, patched.text
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]}
    ).json()
    slides = state["deck"]["slides"]
    assert len(slides) > 1
    for slide in slides:
        assert slide["look"]["bc"] == "#ff0000"
        assert slide["look"]["pos"] == "top"
        assert slide["look"]["align"] == "left"
        assert slide["look"]["lh"] == 1.8
    assert state["font_scale"] == 200


def test_per_slide_box_and_align_beat_the_song_wide_look():
    """A slide whose editor box sits flush-left (bx=0) and whose alignment
    is the song default must still project that way: bx/by of 0 survive a
    save, and the song-wide columns only fill what a slide leaves unset —
    otherwise live silently re-aligns/re-places the words."""
    import json

    from app.serializers import dump_slide_looks
    from app.services.styles import apply_song_look

    dumped = json.loads(dump_slide_looks({"0": {"bx": 0, "by": 13.17, "bw": 100, "lh": 0}}))
    assert dumped == {"0": {"bx": 0, "by": 13.17, "bw": 100}}

    slides = [{"look": {"bx": 0, "by": 13.17, "bw": 100.0, "bh": 64.74}}]
    apply_song_look(
        slides,
        {
            "text_align": "left",
            "box_x": 7.51,
            "box_y": 12.34,
            "editor_state": {
                "slides": [
                    {
                        "style": {"align": "center", "pos": "center"},
                        "box": {"x": 0, "y": 13.17, "w": 100, "h": 64.74},
                    }
                ]
            },
        },
    )
    look = slides[0]["look"]
    assert look["bx"] == 0
    assert look["by"] == 13.17
    assert look["align"] == "center"
    assert look["pos"] == "center"


def test_extra_text_boxes_and_new_motions_survive_the_look_round_trip():
    """Extra text boxes ride in the per-slide look (bx/by/bw/bh/lines), and
    the newer motion names must pass the animation whitelist — both were
    silently dropped by the save sanitizers."""
    import json

    from app.serializers import dump_slide_looks, load_slide_looks
    from app.services.styles import apply_song_look

    raw = dump_slide_looks(
        {
            "0": {
                "bs": 96,
                "anim": {"i": "Word Blur Grow", "o": "Dissolve", "sp": "medium", "pl": "once"},
                "boxes": [
                    {
                        "bx": 0, "by": 10.5, "bw": 50, "bh": 20, "align": "left",
                        "lines": ["extra", "text"],
                        "style": {"size": 42, "color": "#ff0000", "bold": True, "nonsense": 1},
                        "anim": {"i": "Word Flip", "o": "Fade", "sp": "fast", "pl": "loop"},
                    },
                    {"bx": 60, "by": 0, "bw": 30, "bh": 10, "lines": ["second"]},
                ],
            }
        }
    )
    loaded = load_slide_looks(raw)
    look = loaded[0]
    assert look["anim"]["i"] == "Word Blur Grow"
    assert look["anim"]["o"] == "Dissolve"
    assert look["boxes"][0] == {
        "bx": 0, "by": 10.5, "bw": 50, "bh": 20, "align": "left",
        "lines": ["extra", "text"],
        "style": {"size": 42, "color": "#ff0000", "bold": True},
        "anim": {"i": "Word Flip", "o": "Fade", "sp": "fast", "pl": "loop"},
    }
    assert look["boxes"][1]["lines"] == ["second"]

    # and the editor_state fallback carries boxes onto the deck look
    slides = [{"look": {"align": "center"}}]
    apply_song_look(
        slides,
        {
            "editor_state": {
                "slides": [
                    {
                        "style": {"align": "center"},
                        "box": {"x": 0, "y": 0, "w": 100, "h": 100},
                        "boxes": [{"x": 5, "y": 6, "w": 40, "h": 15, "align": "right", "lines": ["hi"]}],
                    }
                ]
            }
        },
    )
    assert slides[0]["look"]["boxes"] == [
        {"bx": 5, "by": 6, "bw": 40, "bh": 15, "align": "right", "lines": ["hi"]}
    ]
    assert json.dumps(slides[0]["look"])  # serialisable for the deck payload

    # out-of-range box style numbers clamp instead of rejecting the save
    from app.schemas import ExtraBoxStyleIn

    clamped = ExtraBoxStyleIn(size=800, spacing=999, lineHeight=9)
    assert (clamped.size, clamped.spacing, clamped.lineHeight) == (500, 60, 5)


def test_song_look_carries_editor_line_spacing_when_look_lacks_it():
    """Slides saved before lh rode in the look previewed at the editor's
    line spacing but projected at the Presentation preference. The deck
    builder now carries the editor_state spacing (and a per-slide size
    left only there) onto the look when the look has none; an explicit
    look spacing still wins, and out-of-range values are ignored."""
    from app.services.styles import apply_song_look

    slides = [{"look": {}}, {"look": {"lh": 1.1}}, {"look": {}}]
    apply_song_look(
        slides,
        {
            "text_size": 90,
            "editor_state": {
                "slides": [
                    {"style": {"lineHeight": 1.4, "size": 150}},
                    {"style": {"lineHeight": 1.4, "size": 90}},
                    {"style": {"lineHeight": 9, "size": 90}},
                ]
            },
        },
    )
    assert slides[0]["look"]["lh"] == 1.4
    assert slides[0]["look"]["bs"] == 150
    assert slides[1]["look"]["lh"] == 1.1
    assert "bs" not in slides[1]["look"]  # size == the song's text_size: font_scale carries it
    assert "lh" not in slides[2]["look"]


def test_per_slide_style_round_trip_keeps_colour_align_and_spacing(client, make_lyric):
    """Copy/Paste/Apply style saves the whole look on a song's slide, not just
    its text size — a lyric PATCH must not drop the other keys."""
    song = make_lyric()
    patched = client.patch(
        f"/api/lyrics/{song['id']}",
        json={
            "title": song["title"],
            "author": song["author"],
            "lyrics": song["lyrics"],
            "lines_per_slide": None,
            "text_size": None,
            "section_styles": [],
            "line_background": "",
            "slide_looks": {
                "0": {
                    "bs": 120,
                    "font": "",
                    "pos": "top",
                    "align": "left",
                    "bc": "#ff0000",
                    "lh": 1.8,
                }
            },
        },
    )
    assert patched.status_code == 200, patched.text
    entry = client.get(f"/api/lyrics/{song['id']}").json()["slide_looks"]["0"]
    assert entry["bs"] == 120
    assert entry["pos"] == "top"
    assert entry["align"] == "left"
    assert entry["bc"] == "#ff0000"
    assert entry["lh"] == 1.8

    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]}
    ).json()
    look = state["deck"]["slides"][0]["look"]
    assert look["bc"] == "#ff0000"
    assert look["align"] == "left"
    assert look["lh"] == 1.8


def test_song_editor_full_style_round_trips_into_the_deck(client, make_lyric):
    """Everything the Song Editor styles (spacing, bold/italic/underline,
    case, shadow, outline, line box, placed box, background colour/fit/
    adjust/effect and the motion) must survive a save and land in the
    projected slide's look — the editor's changes overwrite the slides."""
    song = make_lyric()
    patched = client.patch(
        f"/api/lyrics/{song['id']}",
        json={
            "title": song["title"],
            "lyrics": song["lyrics"],
            "slide_looks": {
                "0": {
                    "ls": 3,
                    "bold": True,
                    "it": True,
                    "ul": True,
                    "case": "upper",
                    "tsh": "0 0 10px #29b6f6",
                    "olw": 1.5,
                    "olc": "#000000",
                    "lbg": "#112233",
                    "bx": 10,
                    "by": 20,
                    "bw": 50,
                    "bh": 30,
                    "bgc": "#223344",
                    "bgfit": "fit",
                    "bgeff": "drift",
                    "bgadj": {"brightness": 80, "hue": 15},
                    "anim": {"i": "Fade", "sp": "fast", "pl": "loop"},
                }
            },
        },
    )
    assert patched.status_code == 200, patched.text
    entry = client.get(f"/api/lyrics/{song['id']}").json()["slide_looks"]["0"]
    assert entry["ls"] == 3
    assert entry["bold"] is True
    assert entry["it"] is True
    assert entry["ul"] is True
    assert entry["case"] == "upper"
    assert entry["tsh"] == "0 0 10px #29b6f6"
    assert entry["olw"] == 1.5
    assert entry["lbg"] == "#112233"
    assert entry["bx"] == 10
    assert entry["bgc"] == "#223344"
    assert entry["bgfit"] == "fit"
    assert entry["bgeff"] == "drift"
    assert entry["bgadj"] == {"brightness": 80, "hue": 15}
    assert entry["anim"]["i"] == "Fade"

    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]}
    ).json()
    look = state["deck"]["slides"][0]["look"]
    assert look["ls"] == 3
    assert look["bold"] is True
    assert look["case"] == "upper"
    assert look["bgfit"] == "fit"
    assert look["bgadj"]["brightness"] == 80
    # the slide preview endpoint carries the same look
    preview = client.get(f"/api/lyrics/{song['id']}/slides").json()
    assert preview["slides"][0]["look"]["lbg"] == "#112233"


def test_song_editor_look_drops_unsafe_css(client, make_lyric):
    """A hand-edited or hostile look cannot smuggle CSS rules or scripts
    into the projector's style attributes."""
    song = make_lyric(
        slide_looks={
            "0": {
                "tsh": '0 0 1px #fff" onmouseover="alert(1)',
                "bgg": "linear-gradient(90deg,#000,#fff) url(http://x)",
                "anim": {"i": 'Evil";alert(1)', "sp": "fast"},
            }
        }
    )
    entry = client.get(f"/api/lyrics/{song['id']}").json()["slide_looks"] or {}
    # the animation speed is legitimate and survives; the rest is dropped
    assert entry.get("0", {}).get("anim", {}).get("sp") == "fast"
    assert "tsh" not in entry.get("0", {})
    assert "bgg" not in entry.get("0", {})
    assert "i" not in entry.get("0", {}).get("anim", {})


def test_song_text_colour_keeps_the_line_box(client, make_lyric):
    """A song's text colour and its line box are two halves of one look.

    Both ride in ``slide.look``, so picking a colour must not be read as "this
    slide was styled by hand" — that used to switch the song's box off the
    moment a colour was set.
    """
    song = make_lyric(text_color="#ffd165", line_background="#000000")
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]}
    ).json()
    slides = state["deck"]["slides"]
    assert slides, "the song should have produced slides"
    for slide in slides:
        assert slide["look"]["bc"] == "#ffd165"
        assert slide["look"]["lbg"] == "#000000"
    # …and an explicit "no box on this slide" still wins where it is set
    assert client.patch("/api/present/slides/0", json={"line_bg_off": True}).status_code == 200


def test_song_transition_speed_rides_with_its_slides(client, make_lyric):
    """A song's own slide-change speed reaches every projected slide, and an
    instant (0 s) override is not mistaken for 'unset'."""
    song = make_lyric(transition_speed=1.5, line_background="#000000")
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]}
    ).json()
    slides = state["deck"]["slides"]
    assert slides, "the song should have produced slides"
    for slide in slides:
        assert slide["look"]["trs"] == 1.5
        assert slide["look"]["lbg"] == "#000000"

    instant = make_lyric(title="Instant", transition_speed=0)
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": instant["id"]}
    ).json()
    assert state["deck"]["slides"][0]["look"]["trs"] == 0


def test_lyric_editor_save_keeps_the_look_it_does_not_show(client, make_lyric, upload_background):
    """The lyric editor submits only its own fields.

    A background pinned to the whole song (Backgrounds ▸ Apply to a song) is
    never in that payload, so saving the words must leave it alone instead of
    clearing it.
    """
    background = upload_background()
    song = make_lyric(background_id=background["id"], text_color="#ffd165", transition_speed=1.5)
    editor_payload = {
        "title": song["title"],
        "author": song["author"],
        "lyrics": song["lyrics"],
        "lines_per_slide": None,
        "text_size": None,
        "section_styles": [],
        "line_background": "#000000",
        "text_color": "#ffffff",
    }
    saved = client.patch(f"/api/lyrics/{song['id']}", json=editor_payload)
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["background_id"] == background["id"]
    assert body["text_color"] == "#ffffff"
    assert body["line_background"] == "#000000"
    assert body["transition_speed"] == 1.5


def test_slide_edit_head_colour_reaches_the_deck(client):
    client.post(
        "/api/present/load",
        json={
            "kind": "custom",
            "sermon_id": -88,
            "stage": True,
            "slides": [{"title": "Deck", "reference": "Heading", "text": "words"}],
        },
    )
    response = client.patch("/api/present/slides/0", json={"head_color": "#ff0000"})
    assert response.status_code == 200, response.text
    assert response.json()["staged"]["deck"]["slides"][0]["look"]["pc"] == "#ff0000"


def test_sent_verse_selection_keeps_scripture_format(client):
    response = client.post(
        "/api/present/load",
        json={
            "kind": "custom",
            "sermon_id": -77,
            "stage": True,
            "slides": [
                {
                    "title": "Genesis 1",
                    "reference": "Genesis 1:1(NKJV)",
                    "verses": [{"verse": 1, "text": "In the beginning God created"}],
                }
            ],
        },
    )
    assert response.status_code == 200, response.text
    slide = response.json()["staged"]["deck"]["slides"][0]
    assert slide["reference"] == "Genesis 1:1(NKJV)"
    assert slide["verses"][0]["verse"] == 1
    assert slide["verses"][0]["text"] == "In the beginning God created"


def test_new_presentation_can_hold_several_empty_slides(client):
    """The "New Presentation" setlist item can grow from one slide to many;
    an empty slide is still a real slide with the same look as the first."""
    response = client.post(
        "/api/present/load",
        json={
            "kind": "custom",
            "sermon_id": -999,
            "stage": True,
            "slides": [
                {"title": "Announcements", "reference": "Welcome", "text": "Hello"},
                {"title": "Announcements", "reference": "", "text": ""},
            ],
        },
    )
    assert response.status_code == 200, response.text
    staged = response.json()["staged"]
    assert staged["total"] == 2
    assert staged["deck"]["slides"][1]["lines"] == []
    assert staged["deck"]["slides"][1]["reference"] == ""


def test_still_image_file_plays_in_place_without_importing(client, tmp_path):
    """A still image added from Present stays on disk — no Library row, no
    copy into the media folder — and stages like every other source."""
    image = tmp_path / "announcement.png"
    # 1x1 transparent PNG, enough for the path/extension check
    image.write_bytes(
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00"
        b"\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    response = client.post(
        "/api/present/picture-file", json={"path": str(image), "stage": True}
    )
    assert response.status_code == 200, response.text
    staged = response.json()["staged"]
    assert staged["source_kind"] == "image"
    slide = staged["deck"]["slides"][0]
    assert slide["reference"] == "announcement"
    assert slide["background"]["url"].startswith("/api/present/file/")
    assert slide["file_path"] == str(image)
    # the file endpoint serves it without a token for anything else
    token = slide["file_token"]
    assert client.get(f"/api/present/file/{token}").status_code == 200
    assert not client.get("/api/backgrounds").json()["backgrounds"]


def test_custom_slide_background_file_stages_from_disk(client, tmp_path):
    """A custom (Deck Editor) slide whose background is a file on disk must
    stage with that file as its background. Regression: the extension check
    named an undefined VIDEO_FILE_EXTENSIONS and crashed with a NameError
    whenever the file existed."""
    image = tmp_path / "backdrop.png"
    image.write_bytes(
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00"
        b"\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    response = client.post(
        "/api/present/load",
        json={
            "kind": "custom",
            "sermon_id": -4242,
            "stage": True,
            "slides": [
                {
                    "title": "Deck",
                    "reference": "Welcome",
                    "text": "words",
                    "background_file": str(image),
                }
            ],
        },
    )
    assert response.status_code == 200, response.text
    slide = response.json()["staged"]["deck"]["slides"][0]
    assert slide["background"]["media_type"] == "image"
    assert slide["background"]["url"].startswith("/api/present/file/")
    assert slide["file_path"] == str(image)
    assert client.get(f"/api/present/file/{slide['file_token']}").status_code == 200


def test_load_errors(client, make_lyric, import_bible):
    # lyric without an id
    assert client.post("/api/present/load", json={"kind": "lyric"}).status_code == 422
    # missing lyric
    assert client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": 999}
    ).status_code == 404
    # scripture without a reference
    assert client.post("/api/present/load", json={"kind": "scripture"}).status_code == 422
    # scripture with no Bible imported
    assert client.post(
        "/api/present/load", json={"kind": "scripture", "reference": "John 3:16"}
    ).status_code == 404


def test_reorder_slides_keeps_the_current_slide(client, make_lyric):
    """Reorder mode rearranges the deck and the on-screen slide follows its
    content; the order is only a view of the deck, nothing else changes."""
    song = make_lyric(lyrics="[Verse 1]\nA\n\n[Verse 2]\nB\n\n[Verse 3]\nC")
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]})
    state = client.post("/api/present/state", json={"slide_index": 1}).json()
    first = state["deck"]["slides"][0]["lines"]

    response = client.post("/api/present/slides/reorder", json={"order": [2, 0, 1]})
    assert response.status_code == 200, response.text
    body = response.json()
    assert [s["lines"] for s in body["deck"]["slides"]][1] == first
    # slide B was at index 1, so it lands at the end of the new order
    assert body["slide_index"] == 2
    assert body["total"] == 3


def test_reorder_rejects_a_bad_order(client, make_lyric):
    song = make_lyric()
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]})
    response = client.post("/api/present/slides/reorder", json={"order": [0, 0]})
    assert response.status_code == 422


def test_loading_resets_position_and_blank(client, make_lyric):
    lyric = make_lyric()
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]})
    client.post("/api/present/state", json={"slide_index": 1, "blank": True})

    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    assert state["slide_index"] == 0
    assert state["blank"] is False


def test_state_tracks_the_loaded_source_id(client, make_lyric):
    """source_id tells the control screen a live deck belongs to the item
    just edited, so it can rebuild it in place (see present.js afterEdit)."""
    fresh = client.get("/api/present/state").json()
    assert fresh["source_id"] is None

    lyric = make_lyric(title="Track Me")
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    assert state["source_id"] == lyric["id"]

    # partial updates (next/prev, blank, background) must not clear it
    state = client.post("/api/present/state", json={"blank": True}).json()
    assert state["source_id"] == lyric["id"]


def test_loaded_source_text_size_reaches_the_state(client, make_lyric, make_sermon):
    """The output reads state.font_scale: a per-song/per-sermon size rides
    along with the deck; NULL means "follow the app setting"."""
    fresh = client.get("/api/present/state").json()
    assert fresh["font_scale"] is None

    lyric = make_lyric(title="Big Song", text_size=130)
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    assert state["font_scale"] == 130

    sermon = make_sermon(title="Small Talk", text_size=85)
    state = client.post(
        "/api/present/load", json={"kind": "sermon", "sermon_id": sermon["id"]}
    ).json()
    assert state["font_scale"] == 85

    # scripture and plain songs fall back to the app-wide default
    plain = make_lyric(title="Plain Song")
    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": plain["id"]}
    ).json()
    assert state["font_scale"] is None
def test_deck_editor_slide_keeps_its_design(client):
    """A slide built in the Deck Editor travels with its objects, and the
    projector-facing deck keeps only what it can safely draw."""
    response = client.post(
        "/api/present/load",
        json={
            "kind": "custom",
            "sermon_id": -777,
            "stage": True,
            "slides": [{
                "title": "Welcome deck",
                "text": "WELCOME",
                "deck": {
                    "background": "#ffffff",
                    "objects": [
                        {
                            "id": "o1", "type": "text", "x": 400, "y": 300,
                            "w": 480, "h": 120, "html": "<div>WELCOME</div>",
                            "style": {"fontFamily": "Inter", "fontSize": 64,
                                      "color": "#1a1f36", "textAlign": "center"},
                        },
                        {"type": "script", "x": 0},
                    ],
                },
            }],
        },
    )
    assert response.status_code == 200, response.text
    slide = response.json()["staged"]["deck"]["slides"][0]
    assert slide["deck"]["background"] == "#ffffff"
    assert len(slide["deck"]["objects"]) == 1  # the unknown object was dropped
    assert slide["deck"]["objects"][0]["html"] == "<div>WELCOME</div>"
    assert slide["lines"] == ["WELCOME"]


def test_deck_editor_result_replaces_the_slides_and_keeps_the_source(client, make_lyric):
    song = make_lyric()
    client.post("/api/present/load", json={"kind": "lyric", "lyric_id": song["id"]})
    response = client.put(
        "/api/present/slides",
        json={"slides": [{
            "reference": "",
            "lines": ["Hello"],
            "look": {},
            "deck": {"objects": [{
                "type": "text", "x": 10, "y": 10, "w": 100, "h": 50,
                "html": "Hello", "style": {"fontSize": 48},
            }]},
        }]},
    )
    assert response.status_code == 200, response.text
    state = response.json()
    assert state["source_kind"] == "lyric"  # the song is still the source
    assert state["total"] == 1
    assert state["deck"]["slides"][0]["deck"]["objects"][0]["html"] == "Hello"
