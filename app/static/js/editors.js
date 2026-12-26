/* Shared editors — the sermon modal, available on BOTH pages.

   The Song Editor is its own module (song-editor.js). The Library passes
   its list-reload function as `onSaved`; the Present page passes a refresh
   that also rebuilds a live deck when the edited item is what's on screen.
   Listeners inside the modal are attached directly: the elements die with
   the modal, so nothing stacks up across editor opens (unlike the
   document-level `on()` helper). */

let editingSlides = []; /* working copy while the sermon editor is open */
let selectedSlideIndex = 0; /* which slide the right-hand editor is showing */

/* Text size, font and position are general now (Settings tab) — the editors
   no longer set them. sizeToPx() is still used by the output to read sizes. */

/* Older saves stored a percentage (75–150). Convert those to px once, on
   read, so existing songs and sermons keep their look. */
const LEGACY_PERCENT = [75, 85, 100, 115, 130, 150];
const DEFAULT_TEXT_PX = 48;
function sizeToPx(value) {
  const n = Number(value);
  if (!n) return null;
  return LEGACY_PERCENT.includes(n) ? Math.round((DEFAULT_TEXT_PX * n) / 100) : n;
}

/* -------------------------------------------------------- sermon editor */

/* Per-slide look: pointer size/color, phrases size/color, position, line
   spacing, background and the free-placed text box are saved on each slide
   as point_size, point_color, body_size, body_color, text_pos, line_height,
   background_id, box_x and box_y. slideLook() returns them in the short form
   the projector uses. */
function slideLook(slide) {
  return {
    ps: slide.point_size || null,
    pc: slide.point_color || null,
    bs: slide.body_size || null,
    bc: slide.body_color || null,
    pos: slide.text_pos || null,
    align: slide.text_align || null,
    lh: slide.line_height || null,
    bx: slide.box_x == null ? null : slide.box_x,
    by: slide.box_y == null ? null : slide.box_y,
  };
}

/* Put the caret at the end of an editable region so the operator can type
   straight away (an empty region has no text node to click into). */
function placeCaretAtEnd(node) {
  node.focus();
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false); /* collapse to the end */
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

/* ---- backgrounds in the editors ------------------------------------------
   Every background dropdown lists ONLY what is in the Background library
   (GET /api/backgrounds) — no file paths, no free-typed values. The list is
   fetched once per page and reused by the sermon and lyric editors. */
let editorBackgrounds = null;

async function loadEditorBackgrounds() {
  if (editorBackgrounds) return editorBackgrounds;
  try {
    const data = await TPH.get("/api/backgrounds?source=library");
    editorBackgrounds = data.backgrounds || [];
  } catch (error) {
    editorBackgrounds = [];
    fail(error);
  }
  return editorBackgrounds;
}

function bgOptionHTML(currentId) {
  const cur = currentId == null ? "" : String(currentId);
  const list = editorBackgrounds || [];
  const opts = ['<option value="">None (black)</option>'];
  for (const bg of list) {
    opts.push(
      `<option value="${bg.id}"${String(bg.id) === cur ? " selected" : ""}>${esc(bg.name)} (${bg.media_type})</option>`
    );
  }
  /* a background deleted from the library: show it as missing rather than
     silently clearing the reference on the next save */
  if (cur && !list.some((bg) => String(bg.id) === cur)) {
    opts.push(`<option value="${cur}" selected>Missing background #${cur}</option>`);
  }
  return opts.join("");
}

/* Fill (or refill) a background <select> without touching anything else —
   safe to call after the library has loaded, even mid-typing. */
function fillBgSelect(select, currentId) {
  if (!select) return;
  const keep = currentId != null ? currentId : select.value;
  select.innerHTML = bgOptionHTML(keep === "" ? null : Number(keep));
}

/* Shared drag maths for placing a .sp-frame inside its .sp-box by its ⠿
   handle. A full-bleed frame first becomes "placed" where the words already
   sit (so nothing jumps under the pointer), then the returned function takes
   a pointer position and yields {bx, by} — % of the stage from its top-left,
   clamped so the text box never leaves the slide. */
