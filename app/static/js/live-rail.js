/* Shared live-output rail + Present Screen / Go Live / Hide Screen buttons.

   The Presentation workspace (/present) already carries the real preview
   rail: the Audience monitor, the transport, End Live and the clock. The
   other workspace tabs are separate pages, so this script mounts the same
   controls there. It polls the same /api/present/state the projector does and
   drives it through the same endpoints, so every window agrees.

   Deliberately standalone: the Slides page runs its own stylesheet and
   scripts (no TPH / qs helpers), so everything here is namespaced `lr-*` and
   self-contained. Include it after the page's own scripts. */
(function () {
  "use strict";

  /* The projector and stage windows are the output itself: never mount a
     control rail inside them. */
  if (/[?&](output|stage)=/.test(window.location.search)) return;
  if (document.getElementById("lr-rail")) return;

  const POLL_MS = 700;
  const PH_ZONE = "Asia/Manila";
  const SERVICE_CLOCK_KEY = "tph-service-start"; /* shared with clock.js */
  const SERVICE_MAX_MS = 24 * 60 * 60 * 1000;

  const esc = (value) =>
    String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  /* ------------------------------------------------------------------ style */
  const CSS = `
/* One fixed width, matching the Present screen's --rail-w, so the Audience
   panel never changes size between the Song Library, Slides, Media and
   Presentation workspaces. */
:root { --lr-w: 500px; }
#lr-rail {
  position: fixed; right: 14px; top: var(--lr-top, 84px);
  width: var(--lr-w); max-height: calc(100vh - var(--lr-top, 84px) - 14px);
  overflow-y: auto; overscroll-behavior: contain;
  display: flex; flex-direction: column; gap: 10px;
  padding: 12px;
  border: 1px solid var(--line, #272e3a); border-radius: 12px;
  background: var(--panel, #14171d); color: var(--text, #eaf0f8);
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.34);
  z-index: 35;
  font: 13px/1.45 -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
#lr-rail::-webkit-scrollbar { width: 10px; }
#lr-rail::-webkit-scrollbar-thumb { background: var(--panel-3, #222833); border-radius: 999px; }
#lr-rail::-webkit-scrollbar-thumb:hover { background: var(--accent, #ffd165); }
body.lr-on main { margin-right: calc(var(--lr-w) + 28px); }
@media (max-width: 1000px) {
  body.lr-on main { margin-right: 0; }
  #lr-rail {
    position: static; width: auto; max-height: none;
    margin: 14px; }
}

/* header actions */
.lr-top-actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.lr-btn {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 11px;
  border: 1px solid var(--line, #272e3a); border-radius: 8px;
  background: var(--panel-2, #1b1f27); color: var(--text, #eaf0f8);
  font: inherit; font-size: 12px; font-weight: 700;
  cursor: pointer; white-space: nowrap;
}
.lr-btn:hover:not(:disabled) { border-color: var(--accent-line, rgba(255,209,101,.36)); }
.lr-btn:disabled { opacity: 0.45; cursor: default; }
.lr-btn.primary {
  border-color: var(--accent-edge, #e2a800);
  background: linear-gradient(180deg, var(--accent-hi, #ffdd8f), var(--accent-lo, #ffc84e));
  color: var(--on-accent, #241c00);
}
.lr-btn.live {
  border-color: var(--accent-line, rgba(255,209,101,.36));
  background: var(--accent-soft, rgba(255,209,101,.12));
  color: var(--accent, #ffd165);
}
.lr-btn.ghost { background: transparent; color: var(--muted, #929eaf); }
.lr-air-dot {
  width: 9px; height: 9px; border-radius: 50%;
  background: var(--panel-3, #222833); flex: none;
}
.lr-air-dot.on { background: #ff5349; box-shadow: 0 0 9px #ff5349; }

/* live bar */
.lr-info { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.lr-title { font-size: 15px; font-weight: 800; letter-spacing: -0.01em; }
.lr-badge {
  padding: 1px 8px; border-radius: 999px;
  background: var(--accent-soft, rgba(255,209,101,.12));
  color: var(--accent, #ffd165);
  font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
}
.lr-index { flex: 1 1 100%; color: var(--muted, #929eaf); font-size: 11.5px; }
.lr-livebar {
  display: flex; align-items: center; gap: 10px;
  padding: 6px 8px 6px 12px;
  border: 1px solid #3a1d1d; border-radius: 8px; background: #2a1414;
}
.lr-live {
  display: inline-flex; align-items: center; gap: 8px;
  color: #a86a66; font-size: 11px; font-weight: 800; letter-spacing: 0.16em;
}
.lr-live i { width: 9px; height: 9px; border-radius: 50%; background: #5a2a2a; }
.lr-livebar.on .lr-live { color: #ff6b62; }
.lr-livebar.on .lr-live i {
  background: #ff5349; box-shadow: 0 0 10px #ff5349;
  animation: lrPulse 1.6s ease-in-out infinite;
}
@keyframes lrPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
.lr-end {
  display: inline-flex; align-items: center; gap: 6px;
  margin-left: auto; padding: 6px 12px;
  border: 1px solid #ff5349; border-radius: 7px;
  background: #ff5349; color: #2a0b08;
  font: inherit; font-size: 11.5px; font-weight: 800; cursor: pointer;
}
.lr-end:hover:not(:disabled) { filter: brightness(1.08); }
.lr-end:disabled { opacity: 0.4; cursor: default; }

/* audience monitor */
.lr-mon-title {
  margin-bottom: 6px;
  color: var(--muted, #929eaf);
  font-size: 10px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase;
}
.lr-frame {
  position: relative; width: 100%; aspect-ratio: 16 / 9;
  background: #000; border: 1px solid var(--accent, #ffd165);
  border-radius: 8px; overflow: hidden;
}
.lr-frame iframe {
  position: absolute; top: 0; left: 0;
  width: 1920px; height: 1080px;
  border: 0; background: #000;
  transform-origin: 0 0; pointer-events: none;
}
.lr-wait {
  position: absolute; inset: 0; display: grid; place-items: center;
  color: var(--muted, #929eaf); font-size: 12px;
}
.lr-frame.lr-loaded .lr-wait { display: none; }

/* transport */
.lr-transport {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 8px; border: 1px solid var(--line, #272e3a); border-radius: 10px;
  background: var(--panel-2, #1b1f27);
}
.lr-tbtn {
  display: inline-grid; place-items: center;
  width: 46px; height: 36px; padding: 0;
  border: 1px solid var(--line, #272e3a); border-radius: 7px;
  background: var(--panel, #14171d); color: var(--text, #eaf0f8);
  font: inherit; cursor: pointer;
}
.lr-tbtn:hover:not(:disabled) { border-color: var(--accent-line, rgba(255,209,101,.36)); background: var(--panel-3, #222833); }
.lr-tbtn:disabled { opacity: 0.35; cursor: default; }
.lr-tbtn.on { background: var(--accent, #ffd165); border-color: var(--accent, #ffd165); color: var(--on-accent, #241c00); }
.lr-cc span { font-size: 12px; font-weight: 900; letter-spacing: 0.04em; }

/* up next */
.lr-upnext { display: grid; gap: 6px; padding-top: 8px; border-top: 1px solid var(--line, #272e3a); }
.lr-upnext-head {
  display: flex; align-items: center; gap: 7px;
  color: var(--muted, #929eaf);
  font-size: 10px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase;
}
.lr-upnext-head span { color: var(--accent, #ffd165); letter-spacing: 0; }
.lr-upnext-body { display: grid; gap: 3px; min-height: 36px; align-content: start; }
.lr-upnext-body b { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lr-upnext-body span { color: var(--muted, #929eaf); font-size: 10.5px; }

/* clock */
.lr-clock {
  display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap;
  padding: 7px 10px;
  border: 1px solid var(--line, #272e3a); border-radius: 8px;
  background: var(--panel-2, #1b1f27);
}
.lr-date { font-size: 11.5px; color: var(--muted, #929eaf); }
.lr-time {
  margin-left: auto; font-size: 14px; font-weight: 700;
  font-variant-numeric: tabular-nums; color: var(--accent, #ffd165);
}
.lr-elapsed {
  display: inline-flex; align-items: center; gap: 6px;
  padding-left: 10px; border-left: 1px solid var(--line, #272e3a);
  color: var(--muted, #929eaf); font-variant-numeric: tabular-nums;
}
.lr-elapsed b { color: var(--text, #eaf0f8); font-size: 13px; }
.lr-reset {
  display: inline-grid; place-items: center;
  width: 20px; height: 20px; padding: 0;
  border: 0; border-radius: 5px; background: transparent;
  color: var(--muted, #929eaf); cursor: pointer;
}
.lr-reset:hover { background: var(--panel-3, #222833); color: var(--text, #eaf0f8); }
`;

  /* ---------------------------------------------------------------- markup */
  const TOP_ACTIONS = `
    <button type="button" class="lr-btn primary" data-lr="present" title="Open the projector window">
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M8 20h8M12 16v4"/></svg>
      <span>Present Screen</span>
    </button>
    <button type="button" class="lr-btn live" data-lr="golive" title="Nothing staged yet" disabled>
      <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="none" aria-hidden="true"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z"/></svg>
      <span>Go Live</span>
    </button>
    <button type="button" class="lr-btn ghost" data-lr="hide" title="Hide the projector window (it keeps running)">
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M8 20h8M12 16v4"/><path d="M3 3l18 18"/></svg>
      <span>Hide Screen</span>
    </button>
    <span class="lr-air-dot" data-lr="dot" title="Output status"></span>`;

  const RAIL = `
  <aside id="lr-rail" aria-label="Live output">
    <div class="lr-info">
      <b class="lr-title" id="lr-title">Nothing loaded</b>
      <span class="lr-badge" id="lr-kind">Idle</span>
      <span class="lr-index" id="lr-index">Load a presentation to begin</span>
    </div>

    <div class="lr-livebar" id="lr-livebar">
      <span class="lr-live"><i></i>LIVE</span>
      <button type="button" class="lr-end" id="lr-end" disabled>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        End Live
      </button>
    </div>

    <div class="lr-preview">
      <div class="lr-mon-title">Audience</div>
      <div class="lr-frame" id="lr-frame">
        <div class="lr-wait">Loading audience…</div>
        <iframe id="lr-audience" title="Audience" tabindex="-1"></iframe>
      </div>
    </div>

    <div class="lr-transport" role="group" aria-label="Slide transport">
      <button type="button" class="lr-tbtn" id="lr-prev" title="Previous" aria-label="Previous" disabled>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>
      </button>
      <button type="button" class="lr-tbtn" id="lr-blank" title="Logo Screen" aria-label="Logo Screen" disabled>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 6.1A9.6 9.6 0 0 1 12 6c5 0 8.5 4 9.5 6a14 14 0 0 1-2.7 3.4"/><path d="M6.5 7.6A14 14 0 0 0 2.5 12c1 2 4.5 6 9.5 6 1.6 0 3-.4 4.2-1"/><path d="M9.9 10a3 3 0 0 0 4.1 4.1"/></svg>
      </button>
      <button type="button" class="lr-tbtn lr-cc" id="lr-cc" title="Toggle Lyrics/Scripture Visibility" aria-label="Toggle Lyrics/Scripture Visibility" disabled>
        <span aria-hidden="true">CC</span>
      </button>
      <button type="button" class="lr-tbtn" id="lr-next" title="Next" aria-label="Next" disabled>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      </button>
    </div>

    <section class="lr-upnext" aria-label="Up next">
      <div class="lr-upnext-head"><span aria-hidden="true">\u25b8\u25b8</span> UP NEXT</div>
      <div class="lr-upnext-body" id="lr-upnext"><span>End of presentation</span></div>
    </section>

    <div class="lr-clock" title="Philippine Standard Time (UTC+8)">
      <span class="lr-date" id="lr-date">\u2014</span>
      <span class="lr-time" id="lr-time">\u2014:\u2014:\u2014 \u2014</span>
      <span class="lr-elapsed" title="Time since the service started">
        <b id="lr-elapsed">0:00:00</b>
        <button type="button" class="lr-reset" id="lr-reset" title="Reset the service timer" aria-label="Reset the service timer">\u21ba</button>
      </span>
    </div>
  </aside>`;

  /* ------------------------------------------------------------------ state */
  let state = null;
  let etag = null;
  let inFlight = false;
  let popup = null;

  const node = (selector) => document.querySelector(selector);

  function notify(message) {
    if (typeof window.toast === "function") {
      window.toast(String(message), "error");
      return;
    }
    console.warn("[live rail]", message);
  }

  async function request(path, options) {
    const opts = options || {};
    const init = { method: opts.method || "GET", headers: {} };
    if (opts.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    const response = await fetch(path, init);
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (error) { data = { detail: text }; }
    if (!response.ok) {
      throw new Error((data && data.detail) || `${response.status} ${response.statusText}`);
    }
    return data;
  }

  /* ----------------------------------------------------------------- paint */
  function paint(next) {
    if (!next) return;
    state = next;
    const root = node("#lr-rail");
    if (!root) return;

    const total = Number(next.total) || 0;
    const index = Math.max(0, Math.min(Number(next.slide_index) || 0, Math.max(total - 1, 0)));
    const loaded = next.source_kind !== "none" && total > 0;
    const onAir = loaded && !next.blank;
    const staged = next.staged || null;

    const KIND_LABEL = {
      lyric: "Lyrics", sermon: "PowerPoint", scripture: "Scripture",
      video: "Video", image: "Image",
    };
    const title = node("#lr-title");
    if (title) title.textContent = loaded ? (next.reference || next.title || "Untitled") : "Nothing loaded";
    const badge = node("#lr-kind");
    if (badge) {
      badge.textContent = loaded
        ? (KIND_LABEL[next.source_kind] || next.source_kind) +
          (next.blank ? " \u00b7 Black" : "") +
          (next.clear ? " \u00b7 Clear" : "") +
          (staged ? " \u00b7 Preview" : "")
        : "Idle";
    }
    const indexLabel = node("#lr-index");
    if (indexLabel) {
      indexLabel.textContent = loaded
        ? `slide ${index + 1} / ${total}`
        : "Add items to the Service Setlist, then press Next";
    }

    const bar = node("#lr-livebar");
    if (bar) bar.classList.toggle("on", onAir);
    const end = node("#lr-end");
    if (end) end.disabled = !onAir;
    const dot = document.querySelector('[data-lr="dot"]');
    if (dot) dot.classList.toggle("on", onAir);

    const goLive = document.querySelector('[data-lr="golive"]');
    if (goLive) {
      goLive.disabled = !staged;
      goLive.title = staged
        ? "Put the preview on the projector"
        : "Nothing staged yet \u2014 preview a slide first";
    }

    const prev = node("#lr-prev");
    if (prev) prev.disabled = !(loaded && index > 0);
    const nextBtn = node("#lr-next");
    if (nextBtn) nextBtn.disabled = !(loaded && index < total - 1);
    const blank = node("#lr-blank");
    /* the logo screen (Clear when a slide is loaded, "not blanked" when
       nothing is) — never lit together with the words-hidden button */
    const logoShown = loaded
      ? !!next.clear && !(Number(next.slide_index) === 0 && next.source_kind === "lyric")
      : !next.blank;
    if (blank) {
      blank.disabled = !loaded;
      blank.classList.toggle("on", logoShown);
    }
    const cc = node("#lr-cc");
    if (cc) {
      cc.disabled = !loaded;
      cc.classList.toggle("on", (!!next.blank || !!next.clear) && !logoShown);
    }

    paintUpNext(next, index, total, staged);
  }

  function paintUpNext(next, index, total, staged) {
    const host = node("#lr-upnext");
    if (!host) return;
    const slides = (next.deck && next.deck.slides) || [];
    const upcoming = slides[index + 1];
    let html;
    if (upcoming) {
      html = `<b>${esc(upcoming.reference || next.title || "Next slide")}</b>
        <span>Slide ${index + 2} of ${total}</span>`;
    } else if (staged && (staged.total || 0) > 0) {
      html = `<b>${esc(staged.title || "Staged presentation")}</b>
        <span>waiting in preview</span>`;
    } else {
      html = '<span>End of presentation</span>';
    }
    if (host.dataset.html !== html) {
      host.dataset.html = html;
      host.innerHTML = html;
    }
  }

  /* ----------------------------------------------------------------- clock */
  const DATE_FMT = new Intl.DateTimeFormat("en-US", {
    timeZone: PH_ZONE, weekday: "long", month: "long", day: "numeric", year: "numeric",
  });
  const TIME_FMT = new Intl.DateTimeFormat("en-US", {
    timeZone: PH_ZONE, hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true,
  });

  function serviceStart() {
    const now = Date.now();
    let saved = 0;
    try { saved = Number(window.localStorage.getItem(SERVICE_CLOCK_KEY)) || 0; } catch (error) { /* private mode */ }
    if (saved > 0 && saved <= now && now - saved < SERVICE_MAX_MS) return saved;
    try { window.localStorage.setItem(SERVICE_CLOCK_KEY, String(now)); } catch (error) { /* not remembered */ }
    return now;
  }

  function formatElapsed(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function paintClock() {
    const now = new Date();
    const date = node("#lr-date");
    const time = node("#lr-time");
    const elapsed = node("#lr-elapsed");
    if (date) date.textContent = DATE_FMT.format(now);
    if (time) time.textContent = TIME_FMT.format(now);
    if (elapsed) elapsed.textContent = formatElapsed(Date.now() - serviceStart());
  }

  /* -------------------------------------------------------------- networking */
  async function poll() {
    if (inFlight) return;
    inFlight = true;
    try {
      const response = await fetch("/api/present/state", {
        cache: "no-store",
        headers: etag ? { "If-None-Match": etag } : {},
      });
      if (response.status === 304) return;
      if (!response.ok) return;
      etag = response.headers.get("etag") || etag;
      paint(await response.json());
    } catch (error) {
      /* offline for a moment: the next tick retries */
    } finally {
      inFlight = false;
    }
  }

  async function act(path, body) {
    try {
      const data = await request(path, { method: "POST", body: body === undefined ? {} : body });
      etag = null; /* force the next poll to repaint from the server's truth */
      paint(data);
    } catch (error) {
      notify(error.message || String(error));
    }
  }

  /* ----------------------------------------------------------- output window */
  async function presentScreen() {
    const api = window.pywebview && window.pywebview.api;
    if (api && api.output_is_open) {
      try {
        const status = await api.output_is_open();
        if (status && status.open) {
          if (api.show_output) await api.show_output();
          return;
        }
      } catch (error) { /* fall through to opening one */ }
    }
    if (api && api.open_window) {
      /* Display settings decide which screen the projector opens on. */
      let options = {};
      try {
        const data = await request("/api/settings");
        options = {
          display: data.settings.output_display,
          fullscreen: !!data.settings.output_fullscreen,
        };
      } catch (error) { /* fall back to the defaults */ }
      try { await api.open_window("/present?output=1", "Output", options); return; } catch (error) { /* fall back to a popup */ }
    }
    if (!popup || popup.closed) popup = window.open("/present?output=1", "Output", "width=1280,height=720");
    else popup.focus();
  }

  async function hideScreen() {
    const api = window.pywebview && window.pywebview.api;
    if (api && api.hide_output) {
      try { await api.hide_output(); return; } catch (error) { /* fall through */ }
    }
    if (popup && !popup.closed) { popup.close(); return; }
    notify("The projector window is not managed by this page.");
  }

  /* ------------------------------------------------------------------- wiring */
  function wire() {
    node("#lr-prev")?.addEventListener("click", () => {
      if (state) act("/api/present/state", { slide_index: Math.max(0, (Number(state.slide_index) || 0) - 1) });
    });
    node("#lr-next")?.addEventListener("click", () => {
      if (state) act("/api/present/state", { slide_index: (Number(state.slide_index) || 0) + 1 });
    });
    node("#lr-blank")?.addEventListener("click", () => {
      if (!state) return;
      /* Logo Screen: the Clear screen when a slide is loaded, the idle
         logo otherwise — the same rule as the preview rail's button */
      const slides = (state.deck && state.deck.slides) || [];
      const loaded = !!slides[state.slide_index];
      act("/api/present/state", loaded
        ? { clear: !state.clear, blank: false }
        : { blank: !state.blank, clear: false });
    });
    node("#lr-cc")?.addEventListener("click", () => {
      if (!state) return;
      /* the words: hidden over the song's background, or shown again */
      const hidden = state.blank || state.clear;
      act("/api/present/state", hidden ? { blank: false, clear: false } : { blank: true, clear: false });
    });
    node("#lr-end")?.addEventListener("click", () => act("/api/present/end"));
    node("#lr-reset")?.addEventListener("click", () => {
      try { window.localStorage.setItem(SERVICE_CLOCK_KEY, String(Date.now())); } catch (error) { /* optional */ }
      paintClock();
    });
    document.querySelector('[data-lr="present"]')?.addEventListener("click", presentScreen);
    document.querySelector('[data-lr="hide"]')?.addEventListener("click", hideScreen);
    document.querySelector('[data-lr="golive"]')?.addEventListener("click", () => {
      const staged = state && state.staged;
      if (!staged) return;
      act("/api/present/go-live", { slide_index: Number(staged.slide_index) || 0 });
    });
  }

  /* The output page is a fixed 1920x1080 stage: scale it to the monitor box. */
  function fitAudience() {
    const frame = node("#lr-frame");
    const iframe = node("#lr-audience");
    if (!frame || !iframe) return;
    iframe.style.transform = `scale(${frame.clientWidth / 1920})`;
  }

  function place() {
    const header = document.querySelector("header.topbar");
    const top = header ? Math.max(0, Math.round(header.getBoundingClientRect().bottom)) + 12 : 16;
    document.documentElement.style.setProperty("--lr-top", `${top}px`);
  }

  /* --------------------------------------------------------------------- init */
  function init() {
    const style = document.createElement("style");
    style.id = "lr-style";
    style.textContent = CSS;
    document.head.appendChild(style);

    const topRight = document.querySelector(".top-right");
    if (topRight && !topRight.querySelector(".lr-top-actions")) {
      const actions = document.createElement("div");
      actions.className = "lr-top-actions";
      actions.innerHTML = TOP_ACTIONS;
      topRight.insertBefore(actions, topRight.firstChild);
    }

    document.body.insertAdjacentHTML("beforeend", RAIL);
    document.body.classList.add("lr-on");
    place();
    window.addEventListener("resize", place);
    /* the nav strip is injected on DOMContentLoaded, so measure again once
       everything has settled */
    window.addEventListener("load", place);
    if (window.requestAnimationFrame) window.requestAnimationFrame(place);

    const iframe = node("#lr-audience");
    if (iframe) {
      iframe.addEventListener("load", () => node("#lr-frame")?.classList.add("lr-loaded"));
      iframe.src = "/present?output=1&preview=1&livemon=1";
      if (window.ResizeObserver) new ResizeObserver(fitAudience).observe(node("#lr-frame"));
      fitAudience();
    }

    wire();
    paintClock();
    window.setInterval(paintClock, 1000);
    poll();
    window.setInterval(poll, POLL_MS);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
