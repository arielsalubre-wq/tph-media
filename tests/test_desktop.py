"""Desktop shell: server helpers and the JavaScript bridge.

No window is opened here — the GUI itself only runs via ``python desktop.py``.
"""

from __future__ import annotations

import socket
import tempfile
from pathlib import Path

import pytest

from app.config import Settings
from app.desktop import (
    DesktopApi,
    base_url,
    find_free_port,
    start_server,
    wait_until_ready,
)
from app.main import create_app


def _port_is_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind(("127.0.0.1", port))
        except OSError:
            return False
    return True


def test_find_free_port_hands_out_a_usable_port():
    port = find_free_port()
    assert 1024 < port < 65536
    assert _port_is_free(port)


def test_base_url():
    assert base_url("127.0.0.1", 8765) == "http://127.0.0.1:8765"


def test_wait_until_ready_gives_up_when_nothing_listens():
    dead = base_url("127.0.0.1", find_free_port())
    assert wait_until_ready(dead, timeout=0.4) is False


def test_wait_until_ready_sees_a_real_server():
    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(
            database_url=f"sqlite:///{Path(tmp) / 'x.db'}",
            media_dir=str(Path(tmp) / "media"),
        )
        app = create_app(settings)
        port = find_free_port()
        server, thread = start_server(app, "127.0.0.1", port)
        try:
            assert wait_until_ready(base_url("127.0.0.1", port), timeout=15) is True
        finally:
            server.should_exit = True
            thread.join(timeout=5)


def test_api_refuses_addresses_outside_the_app():
    opened: list[str] = []
    api = DesktopApi("http://127.0.0.1:9", open_external=opened.append)

    assert api.open_window("https://evil.example/")["ok"] is False
    assert api.open_window("//evil.example")["ok"] is False
    assert api.open_in_browser("https://evil.example/")["ok"] is False
    assert opened == []


def test_api_hands_local_paths_to_the_system():
    opened: list[str] = []
    api = DesktopApi("http://127.0.0.1:9", open_external=opened.append)

    result = api.open_in_browser("present?output=1")
    assert result == {"ok": True, "url": "http://127.0.0.1:9/present?output=1"}
    assert opened == ["http://127.0.0.1:9/present?output=1"]


def test_api_reports_the_running_app():
    api = DesktopApi("http://127.0.0.1:9", open_external=lambda url: None)
    info = api.app_info()
    assert info["name"] == "TPH MEDIA"
    assert info["desktop"] is True
    assert info["base"] == "http://127.0.0.1:9"
    assert info["version"]


def test_list_displays_always_offers_at_least_one_screen():
    from app.desktop import _list_displays

    found = _list_displays()  # Win32 enumeration — empty only off-Windows
    assert isinstance(found, list)
    for display in found:
        assert {"index", "name", "x", "y", "width", "height", "primary"} <= set(
            display
        )

    api = DesktopApi("http://127.0.0.1:9", open_external=lambda url: None)
    screens = api.list_displays()["displays"]
    assert screens  # headless runs fall back to a "Default screen" entry
    assert screens[0]["index"] == 0


def test_open_window_places_the_output_on_the_chosen_screen(monkeypatch):
    """Display settings arrive as options: {"display": 1, "fullscreen": true}."""
    import webview

    screens = [
        {
            "index": 0,
            "name": "A",
            "x": 0,
            "y": 0,
            "width": 1920,
            "height": 1080,
            "primary": True,
        },
        {
            "index": 1,
            "name": "B",
            "x": 1920,
            "y": 0,
            "width": 1280,
            "height": 720,
            "primary": False,
        },
    ]
    monkeypatch.setattr("app.desktop._list_displays", lambda: list(screens))

    captured: dict = {}

    class FakeWindow:
        pass

    def fake_create_window(title, url, **kwargs):
        captured.update(kwargs)
        return FakeWindow()

    monkeypatch.setattr(webview, "create_window", fake_create_window)

    api = DesktopApi("http://127.0.0.1:9", open_external=lambda url: None)
    result = api.open_window(
        "/present?output=1", "Output", {"display": 1, "fullscreen": True}
    )

    assert result["ok"] is True
    assert "fallback" not in result  # the native path was taken, not the browser
    assert captured["fullscreen"] is True
    assert (captured["x"], captured["y"]) == (1920, 0)
    assert (captured["width"], captured["height"]) == (1280, 720)

    # out-of-range index falls back to the first screen; no options = windowed
    api.open_window("/present?output=1", "Output", {"display": 99})
    assert (captured["x"], captured["y"]) == (0, 0)
    assert captured["fullscreen"] is False