function startFrameDrag(box, frame, evt) {
  const boxRect = box.getBoundingClientRect();
  if (!frame.classList.contains("placed")) {
    const nodes = [qs(".sp-point", box), qs(".sp-lines", box)].filter(
      (node) => node && node.textContent.trim()
    );
    const rs = nodes.map((node) => node.getBoundingClientRect());
    const left = rs.length ? Math.min(...rs.map((r) => r.left)) : boxRect.left;
    const top = rs.length ? Math.min(...rs.map((r) => r.top)) : boxRect.top;
    frame.classList.add("placed");
    frame.style.left = `${Math.max(0, ((left - boxRect.left) / boxRect.width) * 100).toFixed(2)}%`;
    frame.style.top = `${Math.max(0, ((top - boxRect.top) / boxRect.height) * 100).toFixed(2)}%`;
  }
  const frameRect = frame.getBoundingClientRect();
  const grabX = evt.clientX - frameRect.left;
  const grabY = evt.clientY - frameRect.top;
  return (clientX, clientY) => {
    const maxX = Math.max(0, boxRect.width - frame.offsetWidth);
    const maxY = Math.max(0, boxRect.height - frame.offsetHeight);
    const x = Math.min(Math.max(0, clientX - boxRect.left - grabX), maxX);
    const y = Math.min(Math.max(0, clientY - boxRect.top - grabY), maxY);
    const bx = Number(((x / boxRect.width) * 100).toFixed(2));
    const by = Number(((y / boxRect.height) * 100).toFixed(2));
    frame.style.left = `${bx}%`;
    frame.style.top = `${by}%`;
    return { bx, by };
  };
}

/* ---- paste-and-split: numbered lines are pointers, the rest are phrases ----

   1. WALAY MAKALABAW SA PAGKA MAAYO NIYA   <- pointer (starts a new slide)
   Ang Ginoo gamhanan                        <- phrase (under that pointer)
   John 3:16                                 <- Bible verse (own slide, gold)
   For God so loved the world...             <- phrase (under the verse)
*/
const POINTER_RE = /^\s*\d{1,3}\s*(?:[.)]|[:\-–](?=\s))\s*\S/;
const HASH_RE = /^\s*#+\s*\S/;
const VERSE_COLOR = "#ffd165";

const BIBLE_BOOKS = [
  "Genesis|Gen|Exodus|Exod|Ex|Leviticus|Lev|Numbers|Num|Deuteronomy|Deut|Joshua|Josh",
  "Judges|Judg|Ruth|Samuel|Sam|Kings|Kgs|Chronicles|Chron|Ezra|Nehemiah|Neh|Esther|Esth",
  "Job|Psalms|Psalm|Ps|Proverbs|Prov|Ecclesiastes|Eccl|Song of Solomon|Song of Songs|Song",
  "Isaiah|Isa|Jeremiah|Jer|Lamentations|Lam|Ezekiel|Ezek|Daniel|Dan|Hosea|Hos|Joel|Amos",
  "Obadiah|Obad|Jonah|Micah|Mic|Nahum|Nah|Habakkuk|Hab|Zephaniah|Zeph|Haggai|Hag",
  "Zechariah|Zech|Malachi|Mal|Matthew|Matt|Mt|Mark|Mk|Luke|Lk|John|Jn|Acts|Romans|Rom",
  "Corinthians|Cor|Galatians|Gal|Ephesians|Eph|Philippians|Phil|Colossians|Col",
  "Thessalonians|Thess|Timothy|Tim|Titus|Philemon|Hebrews|Heb|James|Jas|Peter|Pet",
  "Jude|Revelation|Rev",
  /* Filipino / Cebuano names */
  "Juan|Mateo|Marcos|Lucas|Mga Gawa|Roma|Mga Taga-Roma|Mga Taga-Corinto|Santiago|Pahayag",
  "Awit|Mga Awit|Kawikaan|Isaias|Jeremias|Hebreo|Efeso|Filipos|Colosas|Pedro|Timoteo",
].join("|");
const BIBLE_VERSIONS =
  "NIV|KJV|ESV|NKJV|NLT|NASB|ASV|AMP|MSG|CEV|RSV|NRSV|TLB|NCV|CEB|ABTAG|ADB|MBBTAG|HLGAB";
