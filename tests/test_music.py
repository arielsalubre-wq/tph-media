"""MP3 widget: local-file streaming (no library, no database) and its
Audio settings."""

from __future__ import annotations

from urllib.parse import quote

TINY_MP3 = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\x00" * 64


def test_music_file_streams_a_local_file_in_place(client, tmp_path):
    """The player picks a file on disk and plays it via /api/music/file —
    nothing is imported into a library or stored in the database."""
    song = tmp_path / "Amazing Grace.mp3"
    song.write_bytes(TINY_MP3)

    response = client.get(f"/api/music/file?path={quote(str(song))}")
    assert response.status_code == 200
    assert response.content == TINY_MP3
    assert "audio" in response.headers["content-type"]

    # range requests (seeking) work too
    ranged = client.get(
        f"/api/music/file?path={quote(str(song))}", headers={"Range": "bytes=0-3"}
    )
    assert ranged.status_code in (200, 206)
    assert ranged.content[:4] == TINY_MP3[:4]


def test_music_file_rejects_non_audio_and_missing_files(client, tmp_path):
    notes = tmp_path / "notes.txt"
    notes.write_bytes(b"hello")
    assert client.get(f"/api/music/file?path={quote(str(notes))}").status_code == 422
    missing = tmp_path / "gone.mp3"
    assert client.get(f"/api/music/file?path={quote(str(missing))}").status_code == 404


def test_music_library_endpoints_are_gone(client):
    """No mp3 library any more: list/import/delete all retired."""
    assert client.get("/api/music").status_code in (404, 405)
    assert client.post("/api/music?filename=x.mp3", content=TINY_MP3).status_code in (404, 405)
    assert client.delete("/api/music/1").status_code in (404, 405)


def test_audio_settings_round_trip(client):
    """Settings ▸ Audio: widget toggle + both output devices persist, and
    an unrelated save leaves them alone."""
    prefs = client.get("/api/settings").json()["settings"]
    assert prefs["mp3_widget_enabled"] is True
    assert prefs["audio_output_audience"] == ""
    assert prefs["audio_output_mp3"] == ""

    prefs = client.patch(
        "/api/settings",
        json={
            "mp3_widget_enabled": False,
            "audio_output_audience": "device-a",
            "audio_output_mp3": "device-b",
        },
    ).json()["settings"]
    assert prefs["mp3_widget_enabled"] is False
    assert prefs["audio_output_audience"] == "device-a"
    assert prefs["audio_output_mp3"] == "device-b"

    prefs = client.patch("/api/settings", json={"font_scale": 110}).json()["settings"]
    assert prefs["mp3_widget_enabled"] is False
    assert prefs["audio_output_audience"] == "device-a"
    assert prefs["audio_output_mp3"] == "device-b"

    # back to the defaults: widget on, both outputs on the system default
    prefs = client.patch(
        "/api/settings",
        json={
            "mp3_widget_enabled": True,
            "audio_output_audience": "",
            "audio_output_mp3": "",
        },
    ).json()["settings"]
    assert prefs["mp3_widget_enabled"] is True
    assert prefs["audio_output_audience"] == ""
    assert prefs["audio_output_mp3"] == ""


def test_present_page_has_the_mp3_widget(client):
    page = client.get("/present").text
    for element_id in (
        "mp3-widget",
        "mp3-title",
        "mp3-sub",
        "mp3-cur",
        "mp3-dur",
        "mp3-seek",
        "mp3-vol",
        "mp3-playlist",
        "mp3-files",
        "mp3-audio",
    ):
        assert f'id="{element_id}"' in page
    for action in (
        "drag",
        "add",
        "play",
        "mute",
        "prev",
        "next",
        "repeat-all",
        "shuffle",
        "repeat-one",
        "clear",
        "collapse",
    ):
        assert f'data-mp3="{action}"' in page
    assert 'title="Drag MP3 player"' in page
    assert 'title="Collapse MP3 player"' in page
    assert "/static/js/music.js" in page

    player = client.get("/static/js/music.js").text
    for needle in (
        "tph-mp3-widget-v2",
        "/api/music/file",
        "choose_audio_files",
        "routeMp3Window",
        "makeRemoteAudio",
        "BroadcastChannel",
        "widgetBounds",
        "#col-rail",
        "tph-mp3-opened",
        "resumeArmed",
        "tphSetSink",
        "No tracks yet",
        "Remove from playlist",
        "Clear the MP3 playlist?",
    ):
        assert needle in player, needle
    # + goes straight to the picker: no Add-MP3-files dialog, no library
    assert "openAddDialog" not in player
    assert "Add MP3 files" not in player
    assert 'TPH.postFile("/api/music"' not in player
    assert 'TPH.get("/api/music")' not in player


