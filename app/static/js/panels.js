/* ============================================================================
   Workspace panels for the Present screen

   ?scripture=1      the three-column Bible browser (books ▸ chapters ▸ verses)
   ?stage-settings=1 the Stage Display settings, moved out of a floating dialog

   Both are mounted from present.js's boot handler; they share its globals
   (TPH, qs/qsa, esc, addItem, loadDeck, goLive) and app.js's stage helpers
   (stageSettings / saveStageSettings / openStageWindow).
   ============================================================================ */

/* light the matching tab in the top nav */
function setNavActive(id) {
  qsa(".topbar-nav .nav-link").forEach((link) => link.classList.remove("active"));
  const link = qs(`#${id}`);
  if (link) link.classList.add("active");
}

/* ============================================================= Scripture == */

const SCR_HISTORY_KEY = "tph-scripture-browser-history";
const SCR_LAST_KEY = "tph-scripture-browser-last";
const SCR_VIEW_KEY = "tph-scripture-view-mode";
const SCR_MAX_HISTORY = 24;
let scrCaseBound = false; /* one tph:scripture-case listener per page */

const scrState = {
  books: [],
  versions: [],
  version: null,
  outline: new Map(),   /* book number -> [chapters present in this version] */
  flat: [],             /* every available chapter, in canonical order */
  book: null,
  chapter: null,
  verses: [],
  selected: new Set(),
  anchor: null,
  testament: "all",
  filter: "",
  mode: "chapter",      /* chapter | search */
  searchMatches: [],
  jumpVerse: null,      /* a verse to select after the chapter loads */
  view: "standard",     /* standard | browser (the Standard/Browser switch) */
  stage: "books",       /* standard view: books | chapters | reader */
};

function scrReadJson(key, fallback) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || "null");
    return value === null ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function scrWriteJson(key, value) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* optional */ }
}

function scrHistory() {
  const list = scrReadJson(SCR_HISTORY_KEY, []);
  return Array.isArray(list) ? list.filter((item) => item && typeof item === "object") : [];
}

/* One readable line for a history entry: BOOK CHAPTER:VERSES. Older entries
   only stored a chapter, so the verse part is simply left off. */
function scrHistoryLabel(item) {
  const book = scrBookByNumber(Number(item && item.book));
  const name = (item && item.name) || (book ? book.name : "Passage");
  const chapter = Number(item && item.chapter) || 0;
  const first = Number(item && item.verse) || 0;
  const last = Number(item && item.verseEnd) || 0;
  const span = first ? `${first}${last && last !== first ? `–${last}` : ""}` : "";
  return `${String(name).toUpperCase()} ${chapter}${span ? `:${span}` : ""}`.trim();
}

/* "Today, 9:30 PM" for a passage's last visit. */
function scrWhen(at) {
  const stamp = Number(at);
  if (!stamp) return "";
  const date = new Date(stamp);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const day = (value) => `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (day(date) === day(now)) return `Today, ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(date) === day(yesterday)) return `Yesterday, ${time}`;
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

function scrRemember(book, chapter, opts = {}) {
  if (!book || !chapter) return;
  const verses = Array.isArray(scrState.verses) ? scrState.verses : [];
  const picked = Number(opts.verse) || 0;
  const first = picked || (verses[0] ? Number(verses[0].verse) : 0);
  const last = picked
    ? 0
    : verses.length
      ? Number(verses[verses.length - 1].verse)
      : 0;
  const source = first
    ? verses.find((verse) => Number(verse.verse) === first) || verses[0] || {}
    : {};
  const entry = {
    book: book.number,
    chapter,
    name: book.name,
    version: scrState.version ? scrState.version.code : "",
    verse: first || null,
    verseEnd: last && last !== first ? last : null,
    text: String(source.text || "").slice(0, 140),
    at: Date.now(),
  };
  /* One row per passage: reopening the same chapter refreshes its time and
     range instead of piling up a duplicate for every click in a session. */
  const list = scrHistory().filter(
    (item) => item && (Number(item.book) !== entry.book || Number(item.chapter) !== entry.chapter)
  );
  list.unshift(entry);
  scrWriteJson(SCR_HISTORY_KEY, list.slice(0, SCR_MAX_HISTORY));
  scrWriteJson(SCR_LAST_KEY, entry);
  const count = qs("#scr-history-count");
  if (count) count.textContent = String(Math.min(list.length, SCR_MAX_HISTORY));
  const pane = qs("#scr-recent");
  if (pane && !pane.hidden) scrRenderHistory();
}

function scrBookByNumber(number) {
  return scrState.books.find((book) => book.number === number) || null;
}

/* "Judges 5:3", "judg 5", "1 John 4:8" -> {book, chapter, verse} */
function scrParseReference(text) {
  const cleaned = String(text || "").trim().replace(/\s+/g, " ");
  if (!cleaned) return null;
  const match = cleaned.match(/^(.+?)\s*(\d+)(?:\s*[:.]\s*(\d+)(?:\s*-\s*(\d+))?)?$/);
  if (!match) return null;
  const namePart = match[1].toLowerCase().replace(/[\s.]+/g, "");
  let best = null;
  for (const book of scrState.books) {
    for (const key of [book.name, book.osis]) {
      if (!key) continue;
      const candidate = String(key).toLowerCase().replace(/[\s.]+/g, "");
      if (namePart === candidate && (!best || candidate.length > best.length)) {
        best = { book, length: candidate.length };
      }
    }
  }
  if (!best) return null;
  return {
    book: best.book,
    chapter: Number(match[2]) || 1,
    verse: match[3] ? Number(match[3]) : null,
    verseEnd: match[4] ? Number(match[4]) : null,
  };
}

/* selected verses in Bible order, grouped into slides of `per` verses */
function scrSelectedVerses() {
  return scrState.verses
    .filter((verse) => scrState.selected.has(verse.verse))
    .sort((a, b) => Number(a.verse) - Number(b.verse));
}

function scrSlideItem() {
  const verses = scrSelectedVerses();
  if (!verses.length || !scrState.book || !scrState.chapter) return null;
  const per = Math.max(1, Number(qs("#scr-per")?.value) || 3);
  const code = scrState.version ? scrState.version.code : "";
  const bookName = scrState.book.name;
  const slides = [];
  for (let start = 0; start < verses.length; start += per) {
    const chunk = verses.slice(start, start + per);
    const first = chunk[0].verse;
    const last = chunk[chunk.length - 1].verse;
    const range = first === last ? String(first) : `${first}-${last}`;
    slides.push({
      title: `${bookName} ${scrState.chapter}`,
      reference: `${bookName} ${scrState.chapter}:${range}${code ? ` (${code})` : ""}`,
      text: "",
      verses: chunk.map((verse) => ({ verse: verse.verse, text: verse.text })),
    });
  }
  return {
    type: "custom",
    id: -Date.now(),
    title: `${bookName} ${scrState.chapter}`,
    slides,
  };
}

async function scrAct(kind) {
  const item = scrSlideItem();
  if (!item) return;
  if (kind === "add") {
    addItem(item);
    return;
  }
  try {
    await loadDeck({ kind: "custom", sermon_id: item.id, slides: item.slides }, { stage: true });
    await goLive();
  } catch (error) {
    fail(error);
  }
}

function scrRenderFooter() {
  const host = qs("#scr-selected");
  const add = qs("#scr-add");
  const send = qs("#scr-send");
  const verses = scrSelectedVerses();
  if (!host) return;
  if (!verses.length) {
    host.textContent = "No verses selected";
    host.classList.remove("has");
  } else {
    const first = verses[0].verse;
    const last = verses[verses.length - 1].verse;
    const range = first === last ? String(first) : `${first}-${last}`;
    const ref = scrState.book ? `${scrState.book.name} ${scrState.chapter}:${range}` : `${range}`;
    host.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 12.5 5 5L20 6.5"/></svg> <b>${verses.length}</b> verse${verses.length === 1 ? "" : "s"} selected <span class="muted">(${esc(ref)})</span>`;
    host.classList.add("has");
  }
  if (add) add.disabled = !verses.length;
  if (send) send.disabled = !verses.length;
}

function scrPaintSelection() {
  qsa(".scr-verse[data-verse]", qs("#scr-verses")).forEach((row) => {
    row.classList.toggle("on", scrState.selected.has(Number(row.dataset.verse)));
  });
  scrRenderFooter();
}

/* Keyboard cursor: Up / Down walk the verse list one verse at a time (a
   single selection follows the cursor), Enter sends the selection live.
   Returns whether the key was consumed, so plain scrolling survives when
   there is nothing to walk (search results, an empty chapter, an open panel). */