const VERSE_RE = new RegExp(
  "^[\\s\\-–•*>]*[(\\[]?\\s*(?:(?:[1-3]|I{1,3}|First|Second|Third)\\s*)?(?:" + BIBLE_BOOKS + ")\\.?" +
    "\\s*\\d{1,3}" +
    "(?:\\s*:\\s*\\d{1,3}(?:\\s*[-–]\\s*\\d{1,3})?(?:\\s*,\\s*\\d{1,3}(?:\\s*[-–]\\s*\\d{1,3})?)*)?" +
    "\\s*(?:[(\\[,]?\\s*(?:" + BIBLE_VERSIONS + ")\\s*[)\\]]?)?\\s*[)\\]]?\\s*[.;]?\\s*$",
  "i"
);

function isVerseLine(line) {
  return VERSE_RE.test(line) && !POINTER_RE.test(line);
}

function cleanVerseRef(line) {
  let ref = line.replace(/^[\s\-–•*>]+/, "").replace(/[.;]\s*$/, "").trim();
  /* "(Romans 8:28)" -> "Romans 8:28" — only when the whole line is wrapped */
  if (/^[(\[]/.test(ref) && /[)\]]$/.test(ref)) ref = ref.slice(1, -1).trim();
  return ref;
}

/* text -> slides. `old` is the current slides: a rebuilt slide keeps the
   notes and look of an old slide with the same heading. */
