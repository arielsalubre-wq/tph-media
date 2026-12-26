/* Settings tab: Display, Bible and Presentation preferences.

   Every card is a small form that PATCHes /api/settings; the output screen
   polls the same endpoint, so size edits appear live on the projector
   without a reload. (There is no Fonts card any more: the editors offer
   the fonts installed on this computer directly.)
*/

let settingsCache = null;
let bibleVersionsCache = [];

/* Appearance is stored with the rest of the settings but applied directly to
   the document: icon accent theme + operator interface zoom. The zoom
   helpers (applyInterfaceScale) live in app.js. */
function applyAppearance(prefs) {
  const theme = prefs.icon_theme || document.documentElement.dataset.iconTheme || "amber";
  applyIconTheme(theme);
  applyInterfaceScale(prefs.interface_scale);
}

/* ------------------------------------------------- Scripture text case ---
   The five display modes shared with the Scripture tab (caseText and
   setScriptureCase live in app.js). Picking one applies it instantly and
   saves it with the rest of the preferences. */
const SCRIPTURE_CASE_SAMPLE =
  "For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.";

function paintScriptureCase(mode) {
  const value = SCRIPTURE_CASE_MODES.includes(mode) ? mode : "original";
  qsa("#scripture-case [data-case]").forEach((button) => {
    const on = button.dataset.case === value;
    button.classList.toggle("on", on);
    button.setAttribute("aria-checked", on ? "true" : "false");
    button.tabIndex = on ? 0 : -1;
  });
  const preview = qs("#scripture-case-preview-text");
  if (preview) preview.textContent = caseText(SCRIPTURE_CASE_SAMPLE, value);
  const label = qs("#scripture-case-preview-mode");
  if (label) label.textContent = SCRIPTURE_CASE_LABELS[value] || value;
  setScriptureCase(value);
}

/* The Interface Scale select shows the saved percentage (90/100/110/130). */
function fillScaleControls(prefs) {
  const select = qs("#interface-scale");
  if (!select) return;
  select.value = String(interfaceScaleOf(prefs.interface_scale));
}

/* --------------------------------------------------------------- loading */

async function loadDisplays() {
  const select = qs("#display-select");
  if (!select) return;
  const bridge = window.pywebview && window.pywebview.api;
  let displays = null;
  if (bridge && bridge.list_displays) {
    try {
      const data = await bridge.list_displays();
      displays = data.displays;
    } catch (error) {
      displays = null;
    }
  }
  /* the panel may have been closed while the bridge answered */
  if (!select.isConnected) return;
  if (displays && displays.length) {
    select.innerHTML = displays
      .map((display) => {
        const size =
          display.width && display.height
            ? ` — ${display.width}×${display.height}`
            : "";
        return `<option value="${display.index}">Screen ${
          Number(display.index) + 1
        }${size}${display.primary ? " (primary)" : ""}</option>`;
      })
      .join("");
    qs("#display-hint").textContent = "";
  } else {
    select.innerHTML = '<option value="0">Default screen</option>';
    qs("#display-hint").textContent = "";
  }
  if (settingsCache) select.value = String(settingsCache.output_display || 0);
}

/* Graphics adapters the desktop shell can see, shown under the Graphics
   Processor row ("Found: … (in use), … High performance recommended.").
   A plain browser has no bridge, so the line simply stays hidden. */
async function loadGpuInfo() {
  const hint = qs("#gpu-found");
  if (!hint) return;
  const bridge = window.pywebview && window.pywebview.api;
  if (!bridge || !bridge.gpu_info) {
    hint.hidden = true;
    return;
  }
  try {
    const data = await bridge.gpu_info();
    const gpus = (data && data.gpus) || [];
    if (!hint.isConnected || !gpus.length) {
      hint.hidden = true;
      return;
    }
    const names = gpus
      .map((gpu) => `${gpu.name}${gpu.in_use ? " (in use)" : ""}`)
      .join(", ");
    hint.textContent = `Found: ${names}.${gpus.length > 1 ? " High performance recommended." : ""}`;
    hint.hidden = false;
  } catch (error) {
    hint.hidden = true;
  }
}

/* Audio output devices (Settings ▸ Audio): both selects list the same
   speakers/interfaces the browser can see; each keeps its saved choice —
   including one that is unplugged right now, shown as unavailable so the
   setting is not silently lost. */
