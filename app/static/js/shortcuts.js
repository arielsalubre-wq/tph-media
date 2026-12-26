/* Editable keyboard shortcuts.

   One registry lists every action the Present screen understands, its
   default keys and the Settings group it appears under. Remaps are stored in
   the database via the settings API ("keybindings"), so the Settings editor
   and the Present screen read the same table on every launch. The defaults
   are the keys the app has always used. */

const SHORTCUT_GROUPS = [
  {
    id: "navigation",
    label: "Navigation",
    actions: [
      { id: "next-slide", label: "Next slide", keys: ["ArrowRight", "PageDown"] },
      { id: "prev-slide", label: "Previous slide", keys: ["ArrowLeft", "PageUp"] },
      { id: "row-next", label: "Next row", keys: ["ArrowDown"] },
      { id: "row-prev", label: "Previous row", keys: ["ArrowUp"] },
      { id: "first-slide", label: "First slide", keys: ["H"] },
    ],
  },
  {
    id: "scripture",
    label: "Scripture workspace",
    scope: "scripture",
    actions: [
      { id: "scripture-next", label: "Next verse", keys: ["ArrowDown"] },
      { id: "scripture-prev", label: "Previous verse", keys: ["ArrowUp"] },
      { id: "scripture-send", label: "Send selection to output", keys: ["Enter"] },
    ],
  },
  {
    id: "output",
    label: "Output",
    actions: [
      { id: "go-live", label: "Go live with the preview", keys: ["Enter"] },
      { id: "blank-screen", label: "Toggle blank screen", keys: ["Shift+B"] },
      { id: "logo-screen", label: "Toggle logo screen", keys: ["Ctrl+Z"] },
      { id: "hide-screen", label: "Toggle lyrics/scripture", keys: ["Ctrl+X"] },
      { id: "present-screen", label: "Open output (Present screen)", keys: ["Ctrl+P"] },
    ],
  },
  {
    id: "sections",
    label: "Jump to section",
    actions: [
      ...Array.from({ length: 9 }, (_, index) => ({
        id: `verse-${index + 1}`,
        label: `Verse ${index + 1}`,
        keys: [String(index + 1)],
      })),
      { id: "section-chorus", label: "Chorus", keys: ["C"] },
      { id: "section-prechorus", label: "Pre-Chorus", keys: ["P"] },
      { id: "section-bridge", label: "Bridge", keys: ["B"] },
      { id: "section-tag", label: "Tag", keys: ["T"] },
    ],
  },
];

/* Every action in one flat list, in the order the groups show them. The
   scope keeps Present-screen keys and Scripture-workspace keys apart, so both
   can own the same key (Enter / arrows) without clashing. */
const SHORTCUT_ACTIONS = SHORTCUT_GROUPS.flatMap((group) =>
  group.actions.map((action) => ({ ...action, scope: group.scope || "present" }))
);

/* Pretty chip text: arrows stay arrows, everything else reads as typed. */
const KEY_LABELS = {
  ArrowRight: "→",
  ArrowLeft: "←",
  ArrowUp: "↑",
  ArrowDown: "↓",
  PageDown: "Page Down",
  PageUp: "Page Up",
  Space: "Space",
  Escape: "Esc",
  Backspace: "Backspace",
  Delete: "Delete",
};

function prettyKey(key) {
  return KEY_LABELS[key] || key;
}

function prettyCombo(combo) {
  return String(combo)
    .split("+")
    .map(prettyKey)
    .join(" + ");
}

/* The key part of an event, normalised: " " -> Space, letters uppercased. */
function eventKeyName(evt) {
  const key = evt.key;
  if (key === " " || key === "Spacebar") return "Space";
  if (key && key.length === 1) return key.toUpperCase();
  return key;
}

/* A pressed key as stored text, e.g. "Shift+B" or "Ctrl+ArrowRight". */
function eventCombo(evt) {
  const parts = [];
  if (evt.ctrlKey || evt.metaKey) parts.push("Ctrl");
  if (evt.altKey) parts.push("Alt");
  if (evt.shiftKey) parts.push("Shift");
  parts.push(eventKeyName(evt));
  return parts.join("+");
}

function storedShortcuts() {
  return shortcutMapCache || {};
}

/* Remaps live in the database (Settings override "keybindings"), not in
   localStorage: the desktop server picks a new port every launch, so a
   browser-stored map would not survive a restart. */
let shortcutMapCache = null;
let shortcutMapLoading = null;
let shortcutEditVersion = 0;

function loadShortcutMap() {
  if (shortcutMapLoading) return shortcutMapLoading;
  const version = shortcutEditVersion;
  shortcutMapLoading = TPH.get("/api/settings")
    .then((data) => {
      /* a remap saved while this request was in flight wins */
      if (version !== shortcutEditVersion) return;
      const stored = data.settings && data.settings.keybindings;
      shortcutMapCache = stored && typeof stored === "object" ? stored : {};
      renderShortcuts();
    })
    .catch(() => {
      if (version === shortcutEditVersion && shortcutMapCache === null) {
        shortcutMapCache = {};
      }
    });
  return shortcutMapLoading;
}

async function saveShortcutMap(map) {
  shortcutEditVersion += 1;
  shortcutMapCache = map;
  try {
    await TPH.patch("/api/settings", { keybindings: map });
  } catch (error) {
    fail(error);
  }
}

/* Current keys for an action: the stored remap, else its defaults. */
function shortcutKeys(actionId) {
  const stored = storedShortcuts()[actionId];
  if (Array.isArray(stored)) return stored.slice();
  const action = SHORTCUT_ACTIONS.find((item) => item.id === actionId);
  return action ? action.keys.slice() : [];
}

