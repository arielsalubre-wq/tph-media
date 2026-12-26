/* Floating Settings panel.

   The Settings button on every page opens this instead of leaving the page.
   The panel reuses the markup of the standalone /settings page (one source of
   truth): the page is fetched once, its cards are grouped into sidebar
   sections, and settings.js binds them exactly as it does on the page. */

const SETTINGS_GROUPS = [
  {
    id: "display",
    label: "Display Settings",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  },
  {
    id: "audio",
    label: "Audio",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3.5v6h3L11 19z"/><path d="M15.5 8.6a4.8 4.8 0 0 1 0 6.8"/><path d="M18.4 5.7a9 9 0 0 1 0 12.6"/></svg>',
  },
  {
    id: "performance",
    label: "Performance",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>',
  },
  {
    id: "appearance",
    label: "Appearance",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18c1.2 0 2-.8 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.2 0-1.1.9-2 2-2h2.4A3.6 3.6 0 0 0 21 10.9 8.9 8.9 0 0 0 12 3Z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="10.5" cy="6.8" r="1"/><circle cx="15" cy="7.5" r="1"/></svg>',
  },
  {
    id: "bible",
    label: "Bible Translations",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M9 7h7M9 11h5"/></svg>',
  },
  {
    id: "presentation",
    label: "Presentation",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  },
  {
    id: "data",
    label: "Data Management",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5"/><path d="M3 12c0 1.7 4 3 9 3s9-1.3 9-3"/></svg>',
  },
  {
    id: "shortcuts",
    label: "Keyboard Shortcuts",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 3 14h7l-1 8 10-12h-7l1-8Z"/></svg>',
  },
  {
    id: "application",
    label: "Application",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  },
];

let settingsPageHTML = null;

async function loadSettingsPageHTML() {
  if (settingsPageHTML) return settingsPageHTML;
  const response = await fetch("/settings", { credentials: "same-origin" });
  if (!response.ok) throw new Error(`Could not load settings (${response.status})`);
  settingsPageHTML = await response.text();
  return settingsPageHTML;
}

/* Pull the cards out of /settings and group them by data-settings-group. */
function buildSettingsShell(sourceHTML) {
  const doc = new DOMParser().parseFromString(sourceHTML, "text/html");
  const section = doc.querySelector("#tab-settings");
  if (!section) throw new Error("Settings markup was not found");

  const grouped = new Map();
  const extras = [];
  const addToGroup = (group, node) => {
    if (!grouped.has(group)) grouped.set(group, []);
    grouped.get(group).push(node);
  };

  [...section.children].forEach((node) => {
    if (node.classList.contains("panel-head")) return; /* the panel has its own title */
    if (node.matches("[data-settings-nav]")) return; /* the page's anchor index */
    if (node.matches("[data-settings-group]")) {
      addToGroup(node.dataset.settingsGroup, node);
      return;
    }
    if (node.querySelector("[data-settings-group]")) {
      /* a wrapper such as .settings-pair: keep the cards, leave the rest
         (the shared <datalist>) in the panel so the inputs still find it */
      [...node.querySelectorAll("[data-settings-group]")].forEach((card) => {
        addToGroup(card.dataset.settingsGroup, card);
      });
      [...node.children].forEach((child) => {
        if (!child.matches("[data-settings-group]")) extras.push(child);
      });
      return;
    }
    extras.push(node);
  });

  const shell = document.createElement("div");
  shell.className = "settings-shell";

  const nav = document.createElement("nav");
  nav.className = "settings-nav";
  nav.setAttribute("aria-label", "Settings sections");

  const main = document.createElement("div");
  main.className = "settings-main";

  const content = document.createElement("div");
  content.className = "settings-content";

  const available = SETTINGS_GROUPS.filter((group) => grouped.has(group.id));
  available.forEach((group, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `settings-nav-item${index === 0 ? " active" : ""}`;
    button.dataset.settingsTab = group.id;
    button.innerHTML = `${group.icon}<span>${esc(group.label)}</span>`;
    nav.appendChild(button);

    const pane = document.createElement("section");
    pane.className = `settings-pane${index === 0 ? " active" : ""}`;
    pane.dataset.settingsPane = group.id;
    grouped.get(group.id).forEach((card) => pane.appendChild(card));
    content.appendChild(pane);
  });

  extras.forEach((node) => content.appendChild(node));

  const foot = document.createElement("div");
  foot.className = "settings-foot";
  foot.innerHTML = '<button type="button" class="btn primary" data-close>Close</button>';

  main.append(content, foot);
  shell.append(nav, main);
  return shell.outerHTML;
}

async function openSettingsPanel() {
  try {
    const html = await loadSettingsPageHTML();
    const body = openModal("Settings", buildSettingsShell(html), {
      className: "settings-modal",
      /* every card has its own Save button; leaving without saving is the
         same as leaving the Settings page, so no discard question */
      autosave: true,
    });

    const nav = qs(".settings-nav", body);
    if (nav) {
      nav.addEventListener("click", (evt) => {
        const button = evt.target.closest("[data-settings-tab]");
        if (!button) return;
        qsa(".settings-nav-item", body).forEach((item) => {
          item.classList.toggle("active", item === button);
        });
        qsa(".settings-pane", body).forEach((pane) => {
          pane.classList.toggle("active", pane.dataset.settingsPane === button.dataset.settingsTab);
        });
        const content = qs(".settings-content", body);
        if (content) content.scrollTop = 0;
      });
    }

    if (typeof initSettingsView === "function") initSettingsView();
  } catch (error) {
    fail(error);
  }
}

/* The top-bar Settings link keeps its href as a no-JS fallback; with the
   panel script loaded, it opens in place instead. */
document.addEventListener("click", (evt) => {
  const trigger = evt.target.closest("[data-settings-open]");
  if (!trigger) return;
  evt.preventDefault();
  openSettingsPanel();
});
