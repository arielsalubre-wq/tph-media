/* Shared API + UI helpers for TPH MEDIA. Every page loads this first. */

const TPH = {
  async request(path, options = {}) {
    /* GETs are live data (settings/state polls): never let the WebView2
       HTTP cache hand back a stale snapshot — a verse-number toggle saved
       server-side must reach every output window on its next poll */
    const opts = { method: options.method || "GET", headers: {}, cache: "no-store" };
    if (options.body !== undefined) {
      opts.headers["Content-Type"] = options.raw ? "application/octet-stream" : "application/json";
      opts.body = options.raw ? options.body : JSON.stringify(options.body);
    }
    let response;
    try {
      response = await fetch(path, opts);
    } catch (networkError) {
      throw new Error("Could not reach the server — is TPH MEDIA still running?");
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { detail: text };
    }
    if (!response.ok) {
      let message = (data && data.detail) || `${response.status} ${response.statusText}`;
      /* A proxy or a static server can answer with an HTML error page. Don't
         let that whole document leak into a toast or a title tooltip — show
         the HTTP status instead. */
      if (typeof message !== "string" || /\r|\n|<[a-z!/]/i.test(message)) {
        message = `${response.status} ${response.statusText}`;
      }
      if (response.status === 405) {
        /* say which request was refused, and which methods the server does accept */
        const allow = response.headers.get("Allow");
        message = `405 Method Not Allowed: ${opts.method} ${path}` + (allow ? ` (server accepts: ${allow})` : "");
      }
      const error = new Error(message);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  },

  get(path) { return this.request(path); },
  post(path, body) { return this.request(path, { method: "POST", body }); },
  put(path, body) { return this.request(path, { method: "PUT", body }); },
  patch(path, body) { return this.request(path, { method: "PATCH", body }); },
  del(path) { return this.request(path, { method: "DELETE" }); },

  /* Conditional GET for pollers: the ETag of the last answer is sent back as
     ``If-None-Match`` and an unchanged payload comes back as 304 instead of
     the whole body again — four windows poll the present state 2-3 times a
     second each, and decoding an identical deck every time is pure waste.

     ``cache: "no-store"`` is what lets the 304 reach this code: with the
     browser's cache in the way, a revalidated response is handed back as a
     cached 200 and the empty answer is never seen.

     Resolves to ``{ data, etag }``; ``data`` is null when nothing changed,
     and ``etag`` is the one to use on the next call either way. */
  async getIfChanged(path, etag) {
    let response;
    try {
      response = await fetch(path, {
        cache: "no-store",
        headers: etag ? { "If-None-Match": etag } : {},
      });
    } catch (networkError) {
      throw new Error("Could not reach the server — is TPH MEDIA still running?");
    }
    const next = response.headers.get("etag") || etag || null;
    if (response.status === 304) return { data: null, etag: next };
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { detail: text };
    }
    if (!response.ok) {
      let message = (data && data.detail) || `${response.status} ${response.statusText}`;
      if (typeof message !== "string" || /\r|\n|<[a-z!/]/i.test(message)) {
        message = `${response.status} ${response.statusText}`;
      }
      const error = new Error(message);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return { data, etag: next };
  },

  /* Raw-bytes upload: Bible XML and background files share this pattern. */
  postFile(path, file, extraQuery = {}) {
    const query = new URLSearchParams({ filename: file.name, ...extraQuery });
    return this.request(`${path}?${query}`, {
      method: "POST",
      body: file,
      raw: true,
    });
  },
};

/* --- tiny DOM helpers -------------------------------------------------- */

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function qs(selector, root = document) { return root.querySelector(selector); }
function qsa(selector, root = document) { return [...root.querySelectorAll(selector)]; }

/* Document-level delegation (survives re-renders). The handler receives the
   element matching `selector` — for a container selector like "#lyric-list"
   that IS the container, so inside the handler reach the clicked child with
   `evt.target.closest(...)`, never with the second argument. */
function on(selector, event, handler, root = document) {
  root.addEventListener(event, (evt) => {
    const target = evt.target.closest(selector);
    if (target && root.contains(target)) handler(evt, target);
  });
}

/* Scoped delegation: bind once per rendered block, never stacks. */
function bind(scope, selector, event, handler) {
  scope.addEventListener(event, (evt) => {
    const target = evt.target.closest(selector);
    if (target && scope.contains(target)) handler(evt, target);
  });
}

/* Modal/inline forms should never do a full page submit. */
function stopSubmit(form) {
  if (form) form.addEventListener("submit", (evt) => evt.preventDefault());
}

/* --- toasts ------------------------------------------------------------ */

function toast(message, kind = "ok") {
  let host = qs("#toasts");
  if (!host) {
    host = document.createElement("div");
    host.id = "toasts";
    document.body.appendChild(host);
  }
  /* A server hiccup makes every poller fail a few hundred milliseconds apart,
     so the same message would otherwise stack dozens deep and bury the
     screen. Reuse an identical toast instead of adding a twin, and never
     let the stack grow past a handful. */
  const existing = [...host.children].find(
    (node) => node.dataset.kind === kind && node.textContent === message
  );
  if (existing) {
    window.clearTimeout(existing.dismissAt);
    existing.dismissAt = window.setTimeout(() => existing.remove(), 4200);
    return existing;
  }
  const node = document.createElement("div");
  node.className = `toast ${kind}`;
  node.dataset.kind = kind;
  node.textContent = message;
  host.appendChild(node);
  while (host.children.length > 4) host.firstElementChild.remove();
  node.dismissAt = window.setTimeout(() => node.remove(), 4200);
  return node;
}

function fail(error) {
  console.error(error);
  toast(error.message || String(error), "error");
}

/* --- modal ------------------------------------------------------------- */

function openModal(title, bodyHTML, opts) {
  /* opts.autosave: the dialog saves on every change (Stage Display settings),
     so leaving never has anything to discard — the confirm would only get
     in the way of a form that is already committed.
     opts.onRequestClose: the editor's own close decision (the song editor's
     discard dialog, which must match the deck editor's exactly). */
  const autosave = !!(opts && opts.autosave);
  const onRequestClose = opts && typeof opts.onRequestClose === "function" ? opts.onRequestClose : null;
  const extraClass = opts && opts.className ? ` ${opts.className}` : "";
  closeModal();
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.id = "modal-root";
  backdrop.innerHTML = `
    <div class="modal${extraClass}" role="dialog" aria-modal="true">
      <div class="row" style="justify-content:space-between;margin-bottom:14px">
        <h2 style="margin:0">${esc(title)}</h2>
        <button class="btn small ghost" data-close>Close</button>
      </div>
      <div id="modal-body">${bodyHTML}</div>
    </div>`;
  document.body.appendChild(backdrop);

  /* Edits are whatever the user actually does inside the dialog: typing /
     picking (input, change) or touching something that is not a plain
     field — a section tag, a slide thumbnail, a drag handle. Programmatic
     fills done by the editor itself are not edits, so opening an editor
     never counts as dirty. */
  let dirty = false;
  const fieldish =
    "input, textarea, select, label, [data-close], [type=submit], [data-yes], [data-no]";
  backdrop.addEventListener("input", () => { dirty = true; }, true);
  backdrop.addEventListener("change", () => { dirty = true; }, true);
  backdrop.addEventListener("mousedown", (evt) => {
    const hit = evt.target && evt.target.closest ? evt.target : null;
    /* clicking the backdrop itself is leaving, not editing */
    if (!hit || hit === backdrop || hit.closest(fieldish)) return;
    if (hit.id === "modal-body" || hit.classList.contains("modal")) return; /* bare space */
    dirty = true;
  }, true);

  /* One way out for every gesture: Close / Cancel, a click on the backdrop,
     and Escape all land here — an untouched form closes at once, an edited
     one is asked about first, so no stray click can throw work away. */
  const requestClose = () => {
    if (onRequestClose) return onRequestClose();
    if (!dirty || autosave) return closeModal();
    confirmBox("Discard the changes you made?", {
      title: "Unsaved changes",
      okText: "Discard changes",
      cancelText: "Keep editing",
      danger: true,
    }).then((discard) => { if (discard) closeModal(); });
  };

  backdrop.addEventListener("click", (evt) => {
    const onBackdrop = evt.target === backdrop;
    const onCloseBtn = !!evt.target.closest && !!evt.target.closest("[data-close]");
    if (!onBackdrop && !onCloseBtn) return;
    /* The page-style editor (lyric) fills the screen below the top bar, so
       its margins are page, not a "leave me" gesture — clicking around the
       form does nothing (on request). Close / Cancel / Escape / Save are
       the ways out. Checked at click time: editors.js adds .modal-page
       right after openModal returns. */
    if (onBackdrop && backdrop.querySelector(".modal-page")) return;
    requestClose();
  });

  const onKey = (evt) => {
    if (evt.key !== "Escape" || evt.ctrlKey || evt.metaKey || evt.altKey) return;
    /* a question on top owns this Escape — it dismisses the question only
       (the song editor's discard dialog handles its own Escape likewise) */
    if (qs("#confirm-root") || qs(".se-discard:not(.hidden)")) return;
    /* so does an open suggestion list: the first Escape drops it, the next
       one closes the dialog (autocomplete.js handles it) */
    if ([...document.querySelectorAll(".ac-menu")].some((node) => !node.hidden)) return;
    evt.preventDefault();
    evt.stopPropagation();
    requestClose();
  };
  backdrop._escapeHandler = onKey;
  document.addEventListener("keydown", onKey, true);
  return qs("#modal-body", backdrop);
}

function closeModal() {
  const root = qs("#modal-root");
  if (!root) return;
  if (root._escapeHandler) document.removeEventListener("keydown", root._escapeHandler, true);
  root.remove();
}

/* --- confirm / prompt dialogs ------------------------------------------ */

/* Styled replacements for the browser's confirm() and prompt(), centred in
   the app (styles: .dlg-* in app.css). Both return a Promise:

       if (!(await confirmBox("Delete “Song”?"))) return;
       const name = await promptBox("Rename background", oldName);  // null = cancelled

   "Delete…" / "Remove…" questions get a red icon and a red button. They use
   their own root, so they can open on top of an editor popup. */

const DLG_ICONS = {
  danger:
    '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/><path d="M10 11v6M14 11v6"/></svg>',
  question:
    '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7"/><path d="M12 17h.01"/></svg>',
  edit:
    '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
};

function dialogShell(kind, title, bodyHTML, buttonsHTML) {
  const old = qs("#confirm-root");
  if (old) old.remove();
  const backdrop = document.createElement("div");
  backdrop.className = "dlg-backdrop";
  backdrop.id = "confirm-root";
  backdrop.innerHTML = `
    <div class="dlg ${kind}" role="alertdialog" aria-modal="true">
      <div class="dlg-icon">${DLG_ICONS[kind] || DLG_ICONS.question}</div>
      <h2 class="dlg-title">${esc(title)}</h2>
      ${bodyHTML}
      <div class="dlg-actions">${buttonsHTML}</div>
    </div>`;
  return backdrop;
}

function confirmBox(message, options = {}) {
  return new Promise((resolve) => {
    const text = String(message);
    const lead = /^\s*(delete|remove)\b/i.exec(text);
    const danger = options.danger !== undefined ? options.danger : !!lead;
    const okText =
      options.okText || (lead ? lead[1][0].toUpperCase() + lead[1].slice(1).toLowerCase() : "OK");
    const cancelText = options.cancelText || "Cancel";
    const title = options.title || (danger ? "Are you sure?" : "Please confirm");
    const lines = text
      .split(/\n+/)
      .map((line) => `<p>${esc(line)}</p>`)
      .join("");
    const backdrop = dialogShell(
      danger ? "danger" : "question",
      title,
      `<div class="dlg-msg">${lines}</div>`,
      `<button type="button" class="btn" data-no>${esc(cancelText)}</button>
       <button type="button" class="btn ${danger ? "danger-solid" : "primary"}" data-yes>${esc(okText)}</button>`
    );

    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey, true);
      backdrop.classList.add("closing");
      setTimeout(() => backdrop.remove(), 120);
      resolve(answer);
    };
    const onKey = (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        finish(false);
      } else if (evt.key === "Enter") {
        evt.preventDefault();
        evt.stopPropagation();
        finish(!(document.activeElement && document.activeElement.hasAttribute("data-no")));
      } else if ((evt.ctrlKey || evt.metaKey) && String(evt.key).toLowerCase() === "s") {
        evt.preventDefault(); /* don't save an editor behind the question */
        evt.stopPropagation();
      }
    };
    document.addEventListener("keydown", onKey, true);
    backdrop.addEventListener("click", (evt) => {
      if (evt.target === backdrop || evt.target.closest("[data-no]")) finish(false);
      else if (evt.target.closest("[data-yes]")) finish(true);
    });
    document.body.appendChild(backdrop);
    /* a delete question starts on Cancel, so a stray Enter cannot delete */
    const focusBtn = qs(danger ? "[data-no]" : "[data-yes]", backdrop);
    if (focusBtn) focusBtn.focus();
  });
}