function saveShortcutKeys(actionId, keys) {
  const map = storedShortcuts();
  const action = SHORTCUT_ACTIONS.find((item) => item.id === actionId);
  const isDefault =
    action &&
    keys.length === action.keys.length &&
    action.keys.every((key) => keys.includes(key));
  if (isDefault) delete map[actionId];
  else map[actionId] = keys;
  saveShortcutMap(map);
}

function resetShortcuts(actionId) {
  const map = storedShortcuts();
  if (actionId) delete map[actionId];
  else Object.keys(map).forEach((key) => delete map[key]);
  saveShortcutMap(map);
}

/* The action a keydown belongs to, or null. First match wins; the editor
   refuses duplicates so two actions in the same scope never share a key.
   Actions from another scope (Scripture vs Present) are ignored. */
function shortcutActionFor(evt, scope = "present") {
  const combo = eventCombo(evt);
  for (const action of SHORTCUT_ACTIONS) {
    if ((action.scope || "present") !== scope) continue;
    if (shortcutKeys(action.id).includes(combo)) return action.id;
  }
  return null;
}

/* ------------------------------------------------------------- editor UI */

let shortcutCapture = null;
let shortcutCaptureHandler = null;
let shortcutCaptureCancel = null;

function stopShortcutCapture() {
  if (shortcutCaptureHandler) {
    window.removeEventListener("keydown", shortcutCaptureHandler, true);
    shortcutCaptureHandler = null;
  }
  if (shortcutCaptureCancel) {
    window.removeEventListener("pointerdown", shortcutCaptureCancel, true);
    shortcutCaptureCancel = null;
  }
  shortcutCapture = null;
}

function startShortcutCapture(actionId) {
  stopShortcutCapture();
  shortcutCapture = actionId;
  renderShortcuts();
  shortcutCaptureHandler = (evt) => {
    if (["Shift", "Control", "Alt", "Meta"].includes(evt.key)) return;
    evt.preventDefault();
    evt.stopPropagation();
    if (evt.key === "Escape") {
      stopShortcutCapture();
      renderShortcuts();
      return;
    }
    const combo = eventCombo(evt);
    const capturing = SHORTCUT_ACTIONS.find((action) => action.id === actionId);
    const captureScope = capturing ? capturing.scope || "present" : "present";
    const owner = SHORTCUT_ACTIONS.find(
      (action) =>
        action.id !== actionId &&
        (action.scope || "present") === captureScope &&
        shortcutKeys(action.id).includes(combo)
    );
    stopShortcutCapture();
    if (owner) {
      toast(`“${prettyCombo(combo)}” is already used by ${owner.label}.`, "error");
      renderShortcuts();
      return;
    }
    const keys = shortcutKeys(actionId);
    if (!keys.includes(combo)) keys.push(combo);
    saveShortcutKeys(actionId, keys);
    renderShortcuts();
  };
  /* window capture runs before the modal's own Escape handler on document,
     so cancelling a capture never closes the Settings panel */
  window.addEventListener("keydown", shortcutCaptureHandler, true);
  /* clicking anywhere else abandons the capture */
  shortcutCaptureCancel = () => {
    stopShortcutCapture();
    renderShortcuts();
  };
  window.addEventListener("pointerdown", shortcutCaptureCancel, true);
}

function renderShortcutRow(action) {
  const keys = shortcutKeys(action.id);
  const listening = shortcutCapture === action.id;
  const chips = keys
    .map(
      (key) => `
      <span class="key-chip">${esc(prettyCombo(key))}
        <button type="button" data-remove-key="${esc(key)}" aria-label="Remove ${esc(prettyCombo(key))}">×</button>
      </span>`
    )
    .join("");
  const add = listening
    ? '<button type="button" class="btn small shortcut-add" disabled>Press a key…</button>'
    : '<button type="button" class="btn small shortcut-add" data-add-key>Add</button>';
  return `
    <div class="shortcut-row${listening ? " listening" : ""}" data-action="${action.id}">
      <span class="shortcut-label">${esc(action.label)}</span>
      <span class="shortcut-bindings">
        ${chips || '<span class="shortcut-empty">None</span>'}
        ${add}
        <button type="button" class="shortcut-reset" data-reset-action title="Reset to default" aria-label="Reset ${esc(action.label)}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.6-6.4"/><path d="M3 4v5h5"/></svg></button>
      </span>
    </div>`;
}

function renderShortcuts() {
  const host = qs("#shortcut-groups");
  if (!host) return;
  host.innerHTML = SHORTCUT_GROUPS.map(
    (group) => `
    <div class="shortcut-group-block">
      <h3 class="set-group">${esc(group.label)}</h3>
      ${group.actions.map(renderShortcutRow).join("")}
    </div>`
  ).join("");
}

function initShortcutsCard() {
  const host = qs("#shortcut-groups");
  if (!host || host.dataset.bound) return;
  host.dataset.bound = "1";
  renderShortcuts();
  loadShortcutMap();

  host.addEventListener("click", (evt) => {
    const row = evt.target.closest("[data-action]");
    if (!row) return;
    const actionId = row.dataset.action;
    if (evt.target.closest("[data-add-key]")) {
      startShortcutCapture(actionId);
      return;
    }
    const remove = evt.target.closest("[data-remove-key]");
    if (remove) {
      saveShortcutKeys(
        actionId,
        shortcutKeys(actionId).filter((key) => key !== remove.dataset.removeKey)
      );
      renderShortcuts();
      return;
    }
    if (evt.target.closest("[data-reset-action]")) {
      resetShortcuts(actionId);
      renderShortcuts();
    }
  });

  qs("#shortcuts-reset-all")?.addEventListener("click", () => {
    stopShortcutCapture();
    resetShortcuts();
    renderShortcuts();
    toast("Shortcuts reset to the defaults.");
  });
}