def test_stage_display_never_covers_the_main_output(monkeypatch):
    """The stage detects monitors and stays off the audience output's screen."""
    import webview

    screens = [
        {"index": 0, "name": "A", "x": 0, "y": 0, "width": 1920, "height": 1080, "primary": True},
        {"index": 1, "name": "B", "x": 1920, "y": 0, "width": 1280, "height": 720, "primary": False},
    ]
    monkeypatch.setattr("app.desktop._list_displays", lambda: list(screens))

    class FakeWindow:
        _tph_output = True
        _tph_display = 1  # the projector is on the second screen

    monkeypatch.setattr(webview, "windows", [FakeWindow()])

    captured: dict = {}

    def fake_create_window(title, url, **kwargs):
        captured.clear()
        captured.update(kwargs)
        return FakeWindow()

    monkeypatch.setattr(webview, "create_window", fake_create_window)

    api = DesktopApi("http://127.0.0.1:9", open_external=lambda url: None)
    # Asked for the output's own screen: the stage moves to the free one.
    api.open_window("/present?stage=1", "Stage Display", {"mark": "stage", "display": 1, "fullscreen": True})
    assert captured["fullscreen"] is True
    assert (captured["x"], captured["y"]) == (0, 0)

    # A single screen: fullscreen would replace the output, so open windowed.
    monkeypatch.setattr("app.desktop._list_displays", lambda: [screens[0]])
    monkeypatch.setattr(webview, "windows", [FakeWindow()])
    FakeWindow._tph_display = 0
    api.open_window("/present?stage=1", "Stage Display", {"mark": "stage", "display": 0, "fullscreen": True})
    assert captured["fullscreen"] is False
    assert (captured["x"], captured["y"]) == (0, 0)


def test_stage_reopens_on_the_screen_picked_this_time(monkeypatch):
    """Re-opening the stage on another monitor starts it there.

    Reusing the window as-is would raise it on the monitor it was first
    opened on and silently ignore the screen the operator just picked
    (``reposition`` is what the Stage Display page sends).
    """
    import webview

    screens = [
        {"index": 0, "name": "A", "x": 0, "y": 0, "width": 1920, "height": 1080, "primary": True},
        {"index": 1, "name": "B", "x": 1920, "y": 0, "width": 1280, "height": 720, "primary": False},
    ]
    monkeypatch.setattr("app.desktop._list_displays", lambda: list(screens))

    class FakeWindow:
        def __init__(self):
            self._tph_mark = "stage"
            self._tph_display = 0
            self.shown = False
            self.destroyed = False

        def show(self):
            self.shown = True

        def restore(self):
            pass

        def destroy(self):
            self.destroyed = True

    existing = FakeWindow()
    monkeypatch.setattr(webview, "windows", [existing])

    created: list[dict] = []

    def fake_create_window(title, url, **kwargs):
        created.append(kwargs)
        return FakeWindow()

    monkeypatch.setattr(webview, "create_window", fake_create_window)

    api = DesktopApi("http://127.0.0.1:9", open_external=lambda url: None)
    # Same screen and same frame: the window that exists is raised again.
    result = api.open_window(
        "/present?stage=1",
        "Stage Display",
        {"mark": "stage", "display": 0, "fullscreen": False, "reposition": True},
    )
    assert result.get("reused") is True
    assert created == []
    assert existing.shown
    assert not existing.destroyed

    # Another screen (fullscreen): it starts fresh over there instead.
    result = api.open_window(
        "/present?stage=1&fs=1",
        "Stage Display",
        {"mark": "stage", "display": 1, "fullscreen": True, "reposition": True},
    )
    assert result["ok"] is True
    assert existing.destroyed is True
    assert created, "the stage window was not opened on the picked screen"
    assert created[0]["fullscreen"] is True
    assert (created[0]["x"], created[0]["y"]) == (1920, 0)
    assert (created[0]["width"], created[0]["height"]) == (1280, 720)


