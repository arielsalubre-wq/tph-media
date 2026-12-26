/* Song Editor — the full-window editor for a song's slides.

   Opened from the Song Library (+ / Edit) and from Present's setlist pencil.
   It replaces the old single-textarea "New lyric" form: the song is edited as
   slides (the same slides the projector builds), with a Style / Motion / Notes
   panel on the left, the slide canvas in the middle and the slide rail (plus
   the custom slide order) on the right.

   The words stay the source of truth: every slide is one `[Label]` section,
   so saving writes plain lyrics text the projector already understands. The
   editor's own extras (per-slide styling, animations, tags, notes,
   arrangements, background drafts) ride in the song's `editor_state` JSON.

   Conventions: everything declared here is prefixed `SE_` / `se` / `song` so
   it can never collide with the other page scripts (lyrics.js already owns a
   `SONG_ICON`, for example). */

/* --------------------------------------------------------------- icons --- */

function seSvg(paths, size = 16) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

const SE_ICON = {
  music: seSvg('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>', 20),
  close: seSvg('<path d="M18 6 6 18M6 6l12 12"/>'),
  plus: seSvg('<path d="M12 5v14M5 12h14"/>'),
  plusCircle: seSvg('<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>'),
  trash: seSvg('<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6M14 11v6"/>'),
  copy: seSvg('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  pencil: seSvg('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
  paste: seSvg('<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>'),
  textbox: seSvg('<path d="M4 7V5h16v2"/><path d="M12 5v14"/><path d="M9 19h6"/>'),
  keyboard: seSvg('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 17h8"/>'),
  panel: seSvg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>'),
  slides: seSvg('<rect x="3" y="5" width="18" height="14" rx="2"/>'),
  order: seSvg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'),
  merge: seSvg('<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/><path d="M11 7h3a3 3 0 0 1 3 3v3"/>'),
  check: seSvg('<path d="M20 6 9 17l-5-5"/>'),
  checkCircle: seSvg('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'),
  clock: seSvg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  wand: seSvg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/>'),
  layers: seSvg('<path d="m12 2 10 5-10 5L2 7l10-5Z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>'),
  image: seSvg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>'),
  folder: seSvg('<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'),
  video: seSvg('<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3"/>'),
  loop: seSvg('<path d="M12 12c-2-2.67-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.33 6-4Zm0 0c2 2.67 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.33-6 4Z"/>'),
  undo: seSvg('<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>'),
  redo: seSvg('<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 15-6.7L21 13"/>'),
  chevronDown: seSvg('<path d="m6 9 6 6 6-6"/>', 14),
  chevronUp: seSvg('<path d="m18 15-6-6-6 6"/>', 14),
  chevronLeft: seSvg('<path d="m15 18-6-6 6-6"/>', 15),
  chevronRight: seSvg('<path d="m9 18 6-6-6-6"/>', 15),
  alignLeft: seSvg('<line x1="21" y1="6" x2="3" y2="6"/><line x1="15" y1="12" x2="3" y2="12"/><line x1="17" y1="18" x2="3" y2="18"/>'),
  alignCenter: seSvg('<line x1="21" y1="6" x2="3" y2="6"/><line x1="17" y1="12" x2="7" y2="12"/><line x1="19" y1="18" x2="5" y2="18"/>'),
  alignRight: seSvg('<line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="12" x2="9" y2="12"/><line x1="21" y1="18" x2="7" y2="18"/>'),
  posTop: seSvg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16"/>'),
  posMiddle: seSvg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 12h16"/>'),
  posBottom: seSvg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 15h16"/>'),
  distributeH: seSvg('<rect x="3" y="5" width="6" height="14" rx="1"/><rect x="15" y="5" width="6" height="14" rx="1"/><path d="M12 2v20"/>'),
  distributeV: seSvg('<rect x="5" y="3" width="14" height="6" rx="1"/><rect x="5" y="15" width="14" height="6" rx="1"/><path d="M2 12h20"/>'),
  bringForward: seSvg('<path d="M12 3v13"/><path d="m7 8 5-5 5 5"/><rect x="4" y="17" width="16" height="3" rx="1"/>'),
  sendBackward: seSvg('<path d="M12 21V8"/><path d="m7 16 5 5 5-5"/><rect x="4" y="4" width="16" height="3" rx="1"/>'),
  moveUp: seSvg('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>'),
  moveDown: seSvg('<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>'),
  dots: seSvg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  bold: seSvg('<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7z"/><path d="M7 12h7a3.5 3.5 0 0 1 0 7H7z"/>'),
  italic: seSvg('<path d="M19 4h-9M14 20H5M15 4 9 20"/>'),
  underline: seSvg('<path d="M6 4v6a6 6 0 0 0 12 0V4"/><path d="M4 20h16"/>'),
  palette: seSvg('<path d="M12 3a9 9 0 1 0 0 18h1.5a2.5 2.5 0 0 0 0-5H12a2 2 0 0 1 0-4h4a5 5 0 0 0-4-9Z"/><circle cx="7.5" cy="11" r=".6"/><circle cx="10" cy="7" r=".6"/><circle cx="15" cy="7.5" r=".6"/>'),
  case: seSvg('<path d="M4 18 9 6l5 12"/><path d="M6 14h6"/><path d="M17 6v12"/>'),
  search: seSvg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.4-3.4"/>'),
  /* the deck editor's Background & transition bar glyphs, copied verbatim */
  sliders: seSvg('<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3"/><circle cx="4" cy="12" r="2"/><circle cx="12" cy="10" r="2"/><circle cx="20" cy="14" r="2"/>'),
  half: seSvg('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" stroke="none"/>'),
};

/* ------------------------------------------------------------ constants --- */

/* Every label the Slide Label dropdown offers, in the order the design
   lists them. "" is the placeholder ("Slide Label") = no section marker. */
const SE_LABELS = [
  "", "Intro", "Verse 1", "Verse 2", "Verse 3", "Verse 4", "Pre-Chorus",
  "Chorus", "Chorus 2", "Post-Chorus", "Refrain", "Bridge", "Bridge 2",
  "Interlude", "Instrumental", "Vamp", "Breakdown", "Turnaround", "Hook",
  "Tag", "Outro", "Ending",
];

/* The colour dot beside a slide: the same family the Present screen uses
   for its lyric chips (Verse 1 green, Verse 2 red, Chorus blue, …). */
function songLabelColor(label) {
  const raw = String(label || "").trim().toLowerCase();
  if (!raw) return "#78909c";
  const verse = raw.match(/^verse\s*(\d+)/);
  if (verse) {
    const palette = ["#7cb342", "#ef5350", "#9575cd", "#ffa726", "#00acc1"];
    return palette[(Number(verse[1]) - 1) % palette.length];
  }
  if (raw.startsWith("chorus")) return /2/.test(raw) ? "#26c6da" : "#29b6f6";
  if (raw.startsWith("pre-chorus")) return "#26a69a";
  if (raw.startsWith("post-chorus")) return "#00897b";
  if (raw.startsWith("bridge")) return /2/.test(raw) ? "#ff8f00" : "#ffb300";
  if (raw.startsWith("tag")) return "#ec407a";
  if (raw === "intro") return "#66bb6a";
  if (raw === "outro" || raw === "ending") return "#8d6e63";
  if (raw === "instrumental" || raw === "interlude") return "#5c6bc0";
  if (raw === "vamp" || raw === "breakdown" || raw === "turnaround") return "#ab47bc";
  if (raw === "hook") return "#ff7043";
  if (raw === "refrain") return "#26a69a";
  return "#78909c";
}

const SE_SWATCHES = [
  "#ffffff", "#000000", "#9e9e9e", "#d6d6d6", "#ffd54f", "#ff9800",
  "#ff5252", "#66bb6a", "#29b6f6", "#26c6da", "#ab47bc", "#8d6e63",
];

const SE_ANIMATIONS = [
  "None", "Fade", "Slide Up", "Slide Down", "Slide Left", "Slide Right",
  "Zoom In", "Zoom Out", "Word Fade", "Word Rise", "Line Reveal", "Type On",
  "Character Cascade", "Pulse", "Shimmer", "Blur In", "Shake", "Bounce",
  "Roll", "Skate", "Clarify", "Ascend", "Shift", "Merge",
  "Blur Grow", "Grow", "Shrink", "Spin In", "Flip In", "Float Up",
  "Wipe", "Dissolve",
  "Word Blur Grow", "Word Zoom", "Word Slide", "Word Bounce", "Word Flip",
];

const SE_SPEEDS = [
  ["slow", "Slow (1s)"],
  ["medium", "Medium (0.6s)"],
  ["fast", "Fast (0.3s)"],
  ["custom", "Custom"],
];

const SE_GRADIENTS = [
  { name: "Golden Sanctuary", css: "linear-gradient(135deg, #2a1a0a, #8a5a1e 45%, #e0a54a)" },
  { name: "Ember", css: "linear-gradient(135deg, #1a0a0a, #7a2c14 50%, #e0722a)" },
  { name: "Midnight", css: "linear-gradient(135deg, #060a18, #182a5c 55%, #3c4a86)" },
  { name: "Teal Tide", css: "linear-gradient(135deg, #041a1c, #0e5257 55%, #2a9a92)" },
  { name: "Rose Window", css: "linear-gradient(135deg, #1c0610, #6c1a3a 55%, #d05a86)" },
  { name: "Evergreen", css: "linear-gradient(135deg, #041008, #1c4a22 55%, #5a9a3a)" },
  { name: "Honey Dusk", css: "linear-gradient(135deg, #1a1206, #7a5a1a 55%, #d0a84a)" },
  { name: "Deep Sea", css: "linear-gradient(135deg, #020a14, #0a2a4a 55%, #2a6a9a)" },
  { name: "Violet Haze", css: "linear-gradient(135deg, #100418, #3a1a5c 55%, #8a5ab8)" },
  { name: "Dust", css: "linear-gradient(135deg, #14100c, #4a3a2c 55%, #a08a70)" },
  { name: "Crimson", css: "linear-gradient(135deg, #180404, #6a1414 55%, #c04a3a)" },
  { name: "Aurora", css: "linear-gradient(135deg, #041014, #0a4a4a 45%, #2a8a6a 75%, #6a4a8a)" },
];

/* ------------------------------------------------------ slide templates --- */

/* A template is one slide's look saved whole (style, animation, background,
   text box) so it can be pasted onto other slides. They live in localStorage
   like the deck editor's countdown templates: browser-wide, not per song. */
const SE_TEMPLATES_KEY = "song.slideTemplates.v1";

function seLoadTemplates() {
  try {
    const raw = JSON.parse(localStorage.getItem(SE_TEMPLATES_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((item) => item && item.name) : [];
  } catch {
    return [];
  }
}

function seStoreTemplates(list) {
  try {
    localStorage.setItem(SE_TEMPLATES_KEY, JSON.stringify(list));
  } catch {
    /* private mode / quota: the template simply does not persist */
  }
}

function seClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/* The slide -> the saved shape. Anything the projector does not know about
   (the label, the words) is left out on purpose. */
function seTemplateFrom(slide) {
  return {
    style: seClone(slide.style) || songDefaultStyle(),
    animation: seClone(slide.animation) || songDefaultAnimation(),
    backgroundId: slide.backgroundId || null,
    backgroundStyle: seClone(slide.backgroundStyle) || null,
    box: seClone(slide.box) || null,
  };
}

/* ------------------------------------------------------- text <-> slides -- */

const SE_SECTION_RE = /^\s*\[([^\[\]]+)\]\s*$/;
const SE_HEADER_RE = /^\s*(?:intro|outro|verse|chorus|pre[\s-]?chorus|post[\s-]?chorus|bridge|refrain|tag|interlude|instrumental|hook|vamp|breakdown|turnaround)(?:[\s.:\-]*\d+[a-z]?)?\s*[:.]?\s*$/i;

function seCleanLabel(raw) {
  return String(raw || "")
    .replace(/^\s*\[|\]\s*$/g, "")
    .replace(/[:.]\s*$/, "")
    .trim()
    .slice(0, 60);
}

function seChunk(lines, per) {
  const size = Number(per) || 0;
  if (size <= 0) return [lines];
  const chunks = [];
  for (let at = 0; at < lines.length; at += size) chunks.push(lines.slice(at, at + size));
  return chunks.length ? chunks : [lines];
}

/* One blob of text -> slides. Each slide is {label, lines}. A [Section] line
   (or a plain "Chorus:" header) names the slides that follow it; blank lines
   split slides; `linesPerSlide` (0 = keep each stanza whole) chunks long ones.
   With readNames = false the section lines stay in the lyrics instead. */
function songParseText(text, opts = {}) {
  const readNames = opts.readNames !== false;
  const per = Number(opts.linesPerSlide) || 0;
  const groups = [{ label: "", lines: [] }];
  let verseNo = 0;
  for (const raw of String(text || "").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const marker = readNames ? SE_SECTION_RE.exec(line) : null;
    const header = readNames && !marker ? SE_HEADER_RE.exec(line) : null;
    if (marker || header) {
      let label = seCleanLabel(marker ? marker[1] : line);
      if (/^verse$/i.test(label)) {
        verseNo += 1;
        label = `Verse ${verseNo}`;
      } else {
        const numbered = /^verse\s*(\d+)/i.exec(label);
        if (numbered) verseNo = Number(numbered[1]);
      }
      groups.push({ label, lines: [] });
      continue;
    }
    groups[groups.length - 1].lines.push(line);
  }
  const slides = [];
  for (const group of groups) {
    const paragraphs = [];
    let paragraph = [];
    for (const line of group.lines) {
      if (line.trim()) {
        paragraph.push(line);
      } else if (paragraph.length) {
        paragraphs.push(paragraph);
        paragraph = [];
      }
    }
    if (paragraph.length) paragraphs.push(paragraph);
    if (!paragraphs.length && group.label) {
      slides.push({ label: group.label, lines: [] });
      continue;
    }
    for (const stanza of paragraphs) {
      for (const chunk of seChunk(stanza, per)) {
        slides.push({ label: group.label, lines: chunk });
      }
    }
  }
  return slides;
}

/* Slides -> the plain lyrics text the projector reads. Consecutive slides
   that share a label are written as ONE [Label] section with a blank line
   between them: stanza mode then rebuilds exactly the same slides, and a
   song edited and saved unchanged keeps its original shape. */
function songSlidesToText(slides) {
  const blocks = [];
  let label = null;
  let lines = [];
  const flush = () => {
    if (!lines.length && label === null) return;
    while (lines.length && !String(lines[0]).trim()) lines.shift();
    while (lines.length && !String(lines[lines.length - 1]).trim()) lines.pop();
    blocks.push({ label, lines });
    lines = [];
  };
  for (const slide of slides || []) {
    if (slide.label !== label) {
      flush();
      label = slide.label || "";
    }
    (slide.lines || []).forEach((line) => lines.push(line));
    lines.push(""); /* the blank line that starts the next slide */
  }
  flush();
  return blocks
    .map((block) => [block.label ? `[${block.label}]` : "", block.lines.join("\n")].filter(Boolean).join("\n"))
    .filter((block) => block.trim())
    .join("\n\n")
    .trim();
}

/* --------------------------------------------------------- editor state -- */

function songDefaultStyle() {
  return {
    font: "",
    size: 102,
    color: "#ffffff",
    spacing: 0,
    lineHeight: 1.4,
    bold: false,
    italic: false,
    underline: false,
    case: "",
    align: "center",
    pos: "center",
    shadow: null,
    glow: null,
    outline: null,
    box: null,
  };
}

function songDefaultAnimation() {
  return {
    in: "none",
    out: "none",
    speed: "medium",
    custom: "",
    customUnit: "s",
    play: "once",
    autoNext: 0,
  };
}

function songDefaultBackground() {
  return {
    kind: "transparent",
    color: "#2196f3",
    gradient: 0,
    id: null,
    effect: "off",
    fit: "inherit",
    adjust: { brightness: 100, contrast: 100, saturation: 100, hue: 0 },
  };
}

const SE_BG_FITS = [
  ["inherit", "Inherit"],
  ["fit", "Fit"],
  ["cover", "Cover"],
  ["stretch", "Stretch"],
];

function seAdjustDefault() {
  return { brightness: 100, contrast: 100, saturation: 100, hue: 0 };
}

function seAdjustOn(adjust) {
  const a = { ...seAdjustDefault(), ...(adjust || {}) };
  return Number(a.brightness) !== 100 || Number(a.contrast) !== 100 ||
    Number(a.saturation) !== 100 || Number(a.hue) !== 0;
}

/* Extra text boxes beyond the slide's main one (the Textbox tool):
   each owns its position/size, alignment and lines. */
/* The fields an extra box may own outright; anything else it inherits
   from the slide's style until the operator edits it (setStyle routes
   Style-pane edits to the active extra box, never the main text). */
const SE_BOX_STYLE_KEYS = ["font", "size", "color", "spacing", "lineHeight", "bold", "italic", "underline", "case", "align", "pos"];

function seNormalizeBoxStyle(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  SE_BOX_STYLE_KEYS.forEach((key) => {
    if (raw[key] !== undefined) out[key] = raw[key];
  });
  return Object.keys(out).length ? out : null;
}

/* Box animations use the editor's shape ({in,out,speed,custom,...}) while
   editing and convert to the saved/live shape ({i,o,sp,cu,...}) in the
   slide look — the same conversion the main slide animation makes. */
function seNormalizeBoxAnim(raw) {
  if (!raw || typeof raw !== "object") return null;
  const fromLive = raw.i !== undefined || raw.sp !== undefined;
  const get = (liveKey, editorKey) => (fromLive ? raw[liveKey] : raw[editorKey]);
  return {
    in: typeof get("i", "in") === "string" ? get("i", "in") : "none",
    out: typeof get("o", "out") === "string" ? get("o", "out") : "none",
    speed: ["slow", "medium", "fast", "custom"].includes(get("sp", "speed")) ? get("sp", "speed") : "medium",
    custom: get("cu", "custom") != null ? String(get("cu", "custom")) : "",
    customUnit: get("uu", "customUnit") === "ms" ? "ms" : "s",
    play: ["once", "loop", "hold", "alternate"].includes(get("pl", "play")) ? get("pl", "play") : "once",
  };
}

function seNormalizeBoxes(raw) {
  if (!Array.isArray(raw)) return [];
  const num = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  return raw
    .slice(0, 8)
    .filter((b) => b && typeof b === "object")
    .map((b) => ({
      x: Math.max(0, Math.min(100, num(b.x, 0))),
      y: Math.max(0, Math.min(100, num(b.y, 0))),
      w: Math.max(1, Math.min(100, num(b.w, 60))),
      h: Math.max(1, Math.min(100, num(b.h, 30))),
      align: ["left", "center", "right", "justify"].includes(b.align) ? b.align : "center",
      lines: Array.isArray(b.lines)
        ? b.lines.filter((l) => typeof l === "string").map((l) => l.slice(0, 300)).slice(0, 20)
        : [""],
      /* the box's own style overrides (null = follow the slide's style) */
      style: seNormalizeBoxStyle(b.style),
      anim: seNormalizeBoxAnim(b.anim),
    }));
}

/* A saved song (or null for a new one) -> the working draft the editor
   renders. The per-slide extras saved in `editor_state` are merged back on
   top of the slides rebuilt from the words, by position. */
function songStateFrom(lyric) {
  const saved = (lyric && lyric.editor_state) || {};
  const per =
    Number(saved.linesPerSlide) ||
    (!lyric ? 0 : lyric.slide_mode === "stanza" ? 0 : Number(lyric.lines_per_slide) || 0);

  const base = songDefaultStyle();
  if (lyric) {
    /* the song's own text size is the editor's starting size, so an
       untouched song keeps projecting at its saved size (and saving never
       clears it — see payload.text_size in save()) */
    if (lyric.text_size) base.size = Number(lyric.text_size);
    if (lyric.text_color) base.color = lyric.text_color;
    if (lyric.line_height) base.lineHeight = Number(lyric.line_height);
    if (lyric.text_align) base.align = lyric.text_align;
    if (lyric.text_pos) base.pos = lyric.text_pos;
    if (lyric.line_background) base.box = { color: lyric.line_background, on: true };
  }

  const looks = (lyric && lyric.slide_looks) || {};
  const pins = (lyric && lyric.slide_backgrounds) || {};
  const savedSlides = Array.isArray(saved.slides) ? saved.slides : [];
  const parsed = songParseText((lyric && lyric.lyrics) || "", {
    linesPerSlide: per,
    readNames: true,
  });
  /* a text box placed from the Present screen is one position for the song:
     seed every slide with it, the editor can then move them apart */
  const songBox =
    lyric && lyric.box_x != null && lyric.box_y != null
      ? { x: Number(lyric.box_x), y: Number(lyric.box_y), w: 60, h: 30 }
      : null;

  const slides = parsed.map((slide, index) => {
    const extra = savedSlides[index] || {};
    const look = looks[index] || {};
    const style = { ...base, ...(extra.style || {}) };
    if (look.font) style.font = look.font;
    if (look.bs) style.size = look.bs;
    if (look.bc) style.color = look.bc;
    if (look.align) style.align = look.align;
    if (look.lh) style.lineHeight = look.lh;
    if (look.pos) style.pos = look.pos;
    if (look.lnoff) style.box = { ...(style.box || { color: "#000000" }), on: false };
    /* the full Song Editor style also rides in the slide look (that is what
       the projector reads), so merge it back over the editor_state style */
    if (look.ls != null) style.spacing = Number(look.ls);
    if (look.bold) style.bold = true;
    if (look.it) style.italic = true;
    if (look.ul) style.underline = true;
    if (look.case) style.case = look.case;
    if (look.lbg) style.box = { color: look.lbg, on: true };
    const savedBox = extra.box && typeof extra.box === "object" ? extra.box : null;
    return {
      label: slide.label,
      lines: slide.lines,
      backgroundId: Number(pins[index]) || null,
      backgroundStyle: (extra.backgroundStyle && typeof extra.backgroundStyle === "object") ? extra.backgroundStyle : null,
      box: savedBox
        ? {
            x: Number(savedBox.x) || 0,
            y: Number(savedBox.y) || 0,
            /* a box saved collapsed onto its (then empty) text comes back
               as a usable working size instead of a 0% sliver */
            w: Number(savedBox.w) >= 10 ? Number(savedBox.w) : 60,
            h: Number(savedBox.h) >= 8 ? Number(savedBox.h) : 30,
          }
        : look.bx != null && look.by != null
          ? {
              x: Number(look.bx) || 0,
              y: Number(look.by) || 0,
              w: Number(look.bw) >= 10 ? Number(look.bw) : 60,
              h: Number(look.bh) >= 8 ? Number(look.bh) : 30,
            }
          : songBox
            ? { ...songBox }
            : null,
      boxes: seNormalizeBoxes(extra.boxes),
      style,
      animation: { ...songDefaultAnimation(), ...(extra.animation || {}) },
    };
  });

  if (!slides.length) {
    slides.push({
      label: "",
      lines: [],
      backgroundId: null,
      backgroundStyle: null,
      box: null,
      style: { ...base },
      animation: songDefaultAnimation(),
    });
  }

  const arrangements =
    Array.isArray(saved.arrangements) && saved.arrangements.length
      ? saved.arrangements
          .filter((entry) => entry && typeof entry === "object")
          .map((entry) => ({
            name: String(entry.name || "Arrangement"),
            order: Array.isArray(entry.order)
              ? entry.order.map(Number).filter((n) => Number.isInteger(n) && n >= 0)
              : [],
          }))
      : [{ name: "Original", order: [] }];

  return {
    title: (lyric && lyric.title) || "",
    author: (lyric && lyric.author) || "",
    tags: Array.isArray(saved.tags) ? saved.tags.map(String).slice(0, 40) : [],
    slides,
    active: 0,
    marked: new Set(),
    notes: String(saved.notes || ""),
    /* the look the song already had: the editor only writes a field back to
       the server when it actually differs from this, so opening and saving
       an untouched song never changes how it projects */
    baseStyle: { ...base },
    songBackgroundId: Number((lyric && lyric.background_id) || saved.songBackgroundId) || null,
    background: { ...songDefaultBackground(), ...(saved.background || {}) },
    transition: {
      mode: "inherit",
      speed: lyric && lyric.transition_speed != null ? Math.round(Number(lyric.transition_speed) * 1000) : 180,
      ...(saved.transition || {}),
    },
    arrangements,
    arrangement: Math.min(Number(saved.arrangement) || 0, arrangements.length - 1),
    applyTarget: "slide",
    animDir: "in",
    transitionTouched: false,
    linesPerSlide: Number(saved.linesPerSlide) || 0,
  };
}

/* --------------------------------------------------------- the editor ---- */

/* Open the Song Editor over whatever page asked for it. `lyric` is one song
   dict from the API (or null for a new song); `onSaved` gets the saved dict. */
function openLyricEditor(lyric, onSaved, startSlide) {
  const state = songStateFrom(lyric);
  /* opened from a slide card: land on that slide (clamped to the song's own
     slide list — an arrangement may show a shorter deck than the song has) */
  if (Number.isFinite(Number(startSlide))) {
    state.active = Math.max(0, Math.min(state.slides.length - 1, Math.round(Number(startSlide))));
  }
  let dirty = false;

  const body = openModal(
    lyric ? "Edit song" : "New song",
    `<div class="se-app" id="se-app">
      <header class="se-top">
        <span class="se-top-note">${SE_ICON.music}</span>
        <input id="se-title" class="se-title" maxlength="200" placeholder="Song title" autocomplete="off" spellcheck="false" value="${esc(state.title)}">
        <div class="se-top-right">
          <input id="se-author" class="se-author" maxlength="200" placeholder="Author..." autocomplete="off" value="${esc(state.author)}">
          <button type="button" class="se-x" id="se-close" title="Close">${SE_ICON.close}</button>
        </div>
      </header>

      <div class="se-tagbar">
        <span class="se-tagbar-label">TAGS</span>
        <div class="se-taglist" id="se-taglist"></div>
        <button type="button" class="se-tagadd" id="se-tagadd">+ Add tag</button>
      </div>

      <div class="se-main">
        <aside class="se-left" id="se-left">
          <div class="se-left-tabs">
            <button type="button" class="se-left-tab active" data-stab="style">Style</button>
            <button type="button" class="se-left-tab" data-stab="motion">Motion</button>
            <button type="button" class="se-left-tab" data-stab="notes">Notes</button>
            <button type="button" class="se-left-hide" id="se-left-hide" title="Hide panel">${SE_ICON.panel}</button>
          </div>
          <div class="se-left-scroll" id="se-left-scroll">
            <section class="se-pane active" data-spane="style">
              <div class="se-alignrow">
                <div class="se-seg se-seg-3" data-seg="align">
                  <button type="button" data-align="left" title="Align left">${SE_ICON.alignLeft}</button>
                  <button type="button" data-align="center" class="on" title="Align centre">${SE_ICON.alignCenter}</button>
                  <button type="button" data-align="right" title="Align right">${SE_ICON.alignRight}</button>
                </div>
                <div class="se-seg se-seg-3" data-seg="pos">
                  <button type="button" data-pos="top" title="Top">${SE_ICON.posTop}</button>
                  <button type="button" data-pos="center" class="on" title="Middle">${SE_ICON.posMiddle}</button>
                  <button type="button" data-pos="bottom" title="Bottom">${SE_ICON.posBottom}</button>
                </div>
              </div>

              <div class="se-group">
                <div class="se-group-title">Text Styling</div>
                <label class="se-field"><span>Font</span><select id="se-font"><option value="">Default font</option></select></label>
                <div class="se-field"><span>Color</span>
                  <div class="se-colorwrap">
                    <input type="color" id="se-color" value="#ffffff">
                    <div class="se-swatches" id="se-swatches"></div>
                  </div>
                </div>
                <label class="se-field"><span>Size</span><span class="se-inline"><input id="se-size" type="number" min="12" max="500" step="2" value="102"><span class="se-unit">px</span></span></label>
                <label class="se-field"><span>Spacing</span><span class="se-inline"><input id="se-spacing" type="number" min="-20" max="60" step="1" value="0"><span class="se-unit">px</span></span></label>
                <label class="se-field"><span>Line</span><span class="se-inline"><input id="se-line" type="number" min="0.6" max="5" step="0.1" value="1.4"><span class="se-unit">×</span></span></label>
                <div class="se-field"><span>Style</span>
                  <div class="se-seg se-seg-3" data-seg="format">
                    <button type="button" data-fmt="underline" title="Underline">${SE_ICON.underline}</button>
                    <button type="button" data-fmt="bold" title="Bold">${SE_ICON.bold}</button>
                    <button type="button" data-fmt="italic" title="Italic">${SE_ICON.italic}</button>
                  </div>
                </div>
                <div class="se-field"><span>Case</span>
                  <div class="se-seg se-seg-4" data-seg="case">
                    <button type="button" data-case="upper" title="UPPER CASE">ABC</button>
                    <button type="button" data-case="title" title="Title Case">Abc</button>
                    <button type="button" data-case="sentence" title="Sentence case">Ab.</button>
                    <button type="button" data-case="lower" title="lower case">abc</button>
                  </div>
                </div>
              </div>

              <div class="se-accs">
                <div class="se-acc" data-acc="shadow">
                  <button type="button" class="se-acc-head">Shadow <span class="se-acc-plus">+</span></button>
                  <div class="se-acc-body" hidden>
                    <div class="se-field"><span>Color</span><input type="color" data-acc-color="shadow" value="#000000"></div>
                    <div class="se-field"><span>Offset</span><span class="se-inline"><input type="number" data-acc="shadow-x" value="2" min="-20" max="20"><input type="number" data-acc="shadow-y" value="2" min="-20" max="20"></span></div>
                    <div class="se-field"><span>Blur</span><span class="se-inline"><input type="number" data-acc="shadow-blur" value="6" min="0" max="40"><span class="se-unit">px</span></span></div>
                  </div>
                </div>
                <div class="se-acc" data-acc="glow">
                  <button type="button" class="se-acc-head">Text Glow <span class="se-acc-plus">+</span></button>
                  <div class="se-acc-body" hidden>
                    <div class="se-field"><span>Color</span><input type="color" data-acc-color="glow" value="#29b6f6"></div>
                    <div class="se-field"><span>Blur</span><span class="se-inline"><input type="number" data-acc="glow-blur" value="10" min="0" max="60"><span class="se-unit">px</span></span></div>
                  </div>
                </div>
                <div class="se-acc" data-acc="outline">
                  <button type="button" class="se-acc-head">Outline <span class="se-acc-plus">+</span></button>
                  <div class="se-acc-body" hidden>
                    <div class="se-field"><span>Color</span><input type="color" data-acc-color="outline" value="#000000"></div>
                    <div class="se-field"><span>Width</span><span class="se-inline"><input type="number" data-acc="outline-width" value="1" min="0" max="8" step="0.5"><span class="se-unit">px</span></span></div>
                  </div>
                </div>
                <div class="se-acc" data-acc="box">
                  <button type="button" class="se-acc-head">Text Background <span class="se-acc-plus">+</span></button>
                  <div class="se-acc-body" hidden>
                    <div class="se-field"><span>Color</span><input type="color" data-acc-color="box" value="#000000"></div>
                    <label class="se-check"><input type="checkbox" data-acc="box-on" checked> Show box behind lines</label>
                  </div>
                </div>
              </div>

              <div class="se-apply">
                <div class="se-apply-title">APPLY TO ALL SLIDES</div>
                <div class="se-apply-row one">
                  <button type="button" id="se-apply-style"><span class="se-apply-ico">${SE_ICON.palette}</span><span>Style</span></button>
                </div>
              </div>
            </section>

            <section class="se-pane" data-spane="motion">
              <div class="se-group">
                <div class="se-group-title">Animation</div>
                <p class="se-hint">Hover to preview, click to use.</p>
                <div class="se-seg se-seg-2 se-animdir" data-seg="animdir">
                  <button type="button" data-animdir="in" class="on">In</button>
                  <button type="button" data-animdir="out">Out</button>
                </div>
                <div class="se-chips" id="se-animchips">
                  ${SE_ANIMATIONS.map((name) => `<button type="button" class="se-chipbtn${name === "None" ? " on" : ""}" data-anim="${esc(name)}">${esc(name)}</button>`).join("")}
                </div>
              </div>
              <div class="se-group">
                <div class="se-group-title">Timing</div>
                <label class="se-field"><span>Speed</span><select id="se-animspeed">${SE_SPEEDS.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
                <div class="se-field"><span>Custom</span><span class="se-inline"><input id="se-animcustom" placeholder="Auto"><select id="se-animcustomunit" class="se-mini-select"><option value="s">s</option><option value="ms">ms</option></select></span></div>
                <label class="se-field"><span>Play</span><select id="se-animplay"><option value="once">Once</option><option value="loop">Loop</option><option value="hold">Hold</option></select></label>
                <label class="se-field"><span>Auto-next (s)</span><input id="se-animnext" type="number" min="0" step="1" value="0"></label>
              </div>
              <div class="se-apply">
                <div class="se-apply-row one"><button type="button" data-applyall="animation">${SE_ICON.layers}<span>Animation</span></button></div>
              </div>
            </section>

            <section class="se-pane" data-spane="notes">
              <h3 class="se-notes-title">Presenter Notes</h3>
              <textarea id="se-notes" class="se-notes" rows="12" placeholder="Private cue text, stage display only"></textarea>
              <p class="se-hint">Stage display only, never the audience output. Use for chords, segues or cues.</p>
            </section>
          </div>
        </aside>

        <section class="se-center">
          <div class="se-center-top">
            <button type="button" class="se-labelbtn" id="se-labelbtn">
              <span class="se-dot" id="se-label-dot"></span>
              <span id="se-label-name">Slide Label</span>
              ${SE_ICON.chevronDown}
            </button>
            <div class="se-tools" id="se-tools">
              <button type="button" class="se-tool se-tool-text" id="se-tool-textbox" title="Add a text box to this slide">${SE_ICON.textbox}<span>Textbox</span></button>
              <button type="button" class="se-tool" data-tool="dup" title="Duplicate slide">${SE_ICON.copy}</button>
              <button type="button" class="se-tool" data-tool="align-left" title="Align left">${SE_ICON.alignLeft}</button>
              <button type="button" class="se-tool" data-tool="align-center" title="Align centre">${SE_ICON.alignCenter}</button>
              <button type="button" class="se-tool" data-tool="align-right" title="Align right">${SE_ICON.alignRight}</button>
              <button type="button" class="se-tool" data-tool="dist-h" title="Distribute horizontally" disabled>${SE_ICON.distributeH}</button>
              <button type="button" class="se-tool" data-tool="dist-v" title="Distribute vertically" disabled>${SE_ICON.distributeV}</button>
              <button type="button" class="se-tool" data-tool="forward" title="Bring forward" disabled>${SE_ICON.bringForward}</button>
              <button type="button" class="se-tool" data-tool="backward" title="Send backward" disabled>${SE_ICON.sendBackward}</button>
              <button type="button" class="se-tool" data-tool="up" title="Move slide up">${SE_ICON.moveUp}</button>
              <button type="button" class="se-tool" data-tool="down" title="Move slide down">${SE_ICON.moveDown}</button>
              <button type="button" class="se-tool danger" data-tool="del" title="Delete slide">${SE_ICON.trash}</button>
              <span class="se-tool-sep"></span>
              <button type="button" class="se-tool" data-tool="undo" title="Undo">${SE_ICON.undo}</button>
              <button type="button" class="se-tool" data-tool="redo" title="Redo">${SE_ICON.redo}</button>
              <button type="button" class="se-tool" data-tool="keys" title="Keyboard shortcuts">${SE_ICON.keyboard}</button>
              <span class="se-nav">
                <b id="se-navpos">1 of 1</b>
                <button type="button" class="se-tool" id="se-prev" title="Previous slide">${SE_ICON.chevronLeft}</button>
                <button type="button" class="se-tool" id="se-next" title="Next slide">${SE_ICON.chevronRight}</button>
              </span>
            </div>
          </div>

          <div class="se-stage-wrap" id="se-stage-wrap">
            <div class="se-stage se-checker" id="se-stage"></div>
          </div>

          <div class="se-center-foot" id="se-center-foot">
            <button type="button" class="se-foot-toggle" id="se-foot-toggle" aria-expanded="true" aria-controls="se-foot-items" aria-label="BACKGROUND &amp; TEMPLATES bar">
              <span class="se-foot-chev">${SE_ICON.chevronUp}</span>
              <span class="se-foot-label">BACKGROUND &amp; TEMPLATES</span>
            </button>
            <div class="se-foot-items" id="se-foot-items">
              <button type="button" class="se-chip" id="se-bgbtn">
                <span class="se-chip-swatch" id="se-bg-swatch"></span>
                Background <b id="se-bg-name">Transparent</b> ${SE_ICON.chevronDown}
              </button>
              <button type="button" class="se-chip" id="se-effectbtn">${SE_ICON.layers} <b id="se-effect-name">Off</b> ${SE_ICON.chevronDown}</button>
              <span class="se-chip-sep"></span>
              <button type="button" class="se-chip" id="se-transbtn">${SE_ICON.clock} Transition <b id="se-trans-name">Inherit, 180 ms</b> ${SE_ICON.chevronUp}</button>
              <button type="button" class="se-chip" id="se-applybtn">${SE_ICON.layers} Applies to <b id="se-apply-name">This slide</b> ${SE_ICON.chevronUp}</button>
              <span class="se-chip-sep"></span>
              <button type="button" class="se-chip" id="se-templatebtn">${SE_ICON.wand} Template <b id="se-template-name" hidden></b>${SE_ICON.chevronUp}</button>
            </div>
          </div>
        </section>

        <aside class="se-right">
          <div class="se-right-stage">
            <div class="se-right-main">
              <div class="se-right-head">
                <span>SLIDES</span>
                <button type="button" class="se-new" id="se-new">${SE_ICON.plus} New</button>
                <button type="button" class="se-headbtn" id="se-dupslide" title="Duplicate slide">${SE_ICON.copy}</button>
                <button type="button" class="se-headbtn" id="se-mergeslide" title="Merge this slide with the next one">${SE_ICON.merge}</button>
                <button type="button" class="se-del" id="se-del" title="Delete slide">${SE_ICON.trash}</button>
              </div>
              <div class="se-markhint" id="se-markhint" hidden></div>
              <div class="se-slidelist" id="se-slidelist"></div>
              <div class="se-right-foot">
                <button type="button" class="se-foot-act" id="se-paste" title="Paste Lyrics">${SE_ICON.paste}</button>
                <button type="button" class="se-foot-act" id="se-editall" title="Edit All">${SE_ICON.pencil}</button>
                <button type="button" class="se-foot-act danger" id="se-right-del" title="Delete slide">${SE_ICON.trash}</button>
              </div>
            </div>
            <div class="se-order-inner" id="se-order-inner">
              <div class="se-right-head"><span>CUSTOM SLIDE ORDER</span></div>
              <div class="se-order-tools">
                <select id="se-arrangement" class="se-arrangement"></select>
                <button type="button" class="se-mini" id="se-arrangement-menu" title="Arrangement options">${SE_ICON.dots}</button>
              </div>
              <div class="se-orderlist" id="se-orderlist"></div>
              <div class="se-order-hint" id="se-order-hint">Click + on slides to add them</div>
            </div>
          </div>
          <button type="button" class="se-order-tab" id="se-order-tab" title="Hide / show the custom slide order" aria-expanded="false">
            <span class="se-order-tab-icon">${SE_ICON.panel}</span>
            <span class="se-order-tab-label">ORDER</span>
          </button>
        </aside>
      </div>

      <footer class="se-footer">
        <span class="se-count" id="se-count">1 slide</span>
        <div class="se-footer-actions">
          <button type="button" class="btn ghost" id="se-cancel">Cancel</button>
          <button type="button" class="btn primary" id="se-save">Save</button>
        </div>
      </footer>
      <div class="se-pop-layer" id="se-pop-layer"></div>
      <!-- Unsaved-changes dialog: deliberately identical to the deck
           editor's discard dialog (same title, text and buttons). -->
      <div class="se-discard hidden" id="se-discard" role="dialog" aria-modal="true" aria-labelledby="se-discard-title">
        <div class="se-discard-card">
          <header class="se-discard-head"><h2 id="se-discard-title">Discard Changes</h2></header>
          <div class="se-discard-body"><p>You have unsaved changes. Close without saving?</p></div>
          <footer class="se-discard-foot">
            <button type="button" class="se-discard-keep" id="se-discard-keep">Keep Editing</button>
            <button type="button" class="se-discard-confirm" id="se-discard-confirm">Discard</button>
          </footer>
        </div>
      </div>
    </div>`,
    /* Escape / backdrop clicks land here too (see api.js openModal), so
       every way out asks with the deck-identical discard dialog. */
    { onRequestClose: () => requestClose() }
  );

  /* Full window, no padding, and the stock title row is hidden: the editor
     draws its own header (song title, author, close). */
  const modal = body.closest(".modal");
  const modalBackdrop = modal.parentElement;
  modal.classList.add("modal-full", "se-modal");
  modalBackdrop.classList.add("backdrop-full", "se-backdrop");
  if (modal.firstElementChild) modal.firstElementChild.hidden = true;

  const app = qs("#se-app", body);
  const $ = (selector) => qs(selector, app);
  const $$ = (selector) => qsa(selector, app);
  const stage = $("#se-stage");
  const history = { past: [], future: [] };

  /* The output stage settings (aspect ratio, screen margins, body font)
     fetched from /api/settings: the canvas reshapes to them the moment they
     arrive or change (see seLoadStagePrefs / the "tph-stage-prefs" event),
     so this editor always previews the projector's current screen shape. */
  let stagePrefs = SE_STAGE_PREFS || {};
  const onStagePrefs = (evt) => {
    if (!app.isConnected) {
      window.removeEventListener("tph-stage-prefs", onStagePrefs);
      return;
    }
    stagePrefs = evt.detail || stagePrefs;
    renderCanvas();
  };
  window.addEventListener("tph-stage-prefs", onStagePrefs);

  const current = () => state.slides[state.active] || state.slides[0];

  /* --------------------------------------------------- small utilities -- */

  const seSlug = (name) => String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const seHex6 = (value) => {
    const raw = String(value || "").trim();
    if (/^#[0-9a-f]{6}$/i.test(raw)) return raw;
    if (/^#[0-9a-f]{3}$/i.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
    return "#ffffff";
  };
  const seAdjustCss = (adjust) => {
    const a = adjust || {};
    return `brightness(${Number(a.brightness) || 100}%) contrast(${Number(a.contrast) || 100}%) saturate(${Number(a.saturation) || 100}%) hue-rotate(${Number(a.hue) || 0}deg)`;
  };

  function snapshot() {
    return JSON.stringify({ slides: state.slides, active: state.active });
  }
  function remember() {
    history.past.push(snapshot());
    if (history.past.length > 60) history.past.shift();
    history.future.length = 0;
  }
  function restore(raw) {
    const data = JSON.parse(raw);
    state.slides = data.slides;
    state.active = Math.max(0, Math.min(Number(data.active) || 0, state.slides.length - 1));
    renderAll();
  }
  function undo() {
    if (!history.past.length) return;
    history.future.push(snapshot());
    restore(history.past.pop());
  }
  function redo() {
    if (!history.future.length) return;
    history.past.push(snapshot());
    restore(history.future.pop());
  }

  /* ------------------------------------------------------------ render -- */

  function effectiveBg(slide) {
    const style =
      slide.backgroundStyle && typeof slide.backgroundStyle === "object" ? slide.backgroundStyle : null;
    /* adjust / fit / effect ride on the slide's own background style when
       it has one, else on the song-wide draft being edited */
    const adjust = (style && style.adjust) || state.background.adjust || seAdjustDefault();
    const fit = (style && style.fit) || state.background.fit || "inherit";
    const effect = (style && style.effect) || state.background.effect || "off";
    const media = (id) =>
      (editorBackgrounds || []).find((item) => Number(item.id) === Number(id)) || null;
    /* a background pinned to THIS slide wins */
    if (slide.backgroundId) {
      const found = media(slide.backgroundId);
      if (found) return { kind: found.media_type, id: found.id, url: found.url, name: found.name, adjust, fit, effect };
    }
    /* a solid/gradient painted on this slide wins over the song's media */
    if (style && style.kind === "solid") {
      return { kind: "solid", color: style.color, adjust, fit, effect, name: String(style.color || "").toUpperCase() };
    }
    if (style && style.kind === "gradient") {
      const gradient = SE_GRADIENTS[Number(style.gradient) || 0] || SE_GRADIENTS[0];
      return { kind: "gradient", gradient: Number(style.gradient) || 0, adjust, fit, effect, name: gradient.name };
    }
    /* an explicit transparent on this slide beats the song's background */
    if (style && style.kind === "transparent") {
      return { kind: "transparent", name: "Transparent", adjust, fit, effect };
    }
    if (state.songBackgroundId) {
      const found = media(state.songBackgroundId);
      if (found) return { kind: found.media_type, id: found.id, url: found.url, name: found.name, adjust, fit, effect };
    }
    return { kind: "transparent", name: "Transparent", adjust, fit, effect };
  }

  const seFitCss = (fit) => ({ fit: "contain", stretch: "100% 100%" }[fit] || "cover");
  const seFitVideo = (fit) => ({ fit: "contain", stretch: "fill" }[fit] || "cover");

  /* The output's own soft shadow, from Settings, for slides with no shadow
     of their own — scaled from 1080p design px to this stage. A slide's own
     shadow/glow replaces it on the projector, so it replaces it here too. */
  function seDefaultTextShadow() {
    const p = stagePrefs || {};
    if (p.text_shadow_on === false) return "none";
    const hex = /^#[0-9a-f]{6}$/i.test(p.text_shadow_color || "") ? p.text_shadow_color : "#000000";
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const num = (v, d) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
    const blur = Math.max(0, num(p.text_shadow_blur, 18));
    const dist = Math.max(0, num(p.text_shadow_distance, 3));
    const alpha = Math.min(1, Math.max(0, num(p.text_shadow_opacity, 90) / 100));
    const rgba = `rgba(${r}, ${g}, ${b}, ${alpha})`;
    const pxw = (v) => `${v / 19.2}cqw`;
    return `0 ${pxw(dist)} ${pxw(blur)} ${rgba}, 0 ${pxw(1)} ${pxw(3)} ${rgba}`;
  }

  /* The slide's style as the PROJECTOR applies it (present.js): the size is
     px on a 1920-wide stage (size / 19.2 × 1% of the stage WIDTH, times
     the --se-fit factor, which stays 1 — songs never shrink to fit), letter
     spacing and outline are em of that size, and the weight is the output's
     650 unless bold. Sizing off the stage width — not its height — is what
     keeps the canvas identical to the output and the slide minis at every
     screen ratio: height-based sizing read 33% larger on a 4:3 stage. The
     default font inherits exactly like the projector's words do. The
     line-box background is NOT painted here: the preview builds one .ln
     span per line (paintCanvasText); only the editing state paints it
     inline, behind the caret, the way the words are being typed. */
  function textCss(style, editing) {
    const st = style || {};
    const size = Math.max(12, Number(st.size) || 102);
    const parts = [];
    parts.push(
      st.font
        ? `font-family:"${String(st.font).replace(/["\\]/g, "")}", sans-serif`
        : "font-family:var(--font-body, inherit)"
    );
    parts.push(`font-size:calc(${size} / 19.2 * 1cqw * var(--se-fit, 1))`);
    parts.push(`color:${st.color || "#ffffff"}`);
    parts.push(`line-height:${Number(st.lineHeight) || 1.4}`);
    if (Number(st.spacing)) parts.push(`letter-spacing:${(Number(st.spacing) / size).toFixed(4)}em`);
    parts.push(`font-weight:${st.bold ? 800 : 650}`);
    if (st.italic) parts.push("font-style:italic");
    if (st.underline) parts.push("text-decoration:underline");
    if (st.case) {
      /* sentence case is done on the words themselves (see caseText below):
         CSS has no transform for "first letter of every sentence" */
      const textCase = { upper: "uppercase", lower: "lowercase", title: "capitalize", capitalize: "capitalize", sentence: "none" }[st.case] || st.case;
      if (textCase !== "none") parts.push(`text-transform:${textCase}`);
    }
    parts.push(`text-align:${st.align || "center"}`);
    const shadows = [];
    const pxw = (v) => `${v / 19.2}cqw`;
    if (st.shadow) shadows.push(`${pxw(Number(st.shadow.x) || 0)} ${pxw(Number(st.shadow.y) || 0)} ${pxw(Number(st.shadow.blur) || 0)} ${seHex6(st.shadow.color || "#000000")}`);
    if (st.glow) shadows.push(`0 0 ${pxw(Number(st.glow.blur) || 0)} ${seHex6(st.glow.color || "#29b6f6")}`);
    parts.push(`text-shadow:${shadows.length ? shadows.join(", ") : seDefaultTextShadow()}`);
    if (st.outline) parts.push(`-webkit-text-stroke:${(Number(st.outline.width) || 0) / size}em ${seHex6(st.outline.color || "#000000")}`);
    if (editing && st.box && st.box.on) {
      parts.push(`background:${seHex6(st.box.color || "#000000")}`);
      parts.push("padding:0 .16em");
      parts.push("display:inline");
      parts.push("box-decoration-break:clone");
      parts.push("-webkit-box-decoration-break:clone");
    }
    return parts.join(";");
  }

  /* The displayed words for a case setting. Everything but sentence case is a
     CSS text-transform (textCss); sentence case has to rewrite the text: first
     letter of every sentence upper, the rest lower. Editing always works on
     the raw lines, so startEditing puts them back. */
  function caseText(value, mode) {
    const raw = String(value || "");
    if (mode !== "sentence") return raw;
    return raw
      .toLowerCase()
      .replace(/(^|\n\s*|[.!?]\s+)([a-z\u00e0-\u00ff])/g, (match, before, letter) => before + letter.toUpperCase());
  }

  /* Paint the canvas words exactly as the projector draws the slide: with a
     line box on, one .ln span per lyric line (the output's own box, 76% wide);
     without one, the plain wrapped lines. While EDITING the words are plain
     text again (the raw lines, no sentence-case rewrite) with the box painted
     inline behind the caret — spans under the caret would fight the editor's
     line handling. Re-entered on blur so the preview goes back to the exact
     output drawing. */
  /* Word/character motions animate each word (or letter) in turn, the way
     the Deck Editor's split effects do — not the whole line at once. */
  const SE_WORD_ANIMS = {
    "Word Fade": "word", "Word Rise": "word", "Character Cascade": "char",
    "Word Blur Grow": "word", "Word Zoom": "word", "Word Slide": "word",
    "Word Bounce": "word", "Word Flip": "word",
  };
  const SE_WORD_KF = {
    "Word Fade": "se-fade", "Word Rise": "se-word-rise",
    "Word Blur Grow": "se-word-blur-grow", "Word Zoom": "se-word-zoom",
    "Word Slide": "se-word-slide", "Word Bounce": "se-word-bounce",
    "Word Flip": "se-word-flip", "Character Cascade": "se-char",
  };

  function seAnimDurCss(anim) {
    const speeds = { slow: "1s", medium: "0.6s", fast: "0.3s" };
    let duration = speeds[anim && anim.speed] || "0.6s";
    if (anim && anim.speed === "custom" && anim.custom) {
      duration = `${anim.custom}${anim.customUnit || "s"}`;
    }
    return duration;
  }

  function paintCanvasText(text, slide, editing, overrideAnim) {
    const style = (slide && slide.style) || {};
    text.style.cssText = textCss(style, editing);
    text.style.setProperty(
      "--se-ln-margin",
      style.align === "left" ? "0" : style.align === "right" ? "0 0 0 auto" : "0 auto"
    );
    const lines = slide.lines || [];
    if (editing) {
      text.textContent = lines.join("\n");
      return;
    }
    const shown = caseText(lines.join("\n"), style.case).split("\n");
    const boxed = style.box && style.box.on;
    const animName = overrideAnim != null ? overrideAnim : (slide.animation || {})[state.animDir];
    const wordMode = SE_WORD_ANIMS[animName] || null;
    /* a slide with nothing in it stays plain so the "Type lyrics here…"
       placeholder shows; the projector never draws such a slide */
    if ((!boxed && !wordMode) || !shown.some((line) => line.trim())) {
      text.textContent = shown.join("\n");
      return;
    }
    const kf = SE_WORD_KF[animName] || "se-fade";
    const dur = seAnimDurCss(slide.animation);
    let tick = 0;
    const fill = (host, line) => {
      if (!wordMode) {
        host.textContent = line || "\u00a0";
        return;
      }
      const parts = wordMode === "char" ? Array.from(line) : line.split(/(\s+)/);
      parts.forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) {
          host.appendChild(document.createTextNode(part));
          return;
        }
        const s = document.createElement("span");
        s.className = wordMode === "char" ? "se-char" : "se-word";
        s.style.animation = `${kf} ${dur} ease ${(tick * (wordMode === "char" ? 0.03 : 0.07)).toFixed(2)}s 1 both`;
        s.textContent = part;
        host.appendChild(s);
        tick += 1;
      });
      if (!host.childNodes.length) host.textContent = "\u00a0";
    };
    text.textContent = "";
    shown.forEach((line, lineIdx) => {
      if (boxed) {
        const span = document.createElement("span");
        span.className = "ln";
        span.style.background = seHex6(style.box.color || "#000000");
        fill(span, line);
        text.appendChild(span);
      } else {
        fill(text, line);
        if (lineIdx < shown.length - 1) text.appendChild(document.createTextNode("\n"));
      }
    });
  }

  /* Songs are NOT shrunk to fit in the preview: the projector and the
     slide minis draw every lyric slide at its saved size (the fit in
     applyTextSize only touches Scripture/custom decks), so the canvas must
     too — shrinking a long slide here previewed it smaller than it
     projects. The --se-fit factor therefore always resets to 1. */
  let fitToken = 0;
  function scheduleFit() {
    const token = ++fitToken;
    requestAnimationFrame(() => {
      if (token === fitToken) fitCanvasText();
    });
  }
  function fitCanvasText() {
    if (!stage.isConnected) return;
    const text = qs(".se-canvas-text", stage);
    if (text) text.style.setProperty("--se-fit", "1");
  }

  function renderCanvas() {
    const slide = current();
    const bg = effectiveBg(slide);
    stage.className = `se-stage${bg.kind === "transparent" ? " se-checker" : ""}`;
    stage.innerHTML = "";
    stage.style.background = "";
    const effectClass = bg.effect && bg.effect !== "off" ? ` se-effect-${bg.effect}` : "";
    if (bg.kind === "image") {
      const layer = document.createElement("div");
      layer.className = `se-bglayer${effectClass}`;
      layer.style.backgroundImage = `url("${bg.url}")`;
      layer.style.backgroundSize = seFitCss(bg.fit);
      layer.style.filter = seAdjustCss(bg.adjust);
      stage.appendChild(layer);
    } else if (bg.kind === "video") {
      const video = document.createElement("video");
      video.className = `se-bglayer${effectClass}`;
      video.src = bg.url;
      video.muted = true;
      video.loop = true;
      video.autoplay = true;
      video.playsInline = true;
      video.style.objectFit = seFitVideo(bg.fit);
      video.style.filter = seAdjustCss(bg.adjust);
      stage.appendChild(video);
    } else if (bg.kind === "solid") {
      stage.style.background = bg.color || "#2196f3";
    } else if (bg.kind === "gradient") {
      stage.style.background = (SE_GRADIENTS[bg.gradient] || SE_GRADIENTS[0]).css;
    }

    /* the projector's text stage: a column that places the words by the
       slide's position (top/center/bottom) and alignment, inside the
       Settings screen margins (the inner's padding) */
    const inner = document.createElement("div");
    inner.className = "se-stage-inner";
    inner.style.justifyContent = { top: "flex-start", bottom: "flex-end" }[slide.style.pos] || "center";
    inner.style.alignItems = slide.style.align === "center" ? "center" : "stretch";
    inner.style.textAlign = slide.style.align || "center";

    const text = document.createElement("div");
    const animation = slide.animation[state.animDir] || "None";
    /* word/character motions ride on the per-word spans paintCanvasText
       builds, not on the whole text block */
    const wordAnim = animation && animation !== "None" && SE_WORD_ANIMS[animation];
    text.className = `se-canvas-text${animation && animation !== "None" && !wordAnim ? ` se-anim-${seSlug(animation)}` : ""}`;
    /* paint the words first: it rewrites the inline style, so the animation
       timing below must land after it */
    paintCanvasText(text, slide, false);
    if (animation && animation !== "None") {
      text.style.animationDuration = seAnimDurCss(slide.animation);
      if (slide.animation.play === "loop") text.style.animationIterationCount = "infinite";
    }
    text.contentEditable = "false";
    text.spellcheck = false;
    text.dataset.ph = "Type lyrics here...";

    /* The text box around the words, the way the deck editor's object works:
       a visible frame you drag anywhere and resize from its corner grip.
       Placed, its position and size ride in slide.box as % of the stage
       (the projector's free-placement rule), so the box and the wrap you
       see here match live. Double-click the frame to type. */
    const box = document.createElement("div");
    box.className = "se-tb";
    if (slide.box) {
      box.classList.add("placed");
      paintBox(box, slide.box);
    }
    box.appendChild(text);
    const grip = document.createElement("div");
    grip.className = "se-tb-resize";
    grip.title = "Drag to resize";
    box.appendChild(grip);
    inner.appendChild(box);
    /* extra text boxes ride on the same stage, above the main box */
    (slide.boxes || []).forEach((bx, boxIdx) => {
      const exBox = document.createElement("div");
      exBox.className = "se-tb se-tb-extra placed";
      exBox.dataset.boxIndex = String(boxIdx);
      paintBox(exBox, bx);
      const tx = document.createElement("div");
      tx.className = "se-canvas-text se-extra-text";
      tx.style.cssText = textCss(bx.style ? { ...slide.style, ...bx.style } : slide.style, false);
      tx.style.textAlign = bx.align || "center";
      tx.dataset.ph = "Type text here...";
      tx.contentEditable = "false";
      tx.spellcheck = false;
      const bxAnim = bx.anim;
      if (bxAnim && bxAnim.in && bxAnim.in !== "none" && SE_WORD_ANIMS[bxAnim.in]) {
        const kf = SE_WORD_KF[bxAnim.in] || "se-fade";
        const dur = seAnimDurCss(bxAnim);
        const iter = bxAnim.play === "loop" ? "infinite" : "1";
        const isChar = SE_WORD_ANIMS[bxAnim.in] === "char";
        let wtick = 0;
        (bx.lines || []).forEach((line, li) => {
          const parts = isChar ? Array.from(line) : line.split(/(\s+)/);
          parts.forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) {
              tx.appendChild(document.createTextNode(part));
              return;
            }
            const s = document.createElement("span");
            s.className = isChar ? "se-char" : "se-word";
            s.style.animation = `${kf} ${dur} ease ${(wtick * (isChar ? 0.03 : 0.07)).toFixed(2)}s ${iter} both`;
            s.textContent = part;
            tx.appendChild(s);
            wtick += 1;
          });
          if (li < (bx.lines || []).length - 1) tx.appendChild(document.createTextNode("\n"));
        });
      } else {
        tx.textContent = (bx.lines || []).join("\n");
        if (bxAnim && bxAnim.in && bxAnim.in !== "none") {
          tx.classList.add(`se-anim-${seSlug(bxAnim.in)}`);
          tx.style.animationDuration = seAnimDurCss(bxAnim);
          if (bxAnim.play === "loop") tx.style.animationIterationCount = "infinite";
        }
      }
      exBox.appendChild(tx);
      const del = document.createElement("button");
      del.type = "button";
      del.className = "se-tb-del";
      del.title = "Delete this text box";
      del.textContent = "×";
      exBox.appendChild(del);
      const exGrip = document.createElement("div");
      exGrip.className = "se-tb-resize";
      exGrip.title = "Drag to resize";
      exBox.appendChild(exGrip);
      /* as live: don't let the box paint before its animation's first
         frame applies (it would flash, vanish, then animate in) */
      exBox.style.opacity = "0";
      inner.appendChild(exBox);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (exBox.isConnected) exBox.style.opacity = "";
        })
      );
    });
    stage.appendChild(inner);
    scheduleFit();
  }

  /* left / top / width / height, as % of the stage — exactly what the
     projector reads (bx/by/bw/bh). A box with a painted size wraps its
     words at that width here and live; a legacy box without one keeps
     the old shrink-wrap capped at 62%. */
  function paintBox(boxEl, box) {
    const pos = (value) => {
      const n = Number(value);
      return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
    };
    boxEl.style.left = `${pos(box.x)}%`;
    boxEl.style.top = `${pos(box.y)}%`;
    const w = Number(box.w);
    const h = Number(box.h);
    if (Number.isFinite(w) && w > 0) {
      boxEl.style.width = `${pos(w)}%`;
      boxEl.style.maxWidth = "none";
    } else {
      boxEl.style.width = "";
      boxEl.style.maxWidth = "";
    }
    if (Number.isFinite(h) && h > 0) boxEl.style.height = `${pos(h)}%`;
    else boxEl.style.height = "";
  }

  function renderRail() {
    $("#se-slidelist").innerHTML = state.slides
      .map(
        (slide, index) => `
      <div class="se-sliderow${index === state.active ? " active" : ""}${state.marked.has(index) ? " marked" : ""}" data-index="${index}" draggable="true" title="Drag to reorder the slides">
        ${state.applyTarget === "selected" ? `<button type="button" class="se-markbox${state.marked.has(index) ? " on" : ""}" data-mark="${index}" title="Mark this slide — Apply Background applies to marked slides" aria-pressed="${state.marked.has(index)}" aria-label="Mark slide ${index + 1}">${state.marked.has(index) ? SE_ICON.check : ""}</button>` : ""}
        <span class="se-dot" style="--dot:${songLabelColor(slide.label)}" title="Ctrl+click a slide to mark it for bulk changes"></span>
        <span class="se-sliderow-label">${esc(slide.label || "Slide Label")}</span>
        <button type="button" class="se-rowbtn" data-row-act="dup" title="Duplicate slide">${SE_ICON.copy}</button>
        <button type="button" class="se-rowbtn se-rowadd" data-row-act="order" title="Add to custom slide order">${SE_ICON.plusCircle}</button>
      </div>`
      )
      .join("");
  }

  function renderOrder() {
    const arrangement = state.arrangements[state.arrangement] || { order: [] };
    const select = $("#se-arrangement");
    select.innerHTML = state.arrangements
      .map((entry, index) => `<option value="${index}"${index === state.arrangement ? " selected" : ""}>${esc(entry.name)}</option>`)
      .join("");
    $("#se-orderlist").innerHTML = arrangement.order
      .map((slideIndex, position) => {
        const slide = state.slides[slideIndex];
        if (!slide) return "";
        return `
        <div class="se-orderrow" data-pos="${position}">
          <span class="se-dot" style="--dot:${songLabelColor(slide.label)}"></span>
          <span class="se-orderrow-label">${esc(slide.label || "Slide Label")}</span>
          <button type="button" class="se-rowbtn" data-order-act="up" title="Move up">${SE_ICON.moveUp}</button>
          <button type="button" class="se-rowbtn" data-order-act="down" title="Move down">${SE_ICON.moveDown}</button>
          <button type="button" class="se-rowbtn" data-order-act="remove" title="Remove">${SE_ICON.close}</button>
        </div>`;
      })
      .join("");
    $("#se-order-hint").hidden = arrangement.order.length > 0;
  }

  function renderTags() {
    $("#se-taglist").innerHTML = state.tags
      .map(
        (tag, index) =>
          `<span class="se-tag">${esc(tag)}<button type="button" class="se-tag-x" data-tag-del="${index}" title="Remove tag">${SE_ICON.close}</button></span>`
      )
      .join("");
  }

  const transitionName = (mode) =>
    ({ inherit: "Inherit", none: "Off", fade: "Fade", dissolve: "Dissolve" })[mode] || "Inherit";

  function renderChrome() {
    const slide = current();
    const bg = effectiveBg(slide);
    const count = state.slides.length;
    $("#se-count").textContent = `${count} slide${count === 1 ? "" : "s"}`;
    $("#se-navpos").textContent = `${state.active + 1} of ${count}`;
    $("#se-label-name").textContent = slide.label || "Slide Label";
    $("#se-label-dot").style.setProperty("--dot", songLabelColor(slide.label));
    $("#se-bg-name").textContent = bg.name || "Transparent";
    const swatch = $("#se-bg-swatch");
    swatch.style.background =
      bg.kind === "image" || bg.kind === "video"
        ? `url("${bg.url}") center / cover`
        : bg.kind === "solid"
          ? bg.color
          : bg.kind === "gradient"
            ? (SE_GRADIENTS[bg.gradient] || SE_GRADIENTS[0]).css
            : "";
    $("#se-trans-name").textContent = `${transitionName(state.transition.mode)}, ${state.transition.speed} ms`;
    $("#se-apply-name").textContent =
      { slide: "This slide", selected: "Selected slides", all: "All slides" }[state.applyTarget] || "This slide";
    /* the layers chip is the background-adjustment chip: "On" whenever
       this slide's background is adjusted, else its motion effect */
    $("#se-effect-name").textContent = seAdjustOn(bg.adjust)
      ? "On"
      : !bg.effect || bg.effect === "off"
        ? "Off"
        : bg.effect === "drift"
          ? "Drift"
          : "Slow zoom";
    $("#se-effectbtn").title = "Adjust the background";
    /* while "Selected" is the apply target the rail grows checkboxes and a
       hint saying only the marked slides receive the background */
    const hint = $("#se-markhint");
    if (hint) {
      hint.hidden = state.applyTarget !== "selected";
      hint.textContent = state.applyTarget === "selected"
        ? `${state.marked.size} marked — tick slides and Apply Background changes only those.`
        : "";
    }
    const templateName = $("#se-template-name");
    if (templateName) {
      const name = slide.templateName || "";
      templateName.textContent = name;
      templateName.hidden = !name;
    }
  }

  function syncStyle() {
    const style = effectiveStyle();
    const setVal = (selector, value) => {
      const element = $(selector);
      if (element && element !== document.activeElement) element.value = value;
    };
    setVal("#se-color", seHex6(style.color));
    setVal("#se-size", style.size);
    setVal("#se-spacing", style.spacing);
    setVal("#se-line", style.lineHeight);
    const font = $("#se-font");
    if (font && font !== document.activeElement) font.value = style.font || "";
    $$("[data-seg='align'] button").forEach((btn) => btn.classList.toggle("on", btn.dataset.align === style.align));
    $$("[data-seg='pos'] button").forEach((btn) => btn.classList.toggle("on", btn.dataset.pos === style.pos));
    $$("[data-seg='format'] button").forEach((btn) => btn.classList.toggle("on", !!style[btn.dataset.fmt]));
    $$("[data-seg='case'] button").forEach((btn) => btn.classList.toggle("on", btn.dataset.case === style.case));
    $$("#se-swatches .se-swatch").forEach((swatch) =>
      swatch.classList.toggle("on", String(swatch.dataset.color).toLowerCase() === String(style.color).toLowerCase())
    );
  }

  function syncMotion() {
    const animation = activeAnimTarget();
    $$("[data-seg='animdir'] button").forEach((btn) => btn.classList.toggle("on", btn.dataset.animdir === state.animDir));
    $$("#se-animchips .se-chipbtn").forEach((btn) =>
      btn.classList.toggle("on", String(btn.dataset.anim).toLowerCase() === String(animation[state.animDir] || "none").toLowerCase())
    );
    $("#se-animspeed").value = animation.speed;
    $("#se-animcustom").value = animation.custom;
    $("#se-animcustomunit").value = animation.customUnit;
    $("#se-animplay").value = animation.play;
    $("#se-animnext").value = current().animation.autoNext;
  }

  function syncNotes() {
    const notes = $("#se-notes");
    if (notes !== document.activeElement) notes.value = state.notes;
  }

  function renderAll() {
    renderRail();
    renderCanvas();
    renderOrder();
    renderTags();
    renderChrome();
    syncStyle();
    syncMotion();
    syncNotes();
  }

  renderAll();

  /* ---------------------------------------------------- slide actions --- */

  function selectSlide(index) {
    const next = Math.max(0, Math.min(Number(index) || 0, state.slides.length - 1));
    if (next === state.active) {
      renderChrome();
      return;
    }
    state.active = next;
    state.activeExtra = null;
    renderRail();
    renderCanvas();
    renderChrome();
    syncStyle();
    syncMotion();
  }

  function addSlide(after = state.active, focus = false) {
    remember();
    const slide = {
      label: "",
      lines: [],
      backgroundId: null,
      backgroundStyle: null,
      box: null,
      boxes: [],
      style: { ...current().style },
      animation: songDefaultAnimation(),
    };
    state.slides.splice(after + 1, 0, slide);
    state.active = after + 1;
    dirty = true;
    renderAll();
    if (focus) {
      const text = $(".se-canvas-text");
      if (text) text.focus();
    }
  }

  function duplicateSlide(index) {
    const source = state.slides[index];
    if (!source) return;
    remember();
    state.slides.splice(index + 1, 0, JSON.parse(JSON.stringify(source)));
    state.active = index + 1;
    dirty = true;
    renderAll();
  }

  /* Keep the marks and the custom orders pointing at the same slides after
     one is removed. */
  function forgetSlide(index) {
    const marked = new Set();
    state.marked.forEach((at) => {
      if (at < index) marked.add(at);
      else if (at > index) marked.add(at - 1);
    });
    state.marked = marked;
    state.arrangements.forEach((arrangement) => {
      arrangement.order = arrangement.order
        .filter((at) => at !== index)
        .map((at) => (at > index ? at - 1 : at));
    });
  }

  function deleteSlide(index = state.active) {
    if (state.slides.length <= 1) {
      state.slides[0] = {
        ...state.slides[0],
        label: "",
        lines: [],
        backgroundId: null,
        backgroundStyle: null,
      };
      state.active = 0;
      renderAll();
      return;
    }
    remember();
    state.slides.splice(index, 1);
    forgetSlide(index);
    state.active = Math.max(
      0,
      Math.min(state.active > index ? state.active - 1 : state.active, state.slides.length - 1)
    );
    dirty = true;
    renderAll();
  }

  /* Move one slide to a new index (drag & drop, ↑ / ↓). Marks and custom
     orders follow their slides instead of staying on the old index. */
  function moveSlideTo(from, to) {
    if (
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= state.slides.length ||
      to >= state.slides.length
    ) {
      return;
    }
    remember();
    const [moved] = state.slides.splice(from, 1);
    state.slides.splice(to, 0, moved);
    const remap = (at) => {
      if (at === from) return to;
      if (from < to && at > from && at <= to) return at - 1;
      if (to < from && at >= to && at < from) return at + 1;
      return at;
    };
    state.marked = new Set([...state.marked].map(remap));
    state.arrangements.forEach((arrangement) => {
      arrangement.order = arrangement.order.map(remap);
    });
    state.active = to;
    dirty = true;
    renderAll();
  }

  function moveSlide(delta) {
    moveSlideTo(state.active, state.active + delta);
  }

  /* Join this slide with the one after it: their lines become one slide. */
  function mergeWithNext() {
    const at = state.active;
    const next = state.slides[at + 1];
    if (!next) {
      toast("There is no slide after this one.", "error");
      return;
    }
    remember();
    const slide = state.slides[at];
    slide.lines = [...(slide.lines || []), ...(next.lines || [])];
    if (!slide.label) slide.label = next.label;
    state.slides.splice(at + 1, 1);
    forgetSlide(at + 1);
    dirty = true;
    renderAll();
  }

  function appendSlides(list) {
    if (!list || !list.length) return;
    const style = { ...current().style };
    if (
      state.slides.length === 1 &&
      !state.slides[0].lines.some((line) => line.trim()) &&
      !state.slides[0].label
    ) {
      state.slides = [];
    }
    const at = state.slides.length;
    for (const slide of list) {
      state.slides.push({
        label: slide.label || "",
        lines: slide.lines || [],
        backgroundId: null,
        backgroundStyle: null,
        box: null,
        style: { ...style },
        animation: songDefaultAnimation(),
      });
    }
    state.active = at;
    dirty = true;
    renderAll();
  }

  function toggleMark(index) {
    if (state.marked.has(index)) state.marked.delete(index);
    else state.marked.add(index);
    renderRail();
    renderChrome();
  }

  function addToOrder(index) {
    const arrangement = state.arrangements[state.arrangement];
    if (!arrangement) return;
    arrangement.order.push(index);
    renderOrder();
    toast(`Added slide ${index + 1} to “${arrangement.name}”.`);
  }

  /* --------------------------------------------------------- popovers --- */

  let activePop = null;

  function closePop() {
    if (!activePop) return;
    const pop = activePop;
    activePop = null;
    pop.backdrop.remove();
    pop.element.remove();
    document.removeEventListener("keydown", pop.onKey, true);
    if (pop.restoreEsc) document.addEventListener("keydown", pop.restoreEsc, true);
    if (pop.onClose) pop.onClose();
  }

  function openPop({ html, anchor = null, className = "", dim = false, onReady = null, onClose = null }) {
    closePop();
    const layer = $("#se-pop-layer");
    const backdrop = document.createElement("div");
    backdrop.className = `se-pop-backdrop${dim ? " dim" : ""}`;
    const element = document.createElement("div");
    element.className = `se-pop ${className}`.trim();
    element.innerHTML = html;
    layer.append(backdrop, element);

    /* Paint the panel's content FIRST, then measure it: measuring the
       empty shell placed tall panels (the background popover) too low on
       screen, pushing their Apply footer below the visible window. */
    activePop = { backdrop, element, onKey: null, restoreEsc: null, onClose };
    if (onReady) onReady(element);

    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      const margin = 8;
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      const maxLeft = Math.max(margin, window.innerWidth - width - margin);
      const left = Math.min(Math.max(margin, rect.left), maxLeft);
      let top = rect.bottom + 6;
      if (top + height > window.innerHeight - margin) {
        top = Math.max(margin, rect.top - height - 6);
      }
      /* a panel taller than the space above its anchor still fits the
         window (its body scrolls; the footer stays pinned) */
      if (top + height > window.innerHeight - margin) {
        top = Math.max(margin, window.innerHeight - height - margin);
      }
      element.style.left = `${left}px`;
      element.style.top = `${top}px`;
    } else {
      element.classList.add("center");
    }

    const onKey = (evt) => {
      if (evt.key !== "Escape" || evt.ctrlKey || evt.metaKey || evt.altKey) return;
      if (qs("#confirm-root")) return; /* a question on top owns this Escape */
      if (element.querySelector(".se-loops-overlay")) return; /* the loops library owns this Escape (it closes itself) */
      evt.preventDefault();
      evt.stopPropagation();
      closePop();
    };

    /* Park the modal's own Escape handler while a popover is open, so the
       first Escape closes the popover and not the whole editor. */
    const modalEsc = modalBackdrop._escapeHandler;
    if (modalEsc) document.removeEventListener("keydown", modalEsc, true);
    document.addEventListener("keydown", onKey, true);

    backdrop.addEventListener("mousedown", (evt) => {
      evt.preventDefault();
      closePop();
    });
    element.addEventListener("click", (evt) => {
      if (evt.target.closest("[data-pop-close]")) {
        evt.preventDefault();
        closePop();
      }
    });

    activePop = { backdrop, element, onKey, restoreEsc: modalEsc || null, onClose };
    /* onReady already ran above (before measuring) — exactly once */
    return element;
  }

  /* ------------------------------------------------------ paste lyrics -- */

  function openPaste() {
    let per = state.linesPerSlide || 0;
    let names = true;
    openPop({
      dim: true,
      className: "se-sheet se-paste-sheet",
      html: `
        <div class="se-sheet-head">
          <span class="se-sheet-title">${SE_ICON.paste} Paste Lyrics</span>
          <button type="button" class="se-x" data-pop-close title="Close">${SE_ICON.close}</button>
        </div>
        <div class="se-sheet-body">
          <p class="se-sheet-desc">Paste your full lyrics below. Separate slides with <b>blank lines</b>. Lines starting with <b>[Verse]</b>, <b>[Chorus]</b>, etc. will auto-detect labels.</p>
          <div class="se-sheet-row">
            <span>Lines per slide (paste lyrics)</span>
            <div class="se-seg se-seg-5" data-paste-seg="lps">
              ${[[0, "Auto"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]]
                .map(([value, label]) => `<button type="button" data-lps="${value}"${value === per ? ' class="on"' : ""}>${label}</button>`)
                .join("")}
            </div>
          </div>
          <div class="se-sheet-row">
            <span>Section names</span>
            <div class="se-seg se-seg-2 grow" data-paste-seg="names">
              <button type="button" data-names="read" class="on">Read them</button>
              <button type="button" data-names="keep">Keep as lyrics</button>
            </div>
          </div>
          <textarea id="se-paste-text" class="se-sheet-text" spellcheck="false" placeholder="Paste the whole song here…"></textarea>
        </div>
        <div class="se-sheet-foot">
          <span class="se-detected" id="se-paste-count">No slides detected</span>
          <span class="grow"></span>
          <button type="button" class="btn ghost" data-pop-close>Cancel</button>
          <button type="button" class="btn primary" id="se-paste-import">${SE_ICON.paste} Import Slides</button>
        </div>`,
      onReady(pop) {
        const area = qs("#se-paste-text", pop);
        const count = qs("#se-paste-count", pop);
        const parsed = () => songParseText(area.value, { linesPerSlide: per, readNames: names });
        const recount = () => {
          const slides = parsed().filter((slide) => slide.lines.some((line) => line.trim()) || slide.label);
          count.textContent = slides.length
            ? `${slides.length} slide${slides.length === 1 ? "" : "s"} detected`
            : "No slides detected";
        };
        area.addEventListener("input", recount);
        pop.addEventListener("click", (evt) => {
          const lps = evt.target.closest("[data-lps]");
          if (lps) {
            per = Number(lps.dataset.lps) || 0;
            qsa("[data-lps]", pop).forEach((btn) => btn.classList.toggle("on", btn === lps));
            recount();
            return;
          }
          const nameBtn = evt.target.closest("[data-names]");
          if (nameBtn) {
            names = nameBtn.dataset.names === "read";
            qsa("[data-names]", pop).forEach((btn) => btn.classList.toggle("on", btn === nameBtn));
            recount();
            return;
          }
          if (evt.target.closest("#se-paste-import")) {
            const slides = parsed().filter((slide) => slide.lines.some((line) => line.trim()) || slide.label);
            if (!slides.length) {
              toast("Paste some lyrics first.", "error");
              return;
            }
            remember();
            appendSlides(slides);
            state.linesPerSlide = per;
            closePop();
          }
        });
        area.focus();
        recount();
      },
    });
  }

  /* ----------------------------------------------------- edit all slides -- */

  function openEditAll() {
    openPop({
      dim: true,
      className: "se-sheet se-editall-sheet",
      html: `
        <div class="se-sheet-head">
          <span class="se-sheet-title">${SE_ICON.pencil} Edit All Slides</span>
          <button type="button" class="se-x" data-pop-close title="Close">${SE_ICON.close}</button>
        </div>
        <div class="se-sheet-body">
          <p class="se-sheet-desc">Paste your full lyrics below. Separate slides with <b>blank lines</b>. Lines starting with <b>[Verse]</b>, <b>[Chorus]</b>, etc. will auto-detect labels.</p>
          <textarea id="se-editall-text" class="se-sheet-text" spellcheck="false">${esc(songSlidesToText(state.slides))}</textarea>
        </div>
        <div class="se-sheet-foot">
          <span class="se-detected" id="se-editall-count"></span>
          <span class="grow"></span>
          <button type="button" class="btn ghost" data-pop-close>Cancel</button>
          <button type="button" class="btn primary" id="se-editall-save">${SE_ICON.paste} Save Changes</button>
        </div>`,
      onReady(pop) {
        const area = qs("#se-editall-text", pop);
        const count = qs("#se-editall-count", pop);
        const parsed = () => songParseText(area.value, { linesPerSlide: 0, readNames: true });
        const kept = () =>
          parsed().filter((slide) => slide.lines.some((line) => line.trim()) || slide.label);
        const recount = () => {
          const n = kept().length;
          count.textContent = n ? `${n} slide${n === 1 ? "" : "s"} detected` : "No slides detected";
        };
        area.addEventListener("input", recount);
        recount();
        qs("#se-editall-save", pop).addEventListener("click", () => {
          const slides = kept();
          if (!slides.length) {
            toast("There is nothing to save.", "error");
            return;
          }
          remember();
          const old = state.slides;
          state.slides = slides.map((slide, index) => ({
            label: slide.label || "",
            lines: slide.lines,
            backgroundId: old[index] ? old[index].backgroundId : null,
            backgroundStyle: old[index] ? old[index].backgroundStyle : null,
            box: old[index] ? old[index].box : null,
            style: old[index] ? { ...old[index].style } : { ...songDefaultStyle() },
            animation: old[index] ? { ...old[index].animation } : songDefaultAnimation(),
          }));
          state.active = 0;
          dirty = true;
          closePop();
          renderAll();
        });
      },
    });
  }

  /* -------------------------------------------------------- slide label -- */

  function openLabelMenu() {
    openPop({
      anchor: $("#se-labelbtn"),
      className: "se-menu se-labelmenu",
      html: `<div class="se-menu-scroll">
        ${SE_LABELS.map(
          (label) =>
            `<button type="button" class="se-menu-item${label === current().label ? " on" : ""}" data-label="${esc(label)}">
               <span class="se-dot" style="--dot:${songLabelColor(label)}"></span>
               <span class="grow">${esc(label || "Slide Label")}</span>
               ${label === current().label ? SE_ICON.check : ""}
             </button>`
        ).join("")}
        <button type="button" class="se-menu-item" data-label="__custom">Custom…</button>
      </div>`,
      onReady(pop) {
        pop.addEventListener("click", async (evt) => {
          const btn = evt.target.closest("[data-label]");
          if (!btn) return;
          let label = btn.dataset.label;
          if (label === "__custom") {
            label = await promptBox("Custom slide label", current().label || "");
            if (label === null) return;
            label = String(label).trim().slice(0, 60);
          }
          remember();
          current().label = label;
          dirty = true;
          closePop();
          renderAll();
        });
      },
    });
  }

  /* -------------------------------------------------------- arrangement -- */

  function openArrangementMenu() {
    openPop({
      anchor: $("#se-arrangement-menu"),
      className: "se-menu",
      html: `
        <button type="button" class="se-menu-item" data-arr="new">${SE_ICON.plus} New arrangement</button>
        <button type="button" class="se-menu-item" data-arr="dup">${SE_ICON.copy} Duplicate as a new arrangement</button>
        <button type="button" class="se-menu-item" data-arr="rename">${SE_ICON.pencil} Rename</button>
        <button type="button" class="se-menu-item se-danger" data-arr="delete">${SE_ICON.trash} Delete arrangement</button>`,
      onReady(pop) {
        pop.addEventListener("click", async (evt) => {
          const btn = evt.target.closest("[data-arr]");
          if (!btn) return;
          const at = state.arrangement;
          const act = btn.dataset.arr;
          if (act === "new") {
            const name = await promptBox("Name the arrangement", `Arrangement ${state.arrangements.length}`);
            if (name === null) return;
            state.arrangements.push({
              name: String(name).trim() || `Arrangement ${state.arrangements.length}`,
              order: [],
            });
            state.arrangement = state.arrangements.length - 1;
          } else if (act === "dup") {
            const source = state.arrangements[at];
            state.arrangements.push({ name: `${source.name} (copy)`, order: [...source.order] });
            state.arrangement = state.arrangements.length - 1;
          } else if (act === "rename") {
            const name = await promptBox("Rename the arrangement", state.arrangements[at].name);
            if (name === null) return;
            state.arrangements[at].name = String(name).trim() || state.arrangements[at].name;
          } else if (act === "delete") {
            if (state.arrangements.length <= 1) {
              toast("The last arrangement cannot be deleted.", "error");
              return;
            }
            if (!(await confirmBox(`Delete “${state.arrangements[at].name}”?`, { title: "Delete arrangement" }))) return;
            state.arrangements.splice(at, 1);
            state.arrangement = Math.max(0, at - 1);
          }
          dirty = true;
          closePop();
          renderOrder();
        });
      },
    });
  }

  /* ---------------------------------------------------------- background -- */

  /* Import a chosen file into the background library (the "Local Media"
     button), select it as the draft background and open the grid on it. */
  async function uploadLocalBackground(file, kind, onDone) {
    try {
      const extra = { loop: "true" };
      if (kind === "video" && typeof readVideoDuration === "function") {
        const seconds = await readVideoDuration(file);
        if (seconds) extra.duration = seconds;
      }
      const created = await TPH.postFile("/api/backgrounds", file, extra);
      editorBackgrounds = null; /* the library grew: reload it */
      await loadEditorBackgrounds();
      onDone(created, kind);
    } catch (error) {
      fail(error);
    }
  }

  /* The loops library as a floating overlay panel over the background
     popover: the shipped built-in loops as cards (∞ badge, BUILT-IN label),
     click to select, then "Use Selected Media" adopts it as the draft. */
  function openLoopsLibrary(pop, draft, onPicked) {
    const existing = qs(".se-loops-overlay", pop);
    if (existing) existing.remove();
    let sortNewest = true;
    let picked = null;
    const overlay = document.createElement("div");
    overlay.className = "se-loops-overlay";
    const paint = () => {
      const rows = (editorBackgrounds || []).filter((bg) => bg.builtin || bg.loop);
      const byDate = (a, b) => String(a.created_at || "").localeCompare(String(b.created_at || ""));
      rows.sort(sortNewest ? (a, b) => byDate(b, a) : byDate);
      qs(".se-loops-grid", overlay).innerHTML = rows.length
        ? rows
            .map(
              (bg) => `
            <button type="button" class="se-loopcard${picked === bg.id ? " on" : ""}" data-loop="${bg.id}">
              <span class="se-loopthumb">
                ${bg.media_type === "video" ? `<video src="${esc(bg.url)}" muted preload="metadata"></video>` : `<img src="${esc(bg.url)}" alt="" loading="lazy">`}
                <span class="se-loopbadge">${SE_ICON.loop}</span>
              </span>
              <span class="se-loopname">${esc(bg.name)}</span>
              <span class="se-looplabel">${bg.builtin ? "BUILT-IN" : "LOOP"}</span>
            </button>`
            )
            .join("")
        : `<div class="se-empty">No loops in the library yet.</div>`;
      qs("[data-loops-use]", overlay).disabled = picked == null;
      const name = qs(".se-loops-picked", overlay);
      const found = rows.find((bg) => bg.id === picked);
      if (name) name.textContent = found ? found.name : "";
    };
    overlay.innerHTML = `
      <div class="se-loops-card" role="dialog" aria-modal="true" aria-label="Select Loop from Library">
        <header class="se-loops-head">
          <h3>Select Loop from Library</h3>
          <button type="button" class="se-x" data-loops-close title="Close">${SE_ICON.close}</button>
        </header>
        <div class="se-loops-tools">
          <button type="button" class="se-loops-sort" data-loops-sort>${SE_ICON.clock} <span>Newest</span></button>
        </div>
        <div class="se-loops-grid"></div>
        <footer class="se-loops-foot">
          <span class="se-loops-picked"></span>
          <button type="button" class="btn small ghost" data-loops-close>Cancel</button>
          <button type="button" class="btn small primary" data-loops-use disabled>Use Selected Media</button>
        </footer>
      </div>`;
    pop.appendChild(overlay);
    paint();
    overlay.addEventListener("click", (evt) => {
      if (evt.target === overlay || evt.target.closest("[data-loops-close]")) {
        overlay.remove();
        return;
      }
      if (evt.target.closest("[data-loops-sort]")) {
        sortNewest = !sortNewest;
        qs("[data-loops-sort] span", overlay).textContent = sortNewest ? "Newest" : "Oldest";
        paint();
        return;
      }
      const card = evt.target.closest("[data-loop]");
      if (card) {
        picked = Number(card.dataset.loop);
        paint();
        return;
      }
      if (evt.target.closest("[data-loops-use]") && picked != null) {
        const bg = (editorBackgrounds || []).find((item) => item.id === picked);
        overlay.remove();
        if (bg) onPicked(bg);
      }
    });
    overlay.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        overlay.remove();
      }
    });
  }

  async function openBackgroundMenu() {
    await loadEditorBackgrounds();
    const draft = state.background;
    if (!draft.fit) draft.fit = "inherit";
    if (!draft.adjust) draft.adjust = seAdjustDefault();
    let tab =
      draft.kind === "gradient"
        ? "gradient"
        : draft.kind === "video"
          ? "video"
          : draft.kind === "loop"
            ? "loops"
            : draft.kind === "image"
              ? "image"
              : "solid";
    let browsing = null; /* the Image/Video library grid is open for this tab */

    openPop({
      anchor: $("#se-bgbtn"),
      className: "se-bgpop",
      html: `
        <div class="se-bgtabs">
          ${[["solid", "Solid Color"], ["gradient", "Gradient Background"], ["image", "Image"], ["video", "Video"], ["loops", "Loops"]]
            .map(([value, label]) => `<button type="button" data-bgtab="${value}">${label}</button>`)
            .join("")}
        </div>
        <div class="se-bgbody" id="se-bgbody"></div>
        <div class="se-adjust" id="se-adjust" hidden>
          <h4>Adjust the background</h4>
          <p class="se-hint">Pick a video or image background to adjust it.</p>
          ${[["brightness", "Brightness", 200, "%"], ["contrast", "Contrast", 200, "%"], ["saturation", "Saturation", 200, "%"], ["hue", "Hue", 360, "°"]]
            .map(
              ([key, label, max, unit]) => `
            <label class="se-slider-row">
              <span>${label}</span>
              <input type="range" min="0" max="${max}" value="${draft.adjust[key]}" data-adjust="${key}">
              <output>${draft.adjust[key]}${unit}</output>
            </label>`
            )
            .join("")}
          <div class="se-adjust-resetrow">
            <button type="button" class="btn small ghost" id="se-adjust-reset">${SE_ICON.undo} Reset</button>
          </div>
        </div>
        <div class="se-bgfoot">
          <span class="se-bgcurrent" id="se-bgcurrent"></span>
          <span class="grow"></span>
          <button type="button" class="btn small ghost" id="se-bgadjust">${SE_ICON.wand} Adjust</button>
          <button type="button" class="btn small primary" id="se-bgapply">${SE_ICON.check} Apply Background</button>
        </div>`,
      onReady(pop) {
        const body = qs("#se-bgbody", pop);
        const currentName = () => {
          if (draft.kind === "transparent") return "Transparent";
          if (draft.kind === "solid") return String(draft.color || "").toUpperCase();
          if (draft.kind === "gradient") return (SE_GRADIENTS[Number(draft.gradient) || 0] || SE_GRADIENTS[0]).name;
          const found = (editorBackgrounds || []).find((item) => Number(item.id) === Number(draft.id));
          return found ? found.name : "Background";
        };
        const paintCurrent = () => {
          qs("#se-bgcurrent", pop).textContent = currentName();
        };
        /* Content changes (tab switch, opening the Adjust section) can grow
           the panel past the bottom of the window — pull it back in so the
           pinned Apply Background footer always stays on screen. */
        const clampPop = () => {
          let r = pop.getBoundingClientRect();
          if (r.bottom > window.innerHeight - 8) {
            pop.style.top = `${Math.max(8, window.innerHeight - r.height - 8)}px`;
            r = pop.getBoundingClientRect(); /* a repaint can grow it again */
            if (r.bottom > window.innerHeight - 8) {
              pop.style.top = `${Math.max(8, window.innerHeight - r.height - 8)}px`;
            }
          } else if (r.top < 8) {
            pop.style.top = "8px";
          }
          if (r.right > window.innerWidth - 8) {
            pop.style.left = `${Math.max(8, window.innerWidth - r.width - 8)}px`;
          }
        };
        const paintTabs = () => {
          qsa("[data-bgtab]", pop).forEach((btn) => btn.classList.toggle("on", btn.dataset.bgtab === tab));
        };
        const paintBody = () => {
          if (tab === "solid") {
            body.innerHTML = `
              <div class="se-solidrow">
                <button type="button" class="se-transparent${draft.kind === "transparent" ? " on" : ""}" data-bgtrans>${SE_ICON.check} Transparent</button>
                <input type="color" id="se-bgcolor" value="${seHex6(draft.color)}">
                <span class="se-bgcolor-name">${draft.kind === "solid" ? String(draft.color || "").toUpperCase() : "TRANSPARENT"}</span>
              </div>
              <div class="se-swatches se-bgswatches">
                ${SE_SWATCHES.map(
                  (color) =>
                    `<button type="button" class="se-swatch${draft.kind === "solid" && draft.color === color ? " on" : ""}" data-bgcolor="${color}" style="--c:${color}" title="${color}"></button>`
                ).join("")}
              </div>`;
          } else if (tab === "gradient") {
            body.innerHTML = `
              <div class="se-gradgrid">
                ${SE_GRADIENTS.map(
                  (gradient, index) =>
                    `<button type="button" class="se-grad${draft.kind === "gradient" && Number(draft.gradient) === index ? " on" : ""}" data-grad="${index}" style="background:${gradient.css}" title="${esc(gradient.name)}"></button>`
                ).join("")}
              </div>
              <p class="se-gradname">Selected: <b>${esc((SE_GRADIENTS[Number(draft.gradient) || 0] || SE_GRADIENTS[0]).name)}</b></p>`;
          } else if (tab === "loops") {
            body.innerHTML = `
              <button type="button" class="se-bgbrowse-loops" data-browse-loops>${SE_ICON.loop} Browse Loops</button>
              ${draft.kind === "loop" && draft.id ? `<p class="se-gradname">Selected loop: <b>${esc(currentName())}</b></p>` : ""}`;
          } else {
            const list = (editorBackgrounds || []).filter((bg) =>
              tab === "image" ? bg.media_type === "image" : bg.media_type === "video"
            );
            const picked = list.find((bg) => Number(draft.id) === bg.id) || null;
            body.innerHTML = `
              <div class="se-bgmedia-actions">
                <button type="button" class="${browsing === tab ? "on" : ""}" data-bgbrowse="${tab}">${tab === "image" ? SE_ICON.image : SE_ICON.video} Browse Media</button>
                <button type="button" data-bglocal="${tab}">${SE_ICON.folder} Local Media</button>
              </div>
              <div class="se-bgp-fitrow">
                <span>Fit</span>
                <div class="se-seg se-seg-4" data-bgfitseg>
                  ${SE_BG_FITS.map(([value, label]) => `<button type="button" data-bgfit="${value}"${draft.fit === value ? ' class="on"' : ""}>${label}</button>`).join("")}
                </div>
              </div>
              ${picked ? `<p class="se-gradname">Selected: <b>${esc(picked.name)}</b></p>` : ""}
              ${browsing === tab
                ? list.length
                  ? `<div class="se-bggrid">
                      ${list
                        .map(
                          (bg) => `
                        <button type="button" class="se-bgtile${Number(draft.id) === bg.id ? " on" : ""}" data-bgid="${bg.id}" title="${esc(bg.name)}">
                          ${bg.media_type === "video" ? `<video src="${esc(bg.url)}" muted preload="metadata"></video>` : `<img src="${esc(bg.url)}" alt="" loading="lazy">`}
                          <span>${esc(bg.name)}</span>
                        </button>`
                        )
                        .join("")}
                    </div>`
                  : `<div class="se-empty">No ${tab} backgrounds in the library yet — use Local Media to add one.</div>`
                : ""}`;
          }
          paintCurrent();
          clampPop();
        };

        paintTabs();
        paintBody();

        pop.addEventListener("click", (evt) => {
          const tabBtn = evt.target.closest("[data-bgtab]");
          if (tabBtn) {
            tab = tabBtn.dataset.bgtab;
            browsing = null;
            paintTabs();
            paintBody();
            return;
          }
          const browseBtn = evt.target.closest("[data-bgbrowse]");
          if (browseBtn) {
            browsing = browsing === browseBtn.dataset.bgbrowse ? null : browseBtn.dataset.bgbrowse;
            paintBody();
            return;
          }
          const localBtn = evt.target.closest("[data-bglocal]");
          if (localBtn) {
            const kind = localBtn.dataset.bglocal;
            const input = document.createElement("input");
            input.type = "file";
            input.accept = kind === "image" ? "image/*" : "video/*";
            input.addEventListener("change", () => {
              const file = input.files && input.files[0];
              if (!file) return;
              uploadLocalBackground(file, kind, (created) => {
                draft.kind = kind;
                draft.id = created.id;
                browsing = kind;
                paintBody();
              });
            });
            input.click();
            return;
          }
          const fitBtn = evt.target.closest("[data-bgfit]");
          if (fitBtn) {
            draft.fit = fitBtn.dataset.bgfit;
            qsa("[data-bgfit]", pop).forEach((btn) => btn.classList.toggle("on", btn === fitBtn));
            /* preview the fit on the slide being edited right away */
            const layer = $(".se-bglayer");
            if (layer) {
              if (layer.tagName === "VIDEO") layer.style.objectFit = seFitVideo(draft.fit);
              else layer.style.backgroundSize = seFitCss(draft.fit);
            }
            return;
          }
          if (evt.target.closest("[data-browse-loops]")) {
            openLoopsLibrary(pop, draft, (bg) => {
              draft.kind = "loop";
              draft.id = bg.id;
              paintBody();
            });
            return;
          }
          if (evt.target.closest("[data-bgtrans]")) {
            draft.kind = "transparent";
            draft.id = null;
            paintBody();
            return;
          }
          const colorBtn = evt.target.closest("[data-bgcolor]");
          if (colorBtn) {
            draft.kind = "solid";
            draft.id = null;
            draft.color = colorBtn.dataset.bgcolor;
            paintBody();
            return;
          }
          const gradBtn = evt.target.closest("[data-grad]");
          if (gradBtn) {
            draft.kind = "gradient";
            draft.id = null;
            draft.gradient = Number(gradBtn.dataset.grad) || 0;
            paintBody();
            return;
          }
          const idBtn = evt.target.closest("[data-bgid]");
          if (idBtn) {
            const bg = (editorBackgrounds || []).find((item) => item.id === Number(idBtn.dataset.bgid));
            if (bg) {
              draft.kind = bg.media_type;
              draft.id = bg.id;
            }
            paintBody();
            return;
          }
          if (evt.target.closest("#se-bgadjust")) {
            const panel = qs("#se-adjust", pop);
            panel.hidden = !panel.hidden;
            clampPop();
            return;
          }
          if (evt.target.closest("#se-adjust-reset")) {
            draft.adjust = { brightness: 100, contrast: 100, saturation: 100, hue: 0 };
            qsa("[data-adjust]", pop).forEach((input) => {
              input.value = input.dataset.adjust === "hue" ? 0 : 100;
              const output = input.parentElement.querySelector("output");
              if (output) output.textContent = `${input.value}${input.dataset.adjust === "hue" ? "°" : "%"}`;
            });
            const layer = $(".se-bglayer");
            if (layer) layer.style.filter = seAdjustCss(draft.adjust);
            return;
          }
          if (evt.target.closest("#se-bgapply")) {
            applyBackgroundTo(state.applyTarget);
            closePop();
          }
        });

        pop.addEventListener("input", (evt) => {
          if (evt.target.id === "se-bgcolor") {
            draft.kind = "solid";
            draft.id = null;
            draft.color = evt.target.value;
            const name = qs(".se-bgcolor-name", pop);
            if (name) name.textContent = String(draft.color).toUpperCase();
            qsa("[data-bgcolor]", pop).forEach((swatch) =>
              swatch.classList.toggle("on", swatch.dataset.bgcolor === draft.color)
            );
            paintCurrent();
          }
          const adjust = evt.target.closest("[data-adjust]");
          if (adjust) {
            const key = adjust.dataset.adjust;
            draft.adjust[key] = Number(adjust.value);
            const output = adjust.parentElement.querySelector("output");
            if (output) output.textContent = `${adjust.value}${key === "hue" ? "°" : "%"}`;
            const layer = $(".se-bglayer");
            if (layer) layer.style.filter = seAdjustCss(draft.adjust);
          }
        });
      },
    });
  }

  function applyBackgroundTo(target) {
    const draft = state.background;
    const id = ["image", "video", "loop"].includes(draft.kind) ? Number(draft.id) || null : null;
    /* every background carries its adjustment, fit and effect with it, so
       the projector draws exactly what the editor previewed */
    const style = {
      kind: draft.kind,
      color: draft.color,
      gradient: draft.gradient,
      adjust: seClone(draft.adjust || seAdjustDefault()),
      fit: draft.fit || "inherit",
      effect: draft.effect || "off",
    };
    const apply = (slide) => {
      slide.backgroundId = id;
      slide.backgroundStyle = seClone(style);
    };
    if (target === "all") {
      state.songBackgroundId = id;
      state.slides.forEach((slide) => {
        slide.backgroundId = null;
        slide.backgroundStyle = style;
      });
    } else if (target === "selected") {
      const list = state.marked.size ? [...state.marked] : [state.active];
      list.forEach((index) => {
        if (state.slides[index]) apply(state.slides[index]);
      });
    } else {
      apply(current());
    }
    dirty = true;
    renderAll();
    toast("Background applied.");
  }

  /* ---------------------------------------------------------- transition -- */

  function openTransitionMenu() {
    const transition = state.transition;
    openPop({
      anchor: $("#se-transbtn"),
      className: "se-menu se-transmenu",
      html: `
        <h4>How the background arrives</h4>
        ${[["inherit", "Inherit (Global)"], ["none", "None"], ["fade", "Fade (through black)"], ["dissolve", "Dissolve (crossfade)"]]
          .map(
            ([value, label]) => `
          <label class="se-radio">
            <input type="radio" name="se-trans-mode" value="${value}"${transition.mode === value ? " checked" : ""}>
            <span>${label}</span>
          </label>`
          )
          .join("")}
        <div class="se-field se-transspeed">
          <span>Speed</span>
          <span class="se-inline"><input type="number" id="se-trans-ms" min="0" max="5000" step="10" value="${transition.speed}"><span class="se-unit">ms</span></span>
        </div>`,
      onReady(pop) {
        pop.addEventListener("change", (evt) => {
          if (evt.target.name === "se-trans-mode") {
            state.transition.mode = evt.target.value;
          } else if (evt.target.id === "se-trans-ms") {
            state.transition.speed = Math.max(0, Math.min(5000, Number(evt.target.value) || 0));
          }
          state.transitionTouched = true;
          dirty = true;
          renderChrome();
        });
        pop.addEventListener("input", (evt) => {
          if (evt.target.id !== "se-trans-ms") return;
          state.transition.speed = Math.max(0, Math.min(5000, Number(evt.target.value) || 0));
          state.transitionTouched = true;
          dirty = true;
          renderChrome();
        });
      },
    });
  }

  /* --------------------------------------------------------- apply target -- */

  function openApplyMenu() {
    openPop({
      anchor: $("#se-applybtn"),
      className: "se-menu se-applymenu",
      html: `
        <h4>Background changes go to</h4>
        <div class="se-seg se-seg-3" data-apply-target>
          ${[["slide", "This Slide"], ["selected", "Selected"], ["all", "All Slides"]]
            .map(([value, label]) => `<button type="button" data-target="${value}"${state.applyTarget === value ? ' class="on"' : ""}>${label}</button>`)
            .join("")}
        </div>
        <p class="se-hint">Selected uses the marked slides (Ctrl+click to mark).</p>
        <div class="se-applyfoot">
          <span id="se-apply-ready">Ready to apply to ${$("#se-apply-name").textContent}</span>
          <button type="button" class="btn primary small" id="se-apply-now">${SE_ICON.check} Apply Background</button>
        </div>`,
      onReady(pop) {
        pop.addEventListener("click", (evt) => {
          const target = evt.target.closest("[data-target]");
          if (target) {
            state.applyTarget = target.dataset.target;
            qsa("[data-target]", pop).forEach((btn) => btn.classList.toggle("on", btn === target));
            renderChrome();
            renderRail(); /* "Selected" puts a checkbox on every slide row */
            const ready = qs("#se-apply-ready", pop);
            if (ready) ready.textContent = `Ready to apply to ${$("#se-apply-name").textContent}`;
            return;
          }
          if (evt.target.closest("#se-apply-now")) {
            applyBackgroundTo(state.applyTarget);
            closePop();
          }
        });
      },
    });
  }

  /* ------------------------------------------------ apply style / case -- */

  /* Both buttons swap their glyph while their menu is open, so it is obvious
     which one the floating panel belongs to. */
  function markApplyButton(button, icon, closedIcon) {
    const slot = qs(".se-apply-ico", button);
    button.classList.add("open");
    if (slot) slot.innerHTML = icon;
    return () => {
      button.classList.remove("open");
      if (slot) slot.innerHTML = closedIcon;
    };
  }

  const SE_CASE_OPTIONS = [
    ["upper", "ABC", "UPPERCASE"],
    ["title", "Abc", "Capitalize Each Word"],
    ["sentence", "Ab.", "Sentence case"],
    ["lower", "abc", "lowercase"],
  ];

  /* Alignment, Case and Text Box used to be their own apply buttons next
     to Style; they all live inside the Style menu now (Alignment and
     Text Box as tickable parts, Case as its own section below them). */
  const SE_STYLE_PARTS = [
    ["text", "Text", "Font, size, color, spacing, line height, bold, italic and underline"],
    ["alignment", "Alignment", "Horizontal and vertical alignment"],
    ["shadow", "Shadow", ""],
    ["glow", "Text Glow", ""],
    ["outline", "Outline", ""],
    ["box", "Text Background", ""],
    ["textbox", "Text Box Position", "Where the text box sits on the slide, and its size"],
  ];

  function openStyleAllMenu() {
    closePop(); /* a re-click must not leave the old menu's restore() to undo the new icon */
    const anchor = $("#se-apply-style");
    const restore = markApplyButton(anchor, SE_ICON.chevronUp, SE_ICON.palette);
    const picked = new Set(SE_STYLE_PARTS.map(([value]) => value));
    openPop({
      anchor,
      className: "se-menu se-stylemenu",
      onClose: restore,
      html: `
        <h4>Apply this style to every slide</h4>
        ${SE_STYLE_PARTS.map(
          ([value, label, hint]) => `
          <label class="se-stylecheck">
            <input type="checkbox" data-stylepart="${value}" checked>
            <span class="se-stylecheck-main">
              <b>${label}</b>
              ${hint ? `<span class="se-stylecheck-hint">${hint}</span>` : ""}
            </span>
          </label>`
        ).join("")}
        <h4>Case for every slide</h4>
        ${SE_CASE_OPTIONS.map(
          ([value, glyph, label]) => `
          <button type="button" class="se-menu-item se-caseitem${current().style.case === value ? " on" : ""}" data-case-all="${value}">
            <span class="se-caseglyph">${glyph}</span>
            <span class="grow">${label}</span>
            ${current().style.case === value ? SE_ICON.check : ""}
          </button>`
        ).join("")}
        <div class="se-applyfoot">
          <button type="button" class="btn primary small" id="se-style-all">Apply to every slide (${state.slides.length})</button>
        </div>`,
      onReady(pop) {
        pop.addEventListener("change", (evt) => {
          const box = evt.target.closest("[data-stylepart]");
          if (!box) return;
          if (box.checked) picked.add(box.dataset.stylepart);
          else picked.delete(box.dataset.stylepart);
        });
        pop.addEventListener("click", (evt) => {
          const caseBtn = evt.target.closest("[data-case-all]");
          if (caseBtn) {
            remember();
            const value = caseBtn.dataset.caseAll;
            state.slides.forEach((slide) => {
              slide.style.case = value;
            });
            dirty = true;
            closePop();
            renderAll();
            toast("Case applied to every slide.");
            return;
          }
          if (!evt.target.closest("#se-style-all")) return;
          const source = current().style;
          const sourceBox = current().box;
          remember();
          state.slides.forEach((slide) => {
            if (picked.has("textbox") && sourceBox) slide.box = seClone(sourceBox);
            if (picked.has("text")) {
              ["font", "size", "color", "spacing", "lineHeight", "bold", "italic", "underline"].forEach((key) => {
                slide.style[key] = source[key];
              });
            }
            if (picked.has("alignment")) {
              slide.style.align = source.align;
              slide.style.pos = source.pos;
            }
            ["shadow", "glow", "outline", "box"].forEach((key) => {
              if (picked.has(key)) slide.style[key] = seClone(source[key]);
            });
          });
          dirty = true;
          closePop();
          renderAll();
          toast("Style applied to every slide.");
        });
      },
    });
  }

  /* ------------------------------------------------- background adjustment -- */

  /* The layers chip in the footer bar: the background adjustment panel
     (brightness / contrast / saturation / hue sliders + Reset), with the
     motion effect kept in the same panel. Sliders write straight onto
     this slide's background and preview live; Apply Background copies the
     background to its target slides. */
  function openAdjustMenu() {
    const draft = state.background;
    if (!draft.adjust) draft.adjust = seAdjustDefault();
    /* start from this slide's own values, not the last draft's */
    const bg = effectiveBg(current());
    draft.adjust = { ...seAdjustDefault(), ...(bg.adjust || {}) };
    draft.effect = bg.effect || "off";
    draft.fit = bg.fit || draft.fit || "inherit";
    const hasMedia = bg.kind === "image" || bg.kind === "video";
    const stampSlide = () => {
      const slide = current();
      const style = slide.backgroundStyle && typeof slide.backgroundStyle === "object"
        ? slide.backgroundStyle
        : {};
      slide.backgroundStyle = {
        ...style,
        kind: style.kind || (bg.kind === "image" || bg.kind === "video" ? bg.kind : "image"),
        adjust: { ...draft.adjust },
        fit: draft.fit || "inherit",
        effect: draft.effect || "off",
      };
      dirty = true;
    };
    openPop({
      anchor: $("#se-effectbtn"),
      className: "se-menu se-adjustpop",
      html: `
        <h4>Adjust the background</h4>
        ${hasMedia ? "" : '<p class="se-hint">Pick an image or video background to adjust it.</p>'}
        ${[["brightness", "Brightness", 200, "%"], ["contrast", "Contrast", 200, "%"], ["saturation", "Saturation", 200, "%"], ["hue", "Hue", 360, "°"]]
          .map(
            ([key, label, max, unit]) => `
          <label class="se-slider-row${hasMedia ? "" : " disabled"}">
            <span>${label}</span>
            <input type="range" min="0" max="${max}" value="${draft.adjust[key]}" data-adjchip="${key}"${hasMedia ? "" : " disabled"}>
            <output>${draft.adjust[key]}${unit}</output>
          </label>`
          )
          .join("")}
        <div class="se-adjust-effect">
          <span>Effect</span>
          <div class="se-seg se-seg-3" data-adjeffect>
            ${[["off", "Off"], ["slow-zoom", "Slow zoom"], ["drift", "Drift"]]
              .map(
                ([value, label]) =>
                  `<button type="button" data-adjeffect="${value}"${draft.effect === value ? ' class="on"' : ""}>${label}</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="se-adjust-resetrow">
          <button type="button" class="btn small ghost" id="se-adjchip-reset"${hasMedia ? "" : " disabled"}>${SE_ICON.undo} Reset</button>
        </div>`,
      onReady(pop) {
        pop.addEventListener("input", (evt) => {
          const input = evt.target.closest("[data-adjchip]");
          if (!input) return;
          draft.adjust[input.dataset.adjchip] = Number(input.value);
          const output = input.parentElement.querySelector("output");
          if (output) output.textContent = `${input.value}${input.dataset.adjchip === "hue" ? "°" : "%"}`;
          stampSlide();
          renderCanvas();
          renderChrome();
        });
        pop.addEventListener("click", (evt) => {
          const eff = evt.target.closest("[data-adjeffect]");
          if (eff) {
            draft.effect = eff.dataset.adjeffect;
            qsa("[data-adjeffect]", pop).forEach((btn) => btn.classList.toggle("on", btn === eff));
            stampSlide();
            renderCanvas();
            renderChrome();
            return;
          }
          if (evt.target.closest("#se-adjchip-reset")) {
            draft.adjust = seAdjustDefault();
            qsa("[data-adjchip]", pop).forEach((input) => {
              input.value = input.dataset.adjchip === "hue" ? 0 : 100;
              const output = input.parentElement.querySelector("output");
              if (output) output.textContent = `${input.value}${input.dataset.adjchip === "hue" ? "°" : "%"}`;
            });
            stampSlide();
            renderCanvas();
            renderChrome();
          }
        });
      },
    });
  }

  /* ------------------------------------------------------ slide template -- */

  /* One-line summary for the list: what the template will do to a slide. */
  function templateSummary(tpl) {
    const style = tpl.style || {};
    const align = { left: "left", center: "centred", right: "right" }[style.align] || "centred";
    const bg = tpl.backgroundId
      ? "media"
      : tpl.backgroundStyle && tpl.backgroundStyle.kind === "gradient"
        ? "gradient"
        : tpl.backgroundStyle && tpl.backgroundStyle.kind === "solid"
          ? "solid"
          : "transparent";
    return `${style.font || "Song font"} · ${Number(style.size) || ""} px · ${align} · ${bg} background`;
  }

  function applyTemplateTo(target, tpl) {
    const apply = (slide) => {
      const ownBox = slide.box;
      const from = seTemplateFrom(tpl);
      slide.style = from.style;
      slide.animation = from.animation;
      slide.backgroundId = from.backgroundId;
      slide.backgroundStyle = from.backgroundStyle;
      /* a template without a text box leaves the slide's own box alone */
      slide.box = from.box || ownBox || null;
      slide.templateName = tpl.name;
    };
    const list =
      target === "all"
        ? state.slides
        : target === "selected"
          ? state.marked.size
            ? [...state.marked]
            : [state.active]
          : [state.active];
    list.forEach((index) => {
      if (state.slides[index]) apply(state.slides[index]);
    });
    dirty = true;
    renderAll();
    toast(`Template “${tpl.name}” applied.`);
  }

  function openTemplateMenu() {
    const paintList = (pop) => {
      const templates = seLoadTemplates();
      qs("#se-tmpl-list", pop).innerHTML = templates.length
        ? templates
            .map(
              (tpl, index) => `
          <div class="se-tmpl-row">
            <button type="button" class="se-tmpl-apply" data-tmpl-apply="${index}">
              <b>${esc(tpl.name)}</b>
              <span>${esc(templateSummary(tpl))}</span>
            </button>
            <button type="button" class="se-rowbtn" data-tmpl-del="${index}" title="Delete template">${SE_ICON.trash}</button>
          </div>`
            )
            .join("")
        : `<p class="se-hint se-tmpl-empty">No saved templates yet. Style this slide and save it below.</p>`;
    };

    openPop({
      anchor: $("#se-templatebtn"),
      className: "se-menu se-templatemenu",
      html: `
        <h4>Slide template</h4>
        <div class="se-tmpl-list" id="se-tmpl-list"></div>
        <div class="se-tmpl-save">
          <input type="text" id="se-tmpl-name" maxlength="40" placeholder="Template name" autocomplete="off">
          <button type="button" class="btn primary small" id="se-tmpl-save">${SE_ICON.plus} Save this slide</button>
        </div>
        <p class="se-hint se-tmpl-hint">Apply follows the <b>Applies to</b> choice: this slide, marked slides or all slides.</p>`,
      onReady(pop) {
        paintList(pop);

        pop.addEventListener("click", async (evt) => {
          const applyBtn = evt.target.closest("[data-tmpl-apply]");
          if (applyBtn) {
            const tpl = seLoadTemplates()[Number(applyBtn.dataset.tmplApply)];
            if (!tpl) return;
            remember();
            applyTemplateTo(state.applyTarget, tpl);
            closePop();
            return;
          }
          const delBtn = evt.target.closest("[data-tmpl-del]");
          if (delBtn) {
            const index = Number(delBtn.dataset.tmplDel);
            const templates = seLoadTemplates();
            if (!templates[index]) return;
            if (!(await confirmBox(`Delete the template “${templates[index].name}”?`, { title: "Delete template" }))) return;
            templates.splice(index, 1);
            seStoreTemplates(templates);
            paintList(pop);
            return;
          }
          if (evt.target.closest("#se-tmpl-save")) {
            const input = qs("#se-tmpl-name", pop);
            const name = String(input.value || "").trim();
            if (!name) {
              toast("Name the template first.", "error");
              input.focus();
              return;
            }
            const templates = seLoadTemplates();
            const existing = templates.findIndex((tpl) => tpl.name.toLowerCase() === name.toLowerCase());
            const entry = { name, ...seTemplateFrom(current()) };
            if (existing >= 0) templates[existing] = entry;
            else templates.push(entry);
            seStoreTemplates(templates);
            input.value = "";
            paintList(pop);
            toast(existing >= 0 ? `Template “${name}” updated.` : `Template “${name}” saved.`);
          }
        });

        pop.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter" && evt.target.id === "se-tmpl-name") {
            evt.preventDefault();
            qs("#se-tmpl-save", pop).click();
          }
        });
      },
    });
  }

  /* ------------------------------------------------------------ shortcuts -- */
  function openShortcuts() {
    openPop({
      anchor: $("#se-tools"),
      className: "se-menu se-keys",
      html: `
        <h4>Keyboard</h4>
        <div class="se-keyrow"><span>Previous / next slide</span><span><kbd>↑</kbd><kbd>↓</kbd></span></div>
        <div class="se-keyrow"><span>Save the song</span><span><kbd>Ctrl</kbd>+<kbd>S</kbd></span></div>
        <div class="se-keyrow"><span>Undo / redo</span><span><kbd>Ctrl</kbd>+<kbd>Z</kbd></span></div>
        <div class="se-keyrow"><span>Close a popover</span><span><kbd>Esc</kbd></span></div>`,
    });
  }

  /* ------------------------------------------------------------- styling -- */

  /* The extra box currently being edited, when there is one: Style-pane
     edits then land on ITS style alone, never the main lyrics text. */
  function activeExtraBox() {
    const slide = current();
    const idx = state.activeExtra;
    return slide && Array.isArray(slide.boxes) && slide.boxes[idx] ? slide.boxes[idx] : null;
  }
  function extraStyleTarget(box) {
    if (!box.style) box.style = { ...current().style };
    return box.style;
  }
  function effectiveStyle() {
    const extra = activeExtraBox();
    return extra ? { ...current().style, ...(extra.style || {}) } : current().style;
  }

  function seDefaultBoxAnim() {
    return { in: "none", out: "none", speed: "medium", custom: "", customUnit: "s", play: "once" };
  }
  /* Motion-pane edits land on the active extra box's own animation when
     one is being edited; Auto-next always stays the slide's. */
  function activeAnimTarget() {
    const extra = activeExtraBox();
    if (!extra) return current().animation;
    if (!extra.anim) extra.anim = seDefaultBoxAnim();
    return extra.anim;
  }

  function setStyle(patch, all = false) {
    const extra = all ? null : activeExtraBox();
    if (extra) {
      Object.assign(extraStyleTarget(extra), patch);
      if (patch.align) extra.align = patch.align;
      dirty = true;
      renderCanvas();
      syncStyle();
      return;
    }
    const targets = all ? state.slides : [current()];
    targets.forEach((slide) => Object.assign(slide.style, patch));
    dirty = true;
    renderCanvas();
    syncStyle();
  }

  function ensureAccDefault(kind) {
    const extra = activeExtraBox();
    const style = extra ? extraStyleTarget(extra) : current().style;
    if (kind === "shadow" && !style.shadow) style.shadow = { color: "#000000", x: 2, y: 2, blur: 6 };
    if (kind === "glow" && !style.glow) style.glow = { color: "#29b6f6", blur: 10 };
    if (kind === "outline" && !style.outline) style.outline = { color: "#000000", width: 1 };
    if (kind === "box" && !style.box) style.box = { color: "#000000", on: true };
    dirty = true;
    renderCanvas();
  }

  /* --------------------------------------------------------------- save -- */

  async function save() {
    const title = $("#se-title").value.trim();
    if (!title) {
      toast("Give the song a title.", "error");
      $("#se-title").focus();
      return;
    }
    const slides = state.slides.filter((slide) =>
      (slide.lines || []).some((line) => line.trim())
    );
    if (!slides.some((slide) => (slide.lines || []).some((line) => line.trim()))) {
      toast("Add some lyrics first.", "error");
      return;
    }

    const uniform = (get) => {
      const first = get(slides[0].style);
      return slides.every((slide) => get(slide.style) === first) ? first : null;
    };
    const base = state.baseStyle || songDefaultStyle();
    const changed = (get) => slides.some((slide) => get(slide.style) !== get(base));

    const looks = {};
    const pins = {};
    const oldLooks = (lyric && lyric.slide_looks) || {};
    slides.forEach((slide, index) => {
      const style = slide.style;
      const look = {};
      /* only what actually differs from the look the song already had:
         an untouched song saves no overrides at all */
      if (style.font && style.font !== base.font) look.font = style.font;
      if (Number(style.size) !== Number(base.size)) {
        look.bs = Math.min(500, Math.max(12, Math.round(Number(style.size)) || 102));
      }
      if (style.color !== base.color) look.bc = style.color;
      /* alignment/position/line-height always ride along: leaving them out
         when they match the song default made live fall back to the
         Presentation preference while the canvas showed the slide's own
         (the editor's default spacing is not the Presentation setting's) */
      if (["left", "center", "right", "justify"].includes(style.align)) look.align = style.align;
      const lh = Number(style.lineHeight);
      if (Number.isFinite(lh) && lh > 0) look.lh = Math.min(5, Math.max(0.6, lh));
      if (["top", "center", "bottom"].includes(style.pos)) look.pos = style.pos;
      if (style.box && !style.box.on && base.box) look.lnoff = true;
      /* the rest of the Style pane — everything the projector must reflect:
         letter spacing, bold/italic/underline, case, shadow/glow, outline
         and this slide's own line-box colour */
      if (Number(style.spacing)) look.ls = Number(style.spacing);
      if (style.bold) look.bold = true;
      if (style.italic) look.it = true;
      if (style.underline) look.ul = true;
      if (style.case) look.case = style.case;
      const shadows = [];
      if (style.shadow) shadows.push(`${Number(style.shadow.x) || 0}px ${Number(style.shadow.y) || 0}px ${Number(style.shadow.blur) || 0}px ${style.shadow.color || "#000000"}`);
      if (style.glow) shadows.push(`0 0 ${Number(style.glow.blur) || 0}px ${style.glow.color || "#29b6f6"}`);
      if (shadows.length) look.tsh = shadows.join(", ");
      if (style.outline && Number(style.outline.width) > 0) {
        look.olw = Number(style.outline.width);
        look.olc = style.outline.color || "#000000";
      }
      if (style.box && style.box.on && !(base.box && base.box.on && base.box.color === style.box.color)) {
        look.lbg = style.box.color;
      }
      /* the dragged text box, per slide */
      if (slide.box) {
        look.bx = Number(slide.box.x) || 0;
        look.by = Number(slide.box.y) || 0;
        look.bw = Number(slide.box.w) || 60;
        look.bh = Number(slide.box.h) || 30;
      }
      /* extra text boxes added with the Textbox tool (values clamped to
         the server's ranges so a typed-out-of-range number can never
         reject the whole save) */
      if (Array.isArray(slide.boxes) && slide.boxes.length) {
        look.boxes = slide.boxes.map((b) => {
          const cleanStyle = b.style
            ? Object.fromEntries(
                Object.entries(b.style).filter(
                  ([k, v]) => v !== undefined && v !== "" && SE_BOX_STYLE_KEYS.includes(k)
                )
              )
            : null;
          if (cleanStyle) {
            if (cleanStyle.size != null) cleanStyle.size = Math.min(500, Math.max(12, Number(cleanStyle.size) || 102));
            if (cleanStyle.spacing != null) cleanStyle.spacing = Math.min(60, Math.max(-20, Number(cleanStyle.spacing) || 0));
            if (cleanStyle.lineHeight != null) cleanStyle.lineHeight = Math.min(5, Math.max(0.6, Number(cleanStyle.lineHeight) || 1.4));
          }
          return {
            bx: Number(b.x) || 0,
            by: Number(b.y) || 0,
            bw: Number(b.w) || 60,
            bh: Number(b.h) || 30,
            align: b.align,
            lines: (b.lines || []).slice(0, 20),
            ...(cleanStyle && Object.keys(cleanStyle).length ? { style: cleanStyle } : {}),
            ...(b.anim
              ? {
                  anim: {
                    i: b.anim.in,
                    o: b.anim.out,
                    sp: b.anim.speed,
                    cu: String(b.anim.custom || "").replace(/[^0-9.]/g, ""),
                    uu: b.anim.customUnit,
                    pl: b.anim.play,
                  },
                }
              : {}),
          };
        });
      }
      /* this slide's background paint + adjustment/fit/effect */
      const bs = slide.backgroundStyle;
      if (bs && typeof bs === "object") {
        if (bs.kind === "solid" && bs.color) look.bgc = bs.color;
        if (bs.kind === "gradient") look.bgg = (SE_GRADIENTS[Number(bs.gradient) || 0] || SE_GRADIENTS[0]).css;
        if (bs.fit && bs.fit !== "inherit") look.bgfit = bs.fit;
        if (bs.effect && bs.effect !== "off") look.bgeff = bs.effect;
        if (bs.adjust && seAdjustOn(bs.adjust)) look.bgadj = { ...bs.adjust };
      }
      /* the Motion pane */
      const anim = slide.animation || {};
      if ((anim.in && anim.in !== "none") || (anim.out && anim.out !== "none")) {
        look.anim = {
          i: anim.in || "none",
          o: anim.out || "none",
          sp: anim.speed || "medium",
          cu: String(anim.custom || "").replace(/[^0-9.]/g, ""),
          uu: anim.customUnit || "s",
          pl: anim.play || "once",
          an: Number(anim.autoNext) || 0,
        };
      }
      /* the Edit dialog's pointer keys are not the Song Editor's to lose */
      const old = oldLooks[index] || {};
      if (old.ps) look.ps = old.ps;
      if (old.pc) look.pc = old.pc;
      if (Object.keys(look).length) looks[index] = look;
      if (slide.backgroundId) pins[index] = slide.backgroundId;
    });

    const box = (style) => (style.box && style.box.on ? style.box.color : "");
    const editorState = {
      version: 1,
      tags: state.tags,
      notes: state.notes,
      linesPerSlide: state.linesPerSlide,
      slides: state.slides.map((slide) => ({
        style: slide.style,
        animation: slide.animation,
        backgroundStyle: slide.backgroundStyle || null,
        box: slide.box || null,
        boxes: slide.boxes || [],
      })),
      background: state.background,
      transition: state.transition,
      arrangements: state.arrangements,
      arrangement: state.arrangement,
      songBackgroundId: state.songBackgroundId,
    };

    const payload = {
      title,
      author: $("#se-author").value.trim() || null,
      lyrics: songSlidesToText(slides),
      lines_per_slide: null,
      /* stanza mode keeps the blank-line groups exactly as edited instead of
         re-chunking them by line count */
      slide_mode: "stanza",
      slide_looks: looks,
      slide_backgrounds: pins,
      background_id: state.songBackgroundId || null,
      editor_state: editorState,
    };
    /* the song's text size: the slides' shared size when they agree, else
       the size the song already had (per-slide sizes ride in slide_looks).
       Saving must never silently clear a size set elsewhere. */
    const uniformSize = uniform((style) => Number(style.size));
    payload.text_size = uniformSize != null ? uniformSize : lyric ? lyric.text_size ?? null : null;
    /* the shared look is only written when the editor changed it */
    if (changed((style) => style.color)) payload.text_color = uniform((style) => style.color);
    if (changed((style) => style.align)) payload.text_align = uniform((style) => style.align);
    if (changed((style) => style.pos)) payload.text_pos = uniform((style) => style.pos);
    if (changed((style) => Number(style.lineHeight))) {
      payload.line_height = uniform((style) => Number(style.lineHeight));
    }
    if (changed(box)) payload.line_background = uniform(box) || "";
    /* the box position is a song-wide field on the server: only write it when
       every slide agrees, otherwise the per-slide boxes stay in editor_state */
    const stageBoxes = slides.map((slide) => slide.box);
    if (
      stageBoxes.every(
        (stageBox) =>
          stageBox &&
          Number(stageBox.x) === Number(stageBoxes[0].x) &&
          Number(stageBox.y) === Number(stageBoxes[0].y)
      )
    ) {
      payload.box_x = Math.max(0, Math.min(100, Number(stageBoxes[0].x) || 0));
      payload.box_y = Math.max(0, Math.min(100, Number(stageBoxes[0].y) || 0));
    }
    if (state.transitionTouched) {
      payload.transition_speed =
        state.transition.mode === "inherit"
          ? null
          : state.transition.mode === "none"
            ? 0
            : Math.max(0, Number(state.transition.speed) || 0) / 1000;
    }

    try {
      const saved = lyric
        ? await TPH.patch(`/api/lyrics/${lyric.id}`, payload)
        : await TPH.post("/api/lyrics", payload);
      dirty = false;
      closePop();
      closeModal();
      toast(lyric ? "Song updated." : "Song created.");
      if (onSaved) onSaved(saved);
    } catch (error) {
      fail(error);
    }
  }

  /* Unsaved-changes dialog — identical to the deck editor's: Keep Editing
     leaves the editor open, Discard throws the working copy away. */
  const discardEl = () => $("#se-discard");
  function openDiscard() {
    const el = discardEl();
    if (!el) return;
    el.classList.remove("hidden");
    $("#se-discard-keep")?.focus();
  }
  function closeDiscard() {
    discardEl()?.classList.add("hidden");
  }
  function requestClose() {
    if (dirty) {
      openDiscard();
      return;
    }
    closePop();
    closeModal();
  }

  /* ------------------------------------------------------------ bindings -- */

  app.addEventListener("input", () => {
    dirty = true;
  }, true);

  $("#se-close").addEventListener("click", requestClose);
  $("#se-cancel").addEventListener("click", requestClose);
  /* discard dialog: Keep Editing / Discard / backdrop / Escape */
  $("#se-discard-keep")?.addEventListener("click", closeDiscard);
  $("#se-discard-confirm")?.addEventListener("click", () => {
    closeDiscard();
    closePop();
    closeModal();
  });
  discardEl()?.addEventListener("click", (evt) => {
    if (evt.target === discardEl()) closeDiscard();
  });
  discardEl()?.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape") {
      evt.preventDefault();
      evt.stopPropagation();
      closeDiscard();
    }
  });
  $("#se-save").addEventListener("click", save);
  $("#se-title").addEventListener("input", (evt) => {
    state.title = evt.target.value;
  });
  $("#se-author").addEventListener("input", (evt) => {
    state.author = evt.target.value;
  });

  /* left panel: tabs + hide */
  $(".se-left-tabs").addEventListener("click", (evt) => {
    const tab = evt.target.closest("[data-stab]");
    if (!tab) return;
    $$(".se-left-tab").forEach((btn) => btn.classList.toggle("active", btn === tab));
    $$(".se-pane").forEach((pane) => pane.classList.toggle("active", pane.dataset.spane === tab.dataset.stab));
  });
  const showLeft = document.createElement("button");
  showLeft.type = "button";
  showLeft.className = "se-tool se-left-show";
  showLeft.hidden = true;
  showLeft.title = "Show the style panel";
  showLeft.innerHTML = SE_ICON.panel;
  $(".se-center-top").prepend(showLeft);
  $("#se-left-hide").addEventListener("click", () => {
    $("#se-left").hidden = true;
    showLeft.hidden = false;
  });
  showLeft.addEventListener("click", () => {
    $("#se-left").hidden = false;
    showLeft.hidden = true;
  });

  /* style controls */
  $(".se-alignrow").addEventListener("click", (evt) => {
    const align = evt.target.closest("[data-align]");
    if (align) {
      setStyle({ align: align.dataset.align });
      return;
    }
    const pos = evt.target.closest("[data-pos]");
    if (pos) setStyle({ pos: pos.dataset.pos });
  });
  $("[data-seg='format']").addEventListener("click", (evt) => {
    const btn = evt.target.closest("[data-fmt]");
    if (btn) setStyle({ [btn.dataset.fmt]: !effectiveStyle()[btn.dataset.fmt] });
  });
  $("[data-seg='case']").addEventListener("click", (evt) => {
    const btn = evt.target.closest("[data-case]");
    if (!btn) return;
    setStyle({ case: effectiveStyle().case === btn.dataset.case ? "" : btn.dataset.case });
  });
  $("#se-font").addEventListener("change", (evt) => setStyle({ font: evt.target.value }));
  $("#se-color").addEventListener("input", (evt) => setStyle({ color: evt.target.value }));
  $("#se-swatches").addEventListener("click", (evt) => {
    const swatch = evt.target.closest("[data-color]");
    if (swatch) setStyle({ color: swatch.dataset.color });
  });
  [
    ["#se-size", "size", 102],
    ["#se-spacing", "spacing", 0],
    ["#se-line", "lineHeight", 1.4],
  ].forEach(([selector, key, fallback]) => {
    $(selector).addEventListener("input", (evt) => {
      const value = evt.target.value === "" ? fallback : Number(evt.target.value);
      /* keep typed values inside the ranges the server accepts, so an
         out-of-range number can never reject the whole save */
      const ranges = { size: [12, 500], spacing: [-20, 60], lineHeight: [0.6, 5] };
      const [lo, hi] = ranges[key] || [-Infinity, Infinity];
      setStyle({ [key]: Math.min(hi, Math.max(lo, value)) });
    });
  });
  $("#se-swatches").innerHTML = SE_SWATCHES.map(
    (color) => `<button type="button" class="se-swatch" data-color="${color}" style="--c:${color}" title="${color}"></button>`
  ).join("");
  syncStyle();

  /* accordions */
  $(".se-accs").addEventListener("click", (evt) => {
    const head = evt.target.closest(".se-acc-head");
    if (!head) return;
    const acc = head.closest(".se-acc");
    const open = acc.classList.toggle("open");
    qs(".se-acc-body", acc).hidden = !open;
    qs(".se-acc-plus", acc).textContent = open ? "−" : "+";
    if (open) ensureAccDefault(acc.dataset.acc);
  });
  $(".se-accs").addEventListener("input", (evt) => {
    const input = evt.target;
    const extra = activeExtraBox();
    const style = extra ? extraStyleTarget(extra) : current().style;
    const key = input.dataset.acc;
    if (key) {
      if (key.startsWith("shadow-")) {
        style.shadow = { ...(style.shadow || { color: "#000000" }), [key.slice(7)]: Number(input.value) };
      } else if (key === "glow-blur") {
        style.glow = { ...(style.glow || { color: "#29b6f6" }), blur: Number(input.value) };
      } else if (key === "outline-width") {
        style.outline = { ...(style.outline || { color: "#000000" }), width: Number(input.value) };
      } else if (key === "box-on") {
        style.box = { ...(style.box || { color: "#000000" }), on: input.checked };
      }
      renderCanvas();
      return;
    }
    const kind = input.dataset.accColor;
    if (!kind) return;
    if (kind === "shadow") style.shadow = { ...(style.shadow || { x: 2, y: 2, blur: 6 }), color: input.value };
    if (kind === "glow") style.glow = { ...(style.glow || { blur: 10 }), color: input.value };
    if (kind === "outline") style.outline = { ...(style.outline || { width: 1 }), color: input.value };
    if (kind === "box") style.box = { ...(style.box || { on: true }), color: input.value };
    renderCanvas();
  });

  /* apply-to-all buttons (both panes) */
  app.addEventListener("click", (evt) => {
    const btn = evt.target.closest("[data-applyall]");
    if (!btn) return;
    const what = btn.dataset.applyall;
    const source = current().style;
    if (what === "textbox" && !current().box) {
      toast("Place the text box on this slide first — drag its frame into position.");
      return;
    }
    const sourceBox = current().box;
    state.slides.forEach((slide) => {
      if (what === "textbox") slide.box = seClone(sourceBox);
      if (what === "style") slide.style = { ...source };
      if (what === "alignment") {
        slide.style.align = source.align;
        slide.style.pos = source.pos;
      }
      if (what === "case") slide.style.case = source.case;
      if (what === "animation") slide.animation = { ...current().animation };
    });
    dirty = true;
    renderAll();
    toast("Applied to every slide.");
  });

  /* motion */
  $("[data-seg='animdir']").addEventListener("click", (evt) => {
    const btn = evt.target.closest("[data-animdir]");
    if (!btn) return;
    state.animDir = btn.dataset.animdir;
    syncMotion();
    renderCanvas();
  });
  $("#se-animchips").addEventListener("click", (evt) => {
    const btn = evt.target.closest("[data-anim]");
    if (!btn) return;
    activeAnimTarget()[state.animDir] = btn.dataset.anim;
    dirty = true;
    syncMotion();
    renderCanvas();
  });
  $("#se-animchips").addEventListener("mouseover", (evt) => {
    const btn = evt.target.closest("[data-anim]");
    if (!btn) return;
    const extra = activeExtraBox();
    const text = extra
      ? qs(`.se-tb-extra[data-box-index="${state.activeExtra}"] .se-extra-text`)
      : $(".se-canvas-text");
    if (!text) return;
    [...text.classList].filter((name) => name.startsWith("se-anim-")).forEach((name) => text.classList.remove(name));
    if (btn.dataset.anim !== "None" && !SE_WORD_ANIMS[btn.dataset.anim]) {
      text.classList.add(`se-anim-${seSlug(btn.dataset.anim)}`);
    } else if (SE_WORD_ANIMS[btn.dataset.anim] && !extra) {
      /* preview the per-word build for this chip (painting rewrites the
         inline style, so the fit factor and timing land after it) */
      const fit = text.style.getPropertyValue("--se-fit");
      paintCanvasText(text, current(), false, btn.dataset.anim);
      if (fit) text.style.setProperty("--se-fit", fit);
      text.style.animationDuration = seAnimDurCss(current().animation);
    }
  });
  [
    ["#se-animspeed", (evt) => { activeAnimTarget().speed = evt.target.value; dirty = true; renderCanvas(); }],
    ["#se-animcustom", (evt) => { activeAnimTarget().custom = evt.target.value; dirty = true; renderCanvas(); }],
    ["#se-animcustomunit", (evt) => { activeAnimTarget().customUnit = evt.target.value; dirty = true; renderCanvas(); }],
    ["#se-animplay", (evt) => { activeAnimTarget().play = evt.target.value; dirty = true; renderCanvas(); }],
    ["#se-animnext", (evt) => { current().animation.autoNext = Number(evt.target.value) || 0; }],
  ].forEach(([selector, handler]) => $(selector).addEventListener("input", handler));

  /* notes */
  $("#se-notes").addEventListener("input", (evt) => {
    state.notes = evt.target.value;
  });

  /* tags */
  $("#se-tagadd").addEventListener("click", async () => {
    const value = await promptBox("Add a tag", "", { okText: "Add" });
    if (value === null) return;
    const tag = String(value).trim().slice(0, 40);
    if (!tag || state.tags.includes(tag)) return;
    state.tags.push(tag);
    dirty = true;
    renderTags();
  });
  $("#se-taglist").addEventListener("click", (evt) => {
    const btn = evt.target.closest("[data-tag-del]");
    if (!btn) return;
    state.tags.splice(Number(btn.dataset.tagDel), 1);
    dirty = true;
    renderTags();
  });

  /* right rail */
  $("#se-order-tab").addEventListener("click", () => {
    const right = $(".se-right");
    const open = right.classList.toggle("order-open");
    $("#se-order-tab").setAttribute("aria-expanded", open ? "true" : "false");
    $("#se-order-tab").title = open ? "Hide the custom slide order" : "Show the custom slide order";
    if (open) renderOrder();
  });
  $("#se-new").addEventListener("click", () => addSlide(state.active));
  $("#se-dupslide").addEventListener("click", () => duplicateSlide(state.active));
  $("#se-mergeslide").addEventListener("click", mergeWithNext);
  $("#se-del").addEventListener("click", () => deleteSlide());
  $("#se-right-del").addEventListener("click", () => deleteSlide());
  $("#se-paste").addEventListener("click", openPaste);
  $("#se-editall").addEventListener("click", openEditAll);
  $("#se-slidelist").addEventListener("click", (evt) => {
    const row = evt.target.closest(".se-sliderow");
    if (!row) return;
    const index = Number(row.dataset.index);
    if (evt.target.closest("[data-mark]")) {
      toggleMark(index); /* the checkbox: mark without leaving this slide */
      return;
    }
    const act = evt.target.closest("[data-row-act]");
    if (act) {
      if (act.dataset.rowAct === "dup") duplicateSlide(index);
      if (act.dataset.rowAct === "order") addToOrder(index);
      return;
    }
    if (evt.ctrlKey || evt.metaKey) {
      toggleMark(index);
      return;
    }
    selectSlide(index);
  });

  /* drag a slide row to reorder it */
  {
    const list = $("#se-slidelist");
    let dragFrom = null;
    const clearDrop = () =>
      qsa(".se-sliderow", list).forEach((row) => row.classList.remove("drop-before", "drop-after"));
    list.addEventListener("dragstart", (evt) => {
      const row = evt.target.closest(".se-sliderow");
      if (!row || evt.target.closest("[data-row-act]")) {
        evt.preventDefault();
        return;
      }
      dragFrom = Number(row.dataset.index);
      row.classList.add("dragging");
      evt.dataTransfer.effectAllowed = "move";
      try {
        evt.dataTransfer.setData("text/plain", String(dragFrom));
      } catch (error) {
        /* some browsers refuse custom data; the closure already has it */
      }
    });
    list.addEventListener("dragover", (evt) => {
      if (dragFrom === null) return;
      const row = evt.target.closest(".se-sliderow");
      if (!row) return;
      evt.preventDefault();
      evt.dataTransfer.dropEffect = "move";
      const rect = row.getBoundingClientRect();
      const after = evt.clientY > rect.top + rect.height / 2;
      qsa(".se-sliderow", list).forEach((other) => {
        other.classList.toggle("drop-before", other === row && !after);
        other.classList.toggle("drop-after", other === row && after);
      });
    });
    list.addEventListener("dragleave", (evt) => {
      const row = evt.target.closest(".se-sliderow");
      if (row) row.classList.remove("drop-before", "drop-after");
    });
    list.addEventListener("drop", (evt) => {
      if (dragFrom === null) return;
      const row = evt.target.closest(".se-sliderow");
      if (!row) return;
      evt.preventDefault();
      const to = Number(row.dataset.index);
      const rect = row.getBoundingClientRect();
      const after = evt.clientY > rect.top + rect.height / 2;
      let dest = after ? to + 1 : to;
      if (dragFrom < dest) dest -= 1;
      const from = dragFrom;
      dragFrom = null;
      clearDrop();
      qsa(".se-sliderow", list).forEach((other) => other.classList.remove("dragging"));
      if (dest !== from) moveSlideTo(from, dest);
    });
    list.addEventListener("dragend", () => {
      dragFrom = null;
      clearDrop();
      qsa(".se-sliderow", list).forEach((other) => other.classList.remove("dragging"));
    });
  }
  $("#se-arrangement").addEventListener("change", (evt) => {
    state.arrangement = Number(evt.target.value) || 0;
    renderOrder();
  });
  $("#se-arrangement-menu").addEventListener("click", openArrangementMenu);
  $("#se-orderlist").addEventListener("click", (evt) => {
    const row = evt.target.closest(".se-orderrow");
    const btn = evt.target.closest("[data-order-act]");
    if (!row || !btn) return;
    const pos = Number(row.dataset.pos);
    const order = state.arrangements[state.arrangement].order;
    if (btn.dataset.orderAct === "remove") order.splice(pos, 1);
    if (btn.dataset.orderAct === "up" && pos > 0) {
      [order[pos - 1], order[pos]] = [order[pos], order[pos - 1]];
    }
    if (btn.dataset.orderAct === "down" && pos < order.length - 1) {
      [order[pos + 1], order[pos]] = [order[pos], order[pos + 1]];
    }
    dirty = true;
    renderOrder();
  });

  /* centre column */
  $("#se-labelbtn").addEventListener("click", openLabelMenu);
  $("#se-prev").addEventListener("click", () => selectSlide(state.active - 1));
  $("#se-next").addEventListener("click", () => selectSlide(state.active + 1));
  /* Textbox tool: add a NEW text box to this slide (each click adds one,
     up to 8) and start typing in it. The slide's main lyrics box is its
     own thing — drag its frame to place that one. Never spawns a slide. */
  function addTextBox() {
    const slide = current();
    if (!slide) return;
    slide.boxes = Array.isArray(slide.boxes) ? slide.boxes : [];
    if (slide.boxes.length >= 8) {
      toast("A slide can have up to 8 text boxes.");
      return;
    }
    remember();
    slide.boxes.push({
      x: 15,
      y: 35,
      w: 70,
      h: 30,
      align: slide.style.align || "center",
      lines: [""],
    });
    dirty = true;
    renderCanvas();
    const idx = slide.boxes.length - 1;
    startEditing(qs(`.se-tb-extra[data-box-index="${idx}"] .se-extra-text`));
    toast("Text box added — drag it to move, corner grip to resize, × to remove.");
  }
  $("#se-tool-textbox").addEventListener("click", addTextBox);
  $("#se-tools").addEventListener("click", (evt) => {
    const btn = evt.target.closest("[data-tool]");
    if (!btn || btn.disabled) return;
    const tool = btn.dataset.tool;
    if (tool === "dup") duplicateSlide(state.active);
    if (tool === "align-left") setStyle({ align: "left" });
    if (tool === "align-center") setStyle({ align: "center" });
    if (tool === "align-right") setStyle({ align: "right" });
    if (tool === "up") moveSlide(-1);
    if (tool === "down") moveSlide(1);
    if (tool === "del") deleteSlide();
    if (tool === "undo") undo();
    if (tool === "redo") redo();
    if (tool === "keys") openShortcuts();
  });
  $("#se-bgbtn").addEventListener("click", () => {
    openBackgroundMenu().catch(fail);
  });
  $("#se-transbtn").addEventListener("click", openTransitionMenu);
  $("#se-applybtn").addEventListener("click", openApplyMenu);
  $("#se-apply-style").addEventListener("click", openStyleAllMenu);
  $("#se-effectbtn").addEventListener("click", openAdjustMenu);
  $("#se-templatebtn").addEventListener("click", openTemplateMenu);
  /* the bar collapses to the "BACKGROUND & TEMPLATES" label, exactly like the
     deck editor's bar: chips are hidden until the label is clicked again */
  $("#se-foot-toggle").addEventListener("click", () => {
    const foot = $("#se-center-foot");
    const collapsed = foot.classList.toggle("collapsed");
    $("#se-foot-toggle").setAttribute("aria-expanded", String(!collapsed));
    if (collapsed) closePop();
  });

  /* the slide itself: type right on the canvas */
  stage.addEventListener("input", (evt) => {
    if (!evt.target.classList.contains("se-canvas-text")) return;
    const slide = current();
    const value = evt.target.innerText.replace(/\u00a0/g, " ").split("\n");
    if (evt.target.classList.contains("se-extra-text")) {
      const idx = Number(evt.target.closest(".se-tb-extra")?.dataset.boxIndex);
      if (slide.boxes && slide.boxes[idx]) slide.boxes[idx].lines = value;
    } else {
      slide.lines = value;
    }
    dirty = true;
  });
  let typingBefore = null;
  stage.addEventListener("focusin", (evt) => {
    if (evt.target.classList.contains("se-canvas-text")) typingBefore = snapshot();
  });
  stage.addEventListener("focusout", (evt) => {
    if (!evt.target.classList.contains("se-canvas-text")) return;
    if (typingBefore && typingBefore !== snapshot()) {
      history.past.push(typingBefore);
      history.future.length = 0;
    }
    typingBefore = null;
    renderRail();
    /* an extra box's words are already its own lines — nothing to repaint */
    if (evt.target.classList.contains("se-extra-text")) return;
    /* editing is done: put the words back to the exact output drawing
       (sentence case rewritten, line boxes as per-line spans) */
    if (evt.target.isConnected) {
      paintCanvasText(evt.target, current(), false);
      scheduleFit();
    }
  });

  /* --- the text box: select, drag & resize, like the deck editor ----------
     A single press anywhere on the frame drags it; the corner grip resizes
     it; double-click turns the words editable; a press outside puts them
     back to "object" mode. */
  const editingBox = () =>
    [...document.querySelectorAll(".se-canvas-text")].find((t) => t.contentEditable === "true") || null;
  function startEditing(text) {
    if (!text) return;
    state.activeExtra = text.classList.contains("se-extra-text")
      ? Number(text.closest(".se-tb-extra")?.dataset.boxIndex)
      : null;
    syncMotion();
    if (!text.classList.contains("se-extra-text")) {
      /* plain raw lines under the caret (sentence case is only a preview
         rewrite); the line box paints inline behind the typing */
      paintCanvasText(text, current(), true);
    }
    text.contentEditable = "true";
    text.closest(".se-tb")?.classList.add("editing");
    text.focus();
    const range = document.createRange();
    range.selectNodeContents(text);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
  function stopEditing() {
    const text = editingBox();
    if (!text) return;
    text.contentEditable = "false";
    text.closest(".se-tb")?.classList.remove("editing");
    if (text.classList.contains("se-extra-text")) {
      state.activeExtra = null;
      syncMotion();
      renderRail();
      return;
    }
    paintCanvasText(text, current(), false);
    scheduleFit();
    renderRail();
  }
  /* the first grab pins the box where it already sits, measured in % */
  function ensurePlaced(boxEl) {
    const slide = current();
    const inner = qs(".se-stage-inner", stage);
    const space = inner.getBoundingClientRect();
    if (!slide.box) {
      const rect = boxEl.getBoundingClientRect();
      /* An empty (or just-typed) box shrink-wraps its text, so measuring it
         can give ~0% wide/tall — pinning that size would collapse the box
         onto the words and the align/position controls would have nothing
         to move within (the first-slide bug). Give a freshly placed box a
         real working size: at least 40% wide / 24% tall, kept on stage. */
      const pct = (value) => {
        const n = Number(value);
        return Number.isFinite(n) ? n : 0;
      };
      const w = Math.min(96, Math.max(40, pct((rect.width / space.width) * 100) || 60));
      const h = Math.min(92, Math.max(24, pct((rect.height / space.height) * 100) || 30));
      slide.box = {
        x: Math.max(0, Math.min(98 - w, pct((rect.left - space.left) / space.width * 100))),
        y: Math.max(0, Math.min(96 - h, pct((rect.top - space.top) / space.height * 100))),
        w,
        h,
      };
      boxEl.classList.add("placed");
      paintBox(boxEl, slide.box);
    }
    return { slide, space };
  }
  const roundPct = (value) => Number(Math.max(0, Math.min(100, value)).toFixed(2));

  /* extra boxes: drag to move, corner grip to resize, × to delete,
     double-click (below) to type — the main box keeps its own handlers */
  function extraBoxPointer(evt, boxEl) {
    const slide = current();
    const idx = Number(boxEl.dataset.boxIndex);
    const boxObj = slide.boxes && slide.boxes[idx];
    if (!boxObj) return;
    state.activeExtra = idx;
    syncMotion();
    if (evt.target.closest(".se-tb-del")) {
      evt.preventDefault();
      remember();
      slide.boxes.splice(idx, 1);
      state.activeExtra = null;
      dirty = true;
      renderCanvas();
      toast("Text box removed.");
      return;
    }
    const text = qs(".se-canvas-text", boxEl);
    if (text && text.contentEditable === "true") return; /* the caret behaves normally */
    evt.preventDefault();
    const inner = qs(".se-stage-inner", stage);
    const space = inner.getBoundingClientRect();
    const before = snapshot();
    const resizing = !!evt.target.closest(".se-tb-resize");
    const start = { ...boxObj };
    const startX = evt.clientX;
    const startY = evt.clientY;
    let moved = false;
    const onMove = (moveEvt) => {
      const dx = ((moveEvt.clientX - startX) / space.width) * 100;
      const dy = ((moveEvt.clientY - startY) / space.height) * 100;
      if (!moved && Math.abs(dx) + Math.abs(dy) > 0.4) moved = true;
      if (resizing) {
        boxObj.w = roundPct(Math.min(Math.max(10, start.w + dx), Math.max(10, 100 - start.x)));
        boxObj.h = roundPct(Math.min(Math.max(8, start.h + dy), Math.max(8, 100 - start.y)));
      } else {
        boxObj.x = roundPct(Math.min(Math.max(0, 100 - start.w), Math.max(0, start.x + dx)));
        boxObj.y = roundPct(Math.min(Math.max(0, 100 - start.h), Math.max(0, start.y + dy)));
      }
      paintBox(boxEl, boxObj);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      if (moved) {
        history.past.push(before);
        history.future.length = 0;
        dirty = true;
      }
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  stage.addEventListener("mousedown", (evt) => {
    if (evt.button !== 0) return;
    const boxEl = evt.target.closest(".se-tb");
    if (!boxEl) {
      stopEditing();
      return;
    }
    if (boxEl.dataset.boxIndex != null) {
      extraBoxPointer(evt, boxEl);
      return;
    }
    state.activeExtra = null;
    /* the corner grip resizes instead of dragging (checked before the
       editing caret, so it also works while the words are editable) */
    if (evt.target.closest(".se-tb-resize")) {
      evt.preventDefault();
      const beforeResize = snapshot();
      const resized = ensurePlaced(boxEl);
      const slide = resized.slide;
      const space = resized.space;
      if (!(Number(slide.box.w) > 0) || !(Number(slide.box.h) > 0)) {
        /* legacy placed box with no size yet: start from its rendered size */
        const rect = boxEl.getBoundingClientRect();
        slide.box.w = Math.min(96, Math.max(40, (rect.width / space.width) * 100 || 60));
        slide.box.h = Math.min(92, Math.max(24, (rect.height / space.height) * 100 || 30));
        paintBox(boxEl, slide.box);
      }
      const startSize = { ...slide.box };
      const startX = evt.clientX;
      const startY = evt.clientY;
      let resizeMoved = false;
      const onResizeMove = (moveEvt) => {
        const dx = ((moveEvt.clientX - startX) / space.width) * 100;
        const dy = ((moveEvt.clientY - startY) / space.height) * 100;
        if (!resizeMoved && Math.abs(dx) + Math.abs(dy) > 0.4) resizeMoved = true;
        slide.box.w = roundPct(Math.min(Math.max(10, startSize.w + dx), Math.max(10, 100 - startSize.x)));
        slide.box.h = roundPct(Math.min(Math.max(8, startSize.h + dy), Math.max(8, 100 - startSize.y)));
        paintBox(boxEl, slide.box);
      };
      const onResizeUp = () => {
        document.removeEventListener("mousemove", onResizeMove);
        document.removeEventListener("mouseup", onResizeUp);
        if (resizeMoved) {
          history.past.push(beforeResize);
          history.future.length = 0;
          dirty = true;
        }
      };
      document.addEventListener("mousemove", onResizeMove);
      document.addEventListener("mouseup", onResizeUp);
      return;
    }
    const text = qs(".se-canvas-text", boxEl);
    const before = snapshot();
    if (text && text.contentEditable === "true") return; /* the caret behaves normally */
    evt.preventDefault();
    const { slide, space } = ensurePlaced(boxEl);
    const start = { ...slide.box };
    const startX = evt.clientX;
    const startY = evt.clientY;
    /* keep the dragged box on the stage by its RENDERED size (it shrink-
       wraps to its words, so the stored w/h cannot be trusted here) */
    const startW = space.width ? (boxEl.offsetWidth / space.width) * 100 : start.w || 60;
    const startH = space.height ? (boxEl.offsetHeight / space.height) * 100 : start.h || 30;
    let moved = false;
    const onMove = (moveEvt) => {
      const dx = ((moveEvt.clientX - startX) / space.width) * 100;
      const dy = ((moveEvt.clientY - startY) / space.height) * 100;
      if (!moved && Math.abs(dx) + Math.abs(dy) > 0.4) moved = true;
      slide.box.x = roundPct(Math.min(Math.max(0, 100 - startW), Math.max(0, start.x + dx)));
      slide.box.y = roundPct(Math.min(Math.max(0, 100 - startH), Math.max(0, start.y + dy)));
      paintBox(boxEl, slide.box);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      if (moved) {
        history.past.push(before);
        history.future.length = 0;
        dirty = true;
      }
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  });
  stage.addEventListener("dblclick", (evt) => {
    const boxEl = evt.target.closest(".se-tb");
    if (!boxEl) return;
    startEditing(qs(".se-canvas-text", boxEl));
  });

  /* keyboard: ↑/↓ slides, Ctrl+S save, Ctrl+Z undo */
  const onKeys = (evt) => {
    if (!app.isConnected) {
      document.removeEventListener("keydown", onKeys);
      return;
    }
    if (qs("#confirm-root")) return;
    const element = evt.target;
    const tag = ((element && element.tagName) || "").toLowerCase();
    const typing =
      ["input", "textarea", "select"].includes(tag) || (element && element.isContentEditable);
    const key = String(evt.key || "").toLowerCase();
    if ((evt.ctrlKey || evt.metaKey) && key === "s") {
      evt.preventDefault();
      evt.stopPropagation();
      save();
      return;
    }
    if ((evt.ctrlKey || evt.metaKey) && key === "z" && !typing) {
      evt.preventDefault();
      if (evt.shiftKey) redo();
      else undo();
      return;
    }
    if (evt.key !== "ArrowUp" && evt.key !== "ArrowDown") return;
    if (typing || evt.ctrlKey || evt.metaKey || evt.altKey || evt.shiftKey) return;
    evt.preventDefault();
    selectSlide(state.active + (evt.key === "ArrowUp" ? -1 : 1));
  };
  document.addEventListener("keydown", onKeys);

  /* the stage reshapes with the window, the side panels and the screen
     ratio: re-assert the (unshrunk) text size whenever it changes */
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => scheduleFit()).observe(stage);
  }

  /* fonts + library backgrounds arrive after the first paint */
  seLoadFonts().then((families) => {
    const select = $("#se-font");
    if (!select) return;
    const currentFont = current().style.font || "";
    /* a font saved by an older version (or since uninstalled) stays
       selectable instead of silently falling back to the default */
    const all = currentFont && !families.includes(currentFont)
      ? [currentFont, ...families]
      : families;
    select.innerHTML =
      `<option value="">Default font</option>` +
      all.map((family) => `<option value="${esc(family)}" style="font-family:'${esc(family.replace(/'/g, ""))}',sans-serif">${esc(family)}</option>`).join("");
    select.value = currentFont;
  });
  loadEditorBackgrounds().then(() => {
    renderCanvas();
    renderChrome();
  });
  /* the output stage settings (screen ratio + margins + body font) arrive
     after the first paint and repaint the canvas in the projector's shape */
  seLoadStagePrefs().then((prefs) => {
    if (!app.isConnected) return;
    stagePrefs = prefs || stagePrefs;
    renderCanvas();
  });

  $("#se-title").focus();
}

/* ------------------------------------------------- output stage settings -- */

/* The projector screen shape the canvas must mirror: aspect ratio and the
   screen margins from Settings ▸ Projector screen, plus the body font for
   slides with no font of their own. These ride on the same root variables
   the output and the slide minis read (--ar / --m-* / --font-body, applied
   exactly as present.js applies them), so a ratio or margin changed in
   Settings reshapes the lyrics editor too — on open, and live while it is
   open when the Present page's settings poll notices the change. */
let SE_STAGE_PREFS = null;
let seStagePrefsPromise = null;

function seStageRatio(prefs) {
  const ratios = { "16:9": 16 / 9, "16:10": 16 / 10, "4:3": 4 / 3 };
  let ratio = ratios[prefs.screen_aspect];
  if (!ratio) {
    const w = Number(prefs.screen_width) || 16;
    const h = Number(prefs.screen_height) || 9;
    ratio = w / h;
  }
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 16 / 9;
}

function seApplyStagePrefs(prefs) {
  if (!prefs) return;
  const root = document.documentElement;
  const clamp = (value, fallback) => {
    if (value === null || value === undefined || value === "") return fallback;
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : fallback;
  };
  root.style.setProperty("--ar", String(seStageRatio(prefs)));
  root.style.setProperty("--m-top", String(clamp(prefs.margin_top, 6)));
  root.style.setProperty("--m-bottom", String(clamp(prefs.margin_bottom, 6)));
  root.style.setProperty("--m-left", String(clamp(prefs.margin_left, 8)));
  root.style.setProperty("--m-right", String(clamp(prefs.margin_right, 8)));
  const quoted = (value) => `"${String(value).replace(/["\\]/g, "")}"`;
  if (prefs.font_body) root.style.setProperty("--font-body", quoted(prefs.font_body));
  else root.style.removeProperty("--font-body");
  try {
    window.dispatchEvent(new CustomEvent("tph-stage-prefs", { detail: prefs }));
  } catch (error) { /* older engine: the canvas still reads the root vars */ }
}