function buildSlidesFromText(text, old) {
  const keep = new Map();
  (old || []).forEach((slide) => {
    const key = (slide.heading || "").trim().toLowerCase();
    if (key && !keep.has(key)) keep.set(key, slide);
  });
  const slides = [];
  let current = null;
  const start = (heading, verse) => {
    const slide = blankSermonSlide();
    slide.heading = heading;
    const before = keep.get(heading.trim().toLowerCase());
    if (before) {
      Object.assign(slide, before, { heading, body: "" });
    } else if (verse) {
      slide.point_color = VERSE_COLOR;
    }
    current = slide;
    slides.push(slide);
  };
  for (const raw of String(text || "").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim().replace(/^\*{1,3}\s*/, "").replace(/\s*\*{1,3}$/, "");
    if (!line) continue;
    if (POINTER_RE.test(line)) {
      start(line, false);
    } else if (HASH_RE.test(line)) {
      start(line.replace(/^\s*#+\s*/, ""), false);
    } else if (isVerseLine(line)) {
      start(cleanVerseRef(line), true);
    } else {
      if (!current) start("", false);
      current.body += (current.body ? "\n" : "") + line;
    }
  }
  return slides.length ? slides : [blankSermonSlide()];
}

/* slides -> text, so an existing sermon can be edited as plain text too */
function slidesToText(slides) {
  return slides
    .map((slide) => {
      const heading = (slide.heading || "").trim();
      const head = !heading
        ? ""
        : POINTER_RE.test(heading) || isVerseLine(heading)
          ? heading
          : `# ${heading}`;
      return [head, (slide.body || "").trim()].filter(Boolean).join("\n");
    })
    .filter(Boolean)
    .join("\n\n");
}

function safeColor(value) {
  return /^#[0-9a-f]{3,8}$/i.test(String(value || "")) ? value : "";
}

const POINTER_RATIO = 2.3; /* pointer size when not set = phrases size x this */

function blankSermonSlide() {
  return {
    heading: "",
    body: "",
    notes: "",
    text_size: null,
    font: null,
    point_size: null,
    point_color: null,
    body_size: null,
    body_color: null,
    text_pos: null,
    text_align: null,
    line_height: null,
    box_x: null,
    box_y: null,
    background_id: null,
  };
}

/* Style the little screen under each slide: background, pointer + phrases as
   they will look on the projector, line spacing and the free-placed text
   box. The two regions are contenteditable (you type right on the slide,
   PowerPoint-style), so this only applies styles + alignment — it never
   rewrites their text (that would wipe the caret while typing). */
function paintSermonPreview(card) {
  const box = qs(".sp-box", card);
  if (!box) return;
  const frame = qs(".sp-frame", box) || box;
  const point = qs(".sp-point", box);
  const lines = qs(".sp-lines", box);
  const num = (sel) => Number(qs(sel, card).value) || 0;
  const bodySize = num(".sp-bs") || 48;
  const pointSize = num(".sp-ps") || Math.round(bodySize * POINTER_RATIO);
  const pos = qs(".sp-pos", card).value;
  const align = (qs(".sp-align", card) && qs(".sp-align", card).value) || "";
  const lh = num(".sp-lh") || 0;
  frame.style.justifyContent = { top: "flex-start", bottom: "flex-end" }[pos] || "center";
  /* left / right / justify need the text block full-width, like the projector */
  frame.style.textAlign = align || "center";
  frame.style.alignItems = align && align !== "center" ? "stretch" : "center";
  if (lh) frame.style.setProperty("--lh", String(lh));
  else frame.style.removeProperty("--lh");
  if (point) {
    point.style.setProperty("--px", String(pointSize));
    point.style.color = safeColor(qs(".sp-pc", card).value) || "#ffffff";
    point.classList.toggle("is-empty", !point.textContent.trim());
  }
  if (lines) {
    lines.style.setProperty("--px", String(bodySize));
    lines.style.color = safeColor(qs(".sp-bc", card).value) || "#ffffff";
    lines.classList.toggle("is-empty", !lines.textContent.trim());
  }
  paintSlideBackground(card);
}

/* Show the slide's chosen background on the editing canvas — images as a
   still, videos as a paused frame — exactly what the projector will show. */
function paintSlideBackground(card) {
  const box = qs(".sp-box", card);
  if (!box) return;
  const id = Number(card.dataset.bg) || 0;
  const bg = (editorBackgrounds || []).find((item) => item.id === id) || null;
  let layer = qs(".sp-bg-layer", box);
  if (!bg) {
    if (layer) layer.remove();
    box.style.backgroundImage = "";
    return;
  }
  if (bg.media_type === "video") {
    /* one paused video frame behind the words */
    if (!layer) {
      layer = document.createElement("video");
      layer.className = "sp-bg-layer";
      layer.muted = true;
      layer.playsInline = true;
      layer.preload = "metadata";
      box.prepend(layer);
    }
    if (layer.tagName === "VIDEO" && layer.dataset.src !== bg.url) {
      layer.dataset.src = bg.url;
      layer.src = bg.url;
      layer.addEventListener("loadeddata", () => {
        try {
          layer.currentTime = 0.5; /* skip a black first frame */
        } catch (error) { /* not seekable yet — the first frame shows */ }
      }, { once: true });
    }
    box.style.backgroundImage = "";
  } else {
    if (layer) layer.remove();
    box.style.backgroundImage = `url("${bg.url}")`;
  }
}

function slideEditorHTML(slide, index) {
  const st = slideLook(slide);
  const pos = st.pos || "";
  const align = st.align || "";
  const placed = st.bx != null && st.by != null;
  const opt = (cur, value, label) =>
    `<option value="${value}"${cur === value ? " selected" : ""}>${label}</option>`;
  const posOpt = (value, label) => opt(pos, value, label);
  const alignOpt = (value, label) => opt(align, value, label);
  /* Empty regions get their hint from data-ph, shown by CSS when blank. */
  const region = (cls, ph, text) =>
    `<div class="${cls}" contenteditable="plaintext-only" spellcheck="false" data-ph="${ph}">${esc(text)}</div>`;
  return `
    <div class="slide-edit" data-index="${index}" data-bg="${slide.background_id || ""}"
         data-bx="${st.bx == null ? "" : st.bx}" data-by="${st.by == null ? "" : st.by}">
      <div class="row" style="justify-content:space-between">
        <b class="muted">Slide ${index + 1} of ${editingSlides.length}</b>${slide.background_id ? '<span class="muted" title="This slide is a picture from an imported PowerPoint">PowerPoint picture</span>' : ""}
        <span class="row" style="gap:6px">
          <button class="btn small ghost" type="button" data-slide-act="dup" title="Duplicate this slide"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Dup</button>
          <button class="btn small ghost" type="button" data-slide-act="up" title="Move up" aria-label="Move up"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg></button>
          <button class="btn small ghost" type="button" data-slide-act="down" title="Move down" aria-label="Move down"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg></button>
          <button class="btn small danger" type="button" data-slide-act="remove" title="Remove slide" aria-label="Remove slide"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </span>
      </div>
      <div class="sp-row">
        <label><span>Pointer size</span>
          <input class="sp-ps" type="number" min="12" max="500" step="2" placeholder="auto" value="${esc(st.ps || "")}"></label>
        <label><span>Pointer color</span>
          <input class="sp-pc" type="color" value="${esc(safeColor(st.pc) || "#ffffff")}"></label>
        <label><span>Phrases size</span>
          <input class="sp-bs" type="number" min="12" max="500" step="2" placeholder="auto" value="${esc(st.bs || "")}"></label>
        <label><span>Phrases color</span>
          <input class="sp-bc" type="color" value="${esc(safeColor(st.bc) || "#ffffff")}"></label>
        <label><span>Line spacing</span>
          <input class="sp-lh" type="number" min="0.6" max="5" step="0.1" placeholder="default"
            title="Space between the lines of text (1 = tight, 2 = double)" value="${esc(st.lh || "")}"></label>
        <label><span>Background</span>
          <select class="sp-bg" title="Only backgrounds from the Background library">${bgOptionHTML(slide.background_id)}</select></label>
        <label><span>Position</span>
          <select class="sp-pos"${placed ? " disabled title=\"Dragged into place - use Centered to bring back the Top/Center/Bottom layout\"" : ""}>
            ${posOpt("", "Default")}${posOpt("top", "Top")}${posOpt("center", "Center")}${posOpt("bottom", "Bottom")}
          </select></label>
        <label><span>Alignment</span>
          <select class="sp-align">
            ${alignOpt("", "Default")}${alignOpt("left", "Left")}${alignOpt("center", "Center")}${alignOpt("right", "Right")}${alignOpt("justify", "Justified")}
          </select></label>
        <button class="btn small ghost sp-unplace" type="button" title="Put the text back in the Top/Center/Bottom layout"${placed ? "" : " hidden"}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.6-6.4"/><path d="M3 4v5h5"/></svg> Centered</button>
      </div>
      <div class="sp-box sp-canvas" title="Click the words to edit them right on the slide">
        <div class="sp-frame${placed ? " placed" : ""}"${placed ? ` style="left:${st.bx}%;top:${st.by}%"` : ""}>
          <button type="button" class="sp-drag" title="Drag to place the text anywhere on the slide" aria-label="Drag to place the text"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg></button>
          ${region("sp-point", "  (e.g. 1. Blank Slide)", slide.heading)}
          ${region("sp-lines", "", slide.body)}
        </div>
      </div>
      <textarea class="slide-notes" rows="2" placeholder="Speaker notes — control screen only, never projected">${esc(slide.notes)}</textarea>
    </div>`;
}

/* One thumbnail in the left rail: a miniature of the slide, PowerPoint-style.
   Clicking it loads that slide into the editor on the right. */
function slideThumbHTML(slide, index) {
  const st = slideLook(slide);
  const point = (slide.heading || "").trim();
  const body = (slide.body || "").trim();
  const justify = { top: "flex-start", bottom: "flex-end" }[st.pos || ""] || "center";
  const align = st.align || "";
  const stretch = align && align !== "center" ? "stretch" : "center";
  /* the thumbnail shows the slide's own background, like the projector */
  const bg = (editorBackgrounds || []).find((item) => item.id === slide.background_id);
  const bgStyle =
    bg && bg.media_type === "image"
      ? `background-image:url('${bg.url}');background-size:cover;background-position:center;`
      : "";
  const line = (text, cls, size, color) =>
    text
      ? `<span class="${cls}" style="--px:${size};color:${safeColor(color) || "#fff"}${st.lh ? `;line-height:${st.lh}` : ""}">${esc(text)}</span>`
      : "";
  return `
    <div role="button" tabindex="0" class="slide-thumb${index === selectedSlideIndex ? " active" : ""}" data-thumb="${index}"
            title="Slide ${index + 1}${point ? " — " + esc(point) : ""}">
      <span class="thumb-box" style="justify-content:${justify};text-align:${align || "center"};align-items:${stretch};${bgStyle}">
        ${line(point, "thumb-point", st.ps || 96, st.pc)}
        ${line(body, "thumb-lines", st.bs || 44, st.bc)}
        ${!point && !body ? '<span class="thumb-empty">empty</span>' : ""}
      </span>
      <span class="thumb-num">${index + 1}</span>
    </div>`;
}

/* PowerPoint-style: a rail of thumbnails on the left, and ONE slide open for
   editing on the right (instead of every slide stacked in one long scroll). */
function renderSlideEditors() {
  if (selectedSlideIndex > editingSlides.length - 1) {
    selectedSlideIndex = Math.max(0, editingSlides.length - 1);
  }
  const rail = qs("#sermon-slide-rail");
  if (rail) rail.innerHTML = editingSlides.map(slideThumbHTML).join("");
  const list = qs("#sermon-slide-list");
  list.innerHTML = editingSlides.length
    ? slideEditorHTML(editingSlides[selectedSlideIndex], selectedSlideIndex)
    : "";
  const card = qs(".slide-edit", list);
  if (card) paintSermonPreview(card);
  const count = qs("#slide-count");
  if (count) count.textContent = `(${editingSlides.length})`;
}

/* Refresh just the active thumbnail after an edit — keeps the rail in step
   with what's being typed without rebuilding the whole editor. */
function refreshSelectedThumb() {
  const rail = qs("#sermon-slide-rail");
  if (!rail || !editingSlides[selectedSlideIndex]) return;
  const active = qs(`.slide-thumb[data-thumb="${selectedSlideIndex}"]`, rail);
  if (active) active.outerHTML = slideThumbHTML(editingSlides[selectedSlideIndex], selectedSlideIndex);
}

function syncSlidesFromDom() {
  /* only the one slide open in the editor is written back */
  const card = qs("#sermon-slide-list .slide-edit");
  if (!card) return;
  const index = Number(card.dataset.index);
  if (!editingSlides[index]) return;
  const slide = editingSlides[index];
  /* the slide is edited right on the canvas (contenteditable regions);
     innerText keeps the line breaks the operator typed */
  const editableText = (sel) => {
    const node = qs(sel, card);
    return node ? node.innerText.replace(/\u00a0/g, " ") : "";
  };
  slide.heading = editableText(".sp-point").trim();
  slide.body = editableText(".sp-lines");
  slide.notes = qs(".slide-notes", card).value;
  /* the per-slide look rides in `font`; the background is kept because an
     imported PowerPoint slide IS its background picture */
  slide.text_size = null;
  slide.font = null;
  slide.point_size = Number(qs(".sp-ps", card).value) || null;
  slide.point_color = qs(".sp-pc", card).value !== "#ffffff" ? qs(".sp-pc", card).value : null;
  slide.body_size = Number(qs(".sp-bs", card).value) || null;
  slide.body_color = qs(".sp-bc", card).value !== "#ffffff" ? qs(".sp-bc", card).value : null;
  slide.text_pos = qs(".sp-pos", card).value || null;
  slide.text_align = qs(".sp-align", card).value || null;
  slide.line_height = Number(qs(".sp-lh", card).value) || null;
  slide.background_id = Number(card.dataset.bg) || null;
  /* free placement, written by the drag handle ("" = back to centred) */
  slide.box_x = card.dataset.bx === "" || card.dataset.bx == null ? null : Number(card.dataset.bx);
  slide.box_y = card.dataset.by === "" || card.dataset.by == null ? null : Number(card.dataset.by);
  if (slide.box_x == null || slide.box_y == null) {
    slide.box_x = null;
    slide.box_y = null;
  }
}

function openSermonEditor(sermon, onSaved) {
  selectedSlideIndex = 0;
  editingSlides = sermon
    ? sermon.slides.map((slide) => ({
        heading: slide.heading || "",
        body: slide.body || "",
        notes: slide.notes || "",
        text_size: null,
        font: null,
        point_size: slide.point_size || null,
        point_color: slide.point_color || null,
        body_size: slide.body_size || null,
        body_color: slide.body_color || null,
        text_pos: slide.text_pos || null,
        text_align: slide.text_align || null,
        line_height: slide.line_height || null,
        box_x: slide.box_x == null ? null : slide.box_x,
        box_y: slide.box_y == null ? null : slide.box_y,
        background_id: slide.background_id || null,
      }))
    : [blankSermonSlide()];

  const body = openModal(
    sermon ? "Edit sermon" : "New sermon",
    `<form id="sermon-form">
      <div class="row sermon-meta">
        <label class="field grow"><span>Title *</span>
          <input name="title" maxlength="200" required value="${esc(sermon ? sermon.title : "")}">
        </label>
        <label class="field grow"><span>Speaker</span>
          <input name="speaker" maxlength="200" value="${esc(sermon && sermon.speaker ? sermon.speaker : "")}">
        </label>
      </div>
      <div class="tabs slides-tabs" style="margin-bottom:12px">
        <span class="tab active" aria-hidden="true">Slides <span id="slide-count"></span></span>
      </div>
      <div id="sermon-slides-panel">
        <div class="slide-workspace">
          <div id="sermon-slide-rail" class="slide-rail"></div>
          <div id="sermon-slide-list" class="slide-list"></div>
        </div>
        <div class="row slides-foot">
          <button class="btn ghost" type="button" id="add-sermon-slide">+ Add slide</button>
        </div>
      </div>
      <div class="row" style="justify-content:flex-end;margin-top:12px">
        <button class="btn ghost" type="button" data-close>Cancel</button>
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`
  );

  /* The sermon editor takes over the whole window (not a centred popup):
     `modal-full` on the dialog, `backdrop-full` drops the backdrop padding.
     The lyric editor keeps its wide popup. */
  const sermonModal = body.closest(".modal");
  sermonModal.classList.add("modal-full");
  sermonModal.parentElement.classList.add("backdrop-full");
  renderSlideEditors();

  /* the Background library feeds every background picker — fill the select
     (and repaint the canvas) as soon as it has loaded */
  loadEditorBackgrounds().then(() => {
    if (!body.isConnected) return;
    fillBgSelect(qs(".sp-bg", body));
    const card = qs(".slide-edit", body);
    if (card) paintSermonPreview(card);
  });

  /* ---- slides are the only view now ---- */
  const countSlides = () => {
    qs("#slide-count", body).textContent = `(${editingSlides.length})`;
  };
  countSlides();

  /* live preview while typing / changing size, color or position */
  ["input", "change"].forEach((type) =>
    qs("#sermon-slide-list", body).addEventListener(type, (evt) => {
      const card = evt.target.closest(".slide-edit");
      if (!card) return;
      if (evt.target.classList.contains("sp-bg")) {
        /* the chosen background rides on the card (syncSlidesFromDom reads it) */
        card.dataset.bg = evt.target.value;
      }
      paintSermonPreview(card);
      syncSlidesFromDom();
      refreshSelectedThumb();
    })
  );

  /* ↺ Centered: forget the dragged placement, back to Top/Center/Bottom */
  qs("#sermon-slide-list", body).addEventListener("click", (evt) => {
    if (!evt.target.closest(".sp-unplace")) return;
    const card = evt.target.closest(".slide-edit");
    if (!card) return;
    card.dataset.bx = "";
    card.dataset.by = "";
    const frame = qs(".sp-frame", card);
    if (frame) {
      frame.classList.remove("placed");
      frame.style.left = "";
      frame.style.top = "";
    }
    const pos = qs(".sp-pos", card);
    if (pos) pos.disabled = false;
    evt.target.hidden = true;
    paintSermonPreview(card);
    syncSlidesFromDom();
    refreshSelectedThumb();
  });

  /* ⠿ drag the text box anywhere on the slide: the position is stored as
     box_x / box_y (a % of the stage from its top-left corner) and the
     projector puts the words exactly there. */
  qs("#sermon-slide-list", body).addEventListener("mousedown", (evt) => {
    const handle = evt.target.closest(".sp-drag");
    if (!handle) return;
    const card = handle.closest(".slide-edit");
    const box = qs(".sp-box", card);
    const frame = qs(".sp-frame", box);
    if (!box || !frame) return;
    evt.preventDefault(); /* no text selection while dragging */
    const at = startFrameDrag(box, frame, evt);
    const unplace = qs(".sp-unplace", card);
    const move = (moveEvt) => {
      const { bx, by } = at(moveEvt.clientX, moveEvt.clientY);
      card.dataset.bx = String(bx);
      card.dataset.by = String(by);
      if (unplace) unplace.hidden = false;
      const pos = qs(".sp-pos", card);
      if (pos) pos.disabled = true;
    };
    move(evt); /* normalise the state even on a plain click */
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      syncSlidesFromDom();
      refreshSelectedThumb();
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });

  qs("#add-sermon-slide", body).addEventListener("click", () => {
    syncSlidesFromDom();
    editingSlides.push(blankSermonSlide());
    selectedSlideIndex = editingSlides.length - 1;
    renderSlideEditors();
    /* put the caret in the new slide's pointer, ready to type */
    const point = qs("#sermon-slide-list .sp-point");
    if (point) placeCaretAtEnd(point);
  });

  /* click a thumbnail to open that slide in the editor */
  qs("#sermon-slide-rail", body).addEventListener("click", (evt) => {
    const thumb = evt.target.closest("[data-thumb]");
    if (!thumb) return;
    syncSlidesFromDom();
    selectedSlideIndex = Number(thumb.dataset.thumb);
    renderSlideEditors();
  });

  /* ↑ / ↓ on the keyboard go to the previous / next slide (not while typing
     in a field, where the arrows move the cursor). The listener removes
     itself once the editor has been closed. */
  const onArrowKeys = (evt) => {
    if (!body.isConnected) {
      document.removeEventListener("keydown", onArrowKeys);
      return;
    }
    if (evt.key !== "ArrowUp" && evt.key !== "ArrowDown") return;
    if (evt.ctrlKey || evt.metaKey || evt.altKey || evt.shiftKey) return;
    const el = evt.target;
    const tag = ((el && el.tagName) || "").toLowerCase();
    if (["input", "textarea", "select"].includes(tag) || (el && el.isContentEditable)) return;
    evt.preventDefault();
    const to = selectedSlideIndex + (evt.key === "ArrowUp" ? -1 : 1);
    if (to < 0 || to >= editingSlides.length) return;
    syncSlidesFromDom();
    selectedSlideIndex = to;
    renderSlideEditors();
    const now = qs(`.slide-thumb[data-thumb="${to}"]`, qs("#sermon-slide-rail", body));
    if (now) now.scrollIntoView({ block: "nearest" });
  };
  document.addEventListener("keydown", onArrowKeys);
  /* Enter / Space on a focused thumbnail opens it, like a click */
  qs("#sermon-slide-rail", body).addEventListener("keydown", (evt) => {
    if (evt.key !== "Enter" && evt.key !== " ") return;
    const thumb = evt.target.closest(".slide-thumb");
    if (!thumb || evt.target !== thumb) return;
    evt.preventDefault();
    syncSlidesFromDom();
    selectedSlideIndex = Number(thumb.dataset.thumb);
    renderSlideEditors();
  });

  qs("#sermon-slide-list", body).addEventListener("click", (evt) => {
    // evt.target is the arrow/remove button; the list is only the root
    const button = evt.target.closest("[data-slide-act]");
    if (!button) return;
    syncSlidesFromDom();
    const index = Number(button.closest(".slide-edit").dataset.index);
    const act = button.dataset.slideAct;
    if (act === "dup") {
      /* a deep copy: nested objects are already flattened (font is null),
         so JSON round-trip is safe and keeps every field */
      editingSlides.splice(index + 1, 0, JSON.parse(JSON.stringify(editingSlides[index])));
      selectedSlideIndex = index + 1;
      renderSlideEditors();
      return;
    }
    if (act === "up" && index > 0) {
      [editingSlides[index - 1], editingSlides[index]] = [
        editingSlides[index],
        editingSlides[index - 1],
      ];
      selectedSlideIndex = index - 1;
      renderSlideEditors();
    }
    if (act === "down" && index < editingSlides.length - 1) {
      [editingSlides[index + 1], editingSlides[index]] = [
        editingSlides[index],
        editingSlides[index + 1],
      ];
      selectedSlideIndex = index + 1;
      renderSlideEditors();
    }
    if (act === "remove") {
      if (editingSlides.length === 1) {
        return toast("A sermon needs at least one slide.", "error");
      }
      editingSlides.splice(index, 1);
      if (selectedSlideIndex > editingSlides.length - 1) {
        selectedSlideIndex = editingSlides.length - 1;
      }
      renderSlideEditors();
    }
  });

  const form = qs("#sermon-form", body);
  stopSubmit(form);
  form.addEventListener("submit", async () => {
    syncSlidesFromDom();
    const payload = {
      title: form.elements["title"].value.trim(),
      speaker: form.elements["speaker"].value.trim() || null,
      text_size: null /* clears any old per-sermon size */,
      slides: editingSlides,
    };
    if (!payload.title) return toast("Give the sermon a title.", "error");
    if (!payload.slides.some((slide) => slide.heading || slide.body.trim() || slide.background_id)) {
      return toast("Add some words to at least one slide.", "error");
    }
    try {
      const saved = sermon
        ? await TPH.patch(`/api/sermons/${sermon.id}`, payload)
        : await TPH.post("/api/sermons", payload);
      closeModal();
      toast(sermon ? "Sermon updated." : "Sermon created.");
      if (onSaved) onSaved(saved);
    } catch (error) {
      fail(error);
    }
  });
  form.elements["title"].focus();
}