function promptBox(title, value = "", options = {}) {
  return new Promise((resolve) => {
    const backdrop = dialogShell(
      "edit",
      title,
      `<input type="text" class="dlg-input" id="prompt-input"
              maxlength="${Number(options.maxLength) || 200}" value="${esc(value)}">`,
      `<button type="button" class="btn" data-no>Cancel</button>
       <button type="button" class="btn primary" data-yes>${esc(options.okText || "Save")}</button>`
    );
    const input = qs("#prompt-input", backdrop);
    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey, true);
      backdrop.classList.add("closing");
      setTimeout(() => backdrop.remove(), 120);
      resolve(answer);
    };
    const onKey = (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        finish(null);
      } else if (evt.key === "Enter") {
        evt.preventDefault();
        evt.stopPropagation();
        finish(input.value);
      }
    };
    document.addEventListener("keydown", onKey, true);
    backdrop.addEventListener("click", (evt) => {
      if (evt.target === backdrop || evt.target.closest("[data-no]")) finish(null);
      else if (evt.target.closest("[data-yes]")) finish(input.value);
    });
    document.body.appendChild(backdrop);
    input.focus();
    input.select();
  });
}

/* --- misc -------------------------------------------------------------- */

/* --- media lengths ------------------------------------------------------ */

/* Length of a video in seconds, read from the file itself (0 = unknown).

   The import buttons measure a clip before uploading it so the server can
   tell a background loop from a long clip: anything over
   MAX_BACKGROUND_SECONDS (2 minutes — see app/services/media.py) stays in
   the Videos library and is never offered as a background. Only the
   metadata is read, never the whole file, and it always settles so a
   broken codec can never hold up an import. */
