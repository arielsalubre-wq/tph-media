"""Desktop shell: run TPH MEDIA as a real application.

The FastAPI server starts on a free localhost port in a background thread and
a native pywebview window renders the UI — one process, no browser chrome.

    python desktop.py                 # native window
    python desktop.py --browser       # fall back to the default browser
    python desktop.py --windowed      # start in a normal window (default: fullscreen)
    python desktop.py --maximized     # start maximised instead of fullscreen
    python desktop.py --port 8000     # pin the port (default: any free port)
"""

from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
import time
import webbrowser
from collections.abc import Callable
from pathlib import Path
from typing import Any

HOST = "127.0.0.1"
APP_TITLE = "TPH MEDIA"


def _log_problem(where: str) -> None:
    """Best-effort note of a swallowed error in ``tphmedia-desktop.log``."""
    try:
        import traceback

        with open("tphmedia-desktop.log", "a", encoding="utf-8") as log:
            log.write(f"[{where}]\n{traceback.format_exc()}\n")
    except Exception:  # pragma: no cover - logging must never break the app
        pass

# --- server lifecycle ------------------------------------------------------


def find_free_port(host: str = HOST) -> int:
    """Ask the OS for a port nothing is using right now."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


def base_url(host: str, port: int) -> str:
    return f"http://{host}:{port}"


def start_server(app: Any, host: str, port: int) -> tuple[Any, threading.Thread]:
    """Run uvicorn in a daemon thread; returns (server, thread)."""
    import uvicorn

    config = uvicorn.Config(
        app, host=host, port=port, log_level="warning", access_log=False
    )
    server = uvicorn.Server(config)
    thread = threading.Thread(
        target=server.run, name="tphmedia-server", daemon=True
    )
    thread.start()
    return server, thread


def wait_until_ready(base: str, timeout: float = 20.0) -> bool:
    """Block until ``/api/health`` answers, or give up after ``timeout``."""
    from urllib.error import URLError
    from urllib.request import urlopen

    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urlopen(f"{base}/api/health", timeout=1) as response:
                if response.status == 200:
                    return True
        except (URLError, OSError):
            time.sleep(0.15)
    return False


# --- what the page can ask the desktop to do ------------------------------


def _safe_path(path: object) -> str | None:
    """Accept only local paths (``/present``), never external URLs."""
    if not isinstance(path, str):
        return None
    clean = path if path.startswith("/") else f"/{path}"
    if clean.startswith("//") or "://" in clean or "\\" in clean:
        return None
    return clean


def _list_displays() -> list[dict]:
    """Enumerate monitors with the Win32 API (best effort, never raises)."""
    try:
        import ctypes
        from ctypes import wintypes

        if not hasattr(ctypes, "windll"):  # not Windows
            return []

        class MonitorInfoEx(ctypes.Structure):
            _fields_ = [
                ("cbSize", wintypes.DWORD),
                ("rcMonitor", wintypes.RECT),
                ("rcWork", wintypes.RECT),
                ("dwFlags", wintypes.DWORD),
                ("szDevice", wintypes.WCHAR * 32),
            ]

        found: list[dict] = []

        def _callback(handle, _dc, _rect, _data):  # noqa: ANN001
            info = MonitorInfoEx()
            info.cbSize = ctypes.sizeof(MonitorInfoEx)
            if ctypes.windll.user32.GetMonitorInfoW(handle, ctypes.byref(info)):
                rect = info.rcMonitor
                found.append(
                    {
                        "index": len(found),
                        "name": info.szDevice,
                        "x": rect.left,
                        "y": rect.top,
                        "width": rect.right - rect.left,
                        "height": rect.bottom - rect.top,
                        "primary": bool(info.dwFlags & 0x1),
                    }
                )
            return 1

        enum_proc = ctypes.WINFUNCTYPE(
            ctypes.c_int,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.POINTER(wintypes.RECT),
            ctypes.c_ssize_t,
        )
        user32 = ctypes.windll.user32
        user32.GetMonitorInfoW.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        user32.GetMonitorInfoW.restype = wintypes.BOOL
        user32.EnumDisplayMonitors.argtypes = [
            ctypes.c_void_p,
            ctypes.c_void_p,
            enum_proc,
            ctypes.c_ssize_t,
        ]
        user32.EnumDisplayMonitors.restype = wintypes.BOOL
        user32.EnumDisplayMonitors(None, None, enum_proc(_callback), 0)
        return found
    except Exception:  # pragma: no cover - platform dependent
        return []


def _list_gpus() -> list[dict]:
    """Graphics adapters Windows reports, marked with the one in use.

    Used by Settings ▸ Performance to say what the machine has. Best effort:
    an empty list off Windows (or when PowerShell is unavailable), and the
    card simply hides the "Found:" line.
    """
    if sys.platform != "win32":
        return []
    script = (
        "Get-CimInstance Win32_VideoController | "
        "Select-Object Name,CurrentHorizontalResolution,CurrentVerticalResolution "
        "| ConvertTo-Json -Compress"
    )
    try:
        import json
        import subprocess

        result = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True,
            text=True,
            timeout=8,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            check=False,
        )
        if result.returncode != 0 or not result.stdout.strip():
            return []
        data = json.loads(result.stdout)
    except Exception:  # pragma: no cover - platform dependent
        return []
    if isinstance(data, dict):
        data = [data]
    if not isinstance(data, list):
        return []
    gpus: list[dict] = []
    for item in data:
        if not isinstance(item, dict):
            continue
        name = str(item.get("Name") or "").strip()
        if not name:
            continue
        # A controller that drives a display has a current resolution; the
        # second (idle) chip of a laptop usually reports 0 × 0.
        in_use = bool(item.get("CurrentHorizontalResolution")) or bool(
            item.get("CurrentVerticalResolution")
        )
        gpus.append({"name": name, "in_use": in_use})
    return gpus


def _hide_menu_bar(window: Any) -> None:
    """Hide any native menu bar on one window.

    Kept as a safety net for windows opened after startup (the projector and
    stage displays): if a renderer ever attaches a WinForms ``MenuStrip``,
    remove it so the page fills the frame. Best effort: silently does
    nothing on non-WinForms renderers.
    """

    def _hide(*_args: Any) -> None:
        try:
            from System import Action  # type: ignore[import-not-found]
            from System.Drawing import Color  # type: ignore[import-not-found]

            form = window.native

            def work() -> None:
                for control in list(form.Controls):
                    # match by name — no extra .NET type import needed
                    if control.GetType().Name == "MenuStrip":
                        control.Visible = False
                        form.Controls.Remove(control)
                try:
                    form.MainMenuStrip = None
                except Exception:  # pragma: no cover - platform dependent
                    pass
                form.BackColor = Color.Black  # no white strip showing through
                form.PerformLayout()

            if form.InvokeRequired:
                form.Invoke(Action(work))
            else:
                work()
        except Exception:  # pragma: no cover - platform dependent
            _log_problem("hide menu bar")

    # The menu can be added after the window first shows — run again once the
    # page has loaded (removing it twice is harmless). Best effort: a window
    # without an events bus (a test double) must not take open_window down.
    try:
        window.events.shown += _hide
        window.events.loaded += _hide
    except Exception:  # pragma: no cover - renderer dependent
        pass


_KEEP_ALIVE: list[Any] = []  # window-proc callbacks must not be garbage collected


def _claim_top_strip(hwnd: Any) -> None:
    """Make the web page fill the window right up to its top edge.

    A window with a resize frame but no title bar still reserves a strip at
    the top, which shows up as a white panel above the page. Intercept
    ``WM_NCCALCSIZE`` and keep the top edge where it was, so only the left,
    right and bottom resize borders remain. Windows only.
    """
    import ctypes

    user32 = ctypes.windll.user32
    wm_nccalcsize = 0x0083
    gwl_wndproc = -4

    proc_type = ctypes.WINFUNCTYPE(
        ctypes.c_ssize_t, ctypes.c_void_p, ctypes.c_uint,
        ctypes.c_size_t, ctypes.c_ssize_t,
    )
    user32.CallWindowProcW.restype = ctypes.c_ssize_t
    user32.CallWindowProcW.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint,
        ctypes.c_size_t, ctypes.c_ssize_t,
    ]
    user32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
    user32.SetWindowLongPtrW.argtypes = [
        ctypes.c_void_p, ctypes.c_int, ctypes.c_ssize_t,
    ]
    original: list[int] = [0]

    def _proc(handle, msg, wparam, lparam):  # noqa: ANN001
        if msg == wm_nccalcsize and wparam:
            top = ctypes.c_long.from_address(lparam + 4)  # RECT.top
            keep = top.value
            result = user32.CallWindowProcW(
                original[0], handle, msg, wparam, lparam
            )
            top.value = keep
            return result
        return user32.CallWindowProcW(original[0], handle, msg, wparam, lparam)

    callback = proc_type(_proc)
    _KEEP_ALIVE.append(callback)
    original[0] = user32.SetWindowLongPtrW(
        hwnd, gwl_wndproc, ctypes.cast(callback, ctypes.c_void_p).value
    )


def _remove_title_bar(window: Any) -> None:
    """Strip the title bar from a window but keep its edges resizable.

    Removes ``WS_CAPTION`` (title, icon, minimise/maximise/close) and adds
    ``WS_THICKFRAME`` so the output screen can still be resized by dragging
    its edges or corners with the cursor. Windows only, best effort.
    """

    def _strip(*_args: Any) -> None:
        try:
            import ctypes

            if not hasattr(ctypes, "windll"):
                return
            hwnd = ctypes.c_void_p(int(window.native.Handle.ToInt64()))
            window._tph_hwnd = hwnd.value  # noqa: SLF001 - used for dragging
            user32 = ctypes.windll.user32
            user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
            user32.GetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int]
            user32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
            user32.SetWindowLongPtrW.argtypes = [
                ctypes.c_void_p, ctypes.c_int, ctypes.c_ssize_t,
            ]
            user32.SetWindowPos.argtypes = [
                ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int,
                ctypes.c_int, ctypes.c_int, ctypes.c_uint,
            ]
            gwl_style = -16
            ws_caption = 0x00C00000  # title bar + border
            ws_thickframe = 0x00040000  # resize edges
            style = user32.GetWindowLongPtrW(hwnd, gwl_style)
            style = (style & ~ws_caption) | ws_thickframe
            user32.SetWindowLongPtrW(hwnd, gwl_style, style)
            _claim_top_strip(hwnd)
            # NOMOVE | NOSIZE | NOZORDER | NOACTIVATE | FRAMECHANGED
            user32.SetWindowPos(hwnd, None, 0, 0, 0, 0, 0x37)
        except Exception:  # pragma: no cover - platform dependent
            _log_problem("remove title bar")

    window.events.shown += _strip


_CLOSE_KEY_JS = """
(function () {
  if (window.__tphCloseKey) return;
  window.__tphCloseKey = true;
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'c') {
      e.preventDefault();
      var api = window.pywebview && window.pywebview.api;
      if (api && api.close_marked) api.close_marked('__TPH_MARK__');
      else if (api && api.close_output) api.close_output();
    }
  }, true);
})();
"""


_DRAG_JS = """
(function () {
  if (window.__tphDrag) return;
  window.__tphDrag = true;
  var st = document.createElement('style');
  st.textContent = 'html,body{user-select:none;-webkit-user-select:none;}';
  document.head.appendChild(st);
  var drag = null, pending = null, busy = false;
  function api() { return window.pywebview && window.pywebview.api; }
  function flush() {
    var a = api();
    if (busy || !pending || !a || !a.move_output) return;
    var p = pending; pending = null; busy = true;
    a.move_output(p.x, p.y, '__TPH_MARK__').then(
      function () { busy = false; flush(); },
      function () { busy = false; });
  }
  document.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    var a = api();
    if (!a || !a.output_position) return;
    var d = { sx: e.screenX, sy: e.screenY, base: null };
    drag = d;
    a.output_position('__TPH_MARK__').then(function (pos) {
      if (drag === d && pos && pos.ok) d.base = pos;
    });
  }, true);
  window.addEventListener('mousemove', function (e) {
    if (!drag || !drag.base) return;
    var r = window.devicePixelRatio || 1;
    pending = {
      x: Math.round(drag.base.x + (e.screenX - drag.sx) * r),
      y: Math.round(drag.base.y + (e.screenY - drag.sy) * r)
    };
    flush();
  }, true);
  function stop() { drag = null; pending = null; }
  window.addEventListener('mouseup', stop, true);
  window.addEventListener('blur', stop);
})();
"""


def _close_with_ctrl_c(window: Any, drag: bool = True, mark: str = "output") -> None:
    """Inject the output-screen keyboard/mouse helpers after each page load.

    Ctrl+C closes the window; holding the left mouse button drags it (not in
    fullscreen, where it would only slide off the screen). ``mark`` is which
    kind of window this is (``output`` / ``stage``): the stage display must
    close and move only itself, never the projector.
    """

    def _inject(*_args: Any) -> None:
        try:
            window.evaluate_js(_CLOSE_KEY_JS.replace("__TPH_MARK__", mark))
            if drag:
                window.evaluate_js(_DRAG_JS.replace("__TPH_MARK__", mark))
        except Exception:  # pragma: no cover - renderer dependent
            pass

    try:
        window.events.loaded += _inject
    except Exception:  # pragma: no cover - renderer dependent
        pass


_FULLSCREEN_KEY_JS = """
(function () {
  if (window.__tphF11) return;
  window.__tphF11 = true;
  document.addEventListener('keydown', function (e) {
    if (e.key === 'F11') {
      e.preventDefault();
      var api = window.pywebview && window.pywebview.api;
      if (api && api.toggle_fullscreen) api.toggle_fullscreen();
    }
  }, true);
})();
"""


def _fullscreen_with_f11(window: Any) -> None:
    """F11 switches the main window in and out of fullscreen."""

    def _inject(*_args: Any) -> None:
        try:
            window.evaluate_js(_FULLSCREEN_KEY_JS)
        except Exception:  # pragma: no cover - renderer dependent
            pass

    window.events.loaded += _inject


class DesktopApi:
    """Bridge exposed to JavaScript as ``window.pywebview.api``."""

    def __init__(self, base: str, *, open_external: Callable[[str], Any] | None = None):
        self.base = base.rstrip("/")
        self._open_external = open_external or webbrowser.open
        self._main_window: Any = None  # set by run_window()
        self._fullscreen: dict[str, bool] = {}  # mark → window fills its monitor
        self._mp3_window: Any = None
        self._mp3_user_closed = False  # user closed it: stay away until re-enabled
        self._mp3_programmatic_close = False

    def url(self, path: str) -> str:
        path = path if path.startswith("/") else f"/{path}"
        return f"{self.base}{path}"

    # -- called from the page ----------------------------------------------

    def app_info(self) -> dict:
        from app.config import get_settings

        settings = get_settings()
        return {
            "name": settings.app_name,
            "version": settings.version,
            "base": self.base,
            "desktop": True,
        }

    def list_displays(self) -> dict:
        """Monitors for the Display settings card (falls back to one)."""
        found = _list_displays()
        if not found:
            found = [
                {
                    "index": 0,
                    "name": "Default screen",
                    "x": 0,
                    "y": 0,
                    "width": None,
                    "height": None,
                    "primary": True,
                }
            ]
        return {"displays": found}

    def gpu_info(self) -> dict:
        """Graphics adapters for Settings ▸ Performance (empty off Windows)."""
        return {"gpus": _list_gpus()}

    def _goes_elsewhere(self, win: Any, opts: dict, mark: str) -> bool:
        """True when ``opts`` would send an existing window to another screen.

        Used with ``reposition`` (the stage display): reusing the window as-is
        would raise it on the monitor it was first opened on, silently
        ignoring the screen the operator just picked.
        """
        try:
            want = int(opts.get("display") or 0)
        except (TypeError, ValueError):
            want = 0
        current = getattr(win, "_tph_display", None)
        if current is not None and int(current) != want:
            return True
        return bool(self._fullscreen.get(mark, False)) != bool(opts.get("fullscreen"))

    def open_window(
        self, path: str, title: str = APP_TITLE, options: dict | None = None
    ) -> dict:
        """Open a second native window (the projector/output screen).

        ``options`` carries the Display settings — ``{"display": 0,
        "fullscreen": true}`` — so the output lands on the chosen monitor.
        If an output window is already up it is shown and raised again
        instead of a second one being created (see ``_reuse_output``).
        """
        local = _safe_path(path)
        if local is None:
            return {"ok": False, "error": "Refusing to open that address."}
        opts = options if isinstance(options, dict) else {}
        mark = str(opts.get("mark") or "output")
        try:
            import webview

            # Already open? Show that window again — pressing Present Screen
            # (or Stage Display) must never stack a second copy. Each kind of
            # window carries its own mark, so the projector and the stage
            # display never reuse (or destroy) each other's window. The legacy
            # `_tph_output` flag still counts as the output mark.
            existing = [
                w for w in list(webview.windows)
                if (
                    getattr(w, "_tph_mark", None) == mark
                    or (mark == "output" and getattr(w, "_tph_output", False))
                )
            ]
            if existing and opts.get("reposition") and self._goes_elsewhere(
                existing[0], opts, mark
            ):
                # The stage was asked for another screen (or frame): raising
                # the old window would leave it where it already was, so start
                # it again on the monitor that was picked this time.
                for win in existing:
                    try:
                        win.destroy()
                    except Exception:  # pragma: no cover - already gone
                        pass
                existing = []
            if existing:
                # An editor window (the Deck Editor) is reused for a new
                # document: point it at the new page instead of leaving the
                # old one on screen.
                navigate = self.url(local) if opts.get("navigate") else None
                return self._reuse_output(existing, navigate)

            try:
                display_index = int(opts.get("display") or 0)
            except (TypeError, ValueError):
                display_index = 0
            fullscreen = bool(opts.get("fullscreen"))
            # framed: a normal window with its title bar (the Deck Editor).
            # The projector and stage display stay frameless so they can
            # fill a screen without chrome.
            framed = bool(opts.get("framed"))

            displays = _list_displays()
            # The stage display is a companion to the audience output, never a
            # replacement for it. Fullscreen on the monitor the output already
            # uses would cover the congregation's screen, so move the stage to
            # another monitor when there is one, and fall back to a windowed
            # stage when the machine only has a single screen.
            if str(mark).startswith("stage") and fullscreen:
                occupied = {
                    getattr(w, "_tph_display", None)
                    for w in list(webview.windows)
                    if getattr(w, "_tph_output", False)
                    or getattr(w, "_tph_mark", None) == "output"
                }
                occupied.discard(None)
                if display_index in occupied:
                    free = [
                        display["index"]
                        for display in displays
                        if display["index"] not in occupied
                    ]
                    if free:
                        display_index = free[0]
                    else:
                        fullscreen = False  # one screen: never cover the output

            geometry: dict[str, Any] = {"width": 1280, "height": 760}
            if displays:
                chosen = (
                    displays[display_index]
                    if 0 <= display_index < len(displays)
                    else displays[0]
                )
                geometry = {
                    "x": chosen["x"],
                    "y": chosen["y"],
                    "width": chosen["width"],
                    "height": chosen["height"],
                }

            # A stage display is a desk window, not a projector: the caller
            # picks its frame instead of it filling the whole monitor.
            try:
                want_w = int(opts.get("width") or 0)
                want_h = int(opts.get("height") or 0)
            except (TypeError, ValueError):
                want_w = want_h = 0
            if want_w and want_h:
                # keep the display's x/y: the window must land on — and
                # fullscreen into — the chosen monitor, not the primary one
                geometry.update(
                    {"width": max(720, want_w), "height": max(480, want_h)}
                )

            window = webview.create_window(
                f"{title} — {APP_TITLE}" if title else APP_TITLE,
                self.url(local),
                js_api=self,
                min_size=(720, 480),
                resizable=True,
                background_color="#000000",
                text_select=True,
                fullscreen=fullscreen,
                **geometry,
            )
            window._tph_mark = mark  # noqa: SLF001 - reuse key for open_window()
            window._tph_display = display_index  # noqa: SLF001 - which monitor
            self._fullscreen[mark] = fullscreen  # the stage button's state
            if mark == "output":
                window._tph_output = True  # noqa: SLF001 - output-window marker
            _hide_menu_bar(window)  # output screen: no menu strip
            if not fullscreen and not framed:
                # windowed: no title bar, resize from the edges. Fullscreen is
                # left to pywebview — adding a resize frame back is what left
                # a gap around the screen.
                _remove_title_bar(window)
            if not framed:
                # Ctrl+C closes this window; dragging only when windowed.
                # A framed editor keeps the normal title bar instead, so its
                # Ctrl+C must keep copying text.
                _close_with_ctrl_c(window, drag=not fullscreen, mark=mark)
            return {"ok": True, "url": self.url(local)}
        except Exception as exc:  # pragma: no cover - renderer dependent
            try:
                self._open_external(self.url(local))
                return {"ok": True, "fallback": "browser", "error": str(exc)}
            except Exception:
                return {"ok": False, "error": str(exc)}

    @staticmethod
    def _output_hwnd(mark: str = "output") -> int | None:
        """Native handle of the auxiliary window under ``mark`` (the focused one if several)."""
        import ctypes

        import webview

        handles = [
            getattr(w, "_tph_hwnd", None)
            for w in webview.windows
            if (
                getattr(w, "_tph_mark", None) == mark
                or (mark == "output" and getattr(w, "_tph_output", False))
            )
        ]
        handles = [h for h in handles if h]
        if not handles:
            return None
        try:
            foreground = ctypes.windll.user32.GetForegroundWindow()
        except Exception:  # pragma: no cover - platform dependent
            foreground = None
        return foreground if foreground in handles else handles[0]

    def output_position(self, mark: str = "output") -> dict:
        """Current top-left of the window under ``mark``, in screen pixels."""
        try:
            import ctypes
            from ctypes import wintypes

            hwnd = self._output_hwnd(mark)
            if not hwnd:
                return {"ok": False}
            rect = wintypes.RECT()
            ctypes.windll.user32.GetWindowRect(
                ctypes.c_void_p(hwnd), ctypes.byref(rect)
            )
            return {"ok": True, "x": rect.left, "y": rect.top}
        except Exception as exc:  # pragma: no cover - platform dependent
            return {"ok": False, "error": str(exc)}

    def move_output(self, x: int, y: int, mark: str = "output") -> dict:
        """Move the window under ``mark`` to ``(x, y)`` — used while dragging it."""
        try:
            import ctypes

            hwnd = self._output_hwnd(mark)
            if not hwnd:
                return {"ok": False}
            # NOSIZE | NOZORDER | NOACTIVATE
            ctypes.windll.user32.SetWindowPos(
                ctypes.c_void_p(hwnd), None, int(x), int(y), 0, 0, 0x15
            )
            return {"ok": True}
        except Exception as exc:  # pragma: no cover - platform dependent
            return {"ok": False, "error": str(exc)}

    @staticmethod
    def _output_windows() -> list[Any]:
        import webview

        return [w for w in list(webview.windows) if getattr(w, "_tph_output", False)]

    @staticmethod
    def _reuse_output(wins: list[Any], navigate: str | None = None) -> dict:
        """Show the output window that already exists instead of making another.

        Pressing Present Screen over and over used to stack one window per
        press — each a full copy of the live screen, all on the same projector.
        Now the extras are dropped, the one that is left (a visible one if
        there is one) comes back and is raised, and the caller is told the
        window was reused so it never expects a new one. ``navigate`` loads a
        new address into the kept window (the Deck Editor reusing its window
        for another deck).
        """
        keep = next(
            (w for w in wins if not getattr(w, "_tph_hidden", False)), wins[0]
        )
        for extra in [w for w in wins if w is not keep]:
            try:
                extra.destroy()
            except Exception:  # pragma: no cover - already gone
                pass
        try:
            keep.restore()  # no-op unless it was minimised
        except Exception:  # pragma: no cover - renderer dependent
            pass
        try:
            keep.show()
            keep._tph_hidden = False  # noqa: SLF001 - matches show_output()
        except Exception:  # pragma: no cover - renderer dependent
            pass
        if navigate:
            try:
                keep.load_url(navigate)
            except Exception:  # pragma: no cover - renderer dependent
                pass
        try:
            # raise it above whatever is focused: pywebview's show() does not
            # guarantee that, and a press of Present Screen means "put the
            # projector back in front".
            import ctypes

            if hasattr(ctypes, "windll"):
                hwnd = getattr(keep, "_tph_hwnd", None) or int(
                    keep.native.Handle.ToInt64()
                )
                ctypes.windll.user32.SetForegroundWindow(ctypes.c_void_p(hwnd))
        except Exception:  # pragma: no cover - best effort only
            pass
        return {"ok": True, "reused": True}

    def output_is_open(self) -> dict:
        """State of the projector/output window, polled by the control screen:
        ``open`` = a window exists, ``hidden`` = it exists but is hidden."""
        try:
            wins = self._output_windows()
            hidden = bool(wins) and all(getattr(w, "_tph_hidden", False) for w in wins)
            return {"ok": True, "open": len(wins) > 0, "hidden": hidden}
        except Exception as exc:  # pragma: no cover - renderer dependent
            return {"ok": False, "error": str(exc)}

    def hide_output(self) -> dict:
        """Hide the projector window without closing it (Hide Screen button)."""
        try:
            for win in self._output_windows():
                win.hide()
                win._tph_hidden = True  # noqa: SLF001
            return {"ok": True}
        except Exception as exc:  # pragma: no cover - renderer dependent
            return {"ok": False, "error": str(exc)}

    def show_output(self) -> dict:
        """Bring a hidden projector window back (Show Screen button)."""
        try:
            for win in self._output_windows():
                win.show()
                win._tph_hidden = False  # noqa: SLF001
            return {"ok": True}
        except Exception as exc:  # pragma: no cover - renderer dependent
            return {"ok": False, "error": str(exc)}

    def close_marked(self, mark: str = "output") -> dict:
        """Close the window(s) opened under ``mark`` — Ctrl+C inside one of them."""
        try:
            import webview

            want = str(mark or "output")
            closed = 0
            for win in list(webview.windows):
                got = getattr(win, "_tph_mark", None)
                if got is None and getattr(win, "_tph_output", False):
                    got = "output"
                if got == want:
                    win.destroy()
                    closed += 1
            return {"ok": True, "closed": closed}
        except Exception as exc:  # pragma: no cover - renderer dependent
            return {"ok": False, "error": str(exc)}

    def close_output(self) -> dict:
        """Close the projector window(s) and the stage display.

        Called by Ctrl+C's fallback and when the main window closes — the app
        must not stay alive behind a lone output screen.
        """
        try:
            import webview

            closed = 0
            for win in list(webview.windows):
                if getattr(win, "_tph_output", False) or getattr(win, "_tph_mark", None):
                    win.destroy()
                    closed += 1
            return {"ok": True, "closed": closed}
        except Exception as exc:  # pragma: no cover - renderer dependent
            return {"ok": False, "error": str(exc)}

    def toggle_fullscreen(self) -> dict:
        """Switch the main window between fullscreen and windowed (F11)."""
        window = self._main_window
        if window is None:
            return {"ok": False}
        try:
            window.toggle_fullscreen()
            return {"ok": True}
        except Exception as exc:  # pragma: no cover - renderer dependent
            return {"ok": False, "error": str(exc)}

    def toggle_window_fullscreen(self, mark: str = "stage") -> dict:
        """Fullscreen (or un-fullscreen) the window under ``mark``.

        The Stage Display header button (and F) calls this: the stage is
        meant to own a whole monitor, so the NATIVE window fills it. The
        resulting state is tracked per mark and reported back so the
        button can light up in sync with the window.
        """
        try:
            import webview

            target = next(
                (
                    w
                    for w in list(webview.windows)
                    if getattr(w, "_tph_mark", None) == mark
                    or (mark == "output" and getattr(w, "_tph_output", False))
                ),
                None,
            )
            if target is None:
                return {"ok": False, "error": "window not open"}
            target.toggle_fullscreen()
            now = not self._fullscreen.get(mark, False)
            self._fullscreen[mark] = now
            return {"ok": True, "fullscreen": now}
        except Exception as exc:  # pragma: no cover - renderer dependent
            return {"ok": False, "error": str(exc)}

    def window_fullscreen(self, mark: str = "stage") -> dict:
        """Whether the marked window fills its monitor right now."""
        return {"ok": True, "fullscreen": bool(self._fullscreen.get(mark))}

    def choose_image_file(self) -> str | None:
        """Open a native file picker for a still image — returns the path."""
        window = self._main_window
        if window is None:
            return None
        try:
            import webview

            result = window.create_file_dialog(
                webview.OPEN_DIALOG,
                directory="",
                allow_multiple=False,
                file_types=(
                    "Image files (*.jpg;*.jpeg;*.png;*.gif;*.bmp;*.webp;*.svg;*.avif)",
                    "All files (*.*)",
                ),
            )
            if result:
                return result[0]  # type: ignore[index]
        except Exception as exc:  # pragma: no cover - renderer dependent
            _log_problem("choose image file")
            print(f"File dialog failed: {exc}", file=sys.stderr)
        return None

    def choose_video_file(self) -> str | None:
        """Open a native file picker for a video file — returns the path."""
        window = self._main_window
        if window is None:
            return None
        try:
            import webview

            result = window.create_file_dialog(
                webview.OPEN_DIALOG,
                directory="",
                allow_multiple=False,
                file_types=(
                    "Video files (*.mp4;*.mkv;*.mov;*.webm;*.m4v;*.ogv;*.avi)",
                    "All files (*.*)",
                ),
            )
            if result:
                return result[0]  # type: ignore[index]
        except Exception as exc:  # pragma: no cover - renderer dependent
            _log_problem("choose video file")
            print(f"File dialog failed: {exc}", file=sys.stderr)
        return None

    def choose_audio_files(self) -> dict:
        """Native picker for local music files — returns their full paths.

        The MP3 player streams these in place (``/api/music/file``); no
        copies are imported into the app.
        """
        window = self._main_window
        if window is None:
            return {"ok": False, "paths": []}
        try:
            import webview

            result = window.create_file_dialog(
                webview.OPEN_DIALOG,
                directory="",
                allow_multiple=True,
                file_types=(
                    "Audio files (*.mp3;*.wav;*.m4a;*.aac;*.ogg;*.opus;*.flac)",
                    "All files (*.*)",
                ),
            )
            return {"ok": True, "paths": [str(p) for p in result] if result else []}
        except Exception as exc:  # pragma: no cover - renderer dependent
            _log_problem("choose audio files")
            print(f"File dialog failed: {exc}", file=sys.stderr)
            return {"ok": False, "paths": []}

    # -- the persistent MP3 player window -----------------------------------
    # Music lives in its own little window (/mp3) so playback keeps going
    # while the main window moves between workspace tabs: navigating the
    # main window can never stop a song that is playing in another window.

    def _on_mp3_window_closed(self) -> None:
        self._mp3_window = None
        if self._mp3_programmatic_close:
            self._mp3_programmatic_close = False
        else:
            self._mp3_user_closed = True

    def mp3_window_state(self) -> dict:
        """Whether the MP3 player window is up (and why it is not)."""
        try:
            import webview

            open_now = any(
                getattr(win, "_tph_mark", None) == "mp3" for win in list(webview.windows)
            )
        except Exception:  # pragma: no cover - renderer dependent
            open_now = self._mp3_window is not None
        return {"ok": True, "open": open_now, "user_closed": self._mp3_user_closed}

    def open_mp3_window(self) -> dict:
        """Show the MP3 player window, creating it on first use."""
        self._mp3_user_closed = False
        try:
            import webview

            existing = [
                win
                for win in list(webview.windows)
                if getattr(win, "_tph_mark", None) == "mp3"
            ]
            if existing:
                return self._reuse_output(existing, None)
            # Off-screen, NOT hidden: this window is only the playback
            # engine (the visible player stays docked on the Presentation
            # tab and remote-controls it over BroadcastChannel). A hidden
            # WebView2 window never loads its media — the <audio> stays at
            # readyState 0 with no duration and play() just spins — while
            # the same window shown far off-screen plays normally.
            try:
                window = webview.create_window(
                    "MP3 Player",
                    self.url("/mp3"),
                    js_api=self,
                    x=-32000,
                    y=-32000,
                    width=380,
                    height=200,
                    min_size=(380, 170),
                    resizable=True,
                    background_color="#14171d",
                    text_select=True,
                )
            except TypeError:  # older pywebview without x/y placement
                window = webview.create_window(
                    "MP3 Player",
                    self.url("/mp3"),
                    js_api=self,
                    width=380,
                    height=200,
                    min_size=(380, 170),
                    resizable=True,
                    background_color="#14171d",
                    text_select=True,
                )
                try:
                    window.move(-32000, -32000)
                except Exception:  # pragma: no cover - renderer dependent
                    pass
            window._tph_mark = "mp3"  # noqa: SLF001 - close_output() sweeps it too
            self._mp3_window = window

            def _closed() -> None:
                self._on_mp3_window_closed()

            try:
                window.events.closed += _closed
            except Exception:  # pragma: no cover - renderer dependent
                pass
            return {"ok": True}
        except Exception as exc:  # pragma: no cover - renderer dependent
            try:
                self._open_external(self.url("/mp3"))
                return {"ok": True, "fallback": "browser", "error": str(exc)}
            except Exception:
                return {"ok": False, "error": str(exc)}

    def close_mp3_window(self) -> dict:
        """Close the MP3 player window without marking it user-closed."""
        try:
            import webview

            closed = 0
            for win in list(webview.windows):
                if getattr(win, "_tph_mark", None) == "mp3":
                    self._mp3_programmatic_close = True
                    win.destroy()
                    closed += 1
            if closed:
                self._mp3_window = None
            return {"ok": True, "closed": closed}
        except Exception as exc:  # pragma: no cover - renderer dependent
            return {"ok": False, "error": str(exc)}

    def open_in_browser(self, path: str) -> dict:
        """Open a local path in the system browser."""
        local = _safe_path(path)
        if local is None:
            return {"ok": False, "error": "Refusing to open that address."}
        try:
            self._open_external(self.url(local))
            return {"ok": True, "url": self.url(local)}
        except Exception as exc:  # pragma: no cover - OS dependent
            return {"ok": False, "error": str(exc)}


# --- the native window -----------------------------------------------------


_AUTOPLAY_FLAG = "--autoplay-policy=no-user-gesture-required"
# Keep the projector alive while another window (the Stage Display opens
# fullscreen) covers it: Chromium's occlusion tracking otherwise treats a
# covered window as hidden and pauses its <video> and animation frames, which
# froze the logo loop and every looping background. Timer throttling is part
# of the same treatment — the JS keep-alive that restarts a paused clip runs
# on an interval, so it must keep firing while the window sits covered.
_KEEP_ALIVE_FEATURE = "CalculateNativeWinOcclusion"
_KEEP_ALIVE_FLAGS = (
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
)
# Compositor work stays on the graphics card: background crossfades and the
# projector's video layers are full-screen, and rasterising them on the CPU
# is what shows up as jank on integrated GPUs.
_GPU_FLAGS = (
    "--enable-gpu-rasterization",
    "--enable-zero-copy",
)

# Settings ▸ Performance. Chromium fixes these choices when the app starts,
# so the saved values are read once at launch and merged into the same
# argument string as the autoplay/keep-alive switches.
_PERFORMANCE_FLAGS: tuple[str, ...] = ()


def _performance_flags(
    video_decoding: str, graphics_processor: str
) -> tuple[str, ...]:
    """Chromium switches for the two Performance choices.

    ``cpu`` decoding is the steadiest (a busy compositor cannot stall it the
    way a hardware decoder shared with another app can); ``gpu`` hands the
    work to the graphics card. The processor preference only matters on
    machines with two chips and is ignored by a single-GPU computer.
    """
    flags: list[str] = []
    if video_decoding == "cpu":
        flags.append("--disable-accelerated-video-decode")
    elif video_decoding == "gpu":
        flags.append("--enable-accelerated-video-decode")
    if graphics_processor == "high":
        flags.append("--force_high_performance_gpu")
    elif graphics_processor == "power_saving":
        flags.append("--force_low_power_gpu")
    return tuple(flags)


def _apply_gpu_preference(choice: str) -> None:
    """Tell Windows which graphics chip this app should use.

    The same per-app preference as Settings ▸ Display ▸ Graphics: Windows
    reads it the next time the executable starts. Only a packaged build has
    its own executable — from source this would change python.exe for every
    script on the machine, so it is skipped there.
    """
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return
    try:
        import winreg

        key_path = r"Software\Microsoft\DirectX\UserGpuPreferences"
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key_path) as key:
            name = str(Path(sys.executable).resolve())
            if choice == "high":
                winreg.SetValueEx(key, name, 0, winreg.REG_SZ, "GpuPreference=2;")
            elif choice == "power_saving":
                winreg.SetValueEx(key, name, 0, winreg.REG_SZ, "GpuPreference=1;")
            else:
                try:
                    winreg.DeleteValue(key, name)
                except FileNotFoundError:
                    pass
    except OSError:  # pragma: no cover - registry access is best effort
        pass


def _apply_performance_preferences(prefs: dict[str, Any]) -> None:
    """Remember the saved Performance choices for the next WebView start."""
    global _PERFORMANCE_FLAGS
    video_decoding = str(prefs.get("video_decoding") or "cpu")
    graphics_processor = str(prefs.get("graphics_processor") or "automatic")
    _PERFORMANCE_FLAGS = _performance_flags(video_decoding, graphics_processor)
    _apply_gpu_preference(graphics_processor)


# WebView2 (Chromium) keeps every .js/.css it loaded in its disk cache, and
# the pages carry hand-written ?v= numbers that are easy to forget to bump.
# Bounding the cache to a byte makes each launch read the files from the
# local server again, so an edited interface can never come back from an
# old cached copy.
_CACHE_FLAGS = (
    "--disk-cache-size=1",
    "--media-cache-size=1",
)


def _merge_browser_args(current: str) -> str:
    """Add the autoplay, keep-alive, GPU and cache switches to a WebView2
    argument string.

    Chromium honours only ONE ``--disable-features`` switch, so the feature is
    merged into an existing list (e.g. ``ElasticOverscroll``) instead of being
    added as a second switch that would silently replace it.
    """
    parts = current.split()
    features: list[str] = []
    rest: list[str] = []
    for part in parts:
        if part.startswith("--disable-features="):
            features += [f for f in part.split("=", 1)[1].split(",") if f]
        else:
            rest.append(part)
    if _KEEP_ALIVE_FEATURE not in features:
        features.append(_KEEP_ALIVE_FEATURE)
    for flag in (
        _AUTOPLAY_FLAG,
        *_KEEP_ALIVE_FLAGS,
        *_GPU_FLAGS,
        *_PERFORMANCE_FLAGS,
        *_CACHE_FLAGS,
    ):
        if flag not in rest:
            rest.append(flag)
    return " ".join([*rest, "--disable-features=" + ",".join(features)])


def _allow_autoplay_sound() -> None:
    """Let projected videos play WITH sound without anyone clicking first.

    WebView2 (Chromium) refuses to start a ``<video>`` with sound until the
    page has had a click or key press. The projector window is driven from
    the control window, so nobody ever clicks it — the video then plays
    silently. The fix is the Chromium switch ``--autoplay-policy=
    no-user-gesture-required``.

    The switch is set in two independent ways, because a failure here is
    silent (it only shows up as "no sound"):

    1. the ``WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`` environment variable,
       which the WebView2 runtime reads itself — this does not depend on how
       pywebview is built internally, so it is the one that really matters;
    2. a patch of pywebview's Edge control that adds the switch to the
       creation properties (handles both attribute spellings pywebview has
       used, and a ``None`` starting value).

    Must run before the first window is created.
    """
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = _merge_browser_args(
        os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "")
    )

    try:
        from webview.platforms import edgechromium as _ec

        if getattr(_ec.EdgeChrome, "_tph_autoplay_patched", False):
            return
        _orig_init = _ec.EdgeChrome.__init__

        def _patched(self, *args, **kwargs):  # noqa: ANN001, ANN003
            _orig_init(self, *args, **kwargs)
            for name in ("web_view", "webview"):
                control = getattr(self, name, None)
                props = getattr(control, "CreationProperties", None)
                if props is None:
                    continue
                try:
                    props.AdditionalBrowserArguments = _merge_browser_args(
                        props.AdditionalBrowserArguments or ""
                    )
                    break
                except Exception:  # pragma: no cover - best effort
                    continue

        _ec.EdgeChrome.__init__ = _patched
        _ec.EdgeChrome._tph_autoplay_patched = True
    except Exception:  # pragma: no cover - non-Windows or different backend
        pass


def run_window(
    base: str,
    *,
    api: DesktopApi,
    width: int = 1360,
    height: int = 860,
    maximized: bool = False,
    fullscreen: bool = True,
    gui: str | None = None,
    debug: bool = False,
) -> None:
    """Open the main window and block until every window is closed."""
    import webview

    _allow_autoplay_sound()  # WebView2 must not mute projected videos

    window = webview.create_window(
        APP_TITLE,
        base,
        js_api=api,
        width=width,
        height=height,
        min_size=(980, 640),
        maximized=maximized,
        fullscreen=fullscreen and not maximized,  # --maximized wins over fullscreen
        background_color="#000000",  # matches the opening splash — no flash
        text_select=True,
    )
    api._main_window = window
    _fullscreen_with_f11(window)  # F11 toggles fullscreen

    # Closing the main window also closes the projector window(s); otherwise
    # the app would stay alive behind a lone output screen.
    def _close_projector(*_args: Any) -> None:
        try:
            api.close_output()
        except Exception:  # pragma: no cover - best effort while shutting down
            pass

    try:
        window.events.closed += _close_projector
    except Exception:  # pragma: no cover - very old pywebview
        pass

    attempts = [gui] if gui else [None, "mshtml"]
    last_error: Exception | None = None
    for candidate in attempts:
        try:
            kwargs: dict[str, Any] = {"debug": debug}
            if candidate:
                kwargs["gui"] = candidate
            webview.start(**kwargs)
            return
        except Exception as exc:  # pragma: no cover - depends on the machine
            last_error = exc
            if candidate is None:
                print(f"Renderer failed ({exc}); trying a fallback…", file=sys.stderr)
    raise RuntimeError(f"No WebView renderer could start: {last_error}")


# --- entry point -----------------------------------------------------------


def _warn_browser_fallback(reason: str) -> None:
    """Explain why the desktop window is not opening before using a browser.

    A silent fallback looked like the app had opened somewhere unexpected; a
    windowed build has no console to say otherwise. The message names the
    usual cause (the WebView2 runtime) and where to get it.
    """
    message = (
        "TPH MEDIA could not open its desktop window.\n\n"
        f"{reason}\n\n"
        "This usually means Microsoft Edge WebView2 Runtime is missing. "
        "Install it from https://developer.microsoft.com/microsoft-edge/webview2/ "
        "and start TPH MEDIA again.\n\n"
        "The application will open in your default web browser for now."
    )
    print(message.replace("\n\n", " "), file=sys.stderr)
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return
    try:
        import ctypes

        ctypes.windll.user32.MessageBoxW(
            None, message, "TPH MEDIA", 0x30  # MB_ICONWARNING
        )
    except Exception:  # pragma: no cover - best effort only
        pass


def _serve_in_browser(base: str, server: Any, thread: threading.Thread) -> int:
    webbrowser.open(base)
    print(f"TPH MEDIA is running at {base} — press Ctrl+C to stop.")
    try:
        while thread.is_alive():
            thread.join(0.5)
    except KeyboardInterrupt:
        print("\nShutting down…")
    finally:
        server.should_exit = True
    return 0


def _has_webview() -> bool:
    try:
        import webview  # noqa: F401
    except Exception:
        return False
    return True


def _prepare_runtime() -> None:
    """Make a frozen (``--noconsole``) build behave like a normal process.

    * a windowed PyInstaller build has ``sys.stdout``/``sys.stderr`` set to
      ``None`` — argparse, uvicorn logging and our own prints all need them;
    * store the database and imported media in ``%APPDATA%\\TPH MEDIA`` so
      rebuilding the exe (which wipes ``dist\\``) never deletes user data;
    * any data still sitting next to the old exe is migrated once.
    """
    # NOTE: bytecode caches are deliberately kept. Python validates .pyc
    # files against the source mtime/size, so a stale cache is harmless —
    # deleting them on every launch just forced a full recompile (and a
    # fresh antivirus scan of every file) before the window could open.
    for name in ("stdout", "stderr"):
        if getattr(sys, name, None) is None:
            # Deliberately never closed: this replaces the process-wide
            # stream for the lifetime of the app.
            setattr(
                sys, name, open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115
            )
    # WebView2 refuses <video> autoplay WITH SOUND unless a user gesture
    # happens first. This environment variable (read when the WebView2
    # browser process launches) lifts that policy so projected videos are
    # audible immediately. It must be set before the first window opens.
    # It may replace pywebview's own AdditionalBrowserArguments, so its
    # flags are repeated here to keep both behaviours.
    if "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS" not in os.environ:
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = (
            "--autoplay-policy=no-user-gesture-required"
            " --disable-features=ElasticOverscroll"
            " --allow-file-access-from-files"
        )
    if getattr(sys, "frozen", False):  # running as a packaged executable
        _redirect_data_to_appdata(Path(sys.executable).resolve().parent)


def _redirect_data_to_appdata(exe_dir: Path) -> None:
    """Move the database and media out of ``dist\\`` into ``%APPDATA%``.

    PyInstaller's ``--noconfirm`` flag wipes the output directory on every
    rebuild, which would delete ``tphmedia.db`` and every imported video /
    background. Storing them in a stable per-user folder fixes that; any
    data still sitting next to the old exe is migrated once on first run.
    """
    import shutil

    data_dir = Path(os.environ.get("APPDATA", str(exe_dir))) / "TPH MEDIA"
    media = data_dir / "media"
    for sub in ("backgrounds", "fonts", "logo", "music"):
        (media / sub).mkdir(parents=True, exist_ok=True)

    # The %APPDATA% locations must be published on EVERY launch, before
    # anything else: returning early for the migration marker below once
    # skipped this, and the app silently opened a fresh empty database
    # next to the exe instead of the user's library in %APPDATA%.
    os.environ["TPH_DATABASE_URL"] = (
        f"sqlite:///{(data_dir / 'tphmedia.db').as_posix()}"
    )
    os.environ["TPH_MEDIA_DIR"] = str(media)

    # one-time migration from the old portable layout (next to the exe).
    # The marker file keeps later launches from re-scanning the old media
    # tree (potentially thousands of files) on every start.
    marker = data_dir / ".migrated-from-exe"
    if marker.is_file():
        return
    try:
        old_db = exe_dir / "tphmedia.db"
        new_db = data_dir / "tphmedia.db"
        if old_db.is_file() and not new_db.is_file():
            shutil.copy2(old_db, new_db)
        old_media = exe_dir / "media"
        if old_media.is_dir():
            for src in old_media.rglob("*"):
                if src.is_file():
                    dst = media / src.relative_to(old_media)
                    if not dst.exists():
                        dst.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(src, dst)
        marker.write_text("migrated\n", encoding="utf-8")
    except OSError:
        pass  # migration is best-effort — never block startup


_SINGLE_INSTANCE_HANDLE: Any = None
_SINGLE_INSTANCE_NAME = "TPH_MEDIA_SingleInstance_v1"


def _acquire_single_instance() -> bool:
    """Take the one-instance mutex; True when this process owns it.

    A second launch finds the mutex already there (ERROR_ALREADY_EXISTS)
    and must not open a duplicate. Any failure to tell (non-Windows, a
    ctypes surprise) answers True — never block the app on a guess. The
    handle lives in a module global so the mutex lasts for the process.
    """
    global _SINGLE_INSTANCE_HANDLE
    if _SINGLE_INSTANCE_HANDLE is not None:
        return True
    if sys.platform != "win32":
        return True
    try:
        import ctypes

        # use_last_error: ctypes must preserve the thread's last-error
        # across the call or ERROR_ALREADY_EXISTS is lost before we read it
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.CreateMutexW.argtypes = [
            ctypes.c_void_p,
            ctypes.c_bool,
            ctypes.c_wchar_p,
        ]
        kernel32.CreateMutexW.restype = ctypes.c_void_p
        handle = kernel32.CreateMutexW(None, False, _SINGLE_INSTANCE_NAME)
        if not handle:
            return True
        if ctypes.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
            kernel32.CloseHandle(handle)
            return False
        _SINGLE_INSTANCE_HANDLE = handle
        return True
    except Exception:  # pragma: no cover - any surprise must not block startup
        return True


def _focus_running_instance() -> None:
    """Bring the already-open main window to the front (best effort)."""
    if sys.platform != "win32":
        return
    try:
        import ctypes

        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, APP_TITLE)
        if hwnd:
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            user32.SetForegroundWindow(hwnd)
    except Exception:  # pragma: no cover - best effort
        pass


def _show_already_running() -> None:
    """Tell the user a copy is already open instead of silently exiting."""
    message = "TPH MEDIA is already running."
    print(message, file=sys.stderr)
    if sys.platform == "win32":
        try:
            import ctypes

            ctypes.windll.user32.MessageBoxW(
                None,
                f"{message}\n\nThe existing window has been brought to the front.",
                APP_TITLE,
                0x40,  # MB_ICONINFORMATION | MB_OK
            )
        except Exception:  # pragma: no cover - the stderr line still tells
            pass


def main(argv: list[str] | None = None) -> int:
    _prepare_runtime()
    parser = argparse.ArgumentParser(
        prog="tphmedia",
        description="Run TPH MEDIA as a desktop application.",
    )
    parser.add_argument("--port", type=int, default=0,
                        help="port to serve on (0 = any free port)")
    parser.add_argument("--host", default=HOST, help="bind address (default 127.0.0.1)")
    parser.add_argument("--browser", action="store_true",
                        help="open the default browser instead of a native window")
    parser.add_argument("--maximized", action="store_true",
                        help="start maximised instead of fullscreen")
    parser.add_argument("--windowed", action="store_true",
                        help="start in a normal window instead of fullscreen")
    parser.add_argument("--debug", action="store_true",
                        help="open the WebView developer tools")
    parser.add_argument("--gui", default=None, help=(
        "force a pywebview renderer (edgechromium, mshtml, cef, …)"))
    parser.add_argument("--seed", action="store_true",
                        help="load demo lyrics, a Bible and backgrounds first")
    parser.add_argument("--reset", action="store_true",
                        help="with --seed: wipe existing data first")
    args = parser.parse_args(argv)
    if args.reset and not args.seed:
        parser.error("--reset only makes sense together with --seed")

    # One instance only (packaged app): launching again while TPH MEDIA is
    # already open must not stack a duplicate window on the same library —
    # say so, raise the existing window, and exit. An explicit --port is a
    # deliberate extra instance (dev / smoke runs) and stays exempt, as
    # does running from source.
    if getattr(sys, "frozen", False) and not args.port:
        if not _acquire_single_instance():
            _show_already_running()
            _focus_running_instance()
            return 0

    from app.config import get_settings
    from app.main import create_app

    settings = get_settings()

    if args.seed:
        from app.demo import seed

        print("Loading demo data…")
        for line in seed(settings, reset=args.reset):
            print(f"  - {line}")

    app = create_app(settings)

    port = args.port or find_free_port(args.host)
    server, thread = start_server(app, args.host, port)
    base = base_url(args.host, port)

    if not wait_until_ready(base):
        print(f"TPH MEDIA could not start on {base}.", file=sys.stderr)
        server.should_exit = True
        return 1

    if args.browser or not _has_webview():
        if not _has_webview():
            _warn_browser_fallback("The embedded browser component is not available.")
        return _serve_in_browser(base, server, thread)

    api = DesktopApi(base)
    # Settings ▸ Performance: read the saved choices once, before the first
    # window exists (Chromium switches cannot change afterwards).
    try:
        from app.services import settings as settings_service

        with app.state.db.session() as session:
            stored = settings_service.load_overrides(session)
        _apply_performance_preferences(
            {
                "video_decoding": stored.get("video_decoding", "cpu"),
                "graphics_processor": stored.get("graphics_processor", "automatic"),
            }
        )
    except Exception:  # pragma: no cover - a broken database must not block the UI
        pass
    print(f"{settings.app_name} {settings.version} — desktop window on {base}")
    try:
        run_window(
            base,
            api=api,
            maximized=args.maximized,
            fullscreen=not args.windowed,
            gui=args.gui,
            debug=args.debug,
        )
    except Exception as exc:  # window could not open at all
        print(f"Could not open the app window ({exc}).", file=sys.stderr)
        _warn_browser_fallback(f"The window could not start ({exc}).")
        return _serve_in_browser(base, server, thread)
    finally:
        server.should_exit = True
        thread.join(timeout=5)
    return 0


if __name__ == "__main__":
    sys.exit(main())
