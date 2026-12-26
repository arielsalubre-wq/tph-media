/* Lyrics tab: list them, take one live.

   The Song Editor that opens one lives in song-editor.js so the Present
   page can open it too. */

let lyricsCache = [];
/* What the search box on the Lyrics tab is filtering by ("" = everything). */
let lyricQuery = "";
/* The All / Favorites / Recent chips above the list. Favorites and the
   recently used order are personal to this machine, so they live in
   localStorage next to the other view preferences. */
let songFilter = "all";
const SONG_FAV_KEY = "tph-song-favorites";
const SONG_RECENT_KEY = "tph-song-recent";
const SONG_RECENT_MAX = 20;

function songReadIds(key) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? value.map(Number).filter((id) => id > 0) : [];
  } catch (error) {
    return [];
  }
}

function songWriteIds(key, ids) {
  try { window.localStorage.setItem(key, JSON.stringify(ids)); } catch (error) { /* optional */ }
}

function songFavorites() {
  return new Set(songReadIds(SONG_FAV_KEY));
}

function songToggleFavorite(id) {
  const favorites = songFavorites();
  if (favorites.has(id)) favorites.delete(id);
  else favorites.add(id);
  songWriteIds(SONG_FAV_KEY, [...favorites]);
}

/* Recently used = edited or added to the presentation, newest first. */
function songTouch(id) {
  const number = Number(id);
  if (!number) return;
  const list = [number, ...songReadIds(SONG_RECENT_KEY).filter((other) => other !== number)];
  songWriteIds(SONG_RECENT_KEY, list.slice(0, SONG_RECENT_MAX));
}

/* Inline icons for one song row: the cover note, the author/clock stamps and
   the four row actions (export as TXT, add to the presentation, edit,
   delete). */
const SONG_ICON = {
  note: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  user: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/></svg>',
  clock: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  export: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5"/><path d="M9 14h6"/><path d="m13 11 3 3-3 3"/></svg>',
  add: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6M14 11v6"/></svg>',
  star: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z"/></svg>',
};

