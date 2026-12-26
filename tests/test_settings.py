"""Settings tab: display, Bible, presentation and font preferences."""

from __future__ import annotations


def test_defaults_are_returned(client):
    prefs = client.get("/api/settings").json()["settings"]
    assert prefs["verses_per_slide"] == 3
    assert prefs["lines_per_slide"] == 5
    assert prefs["output_display"] == 0
    assert prefs["output_fullscreen"] is False
    assert prefs["performance_mode"] is False
    assert prefs["font_body"] == ""
    assert prefs["font_label"] == ""
    assert prefs["font_scale"] == 100
    assert prefs["default_bible_version"] == ""
    assert prefs["logo"] is None
    assert prefs["keybindings"] == {}


def test_scripture_aspect_is_independent_of_screen_aspect(client):
    response = client.patch(
        "/api/settings", json={"screen_aspect": "16:9", "scripture_aspect": "4:3"}
    )
    assert response.status_code == 200
    prefs = response.json()["settings"]
    assert prefs["screen_aspect"] == "16:9"
    assert prefs["scripture_aspect"] == "4:3"

    prefs = client.patch(
        "/api/settings", json={"scripture_aspect": "inherit"}
    ).json()["settings"]
    assert prefs["screen_aspect"] == "16:9"
    assert prefs["scripture_aspect"] == "inherit"


def test_patch_persists_across_requests(client):
    response = client.patch(
        "/api/settings",
        json={"verses_per_slide": 5, "lines_per_slide": 3, "font_scale": 125},
    )
    assert response.status_code == 200
    prefs = response.json()["settings"]
    assert prefs["verses_per_slide"] == 5
    assert prefs["lines_per_slide"] == 3
    assert prefs["font_scale"] == 125

    again = client.get("/api/settings").json()["settings"]
    assert again["verses_per_slide"] == 5
    assert again["lines_per_slide"] == 3


def test_keybindings_round_trip(client):
    """Settings ▸ Keyboard Shortcuts stores remaps as { action: [keys] }."""
    remaps = {"next-slide": ["N"], "section-chorus": ["Ctrl+1", "G"]}
    prefs = client.patch("/api/settings", json={"keybindings": remaps}).json()["settings"]
    assert prefs["keybindings"] == remaps
    assert client.get("/api/settings").json()["settings"]["keybindings"] == remaps
    # clearing back to the defaults is an explicit empty map
    prefs = client.patch("/api/settings", json={"keybindings": {}}).json()["settings"]
    assert prefs["keybindings"] == {}


def test_performance_mode_is_a_stored_preference(client):
    """Off until the Display card saves it, and an explicit off is a value.

    The output windows read this from GET /api/settings to decide whether the
    small monitors hold a still frame, so it must survive unrelated saves and
    must never flip back on its own.
    """
    prefs = client.patch("/api/settings", json={"performance_mode": True}).json()[
        "settings"
    ]
    assert prefs["performance_mode"] is True
    assert client.get("/api/settings").json()["settings"]["performance_mode"] is True

    # an unrelated save leaves it alone, and false is stored, not ignored
    client.patch("/api/settings", json={"font_scale": 110})
    assert client.get("/api/settings").json()["settings"]["performance_mode"] is True

    prefs = client.patch("/api/settings", json={"performance_mode": False}).json()[
        "settings"
    ]
    assert prefs["performance_mode"] is False
    assert client.get("/api/settings").json()["settings"]["performance_mode"] is False


def test_performance_preferences_round_trip(client):
    """Settings ▸ Performance: decoding and graphics chip choices persist."""
    prefs = client.get("/api/settings").json()["settings"]
    assert prefs["video_decoding"] == "cpu"
    assert prefs["graphics_processor"] == "automatic"

    prefs = client.patch(
        "/api/settings",
        json={"video_decoding": "gpu", "graphics_processor": "high"},
    ).json()["settings"]
    assert prefs["video_decoding"] == "gpu"
    assert prefs["graphics_processor"] == "high"

    # an unrelated save leaves both alone
    prefs = client.patch("/api/settings", json={"font_scale": 110}).json()["settings"]
    assert prefs["video_decoding"] == "gpu"
    assert prefs["graphics_processor"] == "high"

    # only the values the UI offers are accepted
    assert client.patch("/api/settings", json={"video_decoding": "quantum"}).status_code == 422
    assert (
        client.patch("/api/settings", json={"graphics_processor": "ultra"}).status_code
        == 422
    )


def test_verses_per_slide_setting_reaches_lookups(client, import_bible):
    import_bible()
    client.patch("/api/settings", json={"verses_per_slide": 1})

    # no query parameter → the setting decides the grouping
    lookup = client.get("/api/bible/lookup", params={"ref": "John 3:16-17"}).json()
    assert lookup["verse_count"] == 2
    assert len(lookup["groups"]) == 2


