/* Floating MP3 player — on every control page (Settings ▸ Audio ▸
   Enable MP3 widget).

   A local playlist player: press + and pick music files on this
   computer — they are added to the playlist automatically and played
   straight from disk (the server streams the file in place; nothing is
   copied into a library or the database). Order them, and play them
   through the speaker/interface picked in Settings ▸ Audio ▸ MP3
   player. The playlist (file paths, order, current track and position,
   whether it was playing, volume, loop / shuffle, collapsed state and
   where the widget sits) is remembered in localStorage.

   The widget itself stays docked here on the Presentation tab. Music
   never pauses just because you leave the tab: in the desktop shell
   the actual playback runs in a hidden engine window (/mp3, opened
   through the bridge) and this widget is its remote control over a
   BroadcastChannel, so navigating the main window between tabs cannot
   stop it. In a plain browser there is no engine window, so this page
   plays directly and resumes the same track at the same position
   after a reload. The projector, stage, countdown and scripture
   outputs (?output=1, ?stage=1, …) never get a player — guarded below. */

(function () {
  const params = new URLSearchParams(window.location.search);
  if (
    params.has("output") ||
    params.has("stage") ||
    params.has("countdown") ||
    params.has("scripture") ||
    params.has("stage-settings")
  ) {
    return; /* audience/stage outputs only — never a player there */
  }

  const STORE_KEY = "tph-mp3-widget-v2";
  const LEGACY_STORE_KEY = "tph-mp3-widget-v1"; /* library-era state: prefs only */
  const AUDIO_RE = /\.(mp3|wav|m4a|aac|ogg|opus|flac)$/i;

  const ICONS = {
    play: '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
    sound:
      '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3.5v6h3L11 19z"/><path d="M15.5 8.6a4.8 4.8 0 0 1 0 6.8"/><path d="M18.4 5.7a9 9 0 0 1 0 12.6"/></svg>',
    muted:
      '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3.5v6h3L11 19z"/><path d="m16 9.5 5 5m0-5-5 5"/></svg>',
    grip:
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="9" cy="5.5" r="1.7"/><circle cx="15" cy="5.5" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="18.5" r="1.7"/><circle cx="15" cy="18.5" r="1.7"/></svg>',
    remove:
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
  };

  /* every element the widget needs, resolved once at boot */
  const widget = qs("#mp3-widget");
  if (!widget) return;
  const realAudio = qs("#mp3-audio", widget);
  /* Swapped for a remote-control proxy in desktop mode (see
     enterRemoteMode): the visible widget below then drives the hidden
     engine window's audio element instead of this page's. */
  let audio = realAudio;
  const remoteBus = "BroadcastChannel" in window ? new BroadcastChannel("tph-mp3-remote") : null;
  let remoteMode = false;
  let remoteReady = false; /* the engine window has answered at least once */
  let pendingRemotePlay = false; /* Play was pressed before the engine answered */
  function sendRemote(msg) {
    try { if (remoteBus) remoteBus.postMessage(msg); } catch (error) { /* closed channel */ }
  }
  const playBtn = qs('[data-mp3="play"]', widget);
  const muteBtn = qs('[data-mp3="mute"]', widget);
  const playIcon = qs('[data-mp3-icon="play"]', widget);
  const muteIcon = qs('[data-mp3-icon="sound"]', widget);
  const collapseBtn = qs('[data-mp3="collapse"]', widget);
  const titleEl = qs("#mp3-title", widget);
  const subEl = qs("#mp3-sub", widget);
  const curEl = qs("#mp3-cur", widget);
  const durEl = qs("#mp3-dur", widget);
  const seekEl = qs("#mp3-seek", widget);
  const volEl = qs("#mp3-vol", widget);
  const listEl = qs("#mp3-playlist", widget);
  const fileEl = qs("#mp3-files", widget);

  /* ---------------------------------- saved state ----------------------- */
  function loadSavedKey(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  const saved = loadSavedKey(STORE_KEY) || loadSavedKey(LEGACY_STORE_KEY) || {};
  /* Playlist entries are local files: {path, name} for picked files
     (persisted), plus any in-session {name, blobUrl} from the browser's
     own file input / drag-drop (those cannot outlive the page). The old
     library-era playlist (ids into the database) is dropped on purpose:
     there is no music library any more. */
  const savedTracks = Array.isArray(saved.tracks)
    ? saved.tracks.filter((track) => track && typeof track.path === "string" && track.path)
        .map((track) => ({ path: track.path, name: String(track.name || track.path) }))
    : [];
  const mp3 = {
    tracks: savedTracks,
    index: saved && Number.isFinite(Number(saved.index)) ? Number(saved.index) : -1,
    shuffle: !!(saved && saved.shuffle),
    repeatAll: !!(saved && saved.repeatAll),
    repeatOne: !!(saved && saved.repeatOne),
    volume: saved && Number.isFinite(Number(saved.volume)) ? Math.min(1, Math.max(0, Number(saved.volume))) : 1,
    muted: !!(saved && saved.muted),
    collapsed: !!(saved && saved.collapsed),
    pos: saved && saved.pos && Number.isFinite(Number(saved.pos.left)) && Number.isFinite(Number(saved.pos.top))
      ? { left: Number(saved.pos.left), top: Number(saved.pos.top) }
      : null,
    enabled: true,
    deviceId: "",
    /* where playback had got to, so switching pages resumes in place */
    position: saved && Number.isFinite(Number(saved.position)) ? Math.max(0, Number(saved.position)) : 0,
    playing: !!(saved && saved.playing),
  };

  let desktopMode = false; /* playback lives in the /mp3 window instead */
  let prevEnabled = null; /* last mp3_widget_enabled this page instance saw */
  let lastPositionPersist = 0;
  /* A fresh app session opens the widget collapsed at the Presentation
     workspace's bottom-left (not wherever it was left last time). */
  let freshOpen = false;
  try {
    freshOpen = !window.sessionStorage.getItem("tph-mp3-opened");
    window.sessionStorage.setItem("tph-mp3-opened", "1");
  } catch (error) { /* private mode — keep the saved placement */ }

  let seeking = false;
  let dragRowIndex = -1;
  let errorNotedFor = "";
  let pendingPlayAfterPick = false; /* Play pressed on an empty playlist (browser picker) */

  function persist() {
    try {
      /* only path tracks can outlive the page; blob tracks stay in-session */
      const persistedTracks = mp3.tracks.filter((track) => track.path);
      const current = currentTrack();
      const onPathTrack = !!(current && current.path);
      const data = {
        tracks: persistedTracks.map((track) => ({ path: track.path, name: track.name })),
        index: onPathTrack ? persistedTracks.indexOf(current) : -1,
        position: onPathTrack ? mp3.position : 0,
        playing: onPathTrack ? mp3.playing : false,
        shuffle: mp3.shuffle,
        repeatAll: mp3.repeatAll,
        repeatOne: mp3.repeatOne,
        volume: mp3.volume,
        muted: mp3.muted,
        collapsed: mp3.collapsed,
        pos: mp3.pos,
      };
      /* the hidden engine window must not overwrite the visible widget's
         collapsed/placement (they share this storage key) */
      if (isMp3Window) {
        try {
          const prev = JSON.parse(window.localStorage.getItem(STORE_KEY) || "{}");
          if ("collapsed" in prev) data.collapsed = !!prev.collapsed;
          if ("pos" in prev) data.pos = prev.pos || null;
        } catch (error) { /* keep this instance's values */ }
      }
      window.localStorage.setItem(STORE_KEY, JSON.stringify(data));
    } catch (error) { /* private mode — the widget still works this session */ }
    /* the engine window keeps the same playlist/flags as this remote */
    if (remoteMode) {
      sendRemote({
        type: "tracks",
        tracks: mp3.tracks.map((track) => ({ path: track.path, blobUrl: track.blobUrl, name: track.name })),
        shuffle: mp3.shuffle,
        repeatAll: mp3.repeatAll,
        repeatOne: mp3.repeatOne,
      });
    }
  }

  /* the playlist: local files, in display order */
  function playlist() {
    return mp3.tracks;
  }

  function trackSrc(track) {
    if (!track) return "";
    if (track.path) return `/api/music/file?path=${encodeURIComponent(track.path)}`;
    return track.blobUrl || "";
  }

  function trackKey(track) {
    return track ? track.path || track.blobUrl || track.name : "";
  }

  function currentTrack() {
    const list = playlist();
    return mp3.index >= 0 && mp3.index < list.length ? list[mp3.index] : null;
  }

  /* ---------------------------------- rendering ------------------------- */
  function renderPlaylist(scrollToCurrent = false) {
    const list = playlist();
    if (!list.length) {
      listEl.innerHTML = '<div class="mp3-empty">No tracks yet — press + to add MP3 files.</div>';
      return;
    }
    listEl.innerHTML = list
      .map((track, i) => {
        const on = i === mp3.index;
        return `<div class="mp3-row${on ? " on" : ""}" role="option" aria-selected="${on}" draggable="true" data-index="${i}" tabindex="0" title="${esc(track.name)}">
          <span class="mp3-row-num">${i + 1}</span>
          <span class="mp3-row-name">${esc(track.name)}</span>
          <span class="mp3-row-grip" title="Drag to reorder" aria-hidden="true">${ICONS.grip}</span>
          <button type="button" class="mp3-row-x" data-mp3-remove title="Remove from playlist" aria-label="Remove ${esc(track.name)} from playlist">${ICONS.remove}</button>
        </div>`;
      })
      .join("");
    if (scrollToCurrent && mp3.index >= 0) {
      const row = qs(`.mp3-row[data-index="${mp3.index}"]`, listEl);
      if (row) row.scrollIntoView({ block: "nearest" });
    }
  }

  function renderTimes() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    const current = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    curEl.textContent = fmtDuration(current);
    durEl.textContent = fmtDuration(duration);
    const list = playlist();
    const position = list.length && mp3.index >= 0 ? `${mp3.index + 1} / ${list.length}` : `0 / ${list.length}`;
    subEl.textContent = `${position} · ${fmtDuration(current)} / ${fmtDuration(duration)}`;
  }

  function renderTransport() {
    const playing = !audio.paused && !audio.ended;
    playIcon.innerHTML = playing ? ICONS.pause : ICONS.play;
    playBtn.classList.toggle("on", playing);
    playBtn.title = playing ? "Pause" : "Play";

    const silent = mp3.muted || mp3.volume <= 0;
    muteIcon.innerHTML = silent ? ICONS.muted : ICONS.sound;
    muteBtn.classList.toggle("on", !silent);
    muteBtn.title = silent ? "Unmute" : "Mute";

    const setPressed = (action, on) => {
      const btn = qs(`[data-mp3="${action}"]`, widget);
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    };
    setPressed("repeat-all", mp3.repeatAll);
    setPressed("shuffle", mp3.shuffle);
    setPressed("repeat-one", mp3.repeatOne);

    collapseBtn.title = mp3.collapsed ? "Expand MP3 player" : "Collapse MP3 player";
    collapseBtn.setAttribute("aria-label", collapseBtn.title);
    collapseBtn.setAttribute("aria-expanded", mp3.collapsed ? "false" : "true");
  }

  function renderNow() {
    const track = currentTrack();
    titleEl.textContent = track ? track.name : "No track loaded";
    titleEl.title = track ? track.name : "";
    renderTimes();
    renderTransport();
    if (document.activeElement !== volEl) {
      volEl.value = Math.round(mp3.volume * 100);
      if (typeof paintSlider === "function") paintSlider(volEl);
    }
  }

  function renderAll(scroll = false) {
    renderPlaylist(scroll);
    renderNow();
  }

  /* ---------------------------------- playback -------------------------- */
  function loadTrack(index, { play = false } = {}) {
    const list = playlist();
    if (!list.length) {
      mp3.index = -1;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      persist();
      renderAll();
      return;
    }
    mp3.index = Math.min(Math.max(0, index), list.length - 1);
    const track = list[mp3.index];
    const key = trackKey(track);
    const src = trackSrc(track);
    if (audio.getAttribute("src") !== src) {
      audio.dataset.mp3Key = key;
      /* Remote mode: send the playlist before the src, so the engine can
         match the new src to its track when it arrives (a src-first order
         made the engine persist its stale playlist over this one's). */
      if (remoteMode) persist();
      audio.src = src;
      mp3.position = 0;
    } else {
      audio.dataset.mp3Key = key;
    }
    persist();
    renderAll(true);
    if (play) {
      const attempt = audio.play();
      if (attempt && attempt.catch) {
        attempt.catch(() => renderNow()); /* refused — the face falls back to Play */
      }
    }
  }

  function togglePlay() {
    if (!playlist().length) {
      pickFiles(true);
      return;
    }
    if (audio.paused) {
      if (mp3.index < 0 || !audio.getAttribute("src")) {
        loadTrack(mp3.index < 0 ? 0 : mp3.index, { play: true });
      } else {
        const attempt = audio.play();
        if (attempt && attempt.catch) attempt.catch(() => renderNow());
      }
    } else {
      audio.pause();
    }
  }

  /* the track after this one, honouring shuffle/repeat; null = stop here */
  function nextIndex({ ended = false } = {}) {
    const list = playlist();
    if (!list.length) return null;
    if (ended && mp3.repeatOne) return mp3.index;
    if (mp3.shuffle && list.length > 1) {
      let next = mp3.index;
      while (next === mp3.index) next = Math.floor(Math.random() * list.length);
      return next;
    }
    if (mp3.index + 1 < list.length) return mp3.index + 1;
    if (mp3.repeatAll) return 0;
    return null;
  }

  function stepNext(ended = false) {
    const next = nextIndex({ ended });
    if (next === null) {
      audio.pause();
      audio.currentTime = 0;
      renderNow();
      return;
    }
    if (next === mp3.index && ended) {
      audio.currentTime = 0;
      const attempt = audio.play();
      if (attempt && attempt.catch) attempt.catch(() => renderNow());
      return;
    }
    loadTrack(next, { play: true });
  }

  function stepPrev() {
    if (!playlist().length) return;
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      renderTimes();
      return;
    }
    const wasPlaying = !audio.paused;
    loadTrack(Math.max(0, mp3.index - 1), { play: wasPlaying });
  }

  function removeAt(index) {
    const wasCurrent = index === mp3.index;
    const wasPlaying = !audio.paused;
    const [removed] = mp3.tracks.splice(index, 1);
    if (removed && removed.blobUrl) {
      try { URL.revokeObjectURL(removed.blobUrl); } catch (error) { /* already gone */ }
    }
    if (!mp3.tracks.length) {
      loadTrack(-1);
      return;
    }
    if (index < mp3.index) mp3.index -= 1;
    if (wasCurrent) {
      mp3.index = Math.min(index, mp3.tracks.length - 1);
      loadTrack(mp3.index, { play: wasPlaying });
      return;
    }
    persist();
    renderAll();
  }

  /* ---------------------------------- local files --------------------- */
  function trackNameFromPath(path) {
    const base = String(path || '').split(/[\\/]/).pop() || 'Track';
    return base.replace(/\.[^.]*$/, '') || base;
  }

  function finishAdding(added, startIndex = 0, playAfterPick = false) {
    if (!added) return;
    if (mp3.index < 0) mp3.index = Math.min(startIndex, mp3.tracks.length - 1);
    if (mp3.collapsed) setCollapsed(false);
    /* Cue the current track when nothing is loaded yet, so the title/index
       name a real track and Play has something to start; start it at once
       when the files came from pressing Play on an empty playlist.
       Adding to a playlist that is already loaded must not interrupt
       whatever is cued or playing. */
    const current = currentTrack();
    const loaded = !!(current && audio.getAttribute("src") === trackSrc(current));
    if (playAfterPick || !loaded) {
      loadTrack(mp3.index, { play: playAfterPick });
    } else {
      persist();
      renderAll(true);
    }
    toast('Added ' + added + ' track' + (added === 1 ? '' : 's') + ' to the playlist.');
  }

  /* files picked through the desktop shell's native dialog: full paths,
     streamed in place by /api/music/file — nothing is copied anywhere */
  function addPathTracks(paths, playAfterPick = false) {
    const usable = (paths || []).filter((path) => AUDIO_RE.test(String(path || '')));
    const startIndex = mp3.tracks.length;
    usable.forEach((path) => {
      mp3.tracks.push({ path: String(path), name: trackNameFromPath(path) });
    });
    finishAdding(usable.length, startIndex, playAfterPick);
    return usable.length;
  }

  function isAudioFile(file) {
    return file && (AUDIO_RE.test(file.name || '') || (file.type || '').startsWith('audio/'));
  }

  /* browser file input / drag-drop fallback: File objects carry no path,
     so they play from an object URL for this session only */
  function addBlobFiles(fileList, playAfterPick = false) {
    const files = [...(fileList || [])].filter(isAudioFile);
    if (!files.length) {
      toast('Choose MP3 or other audio files.', 'error');
      return 0;
    }
    const startIndex = mp3.tracks.length;
    files.forEach((file) => {
      mp3.tracks.push({
        name: (file.name || 'Track').replace(/\.[^.]*$/, '') || 'Track',
        blobUrl: URL.createObjectURL(file),
      });
    });
    finishAdding(files.length, startIndex, playAfterPick);
    return files.length;
  }

  /* the + button: straight to the file picker, added automatically.
     playAfterPick (Play pressed on an empty playlist) starts the first
     picked track as soon as it lands in the playlist. */
  async function pickFiles(playAfterPick = false) {
    const bridge = window.pywebview && window.pywebview.api;
    if (bridge && typeof bridge.choose_audio_files === 'function') {
      try {
        const result = await bridge.choose_audio_files();
        if (result && Array.isArray(result.paths)) {
          addPathTracks(result.paths, playAfterPick);
          return;
        }
      } catch (error) { /* fall through to the browser input */ }
    }
    pendingPlayAfterPick = playAfterPick;
    fileEl.click();
  }

  /* cue the saved playlist's current track (metadata only at boot) */
  let resumeArmed = false;
  function cueSavedTrack() {
    if (mp3.index >= mp3.tracks.length) {
      mp3.index = mp3.tracks.length ? mp3.tracks.length - 1 : -1;
    }
    if (mp3.index < 0 && mp3.tracks.length) mp3.index = 0; /* first track cued */
    const track = currentTrack();
    if (track) {
      audio.dataset.mp3Key = trackKey(track);
      audio.src = trackSrc(track);
      /* coming back from another page: pick up where playback was */
      resumeArmed = mp3.playing || mp3.position > 2;
    }
    persist();
    renderAll();
    /* engine window: announce ourselves at once, so a remote control that
       started (and asked for state) before this window was listening still
       syncs — loadedmetadata alone never fires when no track is cued */
    broadcastState();
  }

  /* ---------------------------------- desktop window -------------------- */
  /* In the desktop shell the player lives in its own window (/mp3) so
     music keeps playing while the main window moves between tabs. This
     page instance then only makes sure that window is open (or closed
     when the widget is disabled / the user closed it themselves). The
     /mp3 window itself runs this same script in in-page mode. */
  const isMp3Window = window.location.pathname === "/mp3";

  function desktopApi() {
    if (isMp3Window) return null;
    const api = window.pywebview && window.pywebview.api;
    return api && typeof api.mp3_window_state === "function" ? api : null;
  }

  async function routeMp3Window() {
    const api = desktopApi();
    if (!api) return false;
    desktopMode = true;
    try {
      const state = await api.mp3_window_state();
      const force = prevEnabled === false && mp3.enabled; /* toggled back on */
      if (!mp3.enabled) {
        if (state.open) await api.close_mp3_window();
      } else if (!state.open && (!state.user_closed || force)) {
        const opened = await api.open_mp3_window();
        /* Remote-control only when a real engine window exists. If opening
           it failed (the shell fell back to a browser tab in another
           profile, which BroadcastChannel can never reach), this page
           stays in-page instead of sending transport commands into the
           void — a dead Play button was the symptom. */
        if (opened && opened.ok && !opened.fallback) enterRemoteMode();
      } else if (state.open) {
        enterRemoteMode(); /* this widget now remote-controls the engine window */
      }
    } catch (error) { /* the window will be retried on the next refresh */ }
    prevEnabled = mp3.enabled;
    syncWidgetVisibility(); /* the visible widget stays on this tab (unless an editor is open) */
    return remoteMode;
  }

  /* ------------------------------ remote control ------------------------ */
  /* The visible widget (this page) and the hidden engine window (/mp3)
     run the same script. The engine plays for real and broadcasts its
     state; this page swaps its <audio> for a proxy that forwards every
     transport call to the engine and replays the engine's state events
     into the normal handlers/renderers below. */
  function makeRemoteAudio() {
    const handlers = {};
    const st = { paused: true, currentTime: mp3.position || 0, duration: 0, volume: mp3.volume, muted: mp3.muted, src: "" };
    const proxy = {
      dataset: {},
      _state: st,
      get paused() { return st.paused; },
      get currentTime() { return st.currentTime; },
      set currentTime(v) { st.currentTime = v; sendRemote({ type: "seek", value: v }); },
      get duration() { return st.duration; },
      get volume() { return st.volume; },
      set volume(v) { st.volume = v; sendRemote({ type: "volume", value: v }); },
      get muted() { return st.muted; },
      set muted(v) { st.muted = !!v; sendRemote({ type: "mute", value: !!v }); },
      play() {
        pendingRemotePlay = true;
        /* Carry the src along: if the earlier src message was sent before
           the engine was listening, the play command itself recovers it
           instead of playing an empty element forever. */
        sendRemote({ type: "play", src: st.src || "" });
        return Promise.resolve();
      },
      pause() {
        st.paused = true;
        pendingRemotePlay = false;
        sendRemote({ type: "pause" });
        (handlers.pause || []).slice().forEach((fn) => fn());
      },
      load() {},
      getAttribute(name) { return name === "src" ? st.src || null : null; },
      removeAttribute(name) {
        if (name === "src") { st.src = ""; sendRemote({ type: "src", value: "" }); }
      },
      addEventListener(name, fn) { (handlers[name] ||= []).push(fn); },
      removeEventListener() {},
      _dispatch(name) { (handlers[name] || []).slice().forEach((fn) => fn()); },
    };
    Object.defineProperty(proxy, "src", {
      get() { return st.src; },
      set(v) { st.src = String(v || ""); sendRemote({ type: "src", value: st.src }); },
    });
    return proxy;
  }

  function applyRemoteState(msg) {
    if (!remoteMode || !audio || !audio._state) return;
    remoteReady = true;
    if (!msg.paused) pendingRemotePlay = false;
    const st = audio._state;
    const wasPaused = st.paused;
    st.paused = !!msg.paused;
    st.currentTime = Number(msg.currentTime) || 0;
    st.duration = Number(msg.duration) || 0;
    if (Number.isFinite(Number(msg.volume))) st.volume = Number(msg.volume);
    if (typeof msg.muted === "boolean") st.muted = msg.muted;
    if (typeof msg.src === "string") st.src = msg.src;
    if (Number.isFinite(Number(msg.index))) mp3.index = Number(msg.index);
    if (typeof msg.shuffle === "boolean") mp3.shuffle = msg.shuffle;
    if (typeof msg.repeatAll === "boolean") mp3.repeatAll = msg.repeatAll;
    if (typeof msg.repeatOne === "boolean") mp3.repeatOne = msg.repeatOne;
    mp3.volume = st.volume;
    mp3.muted = st.muted;
    mp3.position = st.currentTime;
    mp3.playing = !st.paused;
    if (wasPaused && !st.paused) audio._dispatch("play");
    else if (!wasPaused && st.paused) audio._dispatch("pause");
    audio._dispatch("timeupdate");
    renderAll();
  }

  function enterRemoteMode() {
    if (remoteMode || isMp3Window) return;
    remoteMode = true;
    remoteReady = false;
    /* this page must not play in parallel with the engine window */
    realAudio.pause();
    realAudio.removeAttribute("src");
    realAudio.load();
    const proxy = makeRemoteAudio();
    audio = proxy;
    bindPlayerEvents(audio);
    sendRemote({ type: "state-request" });
    /* The engine window may still be loading when this remote starts, and
       BroadcastChannel messages sent before it is listening are lost for
       good. Re-send the handshake — playlist, src, and a Play pressed in
       the meantime — until the engine first answers. */
    let attempts = 0;
    const retry = window.setInterval(() => {
      if (!remoteMode) {
        window.clearInterval(retry);
        return;
      }
      if (remoteReady) {
        window.clearInterval(retry);
        if (pendingRemotePlay && proxy._state && proxy._state.paused) {
          pendingRemotePlay = false;
          sendRemote({ type: "play", src: proxy._state.src || "" });
        }
        return;
      }
      attempts += 1;
      if (attempts > 20) {
        window.clearInterval(retry);
        return;
      }
      sendRemote({ type: "state-request" });
      persist(); /* re-sends the playlist to the engine */
      if (proxy._state && proxy._state.src) {
        sendRemote({ type: "src", value: proxy._state.src });
      }
    }, 600);
    renderAll();
  }

  if (remoteBus && !isMp3Window) {
    remoteBus.onmessage = (evt) => {
      const msg = evt.data;
      if (msg && msg.type === "state") applyRemoteState(msg);
    };
  }

  /* the engine side (the hidden /mp3 window only) */
  function broadcastState() {
    if (!isMp3Window) return;
    sendRemote({
      type: "state",
      index: mp3.index,
      paused: audio.paused,
      currentTime: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      volume: mp3.volume,
      muted: mp3.muted,
      shuffle: mp3.shuffle,
      repeatAll: mp3.repeatAll,
      repeatOne: mp3.repeatOne,
      src: audio.getAttribute("src") || "",
    });
  }

  if (remoteBus && isMp3Window) {
    remoteBus.onmessage = (evt) => {
      const msg = evt.data;
      if (!msg || !msg.type) return;
      if (msg.type === "state-request") { broadcastState(); return; }
      if (msg.type === "tracks") {
        mp3.tracks = (Array.isArray(msg.tracks) ? msg.tracks : [])
          .filter((track) => track && (track.path || track.blobUrl))
          .map((track) => ({ path: track.path || undefined, blobUrl: track.blobUrl || undefined, name: String(track.name || "Track") }));
        if (typeof msg.shuffle === "boolean") mp3.shuffle = msg.shuffle;
        if (typeof msg.repeatAll === "boolean") mp3.repeatAll = msg.repeatAll;
        if (typeof msg.repeatOne === "boolean") mp3.repeatOne = msg.repeatOne;
        const src = audio.getAttribute("src");
        if (src) {
          const at = mp3.tracks.findIndex((track) => trackSrc(track) === src);
          if (at >= 0) mp3.index = at;
        }
        if (mp3.index >= mp3.tracks.length) mp3.index = mp3.tracks.length ? mp3.tracks.length - 1 : -1;
        if (!audio.getAttribute("src") && mp3.tracks.length) {
          /* nothing loaded here yet (tracks were just added on the remote):
             cue the current/first track, paused, so the remote's title,
             index and Play button have a track to work with instead of
             reporting "No track loaded" over a non-empty playlist */
          if (mp3.index < 0) mp3.index = 0;
          const cue = mp3.tracks[mp3.index];
          audio.dataset.mp3Key = trackKey(cue);
          audio.src = trackSrc(cue);
        }
        persist();
        broadcastState();
        renderAll();
        return;
      }
      if (msg.type === "src") {
        const value = String(msg.value || "");
        if (!value) {
          audio.pause();
          audio.removeAttribute("src");
          audio.load();
          mp3.index = -1;
        } else {
          audio.src = value;
          const at = mp3.tracks.findIndex((track) => trackSrc(track) === value);
          if (at >= 0) mp3.index = at;
          mp3.position = 0;
        }
        persist();
        broadcastState();
        renderAll();
        return;
      }
      if (msg.type === "play") {
        const wantSrc = typeof msg.src === "string" ? msg.src : "";
        if (wantSrc && audio.getAttribute("src") !== wantSrc) {
          /* a src message was lost before this window was listening:
             recover it from the play command itself */
          audio.src = wantSrc;
          const at = mp3.tracks.findIndex((track) => trackSrc(track) === wantSrc);
          if (at >= 0) mp3.index = at;
          audio.dataset.mp3Key = trackKey(currentTrack());
        }
        const attempt = audio.play();
        if (attempt && attempt.catch) attempt.catch(() => broadcastState());
      } else if (msg.type === "pause") {
        audio.pause();
      } else if (msg.type === "seek" && Number.isFinite(Number(msg.value))) {
        try { audio.currentTime = Number(msg.value); } catch (error) { /* not seekable yet */ }
        broadcastState();
      } else if (msg.type === "volume" && Number.isFinite(Number(msg.value))) {
        mp3.volume = Math.min(1, Math.max(0, Number(msg.value)));
        audio.volume = mp3.volume;
        broadcastState();
      } else if (msg.type === "mute") {
        mp3.muted = !!msg.value;
        audio.muted = mp3.muted;
        broadcastState();
      }
    };
  }

  function waitForDesktopWindow(ms) {
    if (desktopApi()) return routeMp3Window();
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener("pywebviewready", onReady);
        resolve(false);
      }, ms);
      const onReady = () => {
        if (desktopApi()) {
          window.clearTimeout(timer);
          window.removeEventListener("pywebviewready", onReady);
          routeMp3Window().then((routed) => resolve(routed));
        }
      };
      window.addEventListener("pywebviewready", onReady);
    });
  }

  /* ---------------------------------- settings -------------------------- */
  /* The widget belongs to the Presentation workspace only: while any editor
     (Lyrics/Song Editor, Sermon editor, Deck Editor overlay) or dialog is
     open over the page, it steps aside — playback itself is unaffected
     (in-page audio keeps playing while hidden; the desktop engine keeps
     playing in its own window). */
  function editorOverlayOpen() {
    return !!document.querySelector("#deck-editor-overlay, .modal-backdrop, .dlg-backdrop");
  }

  function syncWidgetVisibility() {
    const wantHidden = !mp3.enabled || editorOverlayOpen();
    if (widget.hidden !== wantHidden) widget.hidden = wantHidden;
  }

  async function refreshSettings() {
    try {
      const data = await TPH.get("/api/settings");
      const prefs = (data && data.settings) || {};
      mp3.enabled = prefs.mp3_widget_enabled !== false;
      const device = prefs.audio_output_mp3 || "";
      if (device !== mp3.deviceId) {
        mp3.deviceId = device;
        if (typeof tphSetSink === "function") tphSetSink(audio, device);
      }
    } catch (error) { /* keep the current visibility/route */ }
    if (desktopMode || desktopApi()) {
      await routeMp3Window(); /* the /mp3 window owns playback + visibility */
      return;
    }
    syncWidgetVisibility();
  }

  /* ---------------------------------- position -------------------------- */
  /* The widget lives inside the Presentation workspace only: below the
     top bar and left of the Audience rail — never over either. (The
     hidden engine window has no such grid and keeps the whole window.) */
  function widgetBounds() {
    const grid = document.querySelector(".control-grid");
    if (!grid || isMp3Window) {
      return { left: 8, top: 8, right: window.innerWidth - 8, bottom: window.innerHeight - 8 };
    }
    const g = grid.getBoundingClientRect();
    const rail = document.querySelector("#col-rail");
    const railRect = rail ? rail.getBoundingClientRect() : null;
    return {
      left: g.left + 8,
      top: g.top + 8,
      right: (railRect ? railRect.left : g.right) - 8,
      bottom: g.bottom - 8,
    };
  }

  function applyPos() {
    if (!mp3.pos) return;
    const b = widgetBounds();
    const rect = widget.getBoundingClientRect();
    mp3.pos.left = Math.min(Math.max(b.left, mp3.pos.left), Math.max(b.left, b.right - rect.width));
    mp3.pos.top = Math.min(Math.max(b.top, mp3.pos.top), Math.max(b.top, b.bottom - rect.height));
    widget.style.left = `${mp3.pos.left}px`;
    widget.style.top = `${mp3.pos.top}px`;
    widget.style.bottom = "auto";
    widget.style.transform = "none";
  }

  function clampPosition() {
    applyPos();
  }

  function startDrag(evt) {
    const rect = widget.getBoundingClientRect();
    const offsetX = evt.clientX - rect.left;
    const offsetY = evt.clientY - rect.top;
    mp3.pos = { left: rect.left, top: rect.top };
    widget.style.left = `${rect.left}px`;
    widget.style.top = `${rect.top}px`;
    widget.style.bottom = "auto";
    widget.style.transform = "none";
    let moved = false;
    const onMove = (moveEvt) => {
      moved = true;
      mp3.userDragged = true;
      const b = widgetBounds();
      mp3.pos = {
        left: Math.min(Math.max(b.left, moveEvt.clientX - offsetX), Math.max(b.left, b.right - rect.width)),
        top: Math.min(Math.max(b.top, moveEvt.clientY - offsetY), Math.max(b.top, b.bottom - rect.height)),
      };
      widget.style.left = `${mp3.pos.left}px`;
      widget.style.top = `${mp3.pos.top}px`;
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (moved) persist();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    evt.preventDefault();
  }

  function setCollapsed(collapsed) {
    mp3.collapsed = collapsed;
    widget.classList.toggle("collapsed", collapsed);
    renderTransport();
    persist();
    clampPosition();
  }

  /* ---------------------------------- wiring ---------------------------- */
  widget.addEventListener("click", (evt) => {
    const btn = evt.target.closest("[data-mp3]");
    if (!btn) return;
    const action = btn.dataset.mp3;
    if (action === "add") pickFiles();
    else if (action === "play") togglePlay();
    else if (action === "prev") stepPrev();
    else if (action === "next") stepNext(false);
    else if (action === "mute") {
      mp3.muted = !mp3.muted;
      audio.muted = mp3.muted;
      persist();
      renderTransport();
    } else if (action === "repeat-all") {
      mp3.repeatAll = !mp3.repeatAll;
      if (mp3.repeatAll) mp3.repeatOne = false;
      persist();
      renderTransport();
    } else if (action === "repeat-one") {
      mp3.repeatOne = !mp3.repeatOne;
      if (mp3.repeatOne) mp3.repeatAll = false;
      persist();
      renderTransport();
    } else if (action === "shuffle") {
      mp3.shuffle = !mp3.shuffle;
      persist();
      renderTransport();
    } else if (action === "collapse") {
      setCollapsed(!mp3.collapsed);
    } else if (action === "clear") {
      if (!mp3.tracks.length) return;
      confirmBox("Clear the MP3 playlist?\nYour music files on disk stay where they are.").then((yes) => {
        if (!yes) return;
        mp3.tracks.forEach((track) => {
          if (track.blobUrl) { try { URL.revokeObjectURL(track.blobUrl); } catch (error) { /* already gone */ } }
        });
        mp3.tracks = [];
        loadTrack(-1);
        toast("Playlist cleared.");
      });
    }
  });

  /* dragging the player itself: the grip (and the title area) move it */
  const gripBtn = qs('[data-mp3="drag"]', widget);
  gripBtn.addEventListener("pointerdown", startDrag);
  qs(".mp3-now", widget).addEventListener("pointerdown", (evt) => {
    if (!evt.target.closest("button")) startDrag(evt);
  });

  /* playlist rows: click to play, x to remove, drag to reorder */
  listEl.addEventListener("click", (evt) => {
    const row = evt.target.closest(".mp3-row");
    if (!row) return;
    const index = Number(row.dataset.index);
    if (evt.target.closest("[data-mp3-remove]")) {
      removeAt(index);
      return;
    }
    loadTrack(index, { play: true });
  });
  listEl.addEventListener("keydown", (evt) => {
    const row = evt.target.closest(".mp3-row");
    if (!row || evt.target !== row) return;
    if (evt.key === "Enter" || evt.key === " ") {
      evt.preventDefault();
      loadTrack(Number(row.dataset.index), { play: true });
    }
  });
  listEl.addEventListener("dragstart", (evt) => {
    const row = evt.target.closest(".mp3-row");
    if (!row || evt.target.closest("[data-mp3-remove]")) {
      evt.preventDefault();
      return;
    }
    dragRowIndex = Number(row.dataset.index);
    row.classList.add("dragging");
    evt.dataTransfer.effectAllowed = "move";
    try {
      evt.dataTransfer.setData("text/plain", String(dragRowIndex));
    } catch (error) { /* some engines refuse in a synthetic drag */ }
  });
  listEl.addEventListener("dragover", (evt) => {
    const row = evt.target.closest(".mp3-row");
    if (!row || dragRowIndex < 0) return;
    evt.preventDefault();
    evt.dataTransfer.dropEffect = "move";
    qsa(".mp3-row.drop-above", listEl).forEach((other) => {
      if (other !== row) other.classList.remove("drop-above");
    });
    row.classList.toggle("drop-above", Number(row.dataset.index) !== dragRowIndex);
  });
  listEl.addEventListener("drop", (evt) => {
    const row = evt.target.closest(".mp3-row");
    if (!row || dragRowIndex < 0) return;
    evt.preventDefault();
    const target = Number(row.dataset.index);
    if (target !== dragRowIndex) {
      const current = currentTrack();
      const wasPlaying = !audio.paused;
      const [moved] = mp3.tracks.splice(dragRowIndex, 1);
      mp3.tracks.splice(target, 0, moved);
      mp3.index = current ? mp3.tracks.indexOf(current) : -1;
      persist();
      renderAll();
      if (audio.dataset.mp3Key && current && trackKey(current) !== audio.dataset.mp3Key) {
        loadTrack(mp3.index, { play: wasPlaying });
      }
    }
    dragRowIndex = -1;
  });
  listEl.addEventListener("dragend", () => {
    dragRowIndex = -1;
    qsa(".mp3-row.dragging, .mp3-row.drop-above", listEl).forEach((row) =>
      row.classList.remove("dragging", "drop-above")
    );
  });

  /* dropping music files onto the widget adds them like the + button */
  widget.addEventListener("dragover", (evt) => {
    if (evt.dataTransfer && [...evt.dataTransfer.types].includes("Files")) {
      evt.preventDefault();
      widget.classList.add("drop-files");
    }
  });
  widget.addEventListener("dragleave", (evt) => {
    if (!widget.contains(evt.relatedTarget)) widget.classList.remove("drop-files");
  });
  widget.addEventListener("drop", (evt) => {
    if (!evt.dataTransfer || !evt.dataTransfer.files.length) return;
    evt.preventDefault();
    widget.classList.remove("drop-files");
    addBlobFiles(evt.dataTransfer.files);
  });

  fileEl.addEventListener("change", (evt) => {
    /* copy first: resetting the input empties its live FileList */
    const files = [...(evt.target.files || [])];
    evt.target.value = "";
    const playAfterPick = pendingPlayAfterPick;
    pendingPlayAfterPick = false;
    if (files.length) addBlobFiles(files, playAfterPick);
  });

  seekEl.addEventListener("input", () => {
    seeking = true;
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    if (duration) curEl.textContent = fmtDuration((Number(seekEl.value) / 1000) * duration);
  });
  seekEl.addEventListener("change", () => {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    seeking = false;
    if (duration) audio.currentTime = (Number(seekEl.value) / 1000) * duration;
    renderTimes();
  });
  volEl.addEventListener("input", () => {
    mp3.volume = Math.min(1, Math.max(0, Number(volEl.value) / 100));
    audio.volume = mp3.volume;
    if (mp3.volume > 0) {
      mp3.muted = false;
      audio.muted = false;
    }
    persist();
    renderTransport();
  });

  /* Player events, bound once to whichever audio object this instance
     ends up driving: the real <audio> (browser mode / engine window) or
     the remote proxy (Presentation widget in the desktop shell). */
  /* per-element (not once-ever): if the real element was bound first and
     this page only becomes a remote later — or vice versa — the new
     element must still get its play/pause/timeupdate handlers */
  const boundPlayers = new WeakSet();
  let lastStateBroadcast = 0;
  function bindPlayerEvents(el) {
    if (!el || boundPlayers.has(el)) return;
    boundPlayers.add(el);
    el.addEventListener("timeupdate", () => {
      mp3.position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const now = Date.now();
      if (now - lastPositionPersist > 5000) {
        lastPositionPersist = now;
        persist();
      }
      if (now - lastStateBroadcast > 1000) {
        lastStateBroadcast = now;
        broadcastState();
      }
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      if (!seeking && duration) {
        seekEl.value = Math.round((audio.currentTime / duration) * 1000);
        if (typeof paintSlider === "function") paintSlider(seekEl);
      }
      renderTimes();
    });
    el.addEventListener("loadedmetadata", () => {
      renderTimes();
      if (resumeArmed) {
        resumeArmed = false;
        if (mp3.position > 2 && Number.isFinite(audio.duration) && audio.duration > mp3.position) {
          try { audio.currentTime = mp3.position; } catch (error) { /* not seekable yet */ }
        }
        if (mp3.playing && mp3.enabled) {
          const attempt = audio.play();
          if (attempt && attempt.catch) {
            attempt.catch(() => { mp3.playing = false; renderNow(); });
          }
        }
      }
      broadcastState();
    });
    el.addEventListener("play", () => {
      mp3.playing = true;
      persist();
      broadcastState();
      renderTransport();
    });
    el.addEventListener("pause", () => {
      mp3.playing = false;
      if (Number.isFinite(audio.currentTime)) mp3.position = audio.currentTime;
      persist();
      broadcastState();
      renderTransport();
    });
    el.addEventListener("ended", () => {
      mp3.playing = false;
      broadcastState();
      stepNext(true);
    });
    el.addEventListener("error", () => {
      const key = audio.dataset.mp3Key || "";
      if (key && key !== errorNotedFor) {
        errorNotedFor = key;
        toast("That track could not be played.", "error");
      }
      renderTransport();
    });
  }

  /* last chance to save where playback got to before a page switch */
  const persistPosition = () => {
    if (Number.isFinite(audio.currentTime)) mp3.position = audio.currentTime;
    persist();
  };
  window.addEventListener("pagehide", persistPosition);
  window.addEventListener("beforeunload", persistPosition);

  /* ---------------------------------- boot ------------------------------ */
  async function init() {
    audio.volume = mp3.volume;
    audio.muted = mp3.muted;
    /* Opening the app: collapsed, bottom-left of the Presentation
       workspace (the engine window keeps its own saved state, hidden). */
    if (freshOpen && !isMp3Window) {
      mp3.collapsed = true;
      mp3.pos = null;
    }
    if (mp3.collapsed) widget.classList.add("collapsed");
    clampPosition();
    if (!mp3.pos && !isMp3Window) {
      /* bottom-left of the Presentation workspace; re-placed on window
         load too, because the grid's height settles after first paint
         (minis/backgrounds arriving) and the first frame can measure short */
      const placeBottomLeft = () => {
        if (mp3.userDragged) return;
        const b = widgetBounds();
        const rect = widget.getBoundingClientRect();
        mp3.pos = {
          left: b.left + 4,
          top: Math.max(b.top, b.bottom - rect.height),
        };
        applyPos();
        persist();
      };
      window.requestAnimationFrame(placeBottomLeft);
      if (document.readyState !== "complete") {
        window.addEventListener("load", placeBottomLeft, { once: true });
      }
    }
    renderTransport();
    /* step aside while an editor/dialog opens over the workspace, and
       come back when it closes (editors append/remove their overlays on
       <body>, so a childList watch catches both directions) */
    if (window.MutationObserver) {
      new MutationObserver(syncWidgetVisibility).observe(document.body, {
        childList: true,
        subtree: true,
      });
    }
    syncWidgetVisibility();
    /* Settings edits made in the panel land here through present.js's own
       settings poll; the slow interval is the belt-and-braces version.
       Registered first: in desktop mode these polls are what keep the
       /mp3 window routed (open/closed) after toggles. */
    let settingsTimer = null;
    const refreshSoon = () => {
      window.clearTimeout(settingsTimer);
      settingsTimer = window.setTimeout(refreshSettings, 250);
    };
    window.addEventListener("tph-mini-prefs", refreshSoon);
    window.setInterval(refreshSettings, 8000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshSettings();
    });
    window.addEventListener("resize", () => clampPosition());
    const settingsReady = refreshSettings();
    /* Desktop shell? Playback belongs to the /mp3 window (it keeps
       playing across tabs). Give the bridge a brief chance to appear
       before starting an in-page player that would have to stop again. */
    if (!isMp3Window) {
      await settingsReady;
      const routed = await waitForDesktopWindow(900);
      if (routed) return; /* remote mode: the engine window drives playback */
      bindPlayerEvents(audio);
      cueSavedTrack();
    } else {
      bindPlayerEvents(audio);
      cueSavedTrack();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