/* "just now", "5m ago", "3h ago", "3d ago" … for the song's last edit. */
function timeAgo(iso) {
  if (!iso) return "";
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const mins = Math.max(0, Date.now() - then.getTime()) / 60000;
  if (mins < 1) return "just now";
  if (mins < 60) return `${Math.floor(mins)}m ago`;
  const hours = mins / 60;
  if (hours < 24) return `${Math.floor(hours)}h ago`;
  const days = hours / 24;
  if (days < 7) return `${Math.floor(days)}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

async function loadLyrics() {
  try {
    const data = await TPH.get("/api/lyrics");
    lyricsCache = data.lyrics;
    renderLyrics();
  } catch (error) {
    fail(error);
  }
}

/* Case-insensitive title order (the server also lists A → Z). */
function sortedLyrics(list) {
  return [...list].sort((a, b) =>
    String(a.title || "").localeCompare(String(b.title || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    })
  );
}

/* One search box covers everything a song is: its title, the words, the
   author and the [section] tags inside the lyrics. */
function songMatches(lyric, needle) {
  if (!needle) return true;
  return [lyric.title, lyric.author, lyric.lyrics]
    .map((value) => String(value || "").toLowerCase())
    .join("\n")
    .includes(needle);
}

function sectionCount(text) {
  /* counts [Bracketed] markers AND plain header lines ("Chorus:",
     "Verse 2" …) — the same detection services/lyrics.py does when it
     builds the slides */
  const marker = /^\s*\[[^\]]+\]\s*$/;
  const header =
    /^\s*(?:intro|outro|verse|chorus|pre[\s-]?chorus|post[\s-]?chorus|bridge|refrain|tag|interlude|instrumental|hook)(?:[\s.:\-]*\d+[a-z]?)?\s*[:.]?\s*$/i;
  const lines = (text || "").replace(/\r\n/g, "\n").split("\n");
  const count = lines.filter((line) => marker.test(line) || header.test(line)).length;
  return count || ((text || "").trim() ? 1 : 0);
}

function renderLyrics() {
  const host = qs("#lyric-list");
  if (!lyricsCache.length) {
    host.innerHTML =
      '<div class="empty"><b>No songs yet.</b><br>Press the + button to write the first one.</div>';
    return;
  }
  const needle = lyricQuery.trim().toLowerCase();
  const favorites = songFavorites();
  const recents = songReadIds(SONG_RECENT_KEY);
  let list = sortedLyrics(lyricsCache).filter((lyric) => songMatches(lyric, needle));
  if (songFilter === "favorites") list = list.filter((lyric) => favorites.has(lyric.id));
  if (songFilter === "recent") {
    list = recents.map((id) => list.find((lyric) => lyric.id === id)).filter(Boolean);
  }
  if (!list.length) {
    const message = songFilter === "favorites"
      ? "No favorite songs yet. Tap the star on a song to keep it here."
      : songFilter === "recent"
        ? "No songs used yet. Songs you edit or add to the presentation appear here."
        : `No song matches <b>${esc(lyricQuery.trim())}</b>.<br>Clear the box to see every song again.`;
    host.innerHTML = `<div class="empty">${message}</div>`;
    return;
  }
  host.innerHTML = list
    .map((lyric) => {
      const count = sectionCount(lyric.lyrics);
      const stamp = timeAgo(lyric.updated_at || lyric.created_at);
      const favorite = favorites.has(lyric.id);
      return `
    <div class="song-row" data-id="${lyric.id}">
      <span class="song-cover" aria-hidden="true">${SONG_ICON.note}</span>
      <div class="song-main">
        <div class="song-title-line">
          <h3>${esc(lyric.title)}</h3>
          ${count ? `<span class="song-count" title="${count} section${count === 1 ? "" : "s"}">${count}</span>` : ""}
        </div>
        <div class="song-meta">
          <span class="song-author" title="Author">${SONG_ICON.user}${esc(lyric.author || "Unknown")}</span>
          ${stamp ? `<span class="song-time" title="Last edited">${SONG_ICON.clock}${stamp}</span>` : ""}
        </div>
      </div>
      <div class="song-actions">
        <button class="song-act song-fav${favorite ? " on" : ""}" data-act="favorite" title="${favorite ? "Remove from favorites" : "Add to favorites"}" aria-label="Favorite" aria-pressed="${favorite}">${SONG_ICON.star}</button>
        <button class="song-act" data-act="export" title="Export song as TXT" aria-label="Export song as TXT">${SONG_ICON.export}</button>
        <button class="song-act" data-act="add" title="Add to presentation" aria-label="Add to presentation">${SONG_ICON.add}</button>
        <button class="song-act" data-act="edit" title="Edit song" aria-label="Edit song">${SONG_ICON.edit}</button>
        <button class="song-act" data-act="delete" title="Delete song" aria-label="Delete song">${SONG_ICON.trash}</button>
      </div>
    </div>`;
    })
    .join("");
}

/* Download one song as a plain .txt file (the same text the Drive export
   writes: just the lyrics, the title is the file name). */
function exportLyric(lyric) {
  const text = String(lyric.lyrics || "").trim() + "\n";
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${String(lyric.title || "song").replace(/[\\/:*?"<>|]+/g, "-").trim() || "song"}.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Song exported as TXT.");
}

/* Import songs from plain text files. The file name is the title unless the
   file starts with "Title:" / "Author:" lines; everything else is lyrics. */
function parseSongFile(name, text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let title = name.replace(/\.[^.]+$/, "").trim() || "Untitled song";
  let author = "";
  const body = [];
  for (const line of lines) {
    const meta = line.match(/^\s*(title|author)\s*:\s*(.*)$/i);
    if (meta && !body.some((row) => row.trim())) {
      if (meta[1].toLowerCase() === "title" && meta[2].trim()) title = meta[2].trim();
      if (meta[1].toLowerCase() === "author") author = meta[2].trim();
      continue;
    }
    body.push(line);
  }
  return { title, author: author || null, lyrics: body.join("\n").trim() };
}

async function importSongFiles(files) {
  let imported = 0;
  const skipped = [];
  for (const file of files) {
    try {
      const song = parseSongFile(file.name, await file.text());
      if (!song.lyrics) {
        skipped.push(file.name);
        continue;
      }
      await TPH.post("/api/lyrics", song);
      imported += 1;
    } catch (error) {
      skipped.push(file.name);
    }
  }
  if (imported) toast(`Imported ${imported} song${imported === 1 ? "" : "s"}.`);
  if (skipped.length) toast(`Skipped ${skipped.join(", ")}.`, "error");
  loadLyrics();
}

document.addEventListener("DOMContentLoaded", () => {
  loadLyrics();

  /* Search box: filter as you type, Esc clears. */
  const search = qs("#lyric-search");
  if (search) {
    search.addEventListener("input", () => {
      lyricQuery = search.value;
      renderLyrics();
    });
    search.addEventListener("keydown", (evt) => {
      if (evt.key !== "Escape") return;
      search.value = "";
      lyricQuery = "";
      renderLyrics();
    });
  }

  /* Import button feeds the hidden file picker; every picked file becomes
     one song. */
  const importButton = qs("#import-lyric");
  const importInput = qs("#lyric-import-files");
  if (importButton && importInput) {
    importButton.addEventListener("click", () => importInput.click());
    importInput.addEventListener("change", () => {
      const files = [...importInput.files];
      importInput.value = "";
      if (files.length) importSongFiles(files);
    });
  }

  on("#new-lyric", "click", () => openLyricEditor(null, loadLyrics));

  /* All / Favorites / Recent: filter the same list, the search box still
     narrows it further. */
  qs("#song-filters")?.addEventListener("click", (evt) => {
    const button = evt.target.closest("[data-filter]");
    if (!button) return;
    songFilter = button.dataset.filter;
    qsa("#song-filters button").forEach((chip) => {
      const on = chip === button;
      chip.classList.toggle("on", on);
      chip.setAttribute("aria-pressed", on ? "true" : "false");
    });
    renderLyrics();
  });

  on("#lyric-list", "click", async (evt) => {
    // evt.target is the actual button; #lyric-list is only the delegation root
    const actionEl = evt.target.closest("[data-act]");
    const card = evt.target.closest(".song-row");
    if (!actionEl || !card) return;
    const id = Number(card.dataset.id);
    const lyric = lyricsCache.find((item) => item.id === id);
    if (!lyric) return;
    const action = actionEl.dataset.act;
    if (action === "favorite") {
      songToggleFavorite(id);
      renderLyrics();
      return;
    }
    if (action === "edit") {
      songTouch(id);
      openLyricEditor(lyric, loadLyrics);
    }
    if (action === "export") exportLyric(lyric);
    if (action === "add") {
      if (typeof slHasLyric === "function" && slHasLyric(id)) {
        toast(`“${lyric.title}” is already in the service list.`, "error");
        return;
      }
      /* stack it on the working service setlist (Presentation reads it) */
      const service = slLoad();
      service.items.push({ type: "lyric", id });
      slSave(service);
      songTouch(id);
      toast(`Added “${lyric.title}” to the presentation.`);
    }
    if (action === "delete") {
      if (!(await confirmBox(`Delete “${lyric.title}”?`))) return;
      try {
        await TPH.del(`/api/lyrics/${id}`);
        toast("Lyric deleted.");
        loadLyrics();
      } catch (error) {
        fail(error);
      }
    }
  });
});