def test_mp3_widget_is_docked_on_presentation_and_engine_runs_hidden(client):
    """The visible widget stays on the Presentation tab only; playback
    itself lives in the desktop shell's hidden /mp3 engine window so
    music never pauses when the operator leaves the tab. Other pages
    carry no widget."""
    text = client.get("/present").text
    assert 'id="mp3-widget"' in text
    assert "/static/js/music.js" in text
    for page in ("/songs", "/media", "/settings", "/slides"):
        page_text = client.get(page).text
        assert 'id="mp3-widget"' not in page_text, page
        assert "/static/js/music.js" not in page_text, page
    mp3_page = client.get("/mp3")
    assert mp3_page.status_code == 200
    assert 'id="mp3-widget"' in mp3_page.text
    assert "/static/js/music.js" in mp3_page.text
    # never on the projector/stage outputs (their ?output=1/?stage=1 urls
    # are the same present.html, so the guard lives in music.js itself)
    player = client.get("/static/js/music.js").text
    assert 'params.has("output")' in player
    assert 'params.has("countdown")' in player


def test_mp3_play_on_empty_playlist_starts_the_picked_track(client):
    """Play with no tracks opens the picker AND starts what was picked
    (finishAdding cues/plays instead of leaving "No track loaded"), and
    the remote-control handshake survives messages sent before the
    engine window is listening."""
    player = client.get("/static/js/music.js").text
    assert "pickFiles(true)" in player
    assert "playAfterPick" in player
    assert "pendingPlayAfterPick" in player
    assert 'type: "play", src:' in player
    assert "remoteReady" in player
    assert "pendingRemotePlay" in player
    # the engine cues the first track when tracks arrive with nothing loaded
    assert "nothing loaded here yet" in player
    # a remote is entered only once a real engine window exists
    assert "opened.fallback" in player


def test_mp3_widget_hides_while_an_editor_is_open(client):
    """The widget belongs to the Presentation workspace: while the Lyrics
    Editor, Sermon editor, Deck Editor overlay or any dialog is open over
    the page it steps aside (playback continues), then comes back."""
    player = client.get("/static/js/music.js").text
    assert "function syncWidgetVisibility()" in player
    assert "#deck-editor-overlay" in player
    assert ".modal-backdrop" in player
    assert "new MutationObserver(syncWidgetVisibility)" in player


def test_settings_page_has_the_audio_cards(client):
    index = client.get("/settings").text
    for needle in (
        "Enable MP3 widget",
        'id="mp3-widget-enabled"',
        "Audio Output",
        "Audience output",
        'id="audio-output-audience"',
        'id="audio-test-audience"',
        "MP3 player",
        'id="audio-output-mp3"',
        'id="audio-test-mp3"',
        "Web page slides always play on the system default.",
        "Windows Settings &gt; Accessibility &gt; Audio &gt; Mono audio",
        'data-settings-group="audio"',
    ):
        assert needle in index, needle

    panel = client.get("/static/js/settings-panel.js").text
    assert 'id: "audio"' in panel
    assert 'label: "Audio"' in panel

    settings_js = client.get("/static/js/settings.js").text
    for needle in (
        "mp3_widget_enabled",
        "audio_output_audience",
        "audio_output_mp3",
        "tphPlayTestTone",
        "tphAudioOutputDevices",
    ):
        assert needle in settings_js, needle

    css = client.get("/static/css/app.css").text
    assert ".mp3-widget" in css
    assert ".set-switch-track" in css
