/* Shell behaviour shared by every page: health badge, tab switching and the
   service selector (the header's setlist dropdown) shared by every page. */

/* Fallback font list, used only if the server cannot enumerate this
   computer's installed fonts. The editors offer whatever
   loadSystemFonts() returns: normally the real installed families from
   GET /api/fonts/system (imported families from /api/fonts are appended
   by the editors that want them). */
const SYSTEM_FONTS = [
  "Arial",
  "Helvetica",
  "Georgia",
  "Times New Roman",
  "Verdana",
  "Trebuchet MS",
  "Courier New",
  "Impact",
  "Comic Sans MS",
];

/* Installed font families on this computer, fetched once and cached for
   the page. Falls back to SYSTEM_FONTS when the endpoint is unreachable
   or finds nothing. */
let tphSystemFontsPromise = null;
function loadSystemFonts() {
  if (!tphSystemFontsPromise) {
    tphSystemFontsPromise = (async () => {
      try {
        const data = await TPH.get("/api/fonts/system");
        const fonts = (data.fonts || []).filter((family) => typeof family === "string" && family.trim());
        if (fonts.length) return fonts;
      } catch (error) {
        /* offline or older server: the fallback list below stands */
      }
      return [...SYSTEM_FONTS];
    })();
  }
  return tphSystemFontsPromise.then((fonts) => [...fonts]);
}

async function loadMeta() {
  try {
    const info = await TPH.get("/api/health");
    /* minimal pages (the /mp3 window) have no header badge to light */
    const dot = qs("#online");
    if (dot) {
      dot.classList.add("on");
      dot.title = `${info.app} ${info.version}`;
    }
    /* the header shows the bare version beside the logo (the app name is
       already spelled out by the brand next to it) */
    const ver = qs("#app-version");
    if (ver) {
      ver.textContent = `v${info.version}`;
      ver.title = `${info.app} ${info.version}`;
    }
    if (window.pywebview && window.pywebview.api && window.pywebview.api.app_info) {
      window.TPH_DESKTOP = true;
    }
  } catch (error) {
    const dot = qs("#online");
    if (dot) dot.title = error.message;
  }
}

/* Standard tab strip: buttons carry data-tab, panels id="tab-<name>".
   Scoped to the strip itself (.tabs) and to the page's own panels, because
   embedded editors (the Slides deck editor) also use .tab / .tab-panel. */
function wireTabs() {
  on(".tabs .tab", "click", (_evt, button) => {
    const name = button.dataset.tab;
    qsa(".tabs .tab").forEach((tab) => tab.classList.toggle("active", tab === button));
    qsa("main > .tab-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `tab-${name}`);
    });
    document.dispatchEvent(new CustomEvent("tph:tab", { detail: name }));
  });
}

/* ---- lazy library thumbnails --------------------------------------------
   A card list of clips used to give EVERY <video> a src at once: the
   browser then fetched metadata for all of them together and the tab
   stalled. A thumb now carries data-src only, and starts loading once its
   card scrolls near the viewport (or immediately, with no observer). */
let thumbObserver = null;

function armThumb(video) {
  if (!video.dataset.src) return;
  video.preload = "metadata";
  video.src = video.dataset.src;
  video.removeAttribute("data-src");
}

function watchThumbs(root) {
  const videos = qsa("video[data-src]", root);
  if (!videos.length) return;
  if (!("IntersectionObserver" in window)) {
    videos.forEach(armThumb);
    return;
  }
  if (!thumbObserver) {
    thumbObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          thumbObserver.unobserve(entry.target);
          armThumb(entry.target);
        }
      },
      { rootMargin: "240px 0px" }
    );
  }
  videos.forEach((video) => thumbObserver.observe(video));
}

/* ---------------------------------------------------------------- startup
   The opening splash is a real loading screen, not a fixed delay: the page's
   boot code registers its critical tasks with Startup.hold(), and the splash
   only fades once every one has settled. A failed task keeps the splash up
   with the reason and a Retry, instead of silently opening a half-working
   app. Non-critical work (fonts, thumbnails, tab content) keeps running
   behind the interface and is never awaited here. */
const SPLASH_STARTED = Date.now();
/* At least five seconds of branded loading, then the fade. If boot takes
   longer, the splash simply stays until Startup.check() is satisfied. */
const SPLASH_MIN_MS = 5000;

const Startup = {
  pending: 0,
  failed: [],
  finished: false,
  holdTimer: null,

  /* One line under the logo: what the app is doing right now. */
  status(text) {
    if (this.failed.length) return; /* the error panel owns the message */
    const line = document.getElementById("splash-status");
    if (line && text) line.textContent = text;
  },

  /* Wrap one critical boot task. The promise is returned unchanged, so the
     caller can still await its value; a rejection is recorded first. */
  hold(promise, label) {
    this.pending += 1;
    this.status(label || "Starting…");
    const settle = () => {
      this.pending = Math.max(0, this.pending - 1);
      this.check();
    };
    return Promise.resolve(promise).then(
      (value) => { settle(); return value; },
      (error) => { settle(); this.fail(label, error); throw error; }
    );
  },

  fail(label, error) {
    console.error(`Startup failed: ${label || "service"}`, error);
    this.failed.push({ label, error });
    const box = document.getElementById("splash-error");
    const text = document.getElementById("splash-error-text");
    if (text) {
      text.textContent = `${label || "A required service"} could not start: ${
        (error && error.message) || error || "unknown error"
      }`;
    }
    if (box) box.hidden = false;
    const line = document.getElementById("splash-status");
    if (line) line.textContent = "Something needs attention";
  },

  check() {
    if (this.failed.length || this.pending || !this.finished) return;
    const hold = SPLASH_MIN_MS - (Date.now() - SPLASH_STARTED);
    if (hold > 0) {
      this.status("Ready");
      if (!this.holdTimer) {
        this.holdTimer = window.setTimeout(() => {
          this.holdTimer = null;
          this.check();
        }, hold);
      }
      return;
    }
    revealSplash();
  },

  done() {
    this.finished = true;
    this.check();
  },
};