function scrMoveCursor(dir) {
  if (scrState.mode !== "chapter" || !scrState.verses.length) return false;
  const overlay = qs("#scr-format-overlay");
  if (overlay && !overlay.hidden) return false;
  const last = scrState.verses.length - 1;
  const current = scrState.anchor === null ? -1 : scrState.anchor;
  let next;
  if (current < 0) next = dir > 0 ? 0 : last;
  else next = Math.max(0, Math.min(last, current + dir));
  if (next === current) return true; /* consumed: already at the end */
  scrSelect(next, null);
  const row = qs(`#scr-verses .scr-verse[data-index="${next}"]`);
  const host = qs("#scr-verses");
  if (row && host) {
    const r = row.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    if (r.top < h.top) host.scrollTop += r.top - h.top - 4;
    else if (r.bottom > h.bottom) host.scrollTop += r.bottom - h.bottom + 4;
  }
  return true;
}

function scrSendSelection() {
  if (!scrSelectedVerses().length) return false;
  const overlay = qs("#scr-format-overlay");
  if (overlay && !overlay.hidden) return false;
  scrAct("send");
  return true;
}

/* Dispatch a Scripture-scope shortcut; false hands the key back to the page. */
function scrShortcut(action) {
  if (action === "scripture-next") return scrMoveCursor(1);
  if (action === "scripture-prev") return scrMoveCursor(-1);
  if (action === "scripture-send") return scrSendSelection();
  return false;
}

function scrSelect(index, evt) {
  const verse = scrState.verses[index];
  if (!verse) return;
  const number = Number(verse.verse);
  if (evt && evt.shiftKey && scrState.anchor !== null) {
    const from = Math.min(scrState.anchor, index);
    const to = Math.max(scrState.anchor, index);
    scrState.selected.clear();
    for (let i = from; i <= to; i += 1) scrState.selected.add(Number(scrState.verses[i].verse));
  } else if (evt && (evt.ctrlKey || evt.metaKey)) {
    if (scrState.selected.has(number)) scrState.selected.delete(number);
    else scrState.selected.add(number);
    scrState.anchor = index;
  } else {
    scrState.selected.clear();
    scrState.selected.add(number);
    scrState.anchor = index;
  }
  scrPaintSelection();
}

function scrRenderVerses() {
  const host = qs("#scr-verses");
  if (!host) return;
  if (scrState.mode === "search") {
    const matches = scrState.searchMatches;
    host.innerHTML = matches.length
      ? matches.map((match) => `
        <div class="scr-verse" data-book="${Number(match.book_number)}" data-chapter="${Number(match.chapter)}" data-verse="${Number(match.verse)}">
          <span class="scr-vnum">${esc(String(match.verse))}</span>
          <span class="scr-verse-text"><span class="scr-verse-ref">${esc(match.reference)}</span>${esc(scriptureCaseText(match.text))}</span>
        </div>`).join("")
      : '<div class="scr-empty">No verses match that search.</div>';
    return;
  }
  if (!scrState.verses.length) {
    host.innerHTML = '<div class="scr-empty">Select a chapter to view verses.</div>';
    return;
  }
  host.innerHTML = scrState.verses.map((verse, index) => `
    <div class="scr-verse${scrState.selected.has(Number(verse.verse)) ? " on" : ""}" data-index="${index}" data-verse="${Number(verse.verse)}">
      <span class="scr-vnum">${esc(String(verse.verse))}</span>
      <span class="scr-verse-text">${esc(scriptureCaseText(verse.text))}</span>
    </div>`).join("");
}

function scrRenderChapters() {
  const grid = qs("#scr-chapter-grid");
  const title = qs("#scr-chapter-book");
  const count = qs("#scr-chapter-count");
  if (!grid) return;
  if (!scrState.book) {
    grid.innerHTML = "";
    if (title) title.textContent = "CHAPTERS";
    if (count) count.textContent = "0";
    return;
  }
  const available = new Set(scrState.outline.get(scrState.book.number) || []);
  if (title) title.textContent = scrState.view === "standard" ? scrState.book.name : scrState.book.name.toUpperCase();
  const total = Number(scrState.book.chapters) || Math.max(...available, 0);
  if (count) count.textContent = scrState.view === "standard" ? `${total} chapters` : String(available.size);
  const buttons = [];
  for (let chapter = 1; chapter <= total; chapter += 1) {
    buttons.push(`<button type="button" class="scr-chapter${scrState.chapter === chapter ? " on" : ""}" data-chapter="${chapter}"${available.has(chapter) ? "" : " disabled"}>${chapter}</button>`);
  }
  grid.innerHTML = buttons.join("");
}

function scrRenderBooks() {
  const host = qs("#scr-book-list");
  if (!host) return;
  const filter = scrState.filter.trim().toLowerCase();
  const rows = scrState.books.filter((book) => {
    if (scrState.testament === "old" && book.number > 39) return false;
    if (scrState.testament === "new" && book.number < 40) return false;
    if (!filter) return true;
    return String(book.name).toLowerCase().includes(filter) ||
      String(book.osis || "").toLowerCase().includes(filter);
  });
  host.innerHTML = rows.length
    ? rows.map((book) => {
        const available = (scrState.outline.get(book.number) || []).length;
        const on = scrState.book && scrState.book.number === book.number;
        return `<button type="button" class="scr-book${on ? " on" : ""}${available ? "" : " off"}" data-book="${book.number}"${available ? "" : " disabled"}>
          <span class="scr-book-num">${book.number}</span>
          <span class="scr-book-name">${esc(book.name)}</span>
          <span class="scr-book-code">${esc(book.osis || "")}</span>
        </button>`;
      }).join("")
    : '<div class="scr-empty">No book matches that filter.</div>';
}

/* Paint the Standard/Browser switch and the standard drill-down stage.
   Browser shows all three columns at once; Standard walks books ▸ chapters ▸
   verses one full-width page at a time, like the reference designs. */
function scrApplyLayout() {
  const page = qs("#scripture-page");
  if (!page) return;
  const standard = scrState.view === "standard";
  page.classList.toggle("scr-mode-standard", standard);
  page.classList.toggle("scr-mode-browser", !standard);
  for (const stage of ["books", "chapters", "reader"]) {
    page.classList.toggle(`scr-stage-${stage}`, standard && scrState.stage === stage);
  }
  qsa("#scr-modes [data-scr-mode]").forEach((button) => {
    button.classList.toggle("on", button.dataset.scrMode === scrState.view);
  });
}

function scrSetView(view) {
  if (view !== "standard" && view !== "browser") return;
  scrState.view = view;
  if (view === "standard" && !scrState.book) scrState.stage = "books";
  else if (view === "standard" && scrState.chapter) scrState.stage = "reader";
  else if (view === "standard") scrState.stage = "chapters";
  scrApplyLayout();
  scrRenderChapters();
  scrRenderCrumbs();
  try { window.localStorage.setItem(SCR_VIEW_KEY, view); } catch (error) { /* optional */ }
}

function scrSetStage(stage) {
  scrState.stage = stage;
  scrApplyLayout();
}

function scrRenderCrumbs() {
  const book = scrState.book;
  const chapter = scrState.chapter;
  const set = (id, text) => { const el = qs(id); if (el) el.textContent = text; };
  const home = qs("#scr-crumb-books");
  const bookBtn = qs("#scr-crumb-book");
  const chapterBtn = qs("#scr-crumb-chapter");
  const sepBook = qs("#scr-crumb-sep-book");
  const sepChapter = qs("#scr-crumb-sep-chapter");
  if (bookBtn) { bookBtn.hidden = !book; bookBtn.textContent = book ? book.name : "—"; }
  if (chapterBtn) { chapterBtn.hidden = !book || !chapter; chapterBtn.textContent = chapter ? `Chapter ${chapter}` : "Chapter —"; }
  if (sepBook) sepBook.hidden = !book;
  if (sepChapter) sepChapter.hidden = !book || !chapter;
  if (home) {
    const homeActive = scrState.view === "standard" && scrState.stage === "books";
    home.classList.toggle("on", homeActive);
    if (homeActive) home.setAttribute("aria-current", "page");
    else home.removeAttribute("aria-current");
  }
  if (bookBtn) {
    const active = scrState.view === "standard" && scrState.stage === "chapters";
    bookBtn.classList.toggle("on", active);
    if (active) bookBtn.setAttribute("aria-current", "page");
    else bookBtn.removeAttribute("aria-current");
  }
  if (chapterBtn) {
    const active = scrState.view === "standard" && scrState.stage === "reader";
    chapterBtn.classList.toggle("on", active);
    if (active) chapterBtn.setAttribute("aria-current", "page");
    else chapterBtn.removeAttribute("aria-current");
  }
  set("#scr-chapter-label", book && chapter ? `${book.name} ${chapter}` : "—");
  set("#scr-reader-title", book && chapter ? `${book.name.toUpperCase()} ${chapter}` : "VERSE");
  const prev = qs("#scr-prev");
  const next = qs("#scr-next");
  const at = scrState.flat.findIndex((item) => book && item.book.number === book.number && item.chapter === chapter);
  if (prev) prev.disabled = at <= 0;
  if (next) next.disabled = at < 0 || at >= scrState.flat.length - 1;
}