function readVideoDuration(source) {
  return new Promise((resolve) => {
    const isFile = typeof source !== "string";
    const url = isFile ? URL.createObjectURL(source) : source;
    const video = document.createElement("video");
    video.preload = "metadata";
    let settled = false;
    const done = (seconds) => {
      if (settled) return;
      settled = true;
      if (isFile) URL.revokeObjectURL(url);
      resolve(Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
    };
    video.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        done(video.duration);
        return;
      }
      /* some WebM files report Infinity until they are seeked once */
      try {
        video.currentTime = 1e101;
      } catch (error) {
        done(0);
      }
    });
    video.addEventListener("timeupdate", () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        done(video.duration);
      }
    });
    video.addEventListener("error", () => done(0));
    window.setTimeout(() => done(0), 8000);
    video.src = url;
  });
}

/* ------------------------------------------------------- audio outputs --
   Settings ▸ Audio ▸ Audio Output: which speaker/interface each kind of
   sound plays on. The browser names output devices through MediaDevices;
   labels stay blank until the browser grants media permission, but the
   device ids still route sound through HTMLMediaElement.setSinkId. */

/* [{deviceId, label}] for every audio output the browser can see. */
async function tphAudioOutputDevices() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    let n = 0;
    return devices
      .filter((device) => device.kind === "audiooutput")
      .map((device) => ({
        deviceId: device.deviceId || "",
        label: device.label || `Audio output ${(n += 1)}`,
      }));
  } catch (error) {
    return [];
  }
}