def test_open_window_reuses_the_window_it_already_has(monkeypatch):
    """Pressing Present Screen again must not stack a second live screen.

    Every press used to call create_window, so the projector ended up with
    one copy of the output per press. An existing output window is shown and
    raised instead, and any extras from before this fix are dropped.
    """
    import webview

    class FakeWindow:
        def __init__(self, hidden=False):
            self._tph_output = True
            self._tph_hidden = hidden
            self.shown = False
            self.destroyed = False

        def show(self):
            self.shown = True

        def restore(self):
            pass

        def destroy(self):
            self.destroyed = True

    visible, hidden = FakeWindow(), FakeWindow(hidden=True)
    monkeypatch.setattr(webview, "windows", [hidden, visible])

    created: list = []
    monkeypatch.setattr(
        webview, "create_window", lambda *args, **kwargs: created.append(args)
    )

    api = DesktopApi("http://127.0.0.1:9", open_external=lambda url: None)
    result = api.open_window("/present?output=1", "Output", {"display": 1})

    assert result == {"ok": True, "reused": True}
    assert created == []  # no second window was made
    assert visible.shown and visible._tph_hidden is False  # the live one stays
    assert hidden.destroyed  # the duplicate is cleaned up

    # the only window left is a hidden one: show it, don't replace it
    lone = FakeWindow(hidden=True)
    monkeypatch.setattr(webview, "windows", [lone])
    assert api.open_window("/present?output=1", "Output") == {"ok": True, "reused": True}
    assert lone.shown and lone._tph_hidden is False
    assert created == []


def test_performance_flags_follow_the_saved_choices():
    from app.desktop import _performance_flags

    assert _performance_flags("cpu", "automatic") == (
        "--disable-accelerated-video-decode",
    )
    assert _performance_flags("gpu", "high") == (
        "--enable-accelerated-video-decode",
        "--force_high_performance_gpu",
    )
    assert _performance_flags("gpu", "power_saving") == (
        "--enable-accelerated-video-decode",
        "--force_low_power_gpu",
    )


def test_cli_help_exits_cleanly():
    from app.desktop import main

    with pytest.raises(SystemExit) as exit_info:
        main(["--help"])
    assert exit_info.value.code == 0


def test_second_launch_says_already_running_and_exits(monkeypatch):
    """Double-clicking the packaged app while it is open must not stack a
    duplicate: it shows the already-running message, raises the existing
    window, and exits cleanly before any server starts."""
    import sys

    import app.desktop as desktop

    shown: list[str] = []
    focused: list[bool] = []
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(desktop, "_acquire_single_instance", lambda: False)
    monkeypatch.setattr(desktop, "_show_already_running", lambda: shown.append("msg"))
    monkeypatch.setattr(desktop, "_focus_running_instance", lambda: focused.append(True))

    assert desktop.main([]) == 0
    assert shown == ["msg"]
    assert focused == [True]