async function scrLoadChapter(book, chapter, opts = {}) {
  if (!scrState.version || !book || !chapter) return;
  const available = scrState.outline.get(book.number) || [];
  if (!available.includes(chapter)) {
    toast(`${book.name} ${chapter} is not in ${scrState.version.code}.`, "error");
    return;
  }
  scrState.book = book;
  scrState.chapter = chapter;
  scrState.mode = "chapter";
  scrState.selected.clear();
  scrState.anchor = null;
  scrState.verses = [];
  scrState.jumpVerse = opts.verse || null;
  scrRenderBooks();
  scrRenderChapters();
  if (scrState.view === "standard") scrSetStage("reader");
  scrRenderCrumbs();
  scrRenderFooter();
  const host = qs("#scr-verses");
  if (host) host.innerHTML = '<div class="scr-loading">Loading verses…</div>';
  try {
    const data = await TPH.get(`/api/bible/versions/${scrState.version.id}/chapters/${book.number}/${chapter}`);
    if (scrState.book.number !== book.number || scrState.chapter !== chapter) return; /* a newer pick won */
    scrState.verses = data.verses || [];
    if (scrState.jumpVerse) {
      const index = scrState.verses.findIndex((verse) => Number(verse.verse) === Number(scrState.jumpVerse));
      if (index >= 0) {
        scrState.selected.add(Number(scrState.verses[index].verse));
        scrState.anchor = index;
      }
      scrState.jumpVerse = null;
    }
    scrRenderVerses();
    scrRenderFooter();
    /* a jump (search hit or recent passage) also brings the verse into
       view, not just into the selection */
    if (opts.verse) {
      const row = qs(`#scr-verses .scr-verse[data-verse="${Number(opts.verse)}"]`);
      if (row) row.scrollIntoView({ block: "center" });
    }
    scrRemember(book, chapter, { verse: opts.verse || null });
  } catch (error) {
    if (host) host.innerHTML = '<div class="scr-empty">That chapter could not be loaded.</div>';
    fail(error);
  }
}

async function scrSetVersion(version) {
  if (!version) return;
  scrState.version = version;
  const select = qs("#scr-version");
  if (select) select.value = version.code;
  try {
    const outline = await TPH.get(`/api/bible/versions/${version.id}/outline`);
    scrState.outline = new Map();
    for (const book of outline.books || []) {
      scrState.outline.set(Number(book.number), (book.chapters || []).map(Number));
    }
    scrState.flat = [];
    for (const book of scrState.books) {
      for (const chapter of scrState.outline.get(book.number) || []) {
        scrState.flat.push({ book, chapter });
      }
    }
    scrRenderBooks();
    /* Standard view opens on the books grid until a passage is picked. */
    if (scrState.view === "standard" && !scrState.chapter) {
      scrRenderChapters();
      scrRenderCrumbs();
      scrSetStage(scrState.book ? "chapters" : "books");
      return;
    }
    /* keep the current passage when the new version has it, else start over */
    const last = scrReadJson(SCR_LAST_KEY, null);
    let book = scrState.book;
    let chapter = scrState.chapter;
    if (!book || !(scrState.outline.get(book.number) || []).includes(chapter)) {
      book = null;
      chapter = null;
      if (last && scrState.outline.get(Number(last.book))) {
        const remembered = scrBookByNumber(Number(last.book));
        const chapters = remembered ? scrState.outline.get(remembered.number) : [];
        if (remembered && chapters.includes(Number(last.chapter))) {
          book = remembered;
          chapter = Number(last.chapter);
        }
      }
      if (!book) {
        const first = scrState.flat[0];
        book = first ? first.book : null;
        chapter = first ? first.chapter : null;
      }
    }
    if (book && chapter) await scrLoadChapter(book, chapter);
    else {
      scrRenderChapters();
      scrRenderCrumbs();
      const host = qs("#scr-verses");
      if (host) host.innerHTML = '<div class="scr-empty">This version has no verses yet.</div>';
    }
  } catch (error) {
    fail(error);
  }
}

/* Recent passages: the history button opens a full-width pane under the
   breadcrumbs. Every chip carries the exact reference, the translation, a
   line of the passage and when it was last read; clicking one returns to
   that chapter (and verse, when the visit was a single verse). */
function scrRenderHistory() {
  const host = qs("#scr-recent-list");
  const count = qs("#scr-history-count");
  const list = scrHistory();
  if (count) count.textContent = String(list.length);
  if (!host) return;
  host.innerHTML = list.length
    ? list.map((item) => {
        const ref = scrHistoryLabel(item);
        const version = item.version
          ? `<span class="scr-recent-version">${esc(item.version)}</span>`
          : "";
        const words = item.text
          ? `<span class="scr-recent-text">${esc(scriptureCaseText(item.text))}</span>`
          : "";
        const when = scrWhen(item.at);
        return `<button type="button" class="scr-recent-chip"
          data-history-book="${Number(item.book)}"
          data-history-chapter="${Number(item.chapter)}"
          data-history-verse="${Number(item.verse) || ""}"
          title="Open ${esc(ref)}">
          <span class="scr-recent-top"><b>${esc(ref)}</b>${version}</span>
          ${words}
          ${when ? `<span class="scr-recent-when">${esc(when)}</span>` : ""}
        </button>`;
      }).join("")
    : '<div class="scr-recent-empty">No passages opened yet.</div>';
}

async function scrClearHistory() {
  const ok = typeof confirmBox === "function"
    ? await confirmBox("Every recent passage will be forgotten. This cannot be undone.", {
        title: "Clear reading history",
        okText: "Clear history",
        cancelText: "Keep",
        danger: true,
      })
    : window.confirm("Clear every recent passage?");
  if (!ok) return;
  try {
    window.localStorage.removeItem(SCR_HISTORY_KEY);
    window.localStorage.removeItem(SCR_LAST_KEY);
  } catch (error) { /* optional */ }
  scrRenderHistory();
  toast("Recent passages cleared.");
}

function scrToggleHistory(force) {
  const pane = qs("#scr-recent");
  if (!pane) return;
  const open = force === undefined ? pane.hidden : !!force;
  pane.hidden = !open;
  const button = qs("#scr-history");
  if (button) {
    button.classList.toggle("open", open);
    button.setAttribute("aria-expanded", open ? "true" : "false");
  }
  if (open) scrRenderHistory();
}

async function scrSearch() {
  const input = qs("#scr-search");
  const text = input ? input.value.trim() : "";
  if (!text) return;
  const parsed = scrParseReference(text);
  if (parsed) {
    await scrLoadChapter(parsed.book, parsed.chapter, { verse: parsed.verse });
    return;
  }
  if (!scrState.version) return;
  if (text.length < 2) {
    toast("Type at least two characters to search.", "error");
    return;
  }
  try {
    const code = scrState.version.code;
    const data = await TPH.get(`/api/bible/search?q=${encodeURIComponent(text)}&version=${encodeURIComponent(code)}`);
    scrState.mode = "search";
    scrState.searchMatches = data.matches || [];
    const host = qs("#scr-verses");
    if (host) host.scrollTop = 0;
    if (scrState.view === "standard") scrSetStage("reader");
    scrRenderVerses();
  } catch (error) {
    fail(error);
  }
}