function revealSplash() {
  const splash = document.getElementById("splash");
  if (!splash) return;
  /* never fade while a critical task is running or has failed */
  if (Startup.pending || Startup.failed.length) return;
  splash.classList.add("fade");
  window.setTimeout(() => splash.remove(), 550);
}

function retryStartup() {
  window.location.reload();
}

/* ------------------------------------------------------------- appearance
   Dark / light / default (follow the OS): one attribute on <html> and the
   whole palette re-paints, because every themed rule is keyed off it. The
   projector output never carries it — /present?output=1 keeps its own
   colours whatever the control screen looks like — and neither does the
   Stage Display (/present?stage=1), which paints its own dark panel. */
function isOutputPage() {
  return /[?&](output|stage)=/.test(window.location.search || "");
}

function applyTheme(mode) {
  if (isOutputPage()) return; /* the projector is never themed */
  const root = document.documentElement;
  const wanted = mode === "dark" || mode === "light" ? mode : "";
  if (wanted) root.setAttribute("data-theme", wanted);
  else root.removeAttribute("data-theme");
  try {
    window.localStorage.setItem("tph-theme", wanted || "system");
  } catch (error) { /* private mode — the choice still applies for now */ }
}

/* Icon Theme: one attribute on <html> repaints the icon family and the accent
   family (see the ICON THEMES block in app.css). Cached in localStorage so the
   first paint already has the saved hue, then confirmed from the server. */
function applyIconTheme(theme) {
  const value = theme || "amber";
  document.documentElement.dataset.iconTheme = value;
  try {
    window.localStorage.setItem("tph-icon-theme", value);
  } catch (error) { /* private mode — the choice still applies for now */ }
}

/* Interface Scale — the operator UI zoom, picked from a fixed percentage
   select (90 / 100 / 110 / 130). The value is applied as a zoom on <body>;
   output windows (projector / stage) never zoom. */
const INTERFACE_SCALES = [90, 100, 110, 130];

function interfaceScaleOf(scale) {
  const pct = Number(scale) || 100;
  /* snap to the nearest offered step so old saved values still land well */
  return INTERFACE_SCALES.reduce(
    (best, step) => (Math.abs(step - pct) < Math.abs(best - pct) ? step : best),
    INTERFACE_SCALES[0]
  );
}

/* Returns the scale actually applied so callers can show it. Output windows
   (projector/stage) never zoom. */
function applyInterfaceScale(scale) {
  if (isOutputPage()) return 100;
  const pct = interfaceScaleOf(scale);
  document.body.style.zoom = pct === 100 ? "" : `${pct}%`;
  /* zoom multiplies every layout length, so a 100vh box would render 130%
     tall at 130% and drop the bottom of the app off the screen. --ui-vh
     divides viewport units by this factor to keep them one screen exact. */
  if (pct === 100) document.documentElement.style.removeProperty("--ui-zoom");
  else document.documentElement.style.setProperty("--ui-zoom", String(pct / 100));
  return pct;
}

/* The saved look — theme and the Bible reference colour — as soon as the
   page opens, so nothing flashes in the wrong palette while Settings
   answers. The remembered value paints first; the server confirms it. */
async function loadAppearance() {
  if (isOutputPage()) return; /* projector: no theme, no extra request */
  let remembered = "system";
  let rememberedIcon = "amber";
  try {
    remembered = window.localStorage.getItem("tph-theme") || "system";
    rememberedIcon = window.localStorage.getItem("tph-icon-theme") || "amber";
  } catch (error) { /* no storage — straight to the server */ }
  applyTheme(remembered);
  applyIconTheme(rememberedIcon);
  try {
    const data = await TPH.get("/api/settings");
    const saved = (data && data.settings) || {};
    applyTheme(saved.theme_mode || "system");
    /* Icon theme + interface scale live with the other settings but are
       applied to every control window, not just Settings. */
    applyIconTheme(saved.icon_theme || "amber");
    applyInterfaceScale(saved.interface_scale);
  } catch (error) { /* keep the remembered look */ }
}

/* ---------------------------------------------------- service selector ---
   The header's dropdown: every service saved from Present ▸ Save (Library ▸
   Presentations), plus four icons — New / Rename / Duplicate / Delete.

   Picking an entry opens it: on the Present page it is swapped straight
   into the working setlist (slOpenSaved), every other page links to
   /present?setlist=<id> so the same open path runs there. The Present page
   owns the working copy in localStorage; this module only ever writes the
   "which saved entry is this copy linked to" key (tph-service-id), through
   slMarkSaved when present.js is loaded so both stay in step. */