async function seLoadStagePrefs(force) {
  if (force) SE_STAGE_PREFS = null;
  if (SE_STAGE_PREFS) {
    seApplyStagePrefs(SE_STAGE_PREFS);
    return SE_STAGE_PREFS;
  }
  if (!seStagePrefsPromise) {
    seStagePrefsPromise = (async () => {
      try {
        const data = await TPH.get("/api/settings");
        SE_STAGE_PREFS = data.settings || {};
      } catch (error) {
        SE_STAGE_PREFS = SE_STAGE_PREFS || {};
      }
      seApplyStagePrefs(SE_STAGE_PREFS);
      seStagePrefsPromise = null;
      return SE_STAGE_PREFS;
    })();
  }
  return seStagePrefsPromise;
}

/* the Present page polls Settings and announces changes; follow them so an
   editor left open reshapes with the projector instead of going stale */
if (typeof window !== "undefined") {
  window.addEventListener("tph-mini-prefs", () => {
    seLoadStagePrefs(true).catch(() => {});
  });
}

/* Fonts offered by the Font select: the families installed on this
   computer (GET /api/fonts/system, via the shared loader in app.js), plus
   any fonts imported earlier so songs saved with them keep rendering.
   Cached for the session. */
let SE_FONTS = null;
async function seLoadFonts() {
  if (SE_FONTS) return SE_FONTS;
  let families = [];
  if (typeof loadSystemFonts === "function") {
    families = await loadSystemFonts();
  } else {
    try {
      const data = await TPH.get("/api/fonts/system");
      families = (data.fonts || []).filter(Boolean);
    } catch (error) {
      families = [...(typeof SYSTEM_FONTS !== "undefined" ? SYSTEM_FONTS : [])];
    }
  }
  try {
    const data = await TPH.get("/api/fonts");
    for (const font of data.fonts || []) {
      if (font.family && !families.includes(font.family)) families.push(font.family);
    }
  } catch (error) {
    /* installed fonts only */
  }
  SE_FONTS = families;
  return families;
}