async function loadAudioOutputs() {
  const audience = qs("#audio-output-audience");
  const mp3 = qs("#audio-output-mp3");
  if (!audience || !mp3) return;
  const devices = typeof tphAudioOutputDevices === "function"
    ? await tphAudioOutputDevices()
    : [];
  if (!audience.isConnected || !mp3.isConnected) return; /* panel closed */
  [[audience, "audio_output_audience"], [mp3, "audio_output_mp3"]].forEach(([select, key]) => {
    const saved = settingsCache ? String(settingsCache[key] || "") : select.value || "";
    const known = devices.some((device) => device.deviceId === saved);
    select.innerHTML = '<option value="">System default</option>' +
      devices
        .map((device) => `<option value="${esc(device.deviceId)}">${esc(device.label)}</option>`)
        .join("") +
      (saved && !known
        ? `<option value="${esc(saved)}">Previously selected device (unavailable)</option>`
        : "");
    select.value = saved;
  });
}

async function loadSettings() {
  try {
    const [prefs, versions] = await Promise.all([
      TPH.get("/api/settings"),
      TPH.get("/api/bible/versions"),
    ]);
    if (!qs("#bible-default")) return; /* panel closed while loading */
    settingsCache = prefs.settings;
    bibleVersionsCache = versions.versions || [];
    qs("#bible-default").innerHTML = bibleVersionsCache.length
      ? bibleVersionsCache
          .map(
            (v) =>
              `<option value="${esc(v.code)}">${esc(v.code)} — ${esc(v.name)}</option>`
          )
          .join("")
      : '<option value="">(import a Scripture first)</option>';
    renderBibleVersions();
    fillSettings();
    loadAudioOutputs();
  } catch (error) {
    fail(error);
  }
}

/* Transition speed: seconds for a whole slide change (0 = instant). A saved
   value that is not in the list is added so the select never goes blank. */
const DEFAULT_TRANSITION = 0.6;
function setSpeed(selector, value) {
  const element = qs(selector);
  if (!element) return;
  const v = String(value === null || value === undefined ? DEFAULT_TRANSITION : value);
  if (![...element.options].some((option) => option.value === v)) {
    element.add(new Option(`${v} s`, v));
  }
  element.value = v;
}

function fillSettings() {
  if (!settingsCache) return;
  /* nothing to fill when the panel (or page) was closed mid-request */
  if (!qs("#display-fullscreen")) return;
  const prefs = settingsCache;
  const set = (selector, value) => {
    const element = qs(selector);
    if (element) element.value = value;
  };
  qs("#display-fullscreen").checked = !!prefs.output_fullscreen;
  qs("#display-performance").checked = !!prefs.performance_mode;
  set("#video-decoding", prefs.video_decoding || "cpu");
  set("#graphics-processor", prefs.graphics_processor || "automatic");
  set("#display-select", String(prefs.output_display || 0));
  /* improved display settings */
  set("#screen-aspect", ["16:9", "16:10", "4:3", "custom"].includes(prefs.screen_aspect)
    ? prefs.screen_aspect : "16:9");
  set("#screen-width", Number(prefs.screen_width) || 16);
  set("#screen-height", Number(prefs.screen_height) || 9);
  set("#background-transition", prefs.background_transition || "dissolve");
  set("#background-fit", prefs.background_fit || "auto");
  set("#transition-ms", Number(prefs.background_transition_ms) || 180);
  const ms = qs("#transition-ms-v");
  if (ms) ms.textContent = `${qs("#transition-ms").value}ms`;
  /* projector screen margins (merged from the old Present card) */
  [["margin-top", "margin-top-v", prefs.margin_top, 6],
   ["margin-bottom", "margin-bottom-v", prefs.margin_bottom, 6],
   ["margin-left", "margin-left-v", prefs.margin_left, 8],
   ["margin-right", "margin-right-v", prefs.margin_right, 8]].forEach(([i, o, v, d]) => {
    set(`#${i}`, v === null || v === undefined ? d : Number(v));
    const label = qs(`#${o}`);
    if (label) label.textContent = qs(`#${i}`).value;
  });
  /* appearance */
  fillScaleControls(prefs);
  applyAppearance(prefs);
  const themeCards = qsa(".theme-card");
  const activeTheme = prefs.icon_theme || "amber";
  themeCards.forEach((card) => {
    const on = card.dataset.theme === activeTheme;
    card.classList.toggle("active", on);
    card.setAttribute("aria-pressed", on ? "true" : "false");
  });
  set("#bible-default", prefs.default_bible_version || "");
  set("#bible-per", String(prefs.verses_per_slide));
  paintScriptureCase(prefs.scripture_case);
  /* lyrics only, capped at 5 lines a slide — an old stored 6+ shows as 5 */
  set("#present-lines", String(Math.min(3, Number(prefs.lines_per_slide) || 3)));
  set("#lyric-size", String(prefs.font_size_lyric || 48));
  set("#lyric-position", prefs.text_position_lyric || "center");
  set("#lyric-align", prefs.text_align_lyric || "center");
  set("#lyric-line-spacing", String(prefs.line_spacing || ""));
  set("#theme-mode", prefs.theme_mode || "system");
  setSpeed("#lyric-transition", prefs.transition_speed_lyric);
  qs("#logo-name").textContent = prefs.logo ? prefs.logo.filename : "No logo set";
  qs("#logo-remove").disabled = !prefs.logo;
  set("#drive-folder-id", prefs.drive_folder_id || "");
  set("#drive-credentials", prefs.drive_credentials || "");
  /* audio: widget on/off + the two output choices (the device lists
     themselves are (re)built by loadAudioOutputs) */
  const mp3Toggle = qs("#mp3-widget-enabled");
  if (mp3Toggle) mp3Toggle.checked = prefs.mp3_widget_enabled !== false;
  set("#audio-output-audience", prefs.audio_output_audience || "");
  set("#audio-output-mp3", prefs.audio_output_mp3 || "");
  /* values were written straight to .value (no input events fired) — repaint
     every slider's gold fill so it matches the number now shown */
  if (typeof refreshSliders === "function") refreshSliders();
}