const SVC_LIST_KEY = "tph-service-id";

function svcSavedId() {
  try {
    return Number(window.localStorage.getItem(SVC_LIST_KEY) || 0) || 0;
  } catch (error) { /* private mode — act as if nothing is linked */ }
  return 0;
}

function svcMarkSaved(id) {
  const value = Number(id) || 0;
  if (typeof slMarkSaved === "function") {
    slMarkSaved(value); /* present.js keeps its own copy of the same key */
    return;
  }
  try {
    if (value) window.localStorage.setItem(SVC_LIST_KEY, String(value));
    else window.localStorage.removeItem(SVC_LIST_KEY);
  } catch (error) { /* storage refused — the link lasts this session */ }
}

/* the Present page's working setlist lives in present.js's own helpers;
   everywhere else the raw key is the only way to see it */
function svcWorkingCount() {
  if (typeof slLoad === "function") {
    try { return slLoad().items.length; } catch (error) { /* fall through */ }
  }
  try {
    const data = JSON.parse(window.localStorage.getItem("tph-service") || "null");
    return data && Array.isArray(data.items) ? data.items.length : 0;
  } catch (error) { return 0; }
}

function svcClearWorking(name = "") {
  if (typeof slSave === "function" && typeof slEmpty === "function") {
    const empty = slEmpty();
    empty.name = name;
    slSave(empty);
    svcMarkSaved(0); /* a fresh service must not overwrite the saved entry */
    return;
  }
  try {
    window.localStorage.setItem(
      "tph-service",
      JSON.stringify({ date: new Date().toISOString().slice(0, 10), name, items: [] })
    );
    window.localStorage.removeItem(SVC_LIST_KEY);
  } catch (error) { /* storage refused — present.js will read an empty list */ }
}

function svcIsPresentPage() {
  /* present.js only loads on /present (and its projector window) */
  return typeof slOpenSaved === "function" && !!qs("#service-card");
}

let svcList = [];

/* Rebuild the dropdown only when it would actually look different: the
   refreshes below can fire while the native list is open, and replacing
   options for no reason is how that popup gets dismissed mid-click. */
function svcRender() {
  const select = qs("#svc-select");
  if (!select) return;
  const current = svcSavedId();
  const rows = svcList.map((entry) => [
    Number(entry.id),
    String(entry.name || "Untitled service"),
    Number(entry.item_count || (Array.isArray(entry.items) ? entry.items.length : 0)),
  ]);
  const signature = `${current}|${JSON.stringify(rows)}`;
  if (select.dataset.signature === signature) return;
  select.dataset.signature = signature;

  const linked = rows.some((row) => row[0] === current);
  select.innerHTML = "";
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = rows.length ? "— New service —" : "No saved services yet";
  select.appendChild(placeholder);
  for (const [id, name, count] of rows) {
    const option = document.createElement("option");
    option.value = String(id);
    option.textContent = `${name} (${count})`;
    select.appendChild(option);
  }
  select.value = linked ? String(current) : "";
  const canManage = linked;
  for (const id of ["#svc-rename", "#svc-dup", "#svc-del"]) {
    const button = qs(id);
    if (button) button.disabled = !canManage;
  }
  svcRenderCombo(rows, linked ? current : 0);
}

/* The visible dropdown is a custom list (every service, with its own
   scrollbar) driving the hidden native select above, so picking a row
   reuses the exact change/open flow the select always had. */
function svcRenderCombo(rows, selectedId) {
  const label = qs("#svc-select-label");
  const list = qs("#svc-combo-list");
  const hit = rows.find((row) => row[0] === selectedId);
  const placeholder = rows.length ? "— New service —" : "No saved services yet";
  if (label) label.textContent = hit ? `${hit[1]} (${hit[2]})` : placeholder;
  if (!list) return;
  const opt = (value, text, on) =>
    `<div class="svc-combo-opt${on ? " on" : ""}" role="option" aria-selected="${on}" data-svc-value="${value}">${esc(text)}</div>`;
  list.innerHTML =
    opt("", placeholder, !selectedId) +
    rows.map((row) => opt(String(row[0]), `${row[1]} (${row[2]})`, row[0] === selectedId)).join("");
}

function svcComboSetOpen(open) {
  const list = qs("#svc-combo-list");
  const btn = qs("#svc-select-btn");
  if (!list || !btn) return;
  list.hidden = !open;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    const on = list.querySelector(".svc-combo-opt.on");
    if (on) on.scrollIntoView({ block: "nearest" });
  }
}