def test_lines_per_slide_setting_reaches_the_presenter(client, make_lyric):
    client.patch("/api/settings", json={"lines_per_slide": 1})
    lyric = make_lyric(title="T", lyrics="[Verse 1]\nA\nB\nC")

    state = client.post(
        "/api/present/load", json={"kind": "lyric", "lyric_id": lyric["id"]}
    ).json()
    assert state["total"] == 3  # one line per slide


def test_default_version_setting(client, import_bible):
    import_bible()  # KJV
    import_bible(code="WEB")  # a second translation

    response = client.patch(
        "/api/settings", json={"default_bible_version": "WEB"}
    )
    assert response.status_code == 200
    assert response.json()["settings"]["default_bible_version"] == "WEB"

    # lookups now resolve to WEB, and the default flag moved
    lookup = client.get("/api/bible/lookup", params={"ref": "John 3:16"}).json()
    assert lookup["version"]["code"] == "WEB"
    versions = client.get("/api/bible/versions").json()["versions"]
    assert [v["code"] for v in versions if v["is_default"]] == ["WEB"]


def test_settings_validation(client):
    assert (
        client.patch("/api/settings", json={"verses_per_slide": 99}).status_code
        == 422
    )
    assert client.patch("/api/settings", json={"lines_per_slide": 0}).status_code == 422
    assert client.patch("/api/settings", json={"font_scale": 501}).status_code == 422
    # font names land in CSS — reject anything that looks like an injection
    assert (
        client.patch("/api/settings", json={"font_body": 'x"; } body {'}).status_code
        == 422
    )
    # an unknown version code is a real error, not a silent no-op
    assert (
        client.patch(
            "/api/settings", json={"default_bible_version": "NOPE"}
        ).status_code
        == 422
    )


def test_bible_reference_line_settings(client):
    """The passage line above a Bible slide ("Joshua 1:8(NKJV)") can be
    placed and sized on its own; "inherit" / 0 keep the old behaviour of
    following the words at 62% of their size."""
    prefs = client.patch(
        "/api/settings", json={"bible_head_align": "center", "bible_head_size": 72}
    ).json()["settings"]
    assert prefs["bible_head_align"] == "center"
    assert prefs["bible_head_size"] == 72

    # an unrelated save leaves both alone
    prefs = client.patch("/api/settings", json={"verses_per_slide": 2}).json()[
        "settings"
    ]
    assert prefs["bible_head_align"] == "center"
    assert prefs["bible_head_size"] == 72

    prefs = client.patch(
        "/api/settings", json={"bible_head_align": "inherit", "bible_head_size": 0}
    ).json()["settings"]
    assert prefs["bible_head_align"] == "inherit"
    assert prefs["bible_head_size"] == 0

    # out-of-range values are rejected, not silently clamped
    assert (
        client.patch("/api/settings", json={"bible_head_align": "middle"}).status_code
        == 422
    )
    assert (
        client.patch("/api/settings", json={"bible_head_size": 600}).status_code == 422
    )


def test_reference_colour_line_background_and_theme(client):
    """The three new look settings: reference colour ("" = the gold accent),
    line background ("" = no box) and the dark / light / system theme."""
    prefs = client.get("/api/settings").json()["settings"]
    assert prefs["bible_head_color"] == ""
    assert prefs["line_background"] == ""
    assert prefs["theme_mode"] == "system"

    prefs = client.patch(
        "/api/settings",
        json={
            "bible_head_color": "#ff00aa",
            "line_background": "#000000",
            "theme_mode": "light",
        },
    ).json()["settings"]
    assert prefs["bible_head_color"] == "#ff00aa"
    assert prefs["line_background"] == "#000000"
    assert prefs["theme_mode"] == "light"

    # an unrelated save leaves all three alone
    prefs = client.patch("/api/settings", json={"verses_per_slide": 2}).json()[
        "settings"
    ]
    assert prefs["bible_head_color"] == "#ff00aa"
    assert prefs["line_background"] == "#000000"
    assert prefs["theme_mode"] == "light"

    # "" turns the box off again; anything that is not a colour is rejected
    prefs = client.patch("/api/settings", json={"line_background": ""}).json()[
        "settings"
    ]
    assert prefs["line_background"] == ""
    for bad in (
        {"theme_mode": "blue"},
        {"bible_head_color": "gold"},
        {"line_background": "url(x)"},
    ):
        assert client.patch("/api/settings", json=bad).status_code == 422


def test_lyric_line_spacing_and_background_opacity(client):
    prefs = client.get("/api/settings").json()["settings"]
    assert prefs["line_spacing"] == 0
    assert prefs["line_background_opacity"] == 100
    prefs = client.patch(
        "/api/settings",
        json={"line_spacing": 1.6, "line_background_opacity": 35},
    ).json()["settings"]
    assert prefs["line_spacing"] == 1.6
    assert prefs["line_background_opacity"] == 35
    assert client.patch("/api/settings", json={"line_background_opacity": 101}).status_code == 422


