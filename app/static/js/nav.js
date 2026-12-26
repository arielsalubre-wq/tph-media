/* The app's top navigation, in one place.

   Every page carries an empty <nav class="nav topbar-nav" data-app-nav> and
   sets <body data-nav="…"> to the tab it belongs to. This script fills the
   strip with the seven workspace tabs and marks the current one, so the order
   and labels can never drift apart between pages.

   Presentation / Scripture / Countdown / Stage Display are modes of the same
   /present page; present.js and panels.js still retarget the active tab when
   a query string (?scripture=1 …) opens one of them. */
(function () {
  const ICON = {
    presentation:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    songs:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    slides:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="13" rx="2"/><path d="M12 16v5M8 21h8"/><path d="M7 7h6M7 10.5h4"/></svg>',
    scripture:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>',
    media:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
    countdown:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9.5V13l2.5 1.5"/><path d="M9 2.5h6"/></svg>',
    stage:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 4v13"/><path d="M8 21h8"/></svg>',
  };

  /* The seven tabs of the workspace, in the order they are shown. */
  const TABS = [
    { key: "presentation", label: "Presentation", href: "/present" },
    { key: "songs", label: "Song Library", href: "/songs" },
    { key: "slides", label: "Slides", href: "/slides" },
    { key: "scripture", label: "Scripture", href: "/present?scripture=1" },
    { key: "media", label: "Media", href: "/media" },
    { key: "countdown", label: "Countdown", href: "/present?countdown=1" },
    { key: "stage", label: "Stage Display", href: "/present?stage-settings=1" },
  ];

  function render() {
    const host = document.querySelector("[data-app-nav]");
    if (!host) return;
    const active = (document.body && document.body.dataset.nav) || "";
    host.innerHTML = TABS.map(
      (tab) =>
        `<a class="nav-link${tab.key === active ? " active" : ""}" href="${tab.href}" id="nav-${tab.key}" data-nav="${tab.key}">${ICON[tab.key]}<span>${tab.label}</span></a>`
    ).join("");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", render, { once: true });
  } else {
    render();
  }
})();