function svcComboInit() {
  const combo = qs("#svc-combo");
  const btn = qs("#svc-select-btn");
  const list = qs("#svc-combo-list");
  const select = qs("#svc-select");
  if (!combo || !btn || !list || !select || combo.dataset.bound) return;
  combo.dataset.bound = "1";
  btn.addEventListener("click", () => {
    const opening = list.hidden;
    if (opening) svcLoad(); /* refresh, like the old select focus did */
    svcComboSetOpen(opening);
  });
  list.addEventListener("click", (evt) => {
    const row = evt.target.closest(".svc-combo-opt");
    if (!row) return;
    svcComboSetOpen(false);
    if (!row.dataset.svcValue) {
      /* “— New service —” starts one (name prompt + dropdown entry);
         it used to snap back to the linked service and do nothing */
      svcNew().catch(fail);
      return;
    }
    select.value = row.dataset.svcValue;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  document.addEventListener("click", (evt) => {
    if (!list.hidden && !combo.contains(evt.target)) svcComboSetOpen(false);
  });
  document.addEventListener(
    "keydown",
    (evt) => {
      if (evt.key === "Escape" && !list.hidden) svcComboSetOpen(false);
    },
    true
  );
}

async function svcLoad() {
  const select = qs("#svc-select");
  if (!select) return;
  try {
    const data = await TPH.get("/api/setlists");
    svcList = (data && Array.isArray(data.setlists)) ? data.setlists : [];
  } catch (error) {
    svcList = [];
    select.title = error.message; /* the header still works, it just lists nothing */
  }
  svcRender();
}

async function svcOpen(id) {
  id = Number(id) || 0;
  if (!id) return;
  if (svcIsPresentPage()) {
    await slOpenSaved(id); /* swap it in as the working service */
    svcRender();
    return;
  }
  window.location.assign(`/present?setlist=${id}`);
}

async function svcNew() {
  /* naming the new service is the confirmation: OK starts it (the current
     setlist is cleared — songs and files stay in the library), Cancel
     leaves everything as it is */
  const answer = await promptBox("Presentation name", "", { okText: "OK", maxLength: 60 });
  if (answer === null) return;
  const name = String(answer).trim().slice(0, 60);
  svcClearWorking(name);
  if (name) {
    /* the named service joins the dropdown immediately, even while empty */
    if (svcIsPresentPage() && typeof slSaveToLibrary === "function") {
      slSaveToLibrary({ silent: true, allowEmpty: true });
    } else {
      try {
        const created = await TPH.post("/api/setlists", {
          name,
          date: new Date().toISOString().slice(0, 10),
          items: [],
        });
        svcMarkSaved(created.id);
      } catch (error) { /* the working copy still carries the name */ }
    }
  }
  if (svcIsPresentPage()) {
    if (typeof renderSetlist === "function") renderSetlist();
    if (typeof renderGroups === "function") renderGroups();
    svcRender();
    toast(name ? `New service “${name}” started.` : "New service started.", "ok");
    document.dispatchEvent(new CustomEvent("tph:service", { detail: { action: "new" } }));
    return;
  }
  window.location.assign("/present");
}

async function svcRename() {
  const id = svcSavedId();
  if (!id) return;
  const known = svcList.find((entry) => Number(entry.id) === id);
  const answer = await promptBox("Rename service", known ? known.name : "", { okText: "Rename" });
  if (answer === null) return;
  const name = String(answer).trim();
  if (!name) {
    toast("A service needs a name.", "error");
    return;
  }
  try {
    /* PATCH replaces the whole entry, so name, date and items all go back */
    const full = await TPH.get(`/api/setlists/${id}`);
    const saved = await TPH.patch(`/api/setlists/${id}`, {
      name,
      date: String(full.date || ""),
      items: Array.isArray(full.items) ? full.items : [],
    });
    toast(`Renamed to “${saved.name}”.`);
    /* keep the working copy's name in step, or the Present page's
       autosave would write the old name back over the rename */
    try {
      const working = JSON.parse(window.localStorage.getItem("tph-service") || "null");
      if (working && svcSavedId() === id) {
        working.name = saved.name;
        window.localStorage.setItem("tph-service", JSON.stringify(working));
      }
    } catch (error) { /* the working copy keeps its old name until reopened */ }
    await svcLoad();
    document.dispatchEvent(new CustomEvent("tph:service", { detail: { action: "rename", id } }));
  } catch (error) {
    fail(error);
  }
}

async function svcDuplicate() {
  const id = svcSavedId();
  if (!id) return;
  try {
    const full = await TPH.get(`/api/setlists/${id}`);
    const items = Array.isArray(full.items) ? full.items : [];
    if (!items.length) {
      toast("That service is empty — there is nothing to duplicate.", "error");
      return;
    }
    /* the server refuses a setlist with no items, hence the copy guard above */
    const created = await TPH.post("/api/setlists", {
      name: `${String(full.name || "Untitled service")} (copy)`,
      date: String(full.date || ""),
      items,
    });
    toast(`Duplicated as “${created.name}”.`);
    await svcLoad();
    document.dispatchEvent(new CustomEvent("tph:service", { detail: { action: "duplicate", id: created.id } }));
  } catch (error) {
    fail(error);
  }
}

async function svcDelete() {
  const id = svcSavedId();
  if (!id) return;
  const known = svcList.find((entry) => Number(entry.id) === id);
  const name = known ? known.name : "this service";
  if (
    !(await confirmBox(`Delete “${name}”?\nIt is removed from saved Presentations. The songs and files themselves stay.`, {
      title: "Delete service",
    }))
  ) {
    return;
  }
  try {
    await TPH.del(`/api/setlists/${id}`);
    svcMarkSaved(0); /* the working copy is now an unsaved service */
    toast(`Deleted “${name}”.`);
    await svcLoad();
    document.dispatchEvent(new CustomEvent("tph:service", { detail: { action: "delete", id } }));
  } catch (error) {
    fail(error);
  }
}

function initServiceSelector() {
  const select = qs("#svc-select");
  if (!select) return;
  if (document.body.classList.contains("output")) return; /* the projector hides the header */

  on("#svc-select", "change", (_evt, element) => {
    const id = Number(element.value) || 0;
    if (!id) {
      svcRender(); /* the placeholder — put the real link back */
      return;
    }
    svcOpen(id).catch(fail);
  });
  /* the list moves while this page sits still (autosave on Present,
     renames/deletes here), so re-read it the moment the dropdown opens */
  select.addEventListener("focus", () => { svcLoad(); });
  svcComboInit();
  on("#svc-new", "click", () => { svcNew().catch(fail); });
  on("#svc-rename", "click", () => { svcRename().catch(fail); });
  on("#svc-dup", "click", () => { svcDuplicate().catch(fail); });
  on("#svc-del", "click", () => { svcDelete().catch(fail); });

  /* any page announcing a change to the saved services re-lists them here */
  document.addEventListener("tph:service", () => { svcLoad(); });
  svcLoad();
}

/* ------------------------------------------------------- scripture text ---
   The letter case of Scripture on every screen (Settings ▸ Scripture
   Formatting). Stored verses are never touched: renderers pass their text
   through scriptureCaseText(), so changing the mode repaints the reader,
   the search results, recent passages and the projector alike. */
const SCRIPTURE_CASE_MODES = ["original", "upper", "lower", "sentence", "title"];
const SCRIPTURE_CASE_LABELS = {
  original: "Original text",
  upper: "UPPERCASE",
  lower: "lowercase",
  sentence: "Sentence case",
  title: "Title Case",
};
let scriptureCaseMode = "original";

function setScriptureCase(mode) {
  const next = SCRIPTURE_CASE_MODES.includes(mode) ? mode : "original";
  if (next !== scriptureCaseMode) {
    scriptureCaseMode = next;
    try {
      document.dispatchEvent(new CustomEvent("tph:scripture-case", { detail: next }));
    } catch (error) { /* older engines: listeners simply repaint later */ }
  }
  return scriptureCaseMode;
}

/* Small words stay lowercase inside a title ("The Lord of the Rings"). */
const TITLE_CASE_MINOR = new Set([
  "a", "an", "and", "as", "at", "but", "by", "for", "from", "in", "into",
  "nor", "of", "on", "or", "over", "per", "the", "to", "unto", "up", "via",
  "with", "within",
]);

function titleCaseText(value) {
  const words = String(value).toLowerCase().split(/(\s+)/);
  const count = words.filter((word) => word.trim()).length;
  let at = -1;
  return words
    .map((word) => {
      if (!word.trim()) return word;
      at += 1;
      const bare = word.replace(/[^a-z\u00e0-\u00ff']/g, "");
      if (at > 0 && at < count - 1 && TITLE_CASE_MINOR.has(bare)) return word;
      return word.replace(
        /(^|[\s\-/"“(\[])([a-z\u00e0-\u00ff])/g,
        (match, before, letter) => before + letter.toUpperCase()
      );
    })
    .join("");
}

/* The five display modes. "original" is the identity: a translation's own
   capitalisation (LORD, God, the) is kept exactly as imported. */
function caseText(value, mode) {
  const text = value === null || value === undefined ? "" : String(value);
  switch (mode) {
    case "upper":
      return text.toUpperCase();
    case "lower":
      return text.toLowerCase();
    case "sentence":
      return text
        .toLowerCase()
        .replace(
          /(^|[.!?]\s+|\n\s*)([a-z\u00e0-\u00ff])/g,
          (match, before, letter) => before + letter.toUpperCase()
        );
    case "title":
      return titleCaseText(text);
    default:
      return text;
  }
}

function scriptureCaseText(value) {
  return caseText(value, scriptureCaseMode);
}

/* ------------------------------------------------------ stage display ---
   A private view for the person leading worship — the words on screen now,
   what comes next and the clock, on a display the congregation never sees.
   The nav's Stage Display entry opens the intro dialog; its settings live
   in localStorage so every window (including the stage panel itself) reads
   the same values with no server round trip. */
const STAGE_SET_KEY = "tph-stage-settings";
/* The stage's layout presets. Each one only rearranges the stage's own
   panels (never the audience output): a preset writes the panel toggles it
   needs, and Custom leaves every toggle to the operator. */
const STAGE_LAYOUTS = [
  ["classic", "Classic"],
  ["current-next", "Current + Next"],
  ["lyrics", "Lyrics"],
  ["speaker", "Speaker"],
  ["worship", "Worship leader"],
  ["minimal", "Minimal"],
  ["custom", "Custom"],
];
const STAGE_LAYOUT_PRESETS = {
  classic: { showClock: true, showTimer: true, showCounter: true, showNext: true, showNotes: false, showLabels: true },
  "current-next": { showClock: true, showTimer: true, showCounter: true, showNext: true, showNotes: false, showLabels: true },
  lyrics: { showClock: false, showTimer: false, showCounter: true, showNext: true, showNotes: false, showLabels: true },
  speaker: { showClock: true, showTimer: true, showCounter: true, showNext: true, showNotes: true, showLabels: true },
  worship: { showClock: true, showTimer: true, showCounter: true, showNext: true, showNotes: false, showLabels: true },
  minimal: { showClock: false, showTimer: false, showCounter: false, showNext: false, showNotes: false, showLabels: false },
  custom: {},
};
const STAGE_DEFAULTS = {
  font: "normal",             /* small | normal | large | xlarge */
  lyricSize: 60,              /* px — the words of a song on the stage */
  lyricsCase: "sentence",     /* sentence | upper | lower */
  scriptureSize: 60,          /* px — a Bible passage on the stage */
  scriptureCase: "none",      /* none (as written) | sentence | title | upper | lower */
  stageDisplay: "",           /* monitor index picked for the stage */
  layout: "classic",          /* one of STAGE_LAYOUTS */
  showClock: true,            /* panel toggles (Custom edits them freely) */
  showTimer: true,
  showCounter: true,
  showNext: true,
  showNotes: false,
  showLabels: true,
  bgOpacity: 100,             /* % opacity of the stage panels' surfaces */
  textScale: 100,             /* % multiplier on every stage text size */
};

function stageSettings() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STAGE_SET_KEY) || "null");
    if (saved && typeof saved === "object") return { ...STAGE_DEFAULTS, ...saved };
  } catch (error) { /* unreadable storage — the defaults stand */ }
  return { ...STAGE_DEFAULTS };
}

function saveStageSettings(patch) {
  const next = { ...stageSettings(), ...patch };
  try {
    window.localStorage.setItem(STAGE_SET_KEY, JSON.stringify(next));
  } catch (error) { /* private mode — the choice still applies for now */ }
  return next;
}

/* Which monitor the audience output opens on (Display settings). */
async function mainOutputDisplay() {
  try {
    const data = await TPH.get("/api/settings");
    const value = Number(data && data.settings && data.settings.output_display);
    return Number.isFinite(value) ? value : 0;
  } catch (error) {
    return 0;
  }
}

/* Screens the stage may use: never the primary (operator) screen and never
   the one the audience output is on. `used` drops screens an extra stage
   window already owns, so two stage windows never land on one monitor. */
function stageEligibleDisplays(displays, outputDisplay, used) {
  const taken = new Set((used || []).map(Number));
  return (Array.isArray(displays) ? displays : []).filter(
    (item) =>
      !item.primary &&
      Number(item.index) !== Number(outputDisplay) &&
      !taken.has(Number(item.index))
  );
}

/* Pick the stage's monitor: the first eligible screen (see above). Null when
   the machine has no screen to spare. */
function stageDisplayChoice(displays, outputDisplay, used) {
  const list = stageEligibleDisplays(displays, outputDisplay, used);
  return list[0] || null;
}

/* Open (or re-raise) a stage window. In the desktop app it is a native
   window of its own — marked "stage" (or "stage-2", "stage-3" … for extra
   screens) so it can never be mistaken for (or destroyed by) the Present
   Screen. It detects the monitors and avoids the primary screen and the one
   the audience output is on: fullscreen on another screen, or a normal
   window when there is only one screen (so it never replaces the output).
   In a browser, one named window. `display` (a monitor index) puts it on the
   chosen screen; `mark` gives an extra stage window its own identity. */
async function openStageWindow(display, mark) {
  const api = window.pywebview && window.pywebview.api;
  const stageMark = mark || "stage";
  if (api && api.open_window) {
    try {
      const outputDisplay = await mainOutputDisplay();
      let screens = [];
      if (api.list_displays) {
        try {
          const data = await api.list_displays();
          screens = (data && data.displays) || [];
        } catch (error) { /* keep the fallback */ }
      }
      let chosen = display === undefined || display === null || display === ""
        ? null
        : Number(display);
      if (chosen === null) {
        /* Auto: a spare monitor fullscreen — and when the machine has none
           (one display, or both already spoken for) the operator's own
           screen as a window, so Open always opens something. */
        const other = stageDisplayChoice(screens, outputDisplay);
        const home = screens.find((item) => item.primary) || screens[0];
        chosen = other
          ? Number(other.index)
          : home
            ? Number(home.index)
            : Number(outputDisplay) || 0;
      }
      const info = screens.find((item) => Number(item.index) === chosen);
      /* Fullscreen only over a monitor nobody else owns: never the primary
         (operator) screen and never the audience output's screen — those
         open as a movable desk window instead. */
      const fullscreen = info
        ? !info.primary && Number(chosen) !== Number(outputDisplay)
        : Number(chosen) !== Number(outputDisplay);
      const opts = { mark: stageMark, display: chosen, fullscreen, reposition: true };
      if (!fullscreen) {
        /* a window the operator can drag, not a frameless slab the size of
           the screen sitting over the control app */
        opts.width = 1120;
        opts.height = 740;
      }
      const suffix = stageMark === "stage" ? "" : `&mark=${encodeURIComponent(stageMark)}`;
      await api.open_window(
        opts.fullscreen ? `/present?stage=1&fs=1${suffix}` : `/present?stage=1${suffix}`,
        stageMark === "stage" ? "Stage Display" : `Stage Display ${stageMark.split("-")[1] || ""}`.trim(),
        opts
      );
      return chosen;
    } catch (error) { /* fall through to the browser */ }
  }
  const win = window.open(`/present?stage=1&mark=${encodeURIComponent(stageMark)}`, `tph-${stageMark}`, "width=1120,height=740");
  if (win) win.focus();
  return null;
}

/* The intro dialog: what the stage display is, and the three ways out. */
function stageDisplayDialog() {
  const body = openModal(
    "Stage Display",
    `<p class="stage-intro">Stage display is a private view for the person leading worship — the words on screen now, what comes next and the clock, on a display the congregation never sees.</p>
     <div class="row stage-intro-actions">
       <button type="button" class="btn primary" id="stage-dlg-open">Open</button>
       <button type="button" class="btn" id="stage-dlg-settings">Settings</button>
       <button type="button" class="btn ghost" id="stage-dlg-close">Close</button>
     </div>`
  );
  qs("#stage-dlg-open", body).addEventListener("click", () => {
    closeModal();
    openStageWindow();
  });
  qs("#stage-dlg-settings", body).addEventListener("click", () => {
    closeModal();
    stageDisplaySettingsDialog();
  });
  qs("#stage-dlg-close", body).addEventListener("click", () => closeModal());
}

/* Stage Display Settings: every change saves at once (autosave), so an open
   stage window repaints on the spot through the storage event. */
function stageDisplaySettingsDialog() {
  const set = stageSettings();
  const CHOICES = {
    lyricsCase: [["sentence", "Sentence"], ["upper", "UPPER CASE"], ["lower", "lower case"]],
    scriptureCase: [["none", "As written"], ["sentence", "Sentence"], ["title", "Title Case"], ["upper", "UPPER CASE"], ["lower", "lower case"]],
  };
  const segBtn = (value, label) =>
    `<button type="button" class="stage-seg-btn${set.font === value ? " on" : ""}" data-stage-font="${value}">${label}</button>`;
  const options = (list, current) =>
    list.map(([value, label]) => `<option value="${value}"${current === value ? " selected" : ""}>${label}</option>`).join("");
  const body = openModal(
    "Stage Display Settings",
    `<div class="stage-set">
       <div class="stage-set-group-title">Stage Display Output</div>
       <div class="stage-set-row">
         <span class="stage-set-label">Send the stage view to</span>
         <span class="stage-set-out">
           <select id="stage-output-screen" aria-label="Screen for the stage display">
             <option value="">Auto (detect display)</option>
           </select>
           <button type="button" class="btn primary small" id="stage-output-open">Open</button>
         </span>
       </div>
       <div class="stage-set-group-title">Appearance</div>
       <div class="stage-set-row">
         <span class="stage-set-label">Font Size</span>
         <div class="stage-seg" role="group" aria-label="Font Size">
           ${segBtn("small", "Small")}${segBtn("normal", "Normal")}${segBtn("large", "Large")}${segBtn("xlarge", "X-Large")}
         </div>
       </div>
       <div class="stage-set-row">
         <span class="stage-set-label">Font Size for Lyrics <b id="stage-lyric-val">${Number(set.lyricSize) || 60}</b></span>
         <input type="range" id="stage-lyric-size" min="24" max="140" step="2" value="${Number(set.lyricSize) || 60}">
       </div>
       <div class="stage-set-row">
         <span class="stage-set-label">Lyrics Case</span>
         <select id="stage-lyrics-case">${options(CHOICES.lyricsCase, set.lyricsCase)}</select>
       </div>
       <div class="stage-set-row">
         <span class="stage-set-label">Font Size for Scripture <b id="stage-scripture-val">${Number(set.scriptureSize) || 60}</b></span>
         <input type="range" id="stage-scripture-size" min="24" max="140" step="2" value="${Number(set.scriptureSize) || 60}">
       </div>
       <div class="stage-set-row">
         <span class="stage-set-label">Scripture Case</span>
         <select id="stage-scripture-case">${options(CHOICES.scriptureCase, set.scriptureCase)}</select>
       </div>
     </div>`,
    { autosave: true }
  );
  qsa("[data-stage-font]", body).forEach((btn) => {
    btn.addEventListener("click", () => {
      saveStageSettings({ font: btn.dataset.stageFont });
      qsa("[data-stage-font]", body).forEach((other) => other.classList.toggle("on", other === btn));
    });
  });
  const lyricSize = qs("#stage-lyric-size", body);
  lyricSize.addEventListener("input", () => {
    const value = Math.max(24, Math.min(140, Number(lyricSize.value) || 60));
    qs("#stage-lyric-val", body).textContent = String(value);
    saveStageSettings({ lyricSize: value });
  });
  qs("#stage-lyrics-case", body).addEventListener("change", (evt) => saveStageSettings({ lyricsCase: evt.target.value }));
  const scriptureSize = qs("#stage-scripture-size", body);
  scriptureSize.addEventListener("input", () => {
    const value = Math.max(24, Math.min(140, Number(scriptureSize.value) || 60));
    qs("#stage-scripture-val", body).textContent = String(value);
    saveStageSettings({ scriptureSize: value });
  });
  qs("#stage-scripture-case", body).addEventListener("change", (evt) => saveStageSettings({ scriptureCase: evt.target.value }));

  /* STAGE DISPLAY OUTPUT: list the monitors and open the stage on the one
     picked (the desktop bridge places the window; a browser just opens it).
     Every screen is offered — a spare one fullscreen, the primary or the
     audience output's screen as a window — and Auto always opens. */
  const screenSelect = qs("#stage-output-screen", body);
  const fillScreens = () => {
    const bridge = window.pywebview && window.pywebview.api;
    if (!bridge || !bridge.list_displays || !screenSelect) return;
    Promise.all([bridge.list_displays(), mainOutputDisplay()])
      .then(([data, outputDisplay]) => {
        const displays = (data && data.displays) || [];
        const option = (display) => {
          const size = display.width && display.height ? ` — ${display.width}×${display.height}` : "";
          const tags = [];
          if (display.primary) tags.push("primary");
          if (Number(display.index) === Number(outputDisplay)) tags.push("main output");
          const label = tags.length ? ` (${tags.join(", ")})` : "";
          return `<option value="${display.index}">Screen ${Number(display.index) + 1}${size}${label}</option>`;
        };
        screenSelect.innerHTML = `<option value="">Auto (detect display)</option>${displays.map(option).join("")}`;
        const saved = stageSettings().stageDisplay;
        const wanted = displays.find((display) => String(display.index) === String(saved));
        screenSelect.value = wanted ? String(wanted.index) : "";
      })
      .catch(() => { /* keep the single default option */ });
  };
  fillScreens();
  /* the bridge is injected after the page settles — re-pick once it lands */
  window.addEventListener("pywebviewready", fillScreens, { once: true });
  qs("#stage-output-open", body).addEventListener("click", () => {
    const value = screenSelect ? screenSelect.value : "";
    closeModal();
    openStageWindow(value === "" ? undefined : value);
  });
}

/* Filled part of a .slider track (the CSS reads --fill). Shared by every
   page: the gradient behind the thumb only follows the value when this is
   painted, and Settings has sliders of its own (transition, margins) that
   would otherwise sit frozen at the 50% default. */
function paintSlider(input) {
  if (!input) return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const pct = max > min ? ((Number(input.value) - min) / (max - min)) * 100 : 0;
  const fill = `${Math.max(0, Math.min(100, pct))}%`;
  /* guard the custom-property write: it invalidates styles on every event */
  if (input.style.getPropertyValue("--fill") === fill) return;
  input.style.setProperty("--fill", fill);
}
function refreshSliders() {
  qsa("input.slider").forEach(paintSlider);
}
document.addEventListener("input", (evt) => {
  if (evt.target && evt.target.matches && evt.target.matches("input.slider")) {
    paintSlider(evt.target);
  }
});

/* The nav's Stage Display entry now goes to its settings panel
   (/present?stage-settings=1); the stage output itself is opened from there. */

/* Deep links: /#backgrounds, /#bible, … open the requested tab. Runs on
   load AND on hashchange, because a nav link like /#slides clicked from the
   same page only changes the hash (the document never reloads). The Library
   stacks every section on one page now, so without a tab strip the link
   just scrolls to the matching section. */
function openHashTab() {
  const wanted = (window.location.hash || "").replace(/^#/, "");
  if (!wanted) return;
  const name = wanted.replace(/[^a-z0-9_-]/gi, "");
  const tab = qs(`.tabs .tab[data-tab="${name}"]`);
  if (tab) {
    tab.click();
    return;
  }
  const section = qs(`#tab-${name}`);
  if (section) section.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* Icon-only buttons get their accessible name from the tooltip they already
   show on hover, so a screen reader never announces a bare "button". A
   MutationObserver covers the ones panels render later (background tiles,
   slide menus …) without re-scanning the page on every poll. */
function labelIconButton(button) {
  if (!button || button.getAttribute("aria-label")) return;
  if (button.textContent.trim()) return; /* it has a visible label */
  const title = button.getAttribute("title");
  if (title) button.setAttribute("aria-label", title);
}

function labelIconButtons(root = document) {
  root.querySelectorAll("button:not([aria-label])").forEach(labelIconButton);
}

function watchIconButtons() {
  if (!window.MutationObserver) return;
  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches && node.matches("button")) labelIconButton(node);
        if (node.querySelectorAll) node.querySelectorAll("button").forEach(labelIconButton);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}

document.addEventListener("DOMContentLoaded", () => {
  wireTabs();
  initServiceSelector();
  refreshSliders(); /* paint every slider's gold fill before first paint */
  openHashTab();
  window.addEventListener("hashchange", openHashTab);
  loadMeta();
  loadAppearance();
  labelIconButtons();
  watchIconButtons();
  document.getElementById("splash-retry")?.addEventListener("click", retryStartup);
  /* A boot script that never reports back must not leave the operator
     staring at a spinner forever: after a while offer Retry (the main
     interface is still never opened half-ready). */
  window.setTimeout(() => {
    if (Startup.finished) return;
    Startup.status("Still starting…");
    const box = document.getElementById("splash-error");
    const text = document.getElementById("splash-error-text");
    if (box && box.hidden) {
      if (text) text.textContent = "Startup is taking longer than expected. You can retry, or wait a little longer.";
      box.hidden = false;
    }
  }, 15000);
});