function renderBibleVersions() {
  const host = qs("#bible-version-list");
  const hint = qs("#bible-import-hint");
  if (!host) return;
  if (!bibleVersionsCache.length) {
    host.innerHTML = "";
    if (hint) hint.textContent = "No imported Bibles yet.";
    return;
  }
  if (hint) hint.textContent = `${bibleVersionsCache.length} imported translation${bibleVersionsCache.length === 1 ? "" : "s"}.`;
  host.innerHTML = bibleVersionsCache
    .map((v) => `<div class="list-card"><div class="grow"><h3>${esc(v.code)} — ${esc(v.name)}</h3><div class="sub">${v.verse_count || 0} verses${v.is_default ? " · default" : ""}</div></div></div>`)
    .join("");
}

/* ---------------------------------------------------------------- saving */

async function saveSettings(payload) {
  try {
    const data = await TPH.patch("/api/settings", payload);
    settingsCache = data.settings;
    fillSettings();
    toast("Settings saved.");
  } catch (error) {
    fail(error);
  }
}

/* ---------------------------------------------------------- Application */

/* 3390000 → "3.23 MB" (the Application card's Storage Used row). */
function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(2)} ${units[unit]}`;
}

async function loadAppInfo() {
  if (!qs("#app-info-version")) return; /* card not on this page */
  try {
    const info = await TPH.get("/api/about");
    qs("#app-info-version").textContent = `v${info.version}`;
    qs("#app-info-build").textContent = info.build || "Development";
    qs("#app-info-storage").textContent = formatBytes(info.storage_used);
  } catch (error) {
    fail(error);
  }
}

/* ---------------------------------------------------------- Google Drive */

async function loadDriveStatus() {
  try {
    const data = await TPH.get("/api/drive/status");
    const status = qs("#drive-status");
    if (!status) return; /* panel closed while loading */
    const last = data.last_sync;
    status.textContent = !data.configured
      ? "Not configured — set a folder and credentials, then Save"
      : last
        ? `Last sync: ${String(last.at).slice(0, 16).replace("T", " ")} · ${last.imported} new · ${last.updated} updated · ${last.failed} failed`
        : "Ready to sync";
  } catch (error) {
    fail(error);
  }
}

function renderDriveResults(summary) {
  const marks = { imported: "+", created: "↑", updated: "~", unchanged: "=", skipped: "-", failed: "!" };
  const host = qs("#drive-results");
  if (!summary.results.length) {
    host.innerHTML = '<div class="empty">The folder is empty.</div>';
    return;
  }
  host.innerHTML = summary.results
    .map((item) => {
      const note = item.detail ? `<div class="sub">${esc(item.detail)}</div>` : "";
      return `<div class="list-card"><span class="badge">${marks[item.status] || "?"}</span><div class="grow"><h3>${esc(item.name)}</h3>${note}</div><div class="sub">${esc(item.status)}</div></div>`;
    })
    .join("");
}

/* ------------------------------------------------------------------ boot */

/* Settings page: the sidebar index lights the section in view and jumps to
   it (the anchors also work without JS). The floating Settings panel builds
   its own tabbed nav, so this quietly does nothing there. */
function initSettingsNav() {
  const nav = qs(".settings-page-nav");
  if (!nav) return;
  const links = qsa("a[href^='#']", nav);
  const targets = links
    .map((link) => ({ link, target: qs(link.getAttribute("href")) }))
    .filter((entry) => entry.target);
  const activate = (link) => {
    links.forEach((other) => {
      const on = other === link;
      other.classList.toggle("on", on);
      if (on) other.setAttribute("aria-current", "true");
      else other.removeAttribute("aria-current");
    });
  };
  links.forEach((link) => link.addEventListener("click", () => activate(link)));
  if (!window.IntersectionObserver || !targets.length) return;
  const visible = new Map();
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => visible.set(entry.target.id, entry));
      const shown = [...visible.values()]
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (!shown.length) return;
      const hit = targets.find((entry) => entry.target === shown[0].target);
      if (hit) activate(hit.link);
    },
    { rootMargin: "-25% 0px -65% 0px" }
  );
  targets.forEach((entry) => observer.observe(entry.target));
}

/* Bind the Settings controls. Runs once on the Settings page and again each
   time the floating panel is opened with a fresh copy of the same markup. */
function initSettingsView() {
  loadDisplays();
  loadGpuInfo();
  loadSettings();
  loadDriveStatus();
  loadAppInfo();
  initSettingsNav();
  if (typeof initShortcutsCard === "function") initShortcutsCard();

  /* The pywebview bridge may arrive after the page — re-pick real screens. */
  window.addEventListener("pywebviewready", () => {
    loadDisplays();
    loadGpuInfo();
    loadAudioOutputs();
  });

  /* ---- improved display settings ---- */
  const transition = qs("#transition-ms");
  if (transition) transition.addEventListener("input", () => {
    const v = qs("#transition-ms-v");
    if (v) v.textContent = `${transition.value}ms`;
  });
  /* The width/height row stays typeable in every mode: it shows the chosen
     preset's numbers (16 × 9 …) and, under Custom, the pixel size you enter.
     Picking a preset saves at once so the monitors and the projector move
     straight away; Custom waits for Apply. */
  const aspect = qs("#screen-aspect");
  const PRESET_SIZE = { "16:9": [16, 9], "16:10": [16, 10], "4:3": [4, 3] };
  if (aspect) aspect.addEventListener("change", async () => {
    const size = PRESET_SIZE[aspect.value];
    if (!size) return; /* Custom: type the size below, then press Apply */
    const width = qs("#screen-width");
    const height = qs("#screen-height");
    const curW = Number(width.value);
    const curH = Number(height.value);
    /* keep a size already in the right shape (1920 × 1080 IS 16:9) */
    const sameRatio = curW > 0 && curH > 0 && Math.abs(curW / curH - size[0] / size[1]) < 0.005;
    if (!sameRatio) {
      width.value = size[0];
      height.value = size[1];
    }
    await saveSettings({
      screen_aspect: aspect.value,
      screen_width: Number(width.value) || size[0],
      screen_height: Number(height.value) || size[1],
    });
  });
  on("#detect-displays", "click", async () => {
    await loadDisplays();
    toast("Displays refreshed.");
  });
  on("#screen-size-apply", "click", async () => {
    const w = Number(qs("#screen-width").value) || 16;
    const h = Number(qs("#screen-height").value) || 9;
    if (w <= 0 || h <= 0) return toast("Width and height must be positive.", "error");
    await saveSettings({
      screen_aspect: "custom",
      screen_width: w,
      screen_height: h,
    });
    if (aspect) aspect.value = "custom";
    toast(`Output ratio set to ${w}:${h}.`);
  });
  on("#save-screen", "click", () => saveSettings({
    margin_top: Number(qs("#margin-top").value),
    margin_bottom: Number(qs("#margin-bottom").value),
    margin_left: Number(qs("#margin-left").value),
    margin_right: Number(qs("#margin-right").value),
  }));
  [["margin-top", "margin-top-v"], ["margin-bottom", "margin-bottom-v"],
   ["margin-left", "margin-left-v"], ["margin-right", "margin-right-v"]].forEach(([i, o]) => {
    const el = qs(`#${i}`);
    if (el) el.addEventListener("input", () => { qs(`#${o}`).textContent = el.value; });
  });
  on("#save-display", "click", async () => {
    await saveSettings({
      output_display: Number(qs("#display-select").value || 0),
      output_fullscreen: qs("#display-fullscreen").checked,
      performance_mode: qs("#display-performance").checked,
      screen_aspect: qs("#screen-aspect").value,
      screen_width: Number(qs("#screen-width").value) || 16,
      screen_height: Number(qs("#screen-height").value) || 9,
      background_transition: qs("#background-transition").value,
      background_transition_ms: Number(qs("#transition-ms").value),
      background_fit: qs("#background-fit").value,
    });
    applyAppearance(settingsCache || {});
  });

  /* ---- performance ---- */
  /* Two launch-time choices: save as soon as they change (like the theme
     cards) and let the next start apply them. */
  on("#video-decoding", "change", () =>
    saveSettings({ video_decoding: qs("#video-decoding").value })
  );
  on("#graphics-processor", "change", () =>
    saveSettings({ graphics_processor: qs("#graphics-processor").value })
  );

  /* ---- audio ---- */
  /* The widget toggle and both output picks save the moment they change
     (like the theme cards): the Presentation page polls the same settings,
     so the widget appears/disappears and the players re-route live. */
  on("#mp3-widget-enabled", "change", (evt, toggle) =>
    saveSettings({ mp3_widget_enabled: toggle.checked })
  );
  on("#audio-output-audience", "change", (evt, select) =>
    saveSettings({ audio_output_audience: select.value })
  );
  on("#audio-output-mp3", "change", (evt, select) =>
    saveSettings({ audio_output_mp3: select.value })
  );
  const testTone = (selectId, label) => async () => {
    const select = qs(selectId);
    try {
      await tphPlayTestTone(select ? select.value : "");
      toast(`Test sound played on the ${label}.`);
    } catch (error) {
      fail(error);
    }
  };
  on("#audio-test-audience", "click", testTone("#audio-output-audience", "audience output"));
  on("#audio-test-mp3", "click", testTone("#audio-output-mp3", "MP3 player"));
  loadAudioOutputs();
  /* speakers plugged/unplugged while Settings is open: refresh the lists
     (bound once — the floating panel re-runs init on every open) */
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener && !window.__tphAudioDevicesBound) {
    window.__tphAudioDevicesBound = true;
    navigator.mediaDevices.addEventListener("devicechange", () => loadAudioOutputs());
  }

  /* ---- appearance ---- */
  qsa(".theme-card").forEach((card) =>
    card.addEventListener("click", async () => {
      qsa(".theme-card").forEach((c) => {
        const on = c === card;
        c.classList.toggle("active", on);
        c.setAttribute("aria-pressed", on ? "true" : "false");
      });
      const prefs = {
        icon_theme: card.dataset.theme,
        interface_scale: Number(qs("#interface-scale").value) || 100,
      };
      applyAppearance(prefs);
      await saveSettings({ icon_theme: prefs.icon_theme });
    })
  );
  /* Interface Scale: the select applies the zoom the moment it is picked and
     persists with Save below. */
  const scaleSelect = qs("#interface-scale");
  scaleSelect?.addEventListener("change", () => {
    applyInterfaceScale(Number(scaleSelect.value) || 100);
  });
  on("#save-appearance", "click", () => saveSettings({
    interface_scale: Number(qs("#interface-scale").value) || 100,
    theme_mode: qs("#theme-mode").value,
  }));

  /* ---- Bible translations ---- */
  const bibleInput = qs("#bible-import-files");
  on("#bible-import", "click", () => bibleInput?.click());
  if (bibleInput) bibleInput.addEventListener("change", async (evt) => {
    const files = [...evt.target.files];
    evt.target.value = "";
    if (!files.length) return;
    const hint = qs("#bible-import-hint");
    if (hint) hint.textContent = `Importing ${files.length} file(s)…`;
    let imported = 0;
    for (const file of files) {
      try {
        await TPH.postFile("/api/bible/import", file);
        imported += 1;
      } catch (error) {
        fail(error);
      }
    }
    await loadSettings();
    toast(`Imported ${imported} Bible translation${imported === 1 ? "" : "s"}.`);
  });

  /* logo screen — raw upload, same pattern as fonts and backgrounds */
  qs("#logo-choose").addEventListener("click", () => qs("#logo-file").click());
  qs("#logo-file").addEventListener("change", async (evt) => {
    const file = evt.target.files[0];
    evt.target.value = "";
    if (!file) return;
    try {
      const data = await TPH.postFile("/api/settings/logo", file);
      if (settingsCache) settingsCache.logo = data.logo;
      fillSettings();
      toast("Logo screen updated.");
    } catch (error) {
      fail(error);
    }
  });
  qs("#logo-remove").addEventListener("click", async () => {
    try {
      const data = await TPH.del("/api/settings/logo");
      if (settingsCache) settingsCache.logo = data.logo;
      fillSettings();
      toast("Logo removed — the black screen is back.");
    } catch (error) {
      fail(error);
    }
  });

  /* Appearance: dark / light / default. It applies the moment it is picked
     and is stored with the rest, so every window opens in it next time. */
  qs("#theme-mode").addEventListener("change", (evt) => {
    applyTheme(evt.target.value);
    saveSettings({ theme_mode: evt.target.value });
  });

  on("#save-bible", "click", () => {
    const payload = {
      verses_per_slide: Number(qs("#bible-per").value),
    };
    const code = qs("#bible-default").value;
    if (code) payload.default_bible_version = code;
    return saveSettings(payload);
  });

  /* ---- Scripture text case ---- */
  on("#scripture-case", "click", async (evt) => {
    const button = evt.target.closest("[data-case]");
    if (!button) return;
    paintScriptureCase(button.dataset.case);
    await saveSettings({ scripture_case: button.dataset.case });
  });
  /* arrow keys move between the case choices, like a native radio group */
  qs("#scripture-case")?.addEventListener("keydown", (evt) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(evt.key)) return;
    const buttons = qsa("#scripture-case [data-case]");
    const at = buttons.indexOf(document.activeElement);
    if (at < 0) return;
    evt.preventDefault();
    const step = evt.key === "ArrowRight" || evt.key === "ArrowDown" ? 1 : buttons.length - 1;
    const next = buttons[(at + step) % buttons.length];
    next.focus();
    next.click();
  });

  on("#save-present", "click", () =>
    saveSettings({
      lines_per_slide: Number(qs("#present-lines").value),
      text_position_lyric: qs("#lyric-position").value,
      text_align_lyric: qs("#lyric-align").value,
      font_size_lyric: Number(qs("#lyric-size").value),
      transition_speed_lyric: Number(qs("#lyric-transition").value),
      line_spacing: Number(qs("#lyric-line-spacing").value) || 0,
    })
  );

  /* Google Drive: settings are saved like any other card; the sync itself is
     a POST because it downloads files and writes to the library. */
  on("#save-drive", "click", async () => {
    await saveSettings({
      drive_folder_id: qs("#drive-folder-id").value.trim(),
      drive_credentials: qs("#drive-credentials").value.trim(),
    });
    await loadDriveStatus();
  });

  on("#sync-drive", "click", async () => {
    const button = qs("#sync-drive");
    button.disabled = true;
    button.textContent = "Syncing…";
    try {
      const summary = await TPH.post("/api/drive/sync");
      renderDriveResults(summary);
      const failed = summary.failed ? `, ${summary.failed} failed` : "";
      toast(`Drive sync: ${summary.imported} new, ${summary.updated} updated${failed}.`);
      await loadDriveStatus();
      await loadSettings();
    } catch (error) {
      fail(error);
    } finally {
      button.disabled = false;
      button.textContent = "Sync Now";
    }
  });

  on("#export-drive", "click", async () => {
    const button = qs("#export-drive");
    button.disabled = true;
    button.textContent = "Uploading…";
    try {
      const summary = await TPH.post("/api/drive/export");
      renderDriveResults(summary);
      const failed = summary.failed ? `, ${summary.failed} failed` : "";
      toast(`Drive upload: ${summary.created} new, ${summary.updated} updated${failed}.`);
      await loadDriveStatus();
    } catch (error) {
      fail(error);
    } finally {
      button.disabled = false;
      button.textContent = "Upload Library";
    }
  });

}

document.addEventListener("DOMContentLoaded", () => {
  /* the standalone Settings page owns the markup; elsewhere the floating
     panel calls initSettingsView() after it injects a copy */
  if (qs("#tab-settings")) initSettingsView();
});