async function mountScripturePage() {
  const page = qs("#scripture-page");
  if (!page) return;
  document.body.classList.add("scripture-page-mode");
  setNavActive("nav-scripture");
  page.hidden = false;
  try {
    scrState.view = window.localStorage.getItem(SCR_VIEW_KEY) === "browser" ? "browser" : "standard";
  } catch (error) { scrState.view = "standard"; }
  scrApplyLayout();

  /* The global Scripture case comes from Settings: repaint the reader and
     the history snippets whenever it changes (one listener per page). */
  if (!scrCaseBound) {
    scrCaseBound = true;
    document.addEventListener("tph:scripture-case", () => {
      scrRenderVerses();
      scrRenderHistory();
    });
  }
  TPH.get("/api/settings")
    .then((data) => setScriptureCase(data && data.settings && data.settings.scripture_case))
    .catch(() => { /* keep Original */ });

  let books = [];
  let versions = [];
  try {
    const [booksData, versionsData] = await Promise.all([
      TPH.get("/api/bible/books"),
      TPH.get("/api/bible/versions"),
    ]);
    books = booksData.books || [];
    versions = versionsData.versions || [];
  } catch (error) {
    fail(error);
    return;
  }
  scrState.books = books;
  scrState.versions = versions;

  const versionSelect = qs("#scr-version");
  if (versionSelect) {
    versionSelect.innerHTML = versions.length
      ? versions.map((version) => `<option value="${esc(version.code)}">${esc(version.name)}${version.code ? ` (${esc(version.code)})` : ""}</option>`).join("")
      : '<option value="">No Scripture imported</option>';
  }
  const bookCount = qs("#scr-book-count");
  if (bookCount) bookCount.textContent = String(books.length);
  const historyCount = qs("#scr-history-count");
  if (historyCount) historyCount.textContent = String(scrHistory().length);

  scrRenderBooks();

  /* ---- version ---------------------------------------------------------- */
  versionSelect?.addEventListener("change", () => {
    const version = versions.find((item) => item.code === versionSelect.value);
    if (version) scrSetVersion(version);
  });
  /* A translation imported while this tab is open joins the list on the
     next click, without a restart. */
  versionSelect?.addEventListener("focus", async () => {
    try {
      const data = await TPH.get("/api/bible/versions");
      const fresh = data.versions || [];
      const changed =
        fresh.length !== versions.length ||
        fresh.some((version, at) => version.code !== (versions[at] || {}).code);
      if (!changed) return;
      versions = fresh;
      scrState.versions = fresh;
      versionSelect.innerHTML = fresh.length
        ? fresh.map((version) => `<option value="${esc(version.code)}">${esc(version.name)}${version.code ? ` (${esc(version.code)})` : ""}</option>`).join("")
        : '<option value="">No Scripture imported</option>';
      versionSelect.value = scrState.version ? scrState.version.code : "";
      scrRenderBooks();
    } catch (error) { /* keep the current list */ }
  });

  /* ---- Standard / Browser switch ---------------------------------------- */
  qs("#scr-modes")?.addEventListener("click", (evt) => {
    const button = evt.target.closest("[data-scr-mode]");
    if (button) scrSetView(button.dataset.scrMode);
  });

  /* ---- breadcrumbs ------------------------------------------------------- */
  qs("#scr-crumb-books")?.addEventListener("click", () => {
    if (scrState.view !== "standard") return;
    scrState.book = null;
    scrState.chapter = null;
    scrState.verses = [];
    scrState.selected.clear();
    scrState.anchor = null;
    scrState.mode = "chapter";
    scrRenderBooks();
    scrRenderChapters();
    scrRenderCrumbs();
    scrRenderFooter();
    scrSetStage("books");
  });
  qs("#scr-crumb-book")?.addEventListener("click", () => {
    if (scrState.view !== "standard" || !scrState.book) return;
    scrRenderChapters();
    scrRenderCrumbs();
    scrSetStage("chapters");
  });
  qs("#scr-crumb-chapter")?.addEventListener("click", () => {
    if (scrState.view !== "standard" || !scrState.chapter) return;
    scrRenderCrumbs();
    scrSetStage("reader");
  });

  /* ---- books: filter, testament, pick ------------------------------------ */
  qs("#scr-book-filter")?.addEventListener("input", (evt) => {
    scrState.filter = evt.target.value;
    scrRenderBooks();
  });
  qs("#scr-testament")?.addEventListener("click", (evt) => {
    const button = evt.target.closest("[data-testament]");
    if (!button) return;
    scrState.testament = button.dataset.testament;
    qsa("#scr-testament button").forEach((other) => other.classList.toggle("on", other === button));
    scrRenderBooks();
  });
  qs("#scr-book-list")?.addEventListener("click", (evt) => {
    const button = evt.target.closest("[data-book]");
    if (!button || button.disabled) return;
    const book = scrBookByNumber(Number(button.dataset.book));
    if (!book) return;
    if (scrState.view === "standard") {
      scrState.book = book;
      scrState.chapter = null;
      scrState.verses = [];
      scrState.selected.clear();
      scrState.anchor = null;
      scrState.mode = "chapter";
      scrRenderBooks();
      scrRenderChapters();
      scrRenderCrumbs();
      scrRenderFooter();
      scrSetStage("chapters");
      return;
    }
    const chapters = scrState.outline.get(book.number) || [];
    const chapter = chapters.includes(scrState.chapter) ? scrState.chapter : chapters[0];
    if (chapter) scrLoadChapter(book, chapter);
  });

  /* ---- chapters --------------------------------------------------------- */
  qs("#scr-chapter-grid")?.addEventListener("click", (evt) => {
    const button = evt.target.closest("[data-chapter]");
    if (!button || button.disabled || !scrState.book) return;
    scrLoadChapter(scrState.book, Number(button.dataset.chapter));
  });

  /* ---- verses: select --------------------------------------------------- */
  qs("#scr-verses")?.addEventListener("click", (evt) => {
    const row = evt.target.closest(".scr-verse");
    if (!row) return;
    if (scrState.mode === "search") {
      const book = scrBookByNumber(Number(row.dataset.book));
      if (book) scrLoadChapter(book, Number(row.dataset.chapter), { verse: Number(row.dataset.verse) });
      return;
    }
    scrSelect(Number(row.dataset.index), evt);
  });

  /* ---- chapter arrows --------------------------------------------------- */
  const step = (dir) => {
    const at = scrState.flat.findIndex((item) =>
      scrState.book && item.book.number === scrState.book.number && item.chapter === scrState.chapter);
    const next = scrState.flat[at + dir];
    if (next) scrLoadChapter(next.book, next.chapter);
  };
  qs("#scr-prev")?.addEventListener("click", () => step(-1));
  qs("#scr-next")?.addEventListener("click", () => step(1));

  /* ---- search ----------------------------------------------------------- */
  qs("#scr-search")?.addEventListener("keydown", (evt) => {
    if (evt.key === "Enter") {
      evt.preventDefault();
      scrSearch();
    }
  });

  /* ---- recent passages --------------------------------------------------- */
  qs("#scr-history")?.addEventListener("click", () => scrToggleHistory());
  qs("#scr-recent-clear")?.addEventListener("click", scrClearHistory);
  qs("#scr-recent-list")?.addEventListener("click", (evt) => {
    const button = evt.target.closest("[data-history-book]");
    if (!button) return;
    const book = scrBookByNumber(Number(button.dataset.historyBook));
    const verse = Number(button.dataset.historyVerse) || undefined;
    if (book) scrLoadChapter(book, Number(button.dataset.historyChapter), { verse });
    scrToggleHistory(false);
  });

  /* ---- footer actions --------------------------------------------------- */
  qs("#scr-clear")?.addEventListener("click", () => {
    scrState.selected.clear();
    scrState.anchor = null;
    scrPaintSelection();
  });
  qs("#scr-add")?.addEventListener("click", () => scrAct("add"));
  qs("#scr-send")?.addEventListener("click", () => scrAct("send"));
  qs("#scr-present")?.addEventListener("click", () => scrAct("send"));

  /* the palette button opens the floating formatting panel */
  bindScriptureFormat();

  /* ---- boot: default (or remembered) version and passage ----------------- */
  if (versions.length) {
    const last = scrReadJson(SCR_LAST_KEY, null);
    const preferred = (last && versions.find((version) => version.code === last.version))
      || versions.find((version) => version.is_default)
      || versions[0];
    await scrSetVersion(preferred);
  } else {
    const host = qs("#scr-verses");
    if (host) host.innerHTML = '<div class="scr-empty"><b>No Scripture imported yet.</b><br>Import a Bible version in Scripture.</div>';
    scrRenderCrumbs();
  }
}

/* ------------------------------------------- Scripture Formatting panel --
   The floating panel opened from the palette button: typography, colour,
   backdrop, alignment and verse display for the projected passage. It edits
   a draft and only writes it to /api/settings when Apply is pressed; the
   output windows poll those settings, so the projector follows within a
   second. The live preview inside the panel mirrors the choices. */