/* Send one media element to a chosen output ("" = the Windows default,
   which is also where sound goes when setSinkId is unavailable). */
function tphSetSink(element, deviceId) {
  if (!element || typeof element.setSinkId !== "function") return Promise.resolve(false);
  return Promise.resolve(element.setSinkId(deviceId || ""))
    .then(() => true)
    .catch(() => false);
}

/* A short generated tone, played on the given output — the Audio
   Settings "Test" buttons. A tiny WAV built in memory, so no sample
   file has to ship with the app. */
async function tphPlayTestTone(deviceId) {
  const rate = 22050;
  const seconds = 0.9;
  const samples = Math.floor(rate * seconds);
  const data = new DataView(new ArrayBuffer(44 + samples * 2));
  const writeText = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) data.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, "RIFF");
  data.setUint32(4, 36 + samples * 2, true);
  writeText(8, "WAVEfmt ");
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true); /* PCM */
  data.setUint16(22, 1, true); /* mono */
  data.setUint32(24, rate, true);
  data.setUint32(28, rate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  writeText(36, "data");
  data.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i += 1) {
    /* fade in/out so the beep starts and ends without a click */
    const env = Math.min(1, i / (rate * 0.03), (samples - i) / (rate * 0.03));
    const value = Math.sin((2 * Math.PI * 660 * i) / rate) * 0.5 * env;
    data.setInt16(44 + i * 2, Math.round(value * 32767), true);
  }
  const url = URL.createObjectURL(new Blob([data.buffer], { type: "audio/wav" }));
  const probe = new Audio(url);
  await tphSetSink(probe, deviceId);
  try {
    await probe.play();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), seconds * 1000 + 1000);
  }
}

/* 92 -> "1:32": the length shown beside a clip. */
function fmtDuration(seconds) {
  const total = Math.round(Number(seconds) || 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function debounce(fn, wait = 250) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/* --- Ctrl+S (⌘S on Mac) saves the open editor ---------------------------- */
/* Works for every modal made with openModal(): lyric, sermon and slide editors,
   etc. It submits the form that has focus, else the first form in the modal,
   else presses the modal's primary button. Also stops the browser's own
   "Save page" dialog from opening. */
document.addEventListener("keydown", (evt) => {
  if (!(evt.ctrlKey || evt.metaKey) || evt.altKey || evt.shiftKey) return;
  if (String(evt.key).toLowerCase() !== "s") return;
  const root = qs("#modal-root");
  if (!root) return; /* nothing being edited: leave the key alone */
  evt.preventDefault();
  if (evt.repeat) return;

  const active = document.activeElement;
  const form =
    (active && active.closest && active.closest("#modal-root form")) ||
    qs("#modal-root form", document);
  if (form) {
    if (typeof form.requestSubmit === "function") form.requestSubmit();
    else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    return;
  }
  const save = qs("#modal-root .btn.primary:not(:disabled)");
  if (save) save.click();
});