def test_scripture_formatting_panel_settings(client):
    """The floating Scripture Formatting panel's keys: they are stored like
    every other preference and survive unrelated saves."""
    prefs = client.get("/api/settings").json()["settings"]
    assert prefs["scripture_font"] == ""
    assert prefs["scripture_text_color"] == "#ffffff"
    assert prefs["scripture_shadow"] == "soft"
    assert prefs["scripture_glow"] == "none"
    assert prefs["scripture_outline"] == "none"
    assert prefs["scripture_max_lines"] == 0
    assert prefs["scripture_hide_version"] is False
    assert prefs["scripture_show_verse_numbers"] is True
    assert prefs["scripture_background"] == ""

    saved = client.patch(
        "/api/settings",
        json={
            "scripture_font": "Playfair Display",
            "scripture_text_color": "#ffd165",
            "scripture_shadow": "strong",
            "scripture_glow": "medium",
            "scripture_outline": "thick",
            "scripture_max_lines": 2,
            "scripture_hide_version": True,
            "scripture_show_verse_numbers": False,
            "scripture_background": "linear-gradient(135deg, #000000, #1e3a8a)",
        },
    ).json()["settings"]
    assert saved["scripture_font"] == "Playfair Display"
    assert saved["scripture_text_color"] == "#ffd165"
    assert saved["scripture_shadow"] == "strong"
    assert saved["scripture_glow"] == "medium"
    assert saved["scripture_outline"] == "thick"
    assert saved["scripture_max_lines"] == 2
    assert saved["scripture_hide_version"] is True
    assert saved["scripture_show_verse_numbers"] is False
    assert saved["scripture_background"].startswith("linear-gradient")

    again = client.patch("/api/settings", json={"verses_per_slide": 2}).json()[
        "settings"
    ]
    assert again["scripture_font"] == "Playfair Display"
    assert again["scripture_max_lines"] == 2
    assert again["scripture_hide_version"] is True

    # a colour that is not a colour, an unknown preset and a bad line count
    for bad in (
        {"scripture_text_color": "gold"},
        {"scripture_shadow": "huge"},
        {"scripture_glow": "ultra"},
        {"scripture_outline": "fat"},
        {"scripture_max_lines": 9},
        {"scripture_font": 'x"; } body {'},
    ):
        assert client.patch("/api/settings", json=bad).status_code == 422


def test_scripture_case_setting_round_trips(client):
    """The global Scripture case is stored like every other preference and
    only accepts the five display modes."""
    prefs = client.get("/api/settings").json()["settings"]
    assert prefs["scripture_case"] == "original"

    for mode in ("upper", "lower", "sentence", "title", "original"):
        saved = client.patch(
            "/api/settings", json={"scripture_case": mode}
        ).json()["settings"]
        assert saved["scripture_case"] == mode

    assert (
        client.patch(
            "/api/settings", json={"scripture_case": "smallcaps"}
        ).status_code
        == 422
    )


def test_unknown_keys_are_ignored_not_stored(client):
    response = client.patch(
        "/api/settings", json={"media_dir": "/etc", "verses_per_slide": 2}
    )
    assert response.status_code == 200
    prefs = client.get("/api/settings").json()["settings"]
    assert "media_dir" not in prefs
    assert prefs["verses_per_slide"] == 2


def test_logo_screen_upload_serves_and_clears(client):
    """The logo screen lives in media/logo: upload sets it, a second upload
    replaces it, DELETE brings back the plain black screen."""
    payload = b"\x00\x00\x00\x18ftypavc1-not-a-real-video"
    response = client.post("/api/settings/logo?filename=logo.mp4", content=payload)
    assert response.status_code == 201
    logo = response.json()["logo"]
    assert logo["media_type"] == "video"
    assert logo["filename"].endswith(".mp4")
    assert logo["url"].startswith("/media/logo/")

    # settings carries it to the output screen, and the file is served
    assert client.get("/api/settings").json()["settings"]["logo"] == logo
    served = client.get(logo["url"])
    assert served.status_code == 200
    assert served.content == payload

    # a PNG works too, and a re-upload replaces the previous file
    image = client.post(
        "/api/settings/logo?filename=logo.png", content=b"\x89PNGfake"
    ).json()["logo"]
    assert image["media_type"] == "image"
    assert image["filename"] != logo["filename"]

    # unsupported types and empty files never reach disk
    assert (
        client.post("/api/settings/logo?filename=logo.txt", content=b"x").status_code
        == 422
    )
    assert (
        client.post("/api/settings/logo?filename=logo.mp4", content=b"").status_code
        == 422
    )

    # the logo is file-based — PATCH cannot point it somewhere else
    client.patch("/api/settings", json={"logo": {"filename": "hack.mp4"}})
    current = client.get("/api/settings").json()["settings"]["logo"]
    assert current["filename"] == image["filename"]

    cleared = client.delete("/api/settings/logo").json()
    assert cleared["logo"] is None
    assert client.get("/api/settings").json()["settings"]["logo"] is None