const SCRIPTURE_TEXT_SWATCHES = [
  "#ffffff", "#000000", "#d9d9d9", "#ffe066", "#ffb84d",
  "#ff6b6b", "#6fd08c", "#48d6f5", "#5a8dee", "#a06bfa",
];
const SCRIPTURE_SIZE_STEPS = [48, 56, 64, 72, 84, 96, 102, 108, 120, 136, 152, 180, 220];
const SCRIPTURE_GRADIENTS = [
  "radial-gradient(120% 120% at 50% 28%, #f6c667 0%, #c26a35 34%, #5e2244 66%, #1a0a1e 100%)",
  "linear-gradient(135deg, #b26b3f 0%, #6a3d6e 55%, #251a3a 100%)",
  "linear-gradient(160deg, #0b1026 0%, #102a43 45%, #0f4c4c 100%)",
  "linear-gradient(140deg, #123c3a 0%, #1f6f5f 55%, #2c8a6a 100%)",
  "linear-gradient(135deg, #6b1335 0%, #a32850 55%, #d05070 100%)",
  "linear-gradient(140deg, #15321c 0%, #2e5e2a 50%, #6b7d2a 100%)",
  "linear-gradient(135deg, #1d1608 0%, #4a3510 50%, #7d5a18 100%)",
  "linear-gradient(150deg, #071a33 0%, #123a66 55%, #1d5a8a 100%)",
  "linear-gradient(140deg, #1a2410 0%, #3a4a1a 55%, #5c6b22 100%)",
  "linear-gradient(135deg, #2a1038 0%, #4a1d5e 55%, #6b2a7d 100%)",
  "linear-gradient(135deg, #3a1a24 0%, #6a2a3a 55%, #8a3a4a 100%)",
  "linear-gradient(140deg, #0c2a24 0%, #14453a 55%, #1d5c4a 100%)",
  "linear-gradient(135deg, #0a1226 0%, #12224a 55%, #1a3466 100%)",
  "linear-gradient(135deg, #3a3f45 0%, #6b727a 55%, #9aa2ab 100%)",
  "linear-gradient(135deg, #2a0a0a 0%, #5a1414 55%, #8a2020 100%)",
  "linear-gradient(140deg, #06222a 0%, #0c3a44 55%, #14525e 100%)",
  "linear-gradient(135deg, #24102e 0%, #3e1a4a 55%, #5a2a66 100%)",
  "linear-gradient(140deg, #0e2410 0%, #1a3a1a 55%, #2a5226 100%)",
  "linear-gradient(135deg, #101014 0%, #202028 55%, #34343e 100%)",
];
/* Legacy named outlines stay readable; new values are pixel widths. */
const SCRIPTURE_OUTLINE_PX = { none: 0, thin: 8, medium: 16, thick: 24 };
function scrFmtOutlinePx(value) {
  if (SCRIPTURE_OUTLINE_PX[value] !== undefined) return SCRIPTURE_OUTLINE_PX[value];
  const px = parseFloat(value);
  return Number.isFinite(px) ? px : 0;
}
/* 102px sample type: a 24px stroke reads as ~0.1em on the projector. */
function scrFmtOutlineEm(value) { return scrFmtOutlinePx(value) / 240; }

let scrFmtDraft = null;
let scrFmtFonts = [];
let scrFmtDrag = null;
let scrFmtMedia = null; /* cached image backgrounds for the Media picker */