def test_single_instance_mutex_detects_a_live_holder(monkeypatch):
    """The mutex itself: a live holder blocks the next acquire; once every
    holder lets go, acquiring succeeds again."""
    import ctypes
    import uuid

    import app.desktop as desktop

    if desktop.sys.platform != "win32":
        pytest.skip("named mutexes are Windows-only")
    name = f"TPH_MEDIA_Test_{uuid.uuid4().hex}"
    monkeypatch.setattr(desktop, "_SINGLE_INSTANCE_NAME", name)
    monkeypatch.setattr(desktop, "_SINGLE_INSTANCE_HANDLE", None)

    kernel32 = ctypes.windll.kernel32
    kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_bool, ctypes.c_wchar_p]
    kernel32.CreateMutexW.restype = ctypes.c_void_p
    holder = kernel32.CreateMutexW(None, False, name)
    assert holder
    try:
        assert desktop._acquire_single_instance() is False
    finally:
        kernel32.CloseHandle(holder)
    try:
        assert desktop._acquire_single_instance() is True
    finally:
        if desktop._SINGLE_INSTANCE_HANDLE is not None:
            kernel32.CloseHandle(desktop._SINGLE_INSTANCE_HANDLE)
            desktop._SINGLE_INSTANCE_HANDLE = None


def test_mp3_window_opens_once_and_remembers_a_user_close(monkeypatch):
    """The persistent MP3 window: opened once and reused, and closing it
    by hand is remembered so the app does not pop it straight back."""
    import webview

    class FakeEvent:
        def __init__(self):
            self.handlers = []

        def __iadd__(self, handler):
            self.handlers.append(handler)
            return self

    class FakeWindow:
        def __init__(self):
            self.events = type("Events", (), {"closed": FakeEvent()})()
            self.destroyed = False

        def hide(self):
            pass

        def show(self):
            pass

        def restore(self):
            pass

        def destroy(self):
            self.destroyed = True

    windows = []
    created_kwargs = []

    def fake_create_window(title, url, **kwargs):
        win = FakeWindow()
        windows.append(win)
        created_kwargs.append(kwargs)
        return win

    monkeypatch.setattr(webview, "create_window", fake_create_window)
    monkeypatch.setattr(webview, "windows", windows)

    api = DesktopApi("http://127.0.0.1:9", open_external=lambda url: None)
    assert api.mp3_window_state() == {"ok": True, "open": False, "user_closed": False}
    assert api.open_mp3_window()["ok"] is True
    assert api.open_mp3_window()["ok"] is True  # reused, not stacked
    assert len(windows) == 1
    # off-screen but VISIBLE: a hidden WebView2 window never loads its
    # media (readyState stays 0 and the music never plays)
    assert created_kwargs[0].get("hidden") is not True
    assert created_kwargs[0].get("x", 0) < -10000
    assert created_kwargs[0].get("y", 0) < -10000
    assert api.mp3_window_state()["open"] is True

    # the user closes it themselves: remembered, and not reopened by state checks
    for handler in windows[0].events.closed.handlers:
        handler()
    windows.clear()
    state = api.mp3_window_state()
    assert state["open"] is False
    assert state["user_closed"] is True
    assert api.close_mp3_window() == {"ok": True, "closed": 0}


def test_choose_audio_files_without_a_window_returns_no_paths():
    api = DesktopApi("http://127.0.0.1:9", open_external=lambda url: None)
    assert api.choose_audio_files() == {"ok": False, "paths": []}


def test_appdata_redirect_publishes_paths_even_after_migration(tmp_path, monkeypatch):
    """Regression: the migration marker must never skip publishing the
    %APPDATA% database/media locations — that once made the packaged app
    open a fresh empty database next to the exe while the user's real
    library sat untouched in %APPDATA%."""
    import os

    from app.desktop import _redirect_data_to_appdata

    appdata = tmp_path / "AppData" / "Roaming"
    data_dir = appdata / "TPH MEDIA"
    data_dir.mkdir(parents=True)
    (data_dir / ".migrated-from-exe").write_text("migrated\n", encoding="utf-8")
    exe_dir = tmp_path / "install"

    monkeypatch.setenv("APPDATA", str(appdata))
    monkeypatch.delenv("TPH_DATABASE_URL", raising=False)
    monkeypatch.delenv("TPH_MEDIA_DIR", raising=False)

    _redirect_data_to_appdata(exe_dir)

    assert os.environ["TPH_DATABASE_URL"] == (
        f"sqlite:///{(data_dir / 'tphmedia.db').as_posix()}"
    )
    assert os.environ["TPH_MEDIA_DIR"] == str(data_dir / "media")