function scrFmtQuote(family) {
  const clean = String(family || "").replace(/["\\]/g, "").trim();
  return clean ? `"${clean}", sans-serif` : "";
}

function scrFmtShortBg(value) {
  if (!value) return "Default";
  if (value.startsWith("#")) return value;
  if (value.includes("gradient")) return "Gradient";
  if (value.includes("url(")) return "Image";
  return value.length > 34 ? `${value.slice(0, 31)}…` : value;
}

function scrFmtSegs(key) {
  return qsa(`.scr-fmt-seg[data-fmt="${key}"] button`, qs("#scr-format-overlay"));
}

function scrFmtPaintSeg(key, value) {
  scrFmtSegs(key).forEach((button) => {
    button.classList.toggle("on", button.dataset.value === String(value));
  });
}

function scrFmtFillFonts() {
  const select = qs("#scr-fmt-font");
  if (!select) return;
  const families = [...new Set(scrFmtFonts.filter(Boolean))];
  select.innerHTML =
    '<option value="">Default font</option>' +
    families.map((family) => `<option value="${esc(family)}" style="font-family:'${esc(family.replace(/'/g, ""))}',sans-serif">${esc(family)}</option>`).join("");
}

function scrFmtFillSizes(current) {
  const select = qs("#scr-fmt-size");
  if (!select) return;
  const size = Number(current) || 48;
  const steps = [...new Set([...SCRIPTURE_SIZE_STEPS, size])].sort((a, b) => a - b);
  select.innerHTML = steps.map((n) => `<option value="${n}">${n}px</option>`).join("");
}

/* Background choices reuse the app's saved colour / gradient palette. */
function scrFmtBgItems() {
  let saved = [];
  try { saved = typeof loadBgColors === "function" ? loadBgColors() : []; } catch (error) { saved = []; }
  const items = saved.map((entry) => ({
    label: entry.name || entry.id,
    css: typeof bgColorCss === "function" ? bgColorCss(entry) : entry.value || "",
  })).filter((item) => item.css);
  if (items.length) return items.slice(0, 14);
  return ["#000000", "#1a1a1a", "#0b1026", "#1e3a8a", "#0f4c4c", "#6b1026", "#4a1d4a", "#f5efdc"]
    .map((css) => ({ label: css, css }));
}

function scrFmtRenderBgSwatches() {
  const host = qs("#scr-fmt-bg-swatches");
  if (!host || !scrFmtDraft) return;
  const items = scrFmtBgItems();
  host.innerHTML =
    items.map((item, index) => {
      const on = scrFmtDraft.background && scrFmtDraft.background === item.css ? " on" : "";
      return `<button type="button" class="scr-fmt-swatch${on}" data-bg-index="${index}"
        title="${esc(item.label)}" style="background:${esc(item.css)}"></button>`;
    }).join("") +
    '<button type="button" class="scr-fmt-swatch add" id="scr-fmt-bg-add" title="Custom colour">+</button>';
  qsa("[data-bg-index]", host).forEach((button) => {
    button.addEventListener("click", () => {
      const item = items[Number(button.dataset.bgIndex)];
      if (item) scrFmtSetBackground(item.css);
    });
  });
  qs("#scr-fmt-bg-add")?.addEventListener("click", () => qs("#scr-fmt-bg-color")?.click());
}

function scrFmtRenderColorSwatches() {
  const host = qs("#scr-fmt-color-swatches");
  if (!host || !scrFmtDraft) return;
  const current = String(scrFmtDraft.color || "").toLowerCase();
  host.innerHTML =
    SCRIPTURE_TEXT_SWATCHES.map((color) =>
      `<button type="button" class="scr-fmt-swatch${current === color ? " on" : ""}"
        data-text-color="${color}" title="${color}" style="background:${color}"></button>`
    ).join("") +
    '<button type="button" class="scr-fmt-swatch add" id="scr-fmt-color-add" title="Custom colour">+</button>';
  qsa("[data-text-color]", host).forEach((button) => {
    button.addEventListener("click", () => scrFmtSetColor(button.dataset.textColor));
  });
  qs("#scr-fmt-color-add")?.addEventListener("click", () => qs("#scr-fmt-color")?.click());
}

function scrFmtSetBackground(css) {
  if (!scrFmtDraft) return;
  scrFmtDraft.background = css || "";
  scrFmtDraft.bgTouched = true;
  const input = qs("#scr-fmt-bg-color");
  if (input && /^#[0-9a-f]{6}$/i.test(css || "")) input.value = css;
  scrFmtRenderBgSwatches();
  const gradientPop = qs("#scr-fmt-gradient-pop");
  if (gradientPop && !gradientPop.hidden) scrFmtRenderGradients();
  scrFmtRender();
}

function scrFmtSetColor(color) {
  if (!scrFmtDraft) return;
  scrFmtDraft.color = color || "#ffffff";
  const input = qs("#scr-fmt-color");
  if (input && /^#[0-9a-f]{6}$/i.test(scrFmtDraft.color)) input.value = scrFmtDraft.color;
  scrFmtRenderColorSwatches();
  scrFmtRender();
}

/* Paint the live preview from the draft. */
function scrFmtRender() {
  const draft = scrFmtDraft;
  if (!draft) return;
  const preview = qs("#scr-format-preview");
  const bg = qs("#scr-format-preview-bg");
  const words = qs("#scr-format-preview-words");
  const ref = qs("#scr-format-preview-ref");

  if (bg) {
    bg.style.background = draft.background || "radial-gradient(120% 120% at 50% 30%, #23262f 0%, #0c0e13 72%)";
    bg.style.backgroundSize = "cover";
    bg.style.backgroundPosition = "center";
  }
  if (words && preview) {
    const scale = (preview.clientWidth || 420) / 1920;
    words.textContent = caseText("For God so loved the world. He gave his only Son.", draft.case);
    words.style.fontSize = `${Math.max(10, Math.round(draft.size * scale))}px`;
    words.style.fontFamily = scrFmtQuote(draft.font);
    words.style.color = draft.color;
    words.style.textAlign = draft.align || "center";
    words.style.alignItems =
      draft.position === "top" ? "flex-start" : draft.position === "bottom" ? "flex-end" : "center";
    words.style.textShadow = scriptureShadowCss({
      scripture_shadow: draft.shadow,
      scripture_glow: draft.glow,
      scripture_glow_color: draft.glowColor,
    });
    words.style.webkitTextStroke = `${scrFmtOutlineEm(draft.outline)}em ${draft.strokeColor || "#000000"}`;
    words.style.paintOrder = "stroke fill";
  }
  if (ref) {
    ref.textContent = draft.hideVersion ? "Joshua 11:5" : "Joshua 11:5 (KJV)";
    ref.className = `scr-format-preview-ref ${draft.refAlign === "inherit" ? draft.align : draft.refAlign} ${draft.headPosition === "top" ? "top" : "bottom"}`;
  }

  const bgChip = qs("#scr-fmt-bg-chip");
  if (bgChip) bgChip.style.background = draft.background || "var(--panel-3)";
  const bgHex = qs("#scr-fmt-bg-hex");
  if (bgHex) bgHex.textContent = scrFmtShortBg(draft.background);
  const colorChip = qs("#scr-fmt-color-chip");
  if (colorChip) colorChip.style.background = draft.color;
  const colorHex = qs("#scr-fmt-color-hex");
  if (colorHex) colorHex.textContent = draft.color;
  const strokeChip = qs("#scr-fmt-stroke-chip");
  if (strokeChip) strokeChip.style.background = draft.strokeColor || "#000000";
  const strokeHex = qs("#scr-fmt-stroke-hex");
  if (strokeHex) strokeHex.textContent = draft.strokeColor || "#000000";
  const glowChip = qs("#scr-fmt-glow-chip");
  if (glowChip) glowChip.style.background = draft.glowColor || "#ffffff";
  const glowHex = qs("#scr-fmt-glow-hex");
  if (glowHex) glowHex.textContent = draft.glowColor || "#ffffff";
  scrFmtPaintBgButtons();
  const summary = qs("#scr-format-summary");
  if (summary) summary.textContent = `${draft.font || "Default font"}, ${draft.size}px`;
}

/* The Gradient / Media buttons light up when the draft background is one. */
function scrFmtPaintBgButtons() {
  const bg = (scrFmtDraft && scrFmtDraft.background) || "";
  qs("#scr-fmt-bg-gradient")?.classList.toggle("on", bg.includes("gradient"));
  qs("#scr-fmt-bg-media")?.classList.toggle("on", bg.includes("url("));
}

function scrFmtRenderGradients() {
  const host = qs("#scr-fmt-gradient-pop");
  if (!host || !scrFmtDraft) return;
  host.innerHTML = SCRIPTURE_GRADIENTS.map((css, index) =>
    `<button type="button" class="scr-fmt-gradient${scrFmtDraft.background === css ? " on" : ""}"
      data-gradient-index="${index}" title="Gradient ${index + 1}" style="background:${css}"></button>`
  ).join("");
  qsa("[data-gradient-index]", host).forEach((tile) => {
    tile.addEventListener("click", () => {
      scrFmtSetBackground(SCRIPTURE_GRADIENTS[Number(tile.dataset.gradientIndex)]);
    });
  });
}

async function scrFmtLoadMedia() {
  const pop = qs("#scr-fmt-media-pop");
  if (!pop) return;
  pop.hidden = false;
  if (scrFmtMedia) {
    scrFmtPaintMedia();
    return;
  }
  pop.innerHTML = '<div class="scr-fmt-media-hint">Loading backgrounds…</div>';
  try {
    const data = await TPH.get("/api/backgrounds?source=library&kind=image");
    scrFmtMedia = (data.backgrounds || []).filter((bg) => bg && bg.media_type === "image" && bg.url);
  } catch (error) {
    scrFmtMedia = [];
  }
  scrFmtPaintMedia();
}

function scrFmtPaintMedia() {
  const pop = qs("#scr-fmt-media-pop");
  if (!pop) return;
  pop.innerHTML = scrFmtMedia.length
    ? scrFmtMedia.slice(0, 24).map((bg) =>
        `<button type="button" class="scr-fmt-media-tile" data-media-url="${esc(bg.url)}"
          title="${esc(bg.name || "Background")}" style="background-image:url('${esc(bg.url)}')"></button>`
      ).join("")
    : '<div class="scr-fmt-media-hint">No image backgrounds in the library yet.</div>';
  qsa("[data-media-url]", pop).forEach((tile) => {
    tile.addEventListener("click", () => {
      scrFmtSetBackground(`url('${tile.dataset.mediaUrl}') center / cover no-repeat`);
      pop.hidden = true;
    });
  });
}

async function openScriptureFormat() {
  const overlay = qs("#scr-format-overlay");
  if (!overlay) return;
  let prefs = {};
  try {
    prefs = (await TPH.get("/api/settings")).settings || {};
  } catch (error) { /* keep the built-in defaults */ }
  try {
    const installed = typeof loadSystemFonts === "function"
      ? await loadSystemFonts()
      : [...SYSTEM_FONTS];
    const imported = ((await TPH.get("/api/fonts")).fonts || []).map((font) => font.family);
    scrFmtFonts = [...installed, ...imported.filter((family) => !installed.includes(family))];
  } catch (error) {
    scrFmtFonts = typeof loadSystemFonts === "function"
      ? await loadSystemFonts().catch(() => [...SYSTEM_FONTS])
      : [...SYSTEM_FONTS];
  }

  let storedBg = "";
  try { storedBg = window.localStorage.getItem("tph-bg-color") || ""; } catch (error) { /* optional */ }
  const size = Number(prefs.font_size_bible) || 48;
  scrFmtDraft = {
    background: prefs.scripture_background || storedBg || "",
    bgTouched: false,
    font: prefs.scripture_font || "",
    size,
    color: prefs.scripture_text_color || "#ffffff",
    align: prefs.text_align_bible || "center",
    refAlign: prefs.bible_head_align || "inherit",
    shadow: prefs.scripture_shadow || "soft",
    glow: prefs.scripture_glow || "none",
    glowColor: prefs.scripture_glow_color || "#ffffff",
    outline: prefs.scripture_outline || "0px",
    strokeColor: prefs.scripture_stroke_color || "#000000",
    maxLines: Number(prefs.scripture_max_lines) || 0,
    hideVersion: !!prefs.scripture_hide_version,
    showNumbers: prefs.scripture_show_verse_numbers !== false,
    case: SCRIPTURE_CASE_MODES.includes(prefs.scripture_case) ? prefs.scripture_case : "original",
    position: ["top", "center", "bottom"].includes(prefs.text_position_bible) ? prefs.text_position_bible : "center",
    headPosition: prefs.bible_head_position === "bottom" ? "bottom" : "top",
  };

  scrFmtFillFonts();
  scrFmtFillSizes(size);
  const set = (selector, value) => { const el = qs(selector); if (el) el.value = value; };
  set("#scr-fmt-font", scrFmtDraft.font);
  set("#scr-fmt-size", String(size));
  set("#scr-fmt-color", scrFmtDraft.color);
  const outlinePx = `${scrFmtOutlinePx(scrFmtDraft.outline)}px`;
  const outlineSelect = qs("#scr-fmt-outline");
  if (outlineSelect && ![...outlineSelect.options].some((option) => option.value === outlinePx)) {
    outlineSelect.add(new Option(outlinePx, outlinePx));
  }
  set("#scr-fmt-outline", outlinePx);
  set("#scr-fmt-stroke-color", scrFmtDraft.strokeColor);
  set("#scr-fmt-glow-color", scrFmtDraft.glowColor);
  set("#scr-fmt-max-lines", String(scrFmtDraft.maxLines));
  const hideVersion = qs("#scr-fmt-hide-version");
  if (hideVersion) hideVersion.checked = scrFmtDraft.hideVersion;
  const verseNumbers = qs("#scr-fmt-verse-numbers");
  if (verseNumbers) verseNumbers.checked = scrFmtDraft.showNumbers;
  scrFmtPaintSeg("align", scrFmtDraft.align);
  scrFmtPaintSeg("refAlign", scrFmtDraft.refAlign === "inherit" ? "" : scrFmtDraft.refAlign);
  scrFmtPaintSeg("shadow", scrFmtDraft.shadow);
  scrFmtPaintSeg("glow", scrFmtDraft.glow);
  scrFmtPaintSeg("case", scrFmtDraft.case);
  scrFmtPaintSeg("position", scrFmtDraft.position);
  scrFmtPaintSeg("headPos", scrFmtDraft.headPosition);
  scrFmtRenderBgSwatches();
  scrFmtRenderColorSwatches();
  scrFmtRenderGradients();

  overlay.hidden = false;
  document.body.classList.add("scr-format-open");
  /* after unhiding: the preview scales its type from its real width */
  scrFmtRender();
}

function closeScriptureFormat() {
  const overlay = qs("#scr-format-overlay");
  if (!overlay) return;
  overlay.hidden = true;
  document.body.classList.remove("scr-format-open");
  const pop = qs("#scr-fmt-media-pop");
  if (pop) pop.hidden = true;
  scrFmtDrag = null;
  const panel = qs("#scr-format-panel");
  if (panel) panel.style.transform = "";
}

async function applyScriptureFormat() {
  const draft = scrFmtDraft;
  if (!draft) return;
  const payload = {
    font_size_bible: Number(draft.size) || 48,
    text_align_bible: draft.align,
    bible_head_align: draft.refAlign || "inherit",
    scripture_font: draft.font || "",
    scripture_text_color: draft.color,
    scripture_shadow: draft.shadow,
    scripture_glow: draft.glow,
    scripture_glow_color: draft.glowColor,
    scripture_outline: draft.outline,
    scripture_stroke_color: draft.strokeColor,
    scripture_max_lines: Number(draft.maxLines) || 0,
    scripture_hide_version: !!draft.hideVersion,
    scripture_show_verse_numbers: !!draft.showNumbers,
    scripture_case: draft.case,
    text_position_bible: draft.position,
    bible_head_position: draft.headPosition,
  };
  /* untouched background: keep whatever the general background is */
  if (draft.bgTouched) payload.scripture_background = draft.background || "";
  const button = qs("#scr-format-apply");
  if (button) button.disabled = true;
  try {
    await TPH.patch("/api/settings", payload);
    toast("Scripture formatting applied to the output.", "ok");
  } catch (error) {
    fail(error);
  } finally {
    if (button) button.disabled = false;
  }
}

function scrFmtInitDrag() {
  const head = qs("#scr-format-drag");
  const panel = qs("#scr-format-panel");
  if (!head || !panel) return;
  head.addEventListener("pointerdown", (evt) => {
    if (evt.target.closest("button")) return;
    scrFmtDrag = { x: evt.clientX, y: evt.clientY, dx: 0, dy: 0 };
    try { head.setPointerCapture(evt.pointerId); } catch (error) { /* keep dragging */ }
  });
  head.addEventListener("pointermove", (evt) => {
    if (!scrFmtDrag) return;
    scrFmtDrag.dx = evt.clientX - scrFmtDrag.x;
    scrFmtDrag.dy = evt.clientY - scrFmtDrag.y;
    panel.style.transform = `translate(${scrFmtDrag.dx}px, ${scrFmtDrag.dy}px)`;
  });
  const end = () => { scrFmtDrag = null; };
  head.addEventListener("pointerup", end);
  head.addEventListener("pointercancel", end);
}

/* Wires the panel once per page. It is opened from the Scripture toolbar and
   from a Scripture row's pencil in the Service List, so it must work on the
   control screen too, where the Scripture page (its markup parent) is hidden.
   Moving it under <body> keeps it visible there. */
function bindScriptureFormat() {
  const overlay = qs("#scr-format-overlay");
  if (!overlay || overlay.dataset.bound) return;
  overlay.dataset.bound = "1";
  if (overlay.parentElement !== document.body) document.body.appendChild(overlay);
  qs("#scr-format-btn")?.addEventListener("click", openScriptureFormat);
  qs("#scr-format-close")?.addEventListener("click", closeScriptureFormat);
  overlay.addEventListener("click", (evt) => {
    if (evt.target === overlay) {
      closeScriptureFormat();
      return;
    }
    const segment = evt.target.closest(".scr-fmt-seg button");
    if (segment && scrFmtDraft) {
      const key = segment.closest(".scr-fmt-seg").dataset.fmt;
      const value = segment.dataset.value;
      if (key === "align") scrFmtDraft.align = value;
      else if (key === "refAlign") scrFmtDraft.refAlign = value;
      else if (key === "shadow") scrFmtDraft.shadow = value;
      else if (key === "glow") scrFmtDraft.glow = value;
      else if (key === "position") scrFmtDraft.position = value;
      else if (key === "headPos") scrFmtDraft.headPosition = value;
      else if (key === "case") {
        scrFmtDraft.case = value;
        /* the case applies everywhere at once (reader, minis, projector),
           so save it on the spot like the two verse-display switches */
        setScriptureCase(value);
        TPH.patch("/api/settings", { scripture_case: value })
          .then(() => { if (typeof refreshMiniPrefs === "function") refreshMiniPrefs(); })
          .catch(fail);
      }
      scrFmtPaintSeg(key, value);
      scrFmtRender();
    }
  });
  document.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape" && !overlay.hidden) {
      evt.preventDefault();
      closeScriptureFormat();
    }
  });
  window.addEventListener("resize", () => { if (!overlay.hidden) scrFmtRender(); });

  qs("#scr-fmt-font")?.addEventListener("change", (evt) => {
    if (!scrFmtDraft) return;
    scrFmtDraft.font = evt.target.value;
    scrFmtRender();
  });
  qs("#scr-fmt-size")?.addEventListener("change", (evt) => {
    if (!scrFmtDraft) return;
    scrFmtDraft.size = Number(evt.target.value) || 48;
    scrFmtRender();
  });
  qs("#scr-fmt-outline")?.addEventListener("change", (evt) => {
    if (!scrFmtDraft) return;
    scrFmtDraft.outline = evt.target.value;
    scrFmtRender();
  });
  qs("#scr-fmt-max-lines")?.addEventListener("change", (evt) => {
    if (!scrFmtDraft) return;
    scrFmtDraft.maxLines = Number(evt.target.value) || 0;
  });
  qs("#scr-fmt-hide-version")?.addEventListener("change", (evt) => {
    if (!scrFmtDraft) return;
    scrFmtDraft.hideVersion = evt.target.checked;
    scrFmtRender();
    /* these two toggles only affect the live output, so save them at once:
       flipping the switch used to look on while the output kept the old
       setting until “Apply to Output” was pressed. Refresh the control
       screen's prefs as soon as the save lands so its own Preview/minis
       repaint from the saved value, not the next 3 s poll. */
    TPH.patch("/api/settings", { scripture_hide_version: scrFmtDraft.hideVersion })
      .then(() => { if (typeof refreshMiniPrefs === "function") refreshMiniPrefs(); })
      .catch(fail);
  });
  qs("#scr-fmt-verse-numbers")?.addEventListener("change", (evt) => {
    if (!scrFmtDraft) return;
    scrFmtDraft.showNumbers = evt.target.checked;
    scrFmtRender();
    TPH.patch("/api/settings", { scripture_show_verse_numbers: scrFmtDraft.showNumbers })
      .then(() => { if (typeof refreshMiniPrefs === "function") refreshMiniPrefs(); })
      .catch(fail);
  });
  qs("#scr-fmt-color")?.addEventListener("input", (evt) => scrFmtSetColor(evt.target.value));
  qs("#scr-fmt-stroke-color")?.addEventListener("input", (evt) => {
    if (!scrFmtDraft) return;
    scrFmtDraft.strokeColor = evt.target.value;
    scrFmtRender();
  });
  qs("#scr-fmt-glow-color")?.addEventListener("input", (evt) => {
    if (!scrFmtDraft) return;
    scrFmtDraft.glowColor = evt.target.value;
    scrFmtRender();
  });
  qs("#scr-fmt-bg-color")?.addEventListener("input", (evt) => scrFmtSetBackground(evt.target.value));
  qs("#scr-fmt-bg-clear")?.addEventListener("click", () => scrFmtSetBackground(""));
  qs("#scr-fmt-bg-gradient")?.addEventListener("click", () => {
    const pop = qs("#scr-fmt-gradient-pop");
    if (!pop) return;
    const mediaPop = qs("#scr-fmt-media-pop");
    if (mediaPop) mediaPop.hidden = true;
    if (pop.hidden) {
      pop.hidden = false;
      scrFmtRenderGradients();
    } else {
      pop.hidden = true;
    }
  });
  qs("#scr-fmt-bg-media")?.addEventListener("click", () => {
    const pop = qs("#scr-fmt-media-pop");
    if (!pop) return;
    const gradientPop = qs("#scr-fmt-gradient-pop");
    if (gradientPop) gradientPop.hidden = true;
    if (pop.hidden) scrFmtLoadMedia();
    else pop.hidden = true;
  });
  qs("#scr-format-apply")?.addEventListener("click", applyScriptureFormat);
  scrFmtInitDrag();
}

/* ======================================================= Stage Display == */

function mountStageSettingsPage() {
  const page = qs("#stage-settings-page");
  if (!page) return;
  document.body.classList.add("stage-settings-mode");
  setNavActive("nav-stage");
  page.hidden = false;

  /* the live stage view loads only when this panel is actually opened */
  const preview = qs("#stage-preview-iframe");
  if (preview && preview.dataset.src) preview.src = preview.dataset.src;

  const set = stageSettings();

  /* font size: the segmented buttons save on every press */
  const segButtons = qsa("[data-stage-font]", page);
  segButtons.forEach((button) => {
    button.classList.toggle("on", button.dataset.stageFont === set.font);
    button.addEventListener("click", () => {
      saveStageSettings({ font: button.dataset.stageFont });
      segButtons.forEach((other) => other.classList.toggle("on", other === button));
    });
  });

  /* lyric size slider */
  const lyric = qs("#stage-page-lyric-size");
  const lyricValue = qs("#stage-page-lyric-val");
  if (lyric) {
    lyric.value = String(Number(set.lyricSize) || 60);
    if (lyricValue) lyricValue.textContent = lyric.value;
    if (typeof paintSlider === "function") paintSlider(lyric);
    lyric.addEventListener("input", () => {
      const value = Math.max(24, Math.min(140, Number(lyric.value) || 60));
      if (lyricValue) lyricValue.textContent = String(value);
      saveStageSettings({ lyricSize: value });
    });
  }

  const lyricsCase = qs("#stage-page-lyrics-case");
  if (lyricsCase) {
    lyricsCase.value = set.lyricsCase;
    lyricsCase.addEventListener("change", (evt) => saveStageSettings({ lyricsCase: evt.target.value }));
  }

  /* scripture size slider + case */
  const scripture = qs("#stage-page-scripture-size");
  const scriptureValue = qs("#stage-page-scripture-val");
  if (scripture) {
    scripture.value = String(Number(set.scriptureSize) || 60);
    if (scriptureValue) scriptureValue.textContent = scripture.value;
    if (typeof paintSlider === "function") paintSlider(scripture);
    scripture.addEventListener("input", () => {
      const value = Math.max(24, Math.min(140, Number(scripture.value) || 60));
      if (scriptureValue) scriptureValue.textContent = String(value);
      saveStageSettings({ scriptureSize: value });
    });
  }

  const scriptureCase = qs("#stage-page-scripture-case");
  if (scriptureCase) {
    scriptureCase.value = set.scriptureCase;
    scriptureCase.addEventListener("change", (evt) => saveStageSettings({ scriptureCase: evt.target.value }));
  }

  /* ---- layout, panel toggles, opacity and text scale --------------------- */
  const layout = qs("#stage-page-layout");
  const STAGE_TOGGLES = [
    ["showClock", "#stage-page-opt-clock"],
    ["showTimer", "#stage-page-opt-timer"],
    ["showCounter", "#stage-page-opt-counter"],
    ["showNext", "#stage-page-opt-next"],
    ["showLabels", "#stage-page-opt-labels"],
    ["showNotes", "#stage-page-opt-notes"],
  ];
  const paintStageToggles = (current) => {
    STAGE_TOGGLES.forEach(([key, selector]) => {
      const box = qs(selector);
      if (box) box.checked = !!current[key];
    });
  };
  if (layout) {
    layout.value = STAGE_LAYOUTS.some(([id]) => id === set.layout) ? set.layout : "classic";
    paintStageToggles(set);
    layout.addEventListener("change", () => {
      const preset = STAGE_LAYOUT_PRESETS[layout.value] || {};
      paintStageToggles(saveStageSettings({ layout: layout.value, ...preset }));
    });
  }
  STAGE_TOGGLES.forEach(([key, selector]) => {
    qs(selector)?.addEventListener("change", (evt) => {
      saveStageSettings({ [key]: evt.target.checked });
      /* a hand-edited panel list is a custom layout, not the preset */
      if (layout && layout.value !== "custom") {
        layout.value = "custom";
        saveStageSettings({ layout: "custom" });
      }
    });
  });
  [
    ["#stage-page-bg-opacity", "#stage-page-bg-val", "bgOpacity"],
    ["#stage-page-scale", "#stage-page-scale-val", "textScale"],
  ].forEach(([id, labelId, key]) => {
    const input = qs(id);
    const label = qs(labelId);
    if (!input) return;
    input.value = String(Number(set[key]) || 100);
    if (label) label.textContent = `${input.value}%`;
    if (typeof paintSlider === "function") paintSlider(input);
    input.addEventListener("input", () => {
      if (label) label.textContent = `${input.value}%`;
      saveStageSettings({ [key]: Number(input.value) });
    });
  });

  /* output screen list + Open (same bridge as the old dialog). Every screen
     the machine reports is offered: a spare one opens fullscreen, while the
     primary (operator) screen and the audience output's screen open as a
     window, so nothing ever covers the congregation or the control app. */
  const screenSelect = qs("#stage-page-screen");
  const extraSelect = qs("#stage-page-extra-screen");
  const extraRow = qs("#stage-page-extra-row");
  const extraList = qs("#stage-page-extra-list");
  const addBtn = qs("#stage-page-add-screen");
  const hint = qs("#stage-page-hint");
  let displays = [];
  let outputDisplay = 0;
  let mainDisplay = null;
  let screensSeen = false;
  const extras = []; /* { mark, index } for the added stage windows */

  const sizeLabel = (display) =>
    display.width && display.height ? ` — ${display.width}×${display.height}` : "";
  const tagLabel = (display) => {
    const tags = [];
    if (display.primary) tags.push("primary");
    if (Number(display.index) === Number(outputDisplay)) tags.push("main output");
    return tags.length ? ` (${tags.join(", ")})` : "";
  };
  const optionHTML = (list) =>
    list
      .map(
        (display) =>
          `<option value="${display.index}">Screen ${Number(display.index) + 1}${sizeLabel(display)}${tagLabel(display)}</option>`
      )
      .join("");

  const renderChips = () => {
    if (!extraList) return;
    if (extraRow) extraRow.hidden = !extras.length;
    extraList.innerHTML = extras
      .map(
        (extra) =>
          `<span class="stage-extra-chip" data-mark="${extra.mark}">Screen ${extra.index + 1}<button type="button" class="stage-extra-close" data-close="${extra.mark}" title="Close this stage screen" aria-label="Close stage screen on monitor ${extra.index + 1}"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button></span>`
      )
      .join("");
    qsa("[data-close]", extraList).forEach((button) => {
      button.addEventListener("click", async () => {
        const mark = button.dataset.close;
        const at = extras.findIndex((extra) => extra.mark === mark);
        if (at >= 0) extras.splice(at, 1);
        const bridge = window.pywebview && window.pywebview.api;
        if (bridge && bridge.close_marked) {
          try { await bridge.close_marked(mark); } catch (error) { /* already closed */ }
        }
        renderChips();
        renderScreens();
      });
    });
  };

  const renderScreens = () => {
    if (!screensSeen) return; /* no bridge answer yet — the defaults stand */
    const taken = extras.map((extra) => Number(extra.index));
    if (mainDisplay !== null) taken.push(Number(mainDisplay));
    const spare = displays.filter((display) => !taken.includes(Number(display.index)));
    if (screenSelect) {
      const keep = screenSelect.value;
      const saved = stageSettings().stageDisplay;
      screenSelect.innerHTML = `<option value="">Auto (detect display)</option>${optionHTML(displays)}`;
      const wanted =
        displays.find((display) => String(display.index) === keep) ||
        displays.find((display) => String(display.index) === String(saved));
      screenSelect.value = wanted ? String(wanted.index) : "";
      screenSelect.disabled = !displays.length;
    }
    if (extraSelect) {
      extraSelect.innerHTML = spare.length
        ? optionHTML(spare)
        : '<option value="">No spare display</option>';
      extraSelect.disabled = !spare.length;
    }
    if (addBtn) addBtn.disabled = !spare.length;
    if (hint) {
      hint.textContent = !displays.length
        ? "No display detected — check Windows display settings, then reopen this page."
        : spare.length
          ? "A private view for the worship leader. A spare screen opens fullscreen; the primary or main-output screen opens as a window."
          : "Every screen already shows a stage view. Close one with × to free it up.";
    }
  };

  const loadScreens = async () => {
    const bridge = window.pywebview && window.pywebview.api;
    if (!bridge || !bridge.list_displays) return;
    try {
      const [data, output] = await Promise.all([bridge.list_displays(), mainOutputDisplay()]);
      displays = (data && data.displays) || [];
      outputDisplay = Number(output) || 0;
      screensSeen = true;
      renderScreens();
    } catch (error) { /* keep the default option */ }
  };
  /* pywebview injects its bridge after the page has settled, so the first
     call here finds nothing on a cold load — re-pick the screens when the
     bridge announces itself (otherwise detection never happens at all). */
  loadScreens();
  window.addEventListener("pywebviewready", loadScreens, { once: true });

  qs("#stage-page-open")?.addEventListener("click", async () => {
    const value = screenSelect ? screenSelect.value : "";
    if (value !== "") saveStageSettings({ stageDisplay: value });
    const landed = await openStageWindow(value === "" ? undefined : value);
    if (landed !== null && landed !== undefined) mainDisplay = Number(landed);
    renderScreens();
  });
  addBtn?.addEventListener("click", async () => {
    const value = extraSelect ? extraSelect.value : "";
    if (value === "") return;
    const index = Number(value);
    let n = 2;
    while (extras.some((extra) => extra.mark === `stage-${n}`)) n += 1;
    const mark = `stage-${n}`;
    extras.push({ mark, index });
    renderChips();
    renderScreens();
    const landed = await openStageWindow(index, mark);
    if (landed === null || landed === undefined) {
      /* no window came up (browser fallback) — give the screen back */
      const at = extras.findIndex((extra) => extra.mark === mark);
      if (at >= 0) extras.splice(at, 1);
      renderChips();
      renderScreens();
    }
  });
}
