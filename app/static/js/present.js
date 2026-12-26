/* Present page — one file, two modes:
     /present            control screen (source, transport, background)
     /present?output=1   the projector screen (background + words)

   Both poll the same server row, so any window stays in sync within a second.
*/

const IS_OUTPUT = new URLSearchParams(window.location.search).has("output");

/* ?stage=1 — the Stage Display: a private view for the person leading
   worship (words on screen now, what comes next, the clock). It reads the
   same live row as the projector but draws its own panel. */
const IS_STAGE = new URLSearchParams(window.location.search).has("stage");
/* Each stage window has its own mark ("stage", "stage-2", …) so extra stage
   screens fullscreen and close independently of the first one. */
const STAGE_MARK = new URLSearchParams(window.location.search).get("mark") || "stage";

/* any window that draws the real screen (the projector) */
const IS_SCREEN = IS_OUTPUT;

/* ?output=1&preview=1 is the small preview on the control screen: the same
   output renderer, but it shows the slide the operator has staged (sent by
   postMessage) instead of the live one, and is never blanked or cleared —
   except while a video is live, which clears it so the clip is never shown
   on two screens at once (see previewClears). */
const IS_PREVIEW = new URLSearchParams(window.location.search).has("preview");
/* ?output=1&preview=1&livemon=1 is the second small screen: it always
   follows what is live, including blank / clear. */
const IS_LIVE_MON = new URLSearchParams(window.location.search).has("livemon");
/* ?countdown=1 — the Countdown tab: this same control screen with the timer
   studio mounted in place of the setlist and slides columns (see
   mountCountdownPage). */
const IS_CD_PAGE = new URLSearchParams(window.location.search).has("countdown");
/* ?scripture=1 and ?stage-settings=1 are the other two workspace tabs: the
   Bible browser and the Stage Display settings, each mounted in place of the
   setlist / slides columns (see panels.js). */
const IS_SCRIPTURE_PAGE = new URLSearchParams(window.location.search).has("scripture");
const IS_STAGE_SETTINGS_PAGE = new URLSearchParams(window.location.search).has("stage-settings");
/* only the real projector window plays sound (not the control screen's monitors) */
const SOUND_OUT = IS_OUTPUT && !IS_PREVIEW;
let previewIndex = null;
let previewBlank = false;
/* the control screen tells the tile to sit cleared while a video is live */
let previewCleared = false;
let rawState = null;

/* Control screen: the slide staged for preview (null = preview follows live)
   and whether clicking a slide stages it first or goes straight live. */
let stagedIndex = null;
let stageMode = true;
let lastPreviewSent = null;
/* fingerprint of the deck staged in preview — a different load starts the
   preview over at that deck's first slide */
let stagedSig = null;

let state = null;
let busy = false;

/* Output-mode background tracking. */
let bgSignature = null;
let bgElement = null;
let bgVideo = null;

/* Logo screen: set in Settings ▸ Display; stands in for the black screen
   on the output when the deck is blanked, and is the idle screen when nothing
   is loaded (the Logo Screen button toggles it in both cases). */
let logoInfo = null;

/* Text size in px (1080p-based, scaled by the screen height in CSS): the
   app-wide setting, overridden by the loaded source when the song/sermon
   carries its own (state.font_scale). sizeToPx() lives in editors.js and
   also converts old percentage values. */
let prefsFontSize = 48;
let prefsKindSizes = {}; /* per kind: lyric / sermon / bible */
let currentPrefs = null; /* last settings snapshot, for per-kind layout */
let deckFontSize = null;

/* Slide-change speed: whole seconds per kind (lyric / sermon / bible), set in
   Settings. 0 = instant. Default matches the old fixed fade (0.3 s out +
   0.3 s in). */
let prefsTransitions = {};
const DEFAULT_TRANSITION_S = 0.6;
/* Backdrop transition (Settings ▸ Display): how a background changes between
   slides, separate from the text slide fade. */
let prefsBackgroundTransition = "dissolve";
let prefsBackgroundMs = 180;
let prefsBackgroundFit = "auto";
function backgroundTransitionMs() {
  return prefsBackgroundTransition === "none" ? 0 : Math.max(0, prefsBackgroundMs);
}
function bgFitCss() {
  return { cover: "cover", contain: "contain", stretch: "100% 100%" }[prefsBackgroundFit] || "";
}
/* A slide's own background fit (Song Editor ▸ Background ▸ Fit): "" keeps
   the app-wide setting above. */
function slideBgFitCss(fit) {
  return { cover: "cover", fit: "contain", stretch: "100% 100%" }[fit] || "";
}
/* A CSS fragment saved in a slide look (text-shadow, gradient): only the
   characters such a value consists of pass, so it can never break out of
   the style attribute it lands in. */
function cssFragmentOk(value, max = 240) {
  const text = typeof value === "string" ? value.trim() : "";
  return text && text.length <= max && /^[0-9a-zA-Z#.,() %_-]+$/.test(text) ? text : "";
}
function slideBgFilterCss(adjust) {
  return deckFilterCss(adjust);
}

/* Video looping, toggled from the video card. loopVideo repeats the clip on
   screen; loopQueue moves to the next queued video when one ends and wraps
   back to the first. Only the real projector (SOUND_OUT) applies them. */
let prefsLoopVideo = false;
let prefsLoopQueue = false;
/* Scripture's typography is the house style for slides that have no words of
   their own — countdowns, still images and background-only slides. Only the
   colours stay with those sources; font, size, position and alignment come
   from the Scripture settings. */
function styleKeyFor(kind) {
  return ["scripture", "image", "none", "background", "blank"].includes(kind)
    ? "bible"
    : kind;
}

/* A slide that is Scripture in every sense: a real passage, or verses sent
   from the Scripture tab as a custom deck (negative source id). The latter
   is stored as a "sermon" deck, so the settings lookups below have to ask
   this instead of the bare source_kind. */
function scriptureLikeNow(source = null) {
  const t = source || target() || state;
  if (!t) return false;
  if (t.source_kind === "scripture") return true;
  if (Number(t.source_id) >= 0) return false;
  const slides = (t.deck && t.deck.slides) || [];
  const slide = slides[t.slide_index];
  return !!(slide && slide.verses && slide.verses.length);
}

/* A custom presentation sent over from the Scripture tab: it is stored as a
   "sermon" deck (negative source id), but its slides carry Bible verses, so
   it is Scripture and not a PowerPoint. */
function scriptureDeck(t) {
  if (!t) return false;
  if (t.source_kind === "scripture") return true;
  if (Number(t.source_id) >= 0) return false;
  const slides = (t.deck && t.deck.slides) || [];
  return slides.some((slide) => slide && slide.verses && slide.verses.length);
}

function transitionMs(look = null) {
  const kind = state && state.source_kind;
  const key = styleKeyFor(kind);
  /* a song can pin its own speed; otherwise the per-kind Setting wins */
  const own = look && look.trs;
  const seconds =
    own !== null && own !== undefined && own !== "" ? Number(own) : prefsTransitions[key];
  const value = seconds === null || seconds === undefined || Number.isNaN(seconds)
    ? DEFAULT_TRANSITION_S
    : seconds;
  return Math.max(0, Math.round(value * 1000));
}

/* Size for what is live: the song/sermon's own, else the per-kind size from
   Settings, else the general one. */
function effectiveFontSize() {
  /* the deck the operator is working on — a staged one brings its own size */
  const t = target() || state;
  const kind = t && t.source_kind;
  const key = scriptureLikeNow(t) ? "bible" : styleKeyFor(kind);
  return deckFontSize || prefsKindSizes[key] || prefsFontSize;
}

/* ============================================================= window bus
   Every window of this app lives in the same browser: the control screen
   with its Preview tile, the projector and the Live monitor. Rather than
   each of them discovering a change on its own poll — up to a third of a
   second later, which is exactly what a live operator feels — whoever learns
   a state first hands it straight to the others over BroadcastChannel, so the
   screen the audience sees moves as fast as the operator's own. Polling keeps
   running underneath: it is the safety net, and the only path on browsers
   that do not have the channel. */
const STATE_BUS = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("tph-present-state") : null;
let busIncoming = false; /* a state from another window: show it, never echo it */
let busSeen = ""; /* the last state this window has seen or sent */

/* The playhead heartbeat (media.position) changes several times a second and
   means nothing to the other windows, so it is stripped from a state's
   *identity* — not from the message — and one heartbeat never spams the bus. */
function busKey(raw) {
  const media = raw.media;
  return JSON.stringify(
    media ? { ...raw, media: { ...media, position: undefined, pos_at: undefined } } : raw
  );
}

function busPublish(raw) {
  if (!STATE_BUS || busIncoming || !raw) return;
  let key;
  try { key = busKey(raw); } catch (error) { return; }
  if (key === busSeen) return; /* already told everyone about exactly this */
  busSeen = key;
  try { STATE_BUS.postMessage(raw); } catch (error) { /* never break a render */ }
}

if (STATE_BUS) {
  STATE_BUS.onmessage = (evt) => {
    const raw = evt && evt.data;
    if (!raw || typeof raw !== "object" || !raw.deck) return;
    let key;
    try { key = busKey(raw); } catch (error) { return; }
    if (key === busSeen) return; /* already showing this very state */
    busSeen = key;
    busIncoming = true;
    try {
      lastStateSig = stateFingerprint(raw); /* we are showing it: the next poll need not redraw it */
      takeState(raw);
      render();
    } catch (error) { /* one bad message must not take the window down */ }
    finally { busIncoming = false; }
  };
}

function takeState(next) {
  rawState = next;
  busPublish(next); /* the other windows hear about it before the next poll */
  /* The small Preview tile renders the deck waiting for Go Live (with its own
     playhead — the live video has nothing to do with it). The projector and
     the Live monitor skip this entirely: they only ever read the live row. */
  if (IS_PREVIEW && !IS_LIVE_MON && next.staged) {
    const staged = next.staged;
    const deck = staged.deck && staged.deck.slides ? staged.deck : { slides: [] };
    next = {
      ...next,
      source_kind: staged.source_kind,
      source_id: staged.source_id,
      title: staged.title,
      reference: staged.reference,
      version_code: staged.version_code,
      font_scale: staged.font_scale,
      deck,
      total: staged.total || deck.slides.length,
      slide_index: 0,
      background: staged.background || null,
      blank: false,
      clear: false,
      media: { ...(next.media || {}), playing: true, seek: 0, position: 0, seq: 0 },
    };
  }
  /* A video that is live belongs to the projector alone: the small tile sits
     cleared (no deck, no backdrop) while the clip plays, instead of running
     the same video a second time. A clip waiting in Preview still shows here
     — its `staged` branch above wins. */
  if (IS_PREVIEW && !IS_LIVE_MON && !next.staged && previewCleared) {
    next = {
      ...next,
      source_kind: "none",
      source_id: null,
      title: "",
      reference: "",
      version_code: null,
      deck: { slides: [] },
      total: 0,
      slide_index: 0,
      background: null,
      blank: false,
      clear: false,
    };
  }
  if (IS_PREVIEW) {
    if (!IS_LIVE_MON) next = { ...next, blank: false, clear: previewBlank };
    if (previewIndex !== null) {
      next.slide_index = Math.max(0, Math.min(previewIndex, (next.total || 1) - 1));
    }
  }
  state = next;
  /* the size the words are drawn at follows the deck being shown: the staged
     one on the control screen, the live one everywhere else */
  const shown = !IS_SCREEN && next.staged ? next.staged : next;
  deckFontSize = sizeToPx(shown.font_scale);
  applyFontScale();
}

function applyFontScale() {
  if (!IS_SCREEN) return;
  const size = effectiveFontSize();
  document.documentElement.style.setProperty("--font-px", String(size));
  applyTextSize();
}

/* Set the size straight on the words (px at 1080p → vh), so it works even
   if the page is holding an older stylesheet. Bible passages are also
   shrunk until the header and every verse fit on the screen; the size from
   Settings is the largest they will use. */
const MIN_FIT_PX = 20;
let lastFitKey = "";

/* Screen layout (Settings > Projector screen): aspect ratio of the stage and
   the margins around the words — top/bottom as % of the stage height,
   left/right as % of the stage width. */
const DEFAULT_MARGIN = 6;
const DEFAULT_H_MARGIN = 8; /* what the projector used before left/right existed */
/* Height of a 1920-wide stage at the current output ratio: the miniatures
   and the monitor frames read --ar, so a 4:3 / 16:10 / custom shape shows
   up on every preview exactly as it will on the projector. */
const STAGE_H = "calc(1920px / var(--ar, 1.7778))";
let layoutKey = "";

/* n percent of the stage height (the stage is the letterboxed projector area) */
function stageUnits(n) {
  return `calc(${n} * var(--u))`;
}

/* n percent of the stage WIDTH. Text sizes ride on this, not the height:
   the Song Editor and the slide minis both lay words out on a fixed
   1920-wide stage, so height-based sizing made the projector render
   bigger text (and wrap earlier) on any stage that is not exactly 16:9. */
function widthUnits(n) {
  return `calc(${n} * var(--uw))`;
}

function applyScreenLayout(prefs) {
  const root = document.documentElement;
  /* One stage shape for everything on screen: the Scripture Formatting
     panel styles the words, not the projector's aspect ratio. */
  const chosen = prefs.screen_aspect;
  const ratios = { "16:9": 16 / 9, "16:10": 16 / 10, "4:3": 4 / 3 };
  let ratio = ratios[chosen];
  if (!ratio) {
    const w = Number(prefs.screen_width) || 16;
    const h = Number(prefs.screen_height) || 9;
    ratio = w / h;
  }
  if (!Number.isFinite(ratio) || ratio <= 0) ratio = 16 / 9;
  const clamp = (value, fallback) => {
    if (value === null || value === undefined || value === "") return fallback;
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : fallback;
  };
  const top = clamp(prefs.margin_top, DEFAULT_MARGIN);
  const bottom = clamp(prefs.margin_bottom, DEFAULT_MARGIN);
  const left = clamp(prefs.margin_left, DEFAULT_H_MARGIN);
  const right = clamp(prefs.margin_right, DEFAULT_H_MARGIN);
  const key = `${ratio}|${top}|${bottom}|${left}|${right}`;
  if (key === layoutKey) return; /* already painted — no needless repaint */
  root.style.setProperty("--ar", String(ratio));
  root.style.setProperty("--m-top", String(top));
  root.style.setProperty("--m-bottom", String(bottom));
  root.style.setProperty("--m-left", String(left));
  root.style.setProperty("--m-right", String(right));
  layoutKey = key;
}

/* Video looping (toggled in the video card, stored with the settings). The
   projector re-reads them with the other preferences; the clip on screen picks
   the new value up without restarting. Queue looping can only take effect once
   the clip ends, so it is read at that moment rather than applied here. */
function applyVideoLoops(prefs) {
  prefsLoopVideo = !!prefs.loop_video;
  prefsLoopQueue = !!prefs.loop_queue;
  if (bgVideo && bgOwnVideo) bgVideo.loop = prefsLoopVideo;
  /* Audience output (Settings ▸ Audio): send the projector's videos to the
     chosen speaker/interface. Empty means the Windows default device. */
  const device = prefs.audio_output_audience || "";
  if (device !== prefsAudienceDevice) {
    prefsAudienceDevice = device;
    applyAudienceAudioSink();
  }
}

/* The device every video under the stage plays on; kept in step by
   applyVideoLoops, applied to each new <video> by the observer in
   startOutput. tphSetSink (api.js) no-ops where setSinkId is unavailable. */
let prefsAudienceDevice = "";

function applyAudienceAudioSink() {
  if (typeof tphSetSink !== "function") return;
  const root = qs("#output-root");
  if (!root) return;
  qsa("video", root).forEach((video) => tphSetSink(video, prefsAudienceDevice));
}

function applyTextSize() {
  if (!IS_SCREEN) return;
  const words = qs("#out-body .out-verses, #out-body .out-lines");
  if (!words) return;
  const head = qs("#out-body .out-head");
  const point = qs("#out-body .out-point"); /* sermon pointer */
  const max = Number(words.dataset.size) || effectiveFontSize();
  const pointPx = point ? Number(point.dataset.size) || Math.round(max * POINTER_RATIO) : 0;
  const paint = (size) => {
    words.style.fontSize = widthUnits(size / 19.2);
    /* the reference line: a size from Settings wins, otherwise the
       automatic 62% of the words it has always had */
    if (head) {
      const pinned = Number(head.dataset.size) || 0;
      head.style.fontSize = widthUnits((pinned || size * 0.62) / 19.2);
    }
    if (point) point.style.fontSize = widthUnits((pointPx * (size / max)) / 19.2);
  };
  paint(max);
  /* Auto-fit keeps custom "SLIDE" decks and Scripture passages inside
     the configured screen margins. A long verse shrinks until the heading and
     every line fit between those margins instead of running off the stage.
     Saved presentations keep the exact size from Settings.
     Songs are deliberately NOT auto-fitted: the Lyrics Editor shows each
     slide at its saved size, and the audience (like the slide minis, which
     never fitted lyric cards) must show exactly that — shrinking a stanza
     to fit the margins made the projector disagree with the editor. */
  const isSlideDeck = !!state && state.source_kind === "sermon" && Number(state.source_id) < 0;
  const isScripture = scriptureLikeNow(state);
  /* the formatting panel's line cap: 0 = auto, otherwise shrink until the
     passage occupies at most this many lines */
  const maxLines = isScripture ? prefsScriptureMaxLines : 0;
  if (!isSlideDeck && !isScripture) return;
  if (state.blank) {
    lastFitKey = ""; /* hidden: nothing to measure — fit again when it shows */
    return;
  }

  const body = qs("#out-body");
  const key = [
    body.innerHTML.length, max, window.innerWidth, window.innerHeight,
    state.slide_index, state.source_id, layoutKey, maxLines,
  ].join("|");
  if (key === lastFitKey && words.dataset.fit) {
    paint(Number(words.dataset.fit)); /* same slide, same screen — reuse */
    return;
  }

  const text = qs("#out-text");
  const style = getComputedStyle(text);
  const roomH =
    text.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const roomW =
    text.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  /* margin-sensitive: both the height AND the width of the text area */
  const fits = () => {
    if (body.offsetHeight > roomH || body.scrollWidth > roomW + 1) return false;
    if (maxLines) {
      /* the words may not spill past the chosen number of lines either */
      const linePx = parseFloat(getComputedStyle(words).lineHeight) || 0;
      if (linePx && words.offsetHeight > linePx * maxLines + 1) return false;
    }
    return true;
  };
  /* Measure with the in-animation switched off: its transform counts
     toward scrollable overflow, so a slide-in from +26% reads as
     overflowing at every size and the search collapses to the floor. */
  const savedAnim = words.style.animation;
  words.style.animation = "none";
  let size = max;
  if (!fits()) {
    let low = MIN_FIT_PX;
    let high = max;
    for (let i = 0; i < 9; i += 1) {
      const mid = (low + high) / 2;
      paint(mid);
      if (fits()) low = mid;
      else high = mid;
    }
    size = low;
    paint(size);
  }
  words.style.animation = savedAnim;
  words.dataset.fit = String(size);
  lastFitKey = key;
}

/* Text position (top / center / bottom) is general: one setting per kind
   (lyric, sermon, scripture), unless the loaded source carries its own
   (state.text_position). There are no per-slide overrides. */
let prefsTextPositions = {};
let slidePos = null; /* this sermon slide's own position, if it has one */
let slideAlign = null; /* this sermon slide's own horizontal align, if it has one */
let slideLh = null; /* this slide's line spacing, if it has one */
let slideBox = null; /* free placement {x, y} in % of the stage, when the text box was dragged */

/* Horizontal alignment of the words (left / center / right / justify), one
   setting per kind. Falls back to center. */
let prefsTextAligns = {};

/* The passage reference printed above a Bible slide ("Joshua 1:8(NKJV)"):
   "inherit" keeps it in line with the words; its size stays automatic
   (62% of the words). Alignment comes from the Scripture Formatting panel. */
let prefsHeadAlign = "inherit";
let prefsHeadPosition = "top"; /* top | bottom: where the passage reference sits */

/* Scripture formatting panel (Scripture tab): its own font, colour, shadow,
   glow, outline, line cap and verse-display switches. Empty / default values
   keep exactly the look the projector had before the panel existed. */
let prefsScriptureFont = "";
let prefsScriptureColor = "";
let prefsScriptureShadow = "soft";
let prefsScriptureGlow = "none";
let prefsScriptureGlowColor = "#ffffff";
let prefsScriptureOutline = "none";
let prefsScriptureStrokeColor = "#000000";
let prefsScriptureMaxLines = 0;
let prefsScriptureHideVersion = false;
let prefsScriptureShowVerseNumbers = true;
let prefsScriptureBackground = "";

/* A line box is a per-song choice now; no global setting. */
let prefsLineSpacing = 0;

function lineBoxStyle(colour) {
  if (!colour) return "";
  return ` style="background:${colour}"`;
}

/* Word/character motions split each line so words (or letters) land in
   turn with a stagger — the same build the Song Editor previews. */
const LYRIC_WORD_ANIMS = {
  "Word Fade": "word", "Word Rise": "word", "Character Cascade": "char",
  "Word Blur Grow": "word", "Word Zoom": "word", "Word Slide": "word",
  "Word Bounce": "word", "Word Flip": "word",
};
const LYRIC_WORD_KF = {
  "Word Fade": "se-fade", "Word Rise": "se-word-rise",
  "Word Blur Grow": "se-word-blur-grow", "Word Zoom": "se-word-zoom",
  "Word Slide": "se-word-slide", "Word Bounce": "se-word-bounce",
  "Word Flip": "se-word-flip", "Character Cascade": "se-char",
};

function linesHTML(lines, boxedColour = "", anim) {
  const wordMode = anim ? LYRIC_WORD_ANIMS[anim.i] || null : null;
  if (!wordMode) {
    const box = lineBoxStyle(boxedColour);
    if (!box) return lines.map(esc).join("\n");
    return lines.map((line) => `<span class="ln"${box}>${esc(line) || "&nbsp;"}</span>`).join("");
  }
  const kf = LYRIC_WORD_KF[anim.i] || "se-fade";
  const dur = lyricAnimDuration(anim);
  const iter = anim.pl === "loop" ? "infinite" : "1";
  let tick = 0;
  const fill = (line) => {
    const parts = wordMode === "char" ? Array.from(line) : line.split(/(\s+)/);
    return parts
      .map((part) => {
        if (!part) return "";
        if (/^\s+$/.test(part)) return esc(part);
        const delay = (tick * (wordMode === "char" ? 0.03 : 0.07)).toFixed(2);
        tick += 1;
        const cls = wordMode === "char" ? "ly-char" : "ly-word";
        return `<span class="${cls}" style="animation:${kf} ${dur}s ease ${delay}s ${iter} both">${esc(part)}</span>`;
      })
      .join("");
  };
  const box = lineBoxStyle(boxedColour);
  if (!box) return lines.map(fill).join("\n");
  return lines.map((line) => `<span class="ln"${box}>${fill(line) || "&nbsp;"}</span>`).join("");
}

/* The Song Editor's full per-slide style as inline CSS for the words:
   bold/italic/underline, case, letter spacing (converted from the editor's
   px to em of the slide's own size, so it scales on every screen), the
   shadow/glow text-shadow and the outline stroke. */
function lyricLookStyle(look, sizePx) {
  const parts = [];
  if (look.bold) parts.push("font-weight:800");
  if (look.it) parts.push("font-style:italic");
  if (look.ul) parts.push("text-decoration:underline");
  const tc = { upper: "uppercase", lower: "lowercase", title: "capitalize" }[look.case];
  if (tc) parts.push(`text-transform:${tc}`);
  const ref = Number(sizePx) || 102;
  const ls = Number(look.ls);
  if (Number.isFinite(ls) && ls) parts.push(`letter-spacing:${(ls / ref).toFixed(4)}em`);
  const tsh = cssFragmentOk(look.tsh);
  if (tsh) parts.push(`text-shadow:${tsh}`);
  const olw = Number(look.olw);
  if (olw > 0 && safeColor(look.olc)) {
    parts.push(`-webkit-text-stroke:${(olw / ref).toFixed(4)}em ${safeColor(look.olc)}`);
  }
  return parts.length ? parts.join(";") + ";" : "";
}

/* Sentence case rewrites the words themselves (CSS has no transform for
   it): lower everything, then capitalise each sentence's first letter —
   the same rule the Song Editor previews with. */
function lyricCaseLines(lines, mode) {
  const list = Array.isArray(lines) ? lines : [];
  if (mode !== "sentence") return list;
  return list
    .join("\n")
    .toLowerCase()
    .replace(/(^|\n\s*|[.!?]\s+)([a-z\u00e0-\u00ff])/g, (match, before, letter) => before + letter.toUpperCase())
    .split("\n");
}

/* The Song Editor previews motions with its se-* keyframes (song-editor.css);
   live uses those exact keyframes — not the deck editor's a-* set — so the
   motion the operator picked is the motion the audience sees. Effects the
   editor preview aliases to another keyframe map the same way here. */
const LYRIC_ANIM_SE = {
  "word-fade": "se-fade",
  "word-rise": "se-fade",
  "character-cascade": "se-fade",
  skate: "se-slide-right",
  clarify: "se-blur-in",
  ascend: "se-slide-up",
  shift: "se-slide-left",
  merge: "se-zoom-in",
};
const LYRIC_ANIM_SE_KNOWN = new Set([
  "fade", "slide-up", "slide-down", "slide-left", "slide-right",
  "zoom-in", "zoom-out", "line-reveal", "type-on", "pulse",
  "shimmer", "blur-in", "shake", "bounce", "roll",
  "blur-grow", "grow", "shrink", "spin-in", "flip-in", "float-up",
  "wipe", "dissolve",
]);

function lyricAnimDuration(anim) {
  let dur = { slow: 1, medium: 0.6, fast: 0.3 }[anim && anim.sp] || 0.6;
  if (anim && anim.sp === "custom") {
    const n = parseFloat(anim.cu);
    if (Number.isFinite(n) && n > 0) dur = anim.uu === "ms" ? n / 1000 : n;
  }
  return dur;
}

function lyricAnimCss(anim, which = "i", forceIter, forceDur) {
  if (!anim) return "";
  const chosen = anim[which];
  if (!chosen || chosen === "None") return "";
  const slug = String(chosen).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const dur = forceDur != null ? forceDur : lyricAnimDuration(anim);
  const iter = forceIter || (anim.pl === "loop" ? "infinite" : "1");
  if (LYRIC_WORD_KF[chosen]) return `animation:${LYRIC_WORD_KF[chosen]} ${dur}s ease ${iter} both;`;
  if (LYRIC_ANIM_SE[slug]) return `animation:${LYRIC_ANIM_SE[slug]} ${dur}s ease ${iter} both;`;
  if (LYRIC_ANIM_SE_KNOWN.has(slug)) {
    const timing = slug === "type-on" ? "steps(18, end)" : "ease";
    return `animation:se-${slug} ${dur}s ${timing} ${iter} both;`;
  }
  return `animation:a-${slug} ${dur}s cubic-bezier(.22,.8,.32,1) ${iter} both;`;
}

function versesHTML(verses) {
  return verses
    .map((v) => `${prefsScriptureShowVerseNumbers ? `<span class="vnum">${v.verse}</span>` : ""}${esc(scriptureCaseText(v.text))}`)
    .join(" ");
}

/* A boxed line hugs its own words, so its margin decides where it sits:
   the same place the words sit (left / centre / right of the stage). */
function setLineMargin(align) {
  document.documentElement.style.setProperty(
    "--ln-margin",
    align === "left" ? "0" : align === "right" ? "0 0 0 auto" : "0 auto"
  );
}

/* Sermon slides: the pointer (heading) and each slide's look come from the
   saved sermon, fetched here and refreshed every few seconds. */
let sermonCache = { id: null, slides: [], at: 0 };
let sermonFetching = false;

async function fetchSermonStyles() {
  if (sermonFetching || !state || state.source_kind !== "sermon") return;
  sermonFetching = true;
  const id = state.source_id;
  try {
    const data = await TPH.get("/api/sermons");
    const mine = (data.sermons || []).find((item) => item.id === id);
    sermonCache = { id, slides: mine ? mine.slides || [] : [], at: Date.now() };
    render();
  } catch (error) {
    sermonCache = { ...sermonCache, id, at: Date.now() };
  } finally {
    sermonFetching = false;
  }
}

function normLines(text) {
  return String(text || "").split("\n").map((line) => line.trim()).filter(Boolean).join("\n");
}

/* the saved sermon slide that goes with a slide of the live deck.
   Pass `list` to match against another copy (e.g. a freshly fetched sermon)
   instead of the cached one. */
function sermonSlideFor(slide, index, list) {
  const src =
    list || (state && sermonCache.id === state.source_id ? sermonCache.slides : null);
  if (!src) return null;
  const want = normLines((slide.lines || []).join("\n"));
  const same = [];
  src.forEach((item, i) => {
    if (normLines(item.body) === want) same.push(i);
  });
  if (same.length === 1) return src[same[0]];
  if (same.length > 1) return src[same.includes(index) ? index : same[0]];
  return src.length === currentSlides().length ? src[index] || null : null;
}

function applyTextPosition() {
  const text = qs("#out-text");
  if (!IS_SCREEN || !text || !state) return;
  /* A Deck Editor slide is its own stage: the words are placed inside it,
     so the text stage must not move or pad them. */
  if (text.classList.contains("deck-mode")) {
    text.style.left = "";
    text.style.top = "";
    text.style.right = "";
    text.style.bottom = "";
    text.style.width = "";
    text.style.maxWidth = "";
    text.style.padding = "0";
    text.style.display = "block";
    return;
  }
  const kind = state.source_kind;
  const key = scriptureLikeNow(state) ? "bible" : styleKeyFor(kind);

  /* a manually edited slide's spacing wins; otherwise lyrics use the
     global Presentation setting */
  if (slideLh) text.style.setProperty("--lh", String(slideLh));
  else if (kind === "lyric" && prefsLineSpacing) {
    text.style.setProperty("--lh", String(prefsLineSpacing));
  } else text.style.removeProperty("--lh");

  /* Free placement: the words sit exactly where the text box was dragged
     (box_x / box_y as % of the stage), at the size it was resized to
     (bw / bh) when it has one. A box without a size shrink-wraps to its
     words like the editor's preview, capped at 62% of the stage. */
  if (slideBox) {
    text.style.left = `${slideBox.x}%`;
    text.style.top = `${slideBox.y}%`;
    text.style.right = "auto";
    text.style.bottom = "auto";
    if (Number(slideBox.w) > 0) {
      text.style.width = `${slideBox.w}%`;
      text.style.maxWidth = "none";
    } else {
      text.style.width = "auto";
      text.style.maxWidth = "62%";
    }
    text.style.height = Number(slideBox.h) > 0 ? `${slideBox.h}%` : "";
    text.style.padding = "0";
    text.style.setProperty("--ln-w", "100%");
  } else {
    text.style.left = "";
    text.style.top = "";
    text.style.right = "";
    text.style.bottom = "";
    text.style.width = "";
    text.style.maxWidth = "";
    text.style.height = "";
    text.style.padding = ""; /* back to the margins from Settings */
    text.style.removeProperty("--ln-w");
  }

  const position =
    slidePos || state.text_position || prefsTextPositions[key] || "center";
  const justify = { top: "flex-start", bottom: "flex-end" }[position] || "center";
  text.style.display = "flex";
  text.style.flexDirection = "column";
  text.style.justifyContent = justify;
  text.style.boxSizing = "border-box";
  /* Horizontal alignment (left / center / right / justify) of the words.
     A sermon slide's own alignment (slideAlign) wins over the app setting.
     Left/right/justify need the text block to span the full width (otherwise
     flex shrink-wraps it to its content and text-align has nothing to do);
     centered keeps the original shrink-wrapped look. */
  const align = slideAlign || prefsTextAligns[key] || "center";
  text.style.textAlign = align;
  text.style.alignItems = align === "center" ? "center" : "stretch";
}

/* ------------------------------------------------------------------ utils */

/* A Bible reference with its version: "John 3:16" -> "John 3:16 (NLT)".
   Only for scripture; a reference that already ends in (...) is left alone.
   `glue` is what sits between the reference and the parenthesised code — the
   projector's slide header passes "" so it reads "Luke 23:30(NIV)". */
function refWithVersion(ref, glue = " ") {
  const text = String(ref || "");
  /* the Scripture panel can drop the version code from the output only */
  if (IS_SCREEN && prefsScriptureHideVersion) return text;
  /* while a deck is staged the title shown (and versioned) is that one */
  const t = target() || state;
  const code = t && t.source_kind === "scripture" ? t.version_code : "";
  if (!code || !text || /\([^)]*\)\s*$/.test(text)) return text;
  return `${text}${glue}(${code})`;
}

/* Every window polls this (the projector every 300ms, the control screen
   every 500ms). Rebuilding the whole screen (and re-applying every
   preference) for a state that has not changed is wasted work, so the
   response is fingerprinted and an identical one is dropped before
   takeState/render run. Local actions (staging, Go Live, edits) call
   render() themselves, so nothing can go stale between polls. */
let lastStateSig = null;
/* …and the identical payload is not even fetched twice: the server's ETag is
   sent back on every poll and an unchanged state answers 304, which returns
   before a single byte is decoded (see TPH.getIfChanged). */
let lastStateEtag = null;

/* Fingerprint of a state *for this window*. The projector rewrites
   media.position / media.pos_at several times a second while a clip plays
   (its playhead heartbeat) so the small Live monitor can stay locked to the
   same frame; no other window draws those numbers, so for them a heartbeat
   must not push the state through takeState and render. */
function stateFingerprint(raw) {
  if (IS_LIVE_MON || !raw.media) return JSON.stringify(raw);
  return JSON.stringify({ ...raw, media: { ...raw.media, position: undefined, pos_at: undefined } });
}

/* A state change comes back from the server about 30 ms later; the
   operator's own screen must not wait for it. Three rules make that safe:

     - the fields that need no server work (slide, blank, clear) are applied
       on the spot, so a click lands in the very same frame;
     - only one PATCH is ever in the air, and a newer intent is merged into
       the next one — fast next/prev can never reorder on the wire, and
       holding an arrow key coalesces into a couple of requests instead of a
       burst;
     - a reply (or a poll) that a later action has already superseded is
       dropped, so the screen can never be dragged backwards.

   Everything that needs the server's answer — a resolved background, a whole
   new deck — still waits for its reply. */
let mutSeq = 0; /* the newest state-changing action */
let localSeq = 0; /* how far the screen has moved ahead of the reply */
let patchBusy = false;
let patchNext = null; /* the newest body still to be sent */
let patchWaiters = [];
/* After a failed poll, hold off before asking again: the pollers run every
   300-500 ms, so without this an outage means several doomed requests a
   second for as long as it lasts. Only ever delays a retry, never a success. */
let stateRetryAt = 0;

async function fetchState() {
  if (busy) return;
  if (Date.now() < stateRetryAt) return;
  busy = true;
  const seq = mutSeq;
  const local = localSeq;
  try {
    /* The Live-output tile is the one reader that needs a body on *every*
       poll: it reads media.position to stay locked to the projector's
       frame, and the ETag deliberately ignores the playhead so a playing
       clip cannot churn it (see get_state) — revalidating would hand this
       window a 304 and freeze its sync. Every other window revalidates and
       keeps its 304. */
    const { data: next, etag } = await TPH.getIfChanged(
      "/api/present/state",
      IS_LIVE_MON ? null : lastStateEtag
    );
    stateRetryAt = 0; /* it answered — the server is reachable again */
    if (next === null) return; /* 304: exactly the state we are already showing */
    lastStateEtag = etag;
    /* an action started while this poll was on the wire: the screen is already
       ahead of this answer and that action's own reply is the one that counts */
    if (seq !== mutSeq || local !== localSeq) return;
    const sig = stateFingerprint(next);
    if (sig === lastStateSig) return; /* nothing changed on screen */
    lastStateSig = sig;
    takeState(next);
    render();
  } catch (error) {
    stateRetryAt = Date.now() + 2000;
    fail(error);
  } finally {
    busy = false;
  }
}

/* The optimistic half of a patch: move the control screen now, let the reply
   confirm it. Returns true when the screen actually moved, which is what
   tells the rest of the system this window is ahead of the server. */
function applyLocal(body) {
  if (!state || !body) return false;
  const slides = (state.deck && state.deck.slides) || [];
  let touched = false;
  if (body.slide_index !== undefined && slides.length) {
    const idx = Math.max(0, Math.min(Number(body.slide_index) || 0, slides.length - 1));
    if (idx !== state.slide_index) { state.slide_index = idx; touched = true; }
  }
  if (typeof body.blank === "boolean" && body.blank !== state.blank) {
    state.blank = body.blank;
    touched = true;
  }
  if (typeof body.clear === "boolean" && body.clear !== state.clear) {
    state.clear = body.clear;
    touched = true;
  }
  if (touched) localSeq += 1; /* the screen is now ahead of the reply on its way */
  return touched;
}

function patch(body) {
  const done = new Promise((resolve) => patchWaiters.push(resolve));
  /* newest intent per field wins, so a queued action never re-sends an old one */
  patchNext = { ...(patchNext || {}), ...body };
  if (applyLocal(body)) render();
  if (!patchBusy) runPatch();
  return done;
}

async function runPatch() {
  patchBusy = true;
  const seq = ++mutSeq;
  const seen = localSeq;
  const body = patchNext;
  const waiters = patchWaiters;
  patchNext = null;
  patchWaiters = [];
  try {
    const next = await TPH.post("/api/present/state", body);
    /* only accept it if nothing newer has spoken for the screen since */
    if (seq === mutSeq && seen === localSeq) {
      takeState(next);
      render();
    }
    waiters.forEach((resolve) => resolve(next));
  } catch (error) {
    waiters.forEach((resolve) => resolve(null));
    if (seq === mutSeq) {
      lastStateSig = null; /* show the server's truth again, not our guess */
      lastStateEtag = null; /* force a full re-read, not a cached 304 */
      fetchState();
    }
    fail(error);
  } finally {
    patchBusy = false;
    if (patchNext) runPatch(); /* something queued while this one was in the air */
  }
}

async function loadDeck(payload, opts = {}) {
  /* Preview first, always: the deck goes to the server's staged copy and the
     projector keeps showing what it has until the operator presses Go Live.
     Only afterEdit (rebuilding the deck that is already out there) asks for
     a straight-to-live load with ``stage: false``. */
  const stage = opts.stage !== false;
  mutSeq += 1; /* a whole new deck outranks any PATCH still in the air */
  try {
    if (!stage) stagedIndex = null;
    takeState(await TPH.post("/api/present/load", { ...payload, stage }));
    if (!stage && opts.startBlank !== false && leadBlank()) {
      mutSeq += 1;
      takeState(await TPH.post("/api/present/state", { slide_index: 0, clear: true }));
    }
    render();
    const shown = target();
    const total = shown ? shown.total || 0 : 0;
    toast(
      stage
        ? `In Preview: ${refWithVersion(shown ? shown.title : "")} — press Go Live ▶ to show it.`
        : `Live: ${refWithVersion(state.title)} (${state.total} slide${state.total === 1 ? "" : "s"})`
    );
  } catch (error) {
    fail(error);
  }
}

/* ---- present a video (with sound) ----------------------------------------
   opts.append = true → queue behind the live deck (the screen stays as it
   is); anything else lands in Preview and waits for Go Live. The Service
   Setlist's cueItem calls these too, so they live at module scope. */
async function goVideo(id, opts = {}) {
  try {
    const stage = !opts.append;
    if (stage) stagedIndex = null;
    mutSeq += 1; /* a new clip outranks any PATCH still in the air */
    const data = await TPH.post("/api/present/video", {
      background_id: id,
      append: !!opts.append,
      stage,
    });
    takeState(data);
    render();
    toast(
      opts.append
        ? `Queued: ${state.title}`
        : `In Preview: ${target().title} — press Go Live ▶ to play it.`
    );
  } catch (error) {
    /* 409 = the clip is already waiting in the queue — not an error */
    if (error && error.status === 409) toast(error.message, "ok");
    else fail(error);
  }
}

/* a big file played in place: no upload, no copy */
async function playVideoFile(raw, opts = {}) {
  const path = String(raw || "").trim().replace(/^["']+|["']+$/g, "");
  if (!path) return toast("Choose a video file, or paste its path.", "error");
  try {
    const stage = !opts.append;
    if (stage) stagedIndex = null;
    mutSeq += 1; /* a new clip outranks any PATCH still in the air */
    const data = await TPH.post("/api/present/video-file", {
      path,
      append: !!opts.append,
      stage,
    });
    takeState(data);
    render();
    toast(
      opts.append
        ? `Queued: ${state.title}`
        : `In Preview: ${target().title} — press Go Live ▶ to play it.`
    );
  } catch (error) {
    /* 409 = this file is already waiting in the queue — not an error */
    if (error && error.status === 409) toast(error.message, "ok");
    else fail(error);
  }
}

/* a still image as its own full-screen slide (announcement cards, title
   slides, moments of stillness): one slide whose picture IS the slide —
   staged like everything else, so only Go Live puts it on the projector */
async function goPicture(id) {
  try {
    stagedIndex = null;
    mutSeq += 1;
    takeState(await TPH.post("/api/present/picture", { background_id: id, stage: true }));
    render();
    toast(`In Preview: ${target().title} — press Go Live ▶ to show it.`);
  } catch (error) {
    fail(error);
  }
}

/* a still image played straight from where it lives — NOT imported into the
   Background library (same idea as an announcement video file) */
async function goPictureFile(raw) {
  const path = String(raw || "").trim().replace(/^["']+|["']+$/g, "");
  if (!path) return toast("Choose an image file, or paste its path.", "error");
  try {
    stagedIndex = null;
    mutSeq += 1;
    takeState(await TPH.post("/api/present/picture-file", { path, stage: true }));
    render();
    toast(`In Preview: ${target().title} — press Go Live ▶ to show it.`);
  } catch (error) {
    fail(error);
  }
}

/* ---- preview-first staging ------------------------------------------------
   Every load (song, sermon, passage, video) lands in the server's staged
   deck instead of the projector row. The control screen works on that copy —
   grouped slide rows, transport and the Preview monitor — until Go Live
   commits it. Output windows (projector, stage display, preview and live
   monitors) never act on it: `stagedDeck()` is always null there. */
function stagedDeck() {
  return !IS_SCREEN && state && state.staged ? state.staged : null;
}
function isStaged() {
  return stagedDeck() !== null;
}
/* what the operator is working on: the staged deck, else the live row */
function target() {
  return stagedDeck() || state;
}

function currentSlides() {
  const t = target();
  return (t && t.deck && t.deck.slides) || [];
}

/* ---- blank first slide (songs only) -------------------------------------
   The control screen shows an extra "Blank" slide in front of a song. It is
   the song's first slide with the words cleared (background stays), so the
   projector needs no change: slide 0 + clear = the blank slide. */
const BLANK_SLIDE = { blank: true, reference: "Blank", lines: [], notes: "" };
let blankFirst = true;
try {
  blankFirst = window.localStorage.getItem("tph-blank-first") !== "off";
} catch (storageError) { /* keep the default */ }

function leadBlank() {
  const t = target();
  return !IS_SCREEN && blankFirst && !!t && t.source_kind === "lyric" && (t.total || 0) > 0;
}
function vSlides() {
  return leadBlank() ? [BLANK_SLIDE, ...currentSlides()] : currentSlides();
}
function vTotal() {
  const t = target();
  return t ? (t.total || 0) + (leadBlank() ? 1 : 0) : 0;
}
function vIndex() {
  if (!state) return 0;
  /* staged: the operator is parked on their own preview position */
  if (isStaged()) return stagedIndex === null ? 0 : stagedIndex;
  if (!leadBlank()) return state.slide_index;
  return state.slide_index === 0 && state.clear ? 0 : state.slide_index + 1;
}
/* go to slide v of the list the operator sees */
function goVirtual(v) {
  if (!state) return;
  if (isStaged()) {
    /* preview deck: only the preview moves — no server call at all, so the
       projector stays exactly where it is until Go Live */
    const next = Math.max(0, Math.min(v, Math.max(0, vTotal() - 1)));
    const from = stagedIndex === null ? 0 : stagedIndex;
    stagedIndex = next;
    if (next !== from) render();
    return;
  }
  if (!leadBlank()) return patch({ slide_index: v, clear: false });
  if (v <= 0) return patch({ slide_index: 0, clear: true });
  return patch({ slide_index: v - 1, clear: false });
}

function slidePreview(slide) {
  if (slide.verses && slide.verses.length) {
    return slide.verses.map((v) => scriptureCaseText(v.text)).join(" ").slice(0, 120);
  }
  const words = (slide.lines || []).join(" ").slice(0, 120);
  if (words) return words;
  /* picture slide from an imported PowerPoint: its notes start with
     "Slide N: Title" */
  return String(slide.notes || "").split("\n")[0].slice(0, 120);
}

/* Picker contents — the setlist dialogs and Edit buttons need the whole
   object, not just the id sitting in a <select>. `deckList` holds every
   PowerPoint / slide deck (server kind "sermon"); `imageList` holds the
   still images from the library. */
let lyricList = [];
let deckList = [];
let versionList = [];
let videoList = []; /* every clip: library + queue, any length */
let imageList = []; /* still images from the library */
let bgLibrary = []; /* every library background, for the thumbnail strip */
let bgStripSynced = null; /* last value the strip highlighted */

/* An editor saved on this page: refresh the pickers, and if the edited
   item is what's on screen — or waiting in preview — rebuild its deck,
   keeping the operator on the same slide they were on. */
async function afterEdit(kind, saved) {
  /* the group rows show counts and titles — an edit can change both */
  deckVersion += 1;
  await loadPickers();
  const staged = stagedDeck();
  const liveHit = !!state && state.source_kind === kind && state.source_id === saved.id;
  const stagedHit = !!staged && staged.source_kind === kind && staged.source_id === saved.id;
  if (!liveHit && !stagedHit) return;

  if (!liveHit) {
    /* the server already rebuilt the staged copy in place — pull it back so
       the Preview monitor shows the new slides straight away */
    await fetchState();
    return;
  }
  const keep = state.slide_index;
  const payload = { kind };
  if (kind === "lyric") {
    payload.lyric_id = saved.id;
    /* keep the arrangement this service picked for the song */
    const item = slLoad().items.find(
      (entry) => entry.type === "lyric" && Number(entry.id) === Number(saved.id)
    );
    if (item && slArrangements(item).length) payload.arrangement = slArrangementIndex(item);
  } else payload.sermon_id = saved.id;
  await loadDeck(payload, { startBlank: false, stage: false });
  if (state && keep > 0 && state.total > keep) {
    await patch({ slide_index: keep });
  }
}

/* ---- text shadow: one CSS value built from the five settings ---------- */

function shadowCss(prefs) {
  if (prefs.text_shadow_on === false) return "none";
  const hex = /^#[0-9a-f]{6}$/i.test(prefs.text_shadow_color || "") ? prefs.text_shadow_color : "#000000";
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const num = (v, d) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
  const blur = Math.max(0, num(prefs.text_shadow_blur, 18));
  const dist = Math.max(0, num(prefs.text_shadow_distance, 3));
  const alpha = Math.min(1, Math.max(0, num(prefs.text_shadow_opacity, 90) / 100));
  const rgba = `rgba(${r}, ${g}, ${b}, ${alpha})`;
  /* a soft wide layer plus a tight one keeps small text readable */
  return `0 ${dist}px ${blur}px ${rgba}, 0 1px 3px ${rgba}`;
}

/* The Scripture panel's Shadow + Glow presets, folded into one CSS value.
   "soft" shadow is the app's normal shadow, so the default look is unchanged;
   the glow uses currentColor so it follows the chosen text colour. */
function scriptureShadowCss(prefs) {
  const shadow = {
    none: "none",
    soft: "var(--out-shadow, 0 3px 18px rgba(0, 0, 0, 0.9))",
    strong: "0 4px 24px rgba(0, 0, 0, 0.95), 0 2px 6px rgba(0, 0, 0, 0.95)",
  }[prefs.scripture_shadow || "soft"] || "var(--out-shadow)";
  /* The glow follows the picked colour; unset keeps the text colour. */
  const glowColor = /^#[0-9a-f]{6}$/i.test(prefs.scripture_glow_color || "")
    ? prefs.scripture_glow_color
    : "currentColor";
  const glow = {
    none: "",
    soft: `0 0 12px ${glowColor}`,
    medium: `0 0 18px ${glowColor}`,
    strong: `0 0 26px ${glowColor}, 0 0 44px ${glowColor}`,
  }[prefs.scripture_glow || "none"] || "";
  if (shadow === "none" && !glow) return "none";
  return [shadow === "none" ? "" : shadow, glow].filter(Boolean).join(", ");
}

/* Outline width in em of the projected type: legacy names map to the same
   weights they always had, pixel values divide by a 240px reference. */
function scriptureOutlineEm(value) {
  const legacy = { none: 0, thin: 0.035, medium: 0.06, thick: 0.09 };
  if (legacy[value] !== undefined) return legacy[value];
  const px = parseFloat(value);
  return Number.isFinite(px) ? px / 240 : 0;
}

/* Live-output tile goes black while the real projector window is closed.
   Desktop app: asked from the bridge. Browser: only known for a window this
   page opened itself; otherwise unknown, and the tile is left alone. */
let outputWin = null;
let outputTick = null;
/* Set while a Present Screen press is being handled: a second press (or a
   key repeat that slipped through) must not race the first one into opening
   a second copy of the projector window. */
let outputOpening = false;
const HIDE_FACE = {
  "hide": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"12\" rx=\"2.5\"/><path d=\"M8 20h8M12 16v4\"/><path d=\"M3 3l18 18\"/></svg><span>Hide Screen</span>",
  "show": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/></svg><span>Show Screen</span>"
};

/* {open, hidden} for the projector window, or null when it cannot be known. */
async function outputStatus() {
  const api = window.pywebview && window.pywebview.api;
  if (api && api.output_is_open) {
    try {
      const reply = await api.output_is_open();
      if (reply && reply.ok) return { open: !!reply.open, hidden: !!reply.hidden };
    } catch (error) { /* unknown */ }
    return null;
  }
  if (outputWin) return { open: !outputWin.closed, hidden: false };
  return null;
}

function watchOutputWindow() {
  const card = qs("#audience-card");
  const frame = qs("#audience-frame");
  const hideBtn = qs("#hide-output");
  if (!card || !frame) return;
  outputTick = async () => {
    const status = await outputStatus();
    const off = !!status && (!status.open || status.hidden);
    card.classList.toggle("off", off);
    frame.classList.toggle("off", off);
    frame.title = off ? "The output screen is not showing" : "";
    /* status dot (top right): glowing red while no screen is being presented */
    const dot = qs("#online");
    if (dot) {
      if (dot.dataset.okTitle === undefined) dot.dataset.okTitle = dot.title || "";
      dot.classList.toggle("no-screen", off);
      dot.classList.toggle("presenting", !!status && !off);
      dot.title = off
        ? "No screen is being presented"
        : status ? "Presenting" : dot.dataset.okTitle;
    }
    if (hideBtn) {
      const hidden = !!status && status.open && status.hidden;
      setFace(hideBtn, hidden ? HIDE_FACE.show : HIDE_FACE.hide);
      hideBtn.title = hidden
        ? "Show the projector window again"
        : "Hide the projector window (it keeps running)";
      hideBtn.disabled = !!status && !status.open;
    }
  };
  outputTick();
  window.setInterval(outputTick, 1000);

  if (hideBtn) {
    hideBtn.addEventListener("click", async () => {
      const api = window.pywebview && window.pywebview.api;
      if (api && api.hide_output) {
        const status = await outputStatus();
        try {
          if (status && status.hidden) await api.show_output();
          else await api.hide_output();
        } catch (error) { fail(error); }
      } else if (outputWin && !outputWin.closed) {
        outputWin.close(); /* a browser tab cannot be hidden, only closed */
      }
      if (outputTick) outputTick();
    });
  }
}

function rememberScriptureRef(value) {
  try {
    window.localStorage.setItem("tph-scripture-ref", String(value || ""));
  } catch (error) { /* ignore */ }
}

/* ------------------------------------------------------ scripture history
   The last passages searched sit as one-click chips under the reference box,
   so a verse that was up last Sunday — or ten minutes ago — can be pulled
   back without retyping it. Kept in localStorage: it is operator history,
   not project data, and a chip only ever refills the fields; the operator
   still presses Preview ▶ (and Go Live) exactly like a typed reference. */
const SCRIPTURE_HISTORY_KEY = "tph-scripture-history";
const SCRIPTURE_HISTORY_MAX = 8;

function scriptureHistory() {
  try {
    const list = JSON.parse(window.localStorage.getItem(SCRIPTURE_HISTORY_KEY) || "[]");
    return Array.isArray(list) ? list.filter((item) => item && item.ref) : [];
  } catch (error) {
    return [];
  }
}

function rememberScriptureSearch(entry) {
  const ref = String(entry.ref || "").trim();
  if (!ref) return;
  const hit = {
    ref,
    version: String(entry.version || ""),
    per: Number(entry.per) || 3,
    at: Date.now(),
  };
  const same = (item) =>
    String(item.ref || "").toLowerCase() === hit.ref.toLowerCase() &&
    String(item.version || "") === hit.version &&
    Number(item.per) === hit.per;
  const list = scriptureHistory().filter((item) => !same(item));
  list.unshift(hit);
  try {
    window.localStorage.setItem(SCRIPTURE_HISTORY_KEY, JSON.stringify(list.slice(0, SCRIPTURE_HISTORY_MAX)));
  } catch (error) { /* ignore */ }
  renderScriptureHistory();
}

function renderScriptureHistory() {
  const host = qs("#scripture-history");
  if (!host) return;
  const list = scriptureHistory();
  host.hidden = !list.length;
  host.innerHTML = list
    .map((hit, index) => `
      <button type="button" class="hist-chip" data-hit="${index}" title="Fill the box with ${esc(hit.ref)}${hit.version ? ` (${esc(hit.version)})` : ""}">
        <span>${esc(hit.ref)}</span>${hit.version ? `<i>${esc(hit.version)}</i>` : ""}
      </button>`)
    .join("");
}

/* Filled part of a .slider track: paintSlider/refreshSliders now live in
   app.js so Settings' sliders paint too — present.js just calls them. */
/* Write-once helpers: the control screen re-renders on every state heartbeat
   (the projector posts media/position every 500 ms while a video plays), so
   text and icon faces are only touched when they actually change. Repeated
   identical innerHTML/textContent assignments still cost style+layout work. */
function setText(el, value) {
  if (!el) return;
  const next = String(value);
  if (el.textContent === next) return;
  el.textContent = next;
}
function setFace(el, html) {
  if (!el) return;
  if (el.innerHTML === html) return;
  el.innerHTML = html;
}

function fillShadowControls(prefs) {
  const set = (id, value) => { const el = qs(id); if (el) el.value = String(value); };
  qs("#ts-on").checked = prefs.text_shadow_on !== false;
  set("#ts-color", prefs.text_shadow_color || "#000000");
  set("#ts-blur", prefs.text_shadow_blur ?? 18);
  set("#ts-dist", prefs.text_shadow_distance ?? 3);
  set("#ts-op", prefs.text_shadow_opacity ?? 90);
  [["#ts-blur", "#ts-blur-v"], ["#ts-dist", "#ts-dist-v"], ["#ts-op", "#ts-op-v"]].forEach(([i, o]) => {
    qs(o).textContent = qs(i).value;
    qs(i).oninput = () => { qs(o).textContent = qs(i).value; };
  });
  refreshSliders();
}

/* ---- projector screen: aspect ratio + top/bottom/left/right margins ----- */

function fillLayoutControls(prefs) {
  const set = (id, value) => { const el = qs(id); if (el) el.value = String(value); };
  const val = (value, fallback) =>
    value === null || value === undefined || value === "" ? fallback : Number(value);
  set("#pc-aspect", prefs.screen_aspect === "4:3" ? "4:3" : "16:9");
  set("#pc-mtop", val(prefs.margin_top, DEFAULT_MARGIN));
  set("#pc-mbottom", val(prefs.margin_bottom, DEFAULT_MARGIN));
  set("#pc-mleft", val(prefs.margin_left, DEFAULT_H_MARGIN));
  set("#pc-mright", val(prefs.margin_right, DEFAULT_H_MARGIN));
  [["#pc-mtop", "#pc-mtop-v"], ["#pc-mbottom", "#pc-mbottom-v"],
   ["#pc-mleft", "#pc-mleft-v"], ["#pc-mright", "#pc-mright-v"]].forEach(([i, o]) => {
    if (!qs(i) || !qs(o)) return;
    qs(o).textContent = qs(i).value;
    qs(i).oninput = () => { qs(o).textContent = qs(i).value; };
  });
  refreshSliders();
}

/* ---- control-screen settings card (mirrors the Settings tab) ---------- */

async function loadControlSettings() {
  const select = qs("#pc-display");
  if (!select) {
    /* Settings moved to the Settings page; still pick up prefs for the
       projector and the slide miniatures. */
    try {
      const data = await TPH.get("/api/settings");
      const prefs = data.settings;
      fillShadowControls(prefs);
      fillLayoutControls(prefs);
      const loopBox = qs("#vid-loop");
      const queueBox = qs("#vid-queue");
      if (loopBox) loopBox.checked = !!prefs.loop_video;
      if (queueBox) queueBox.checked = !!prefs.loop_queue;
      logoInfo = prefs.logo || null;
      takeMiniPrefs(prefs);
      lastMiniSig = JSON.stringify(prefs);
      miniVersion += 1;
      if (state) renderControl();
    } catch (error) { /* keep the built-in defaults */ }
    return;
  }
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
    qs("#pc-hint").textContent = "";
  } else {
    select.innerHTML = '<option value="0">Default screen</option>';
    qs("#pc-hint").textContent = "Screen selection is available in the desktop app.";
  }
  try {
    const data = await TPH.get("/api/settings");
    const prefs = data.settings;
    select.value = String(prefs.output_display || 0);
    qs("#pc-fullscreen").checked = !!prefs.output_fullscreen;
    fillShadowControls(prefs);
    fillLayoutControls(prefs);
    const loopBox = qs("#vid-loop");
    const queueBox = qs("#vid-queue");
    if (loopBox) loopBox.checked = !!prefs.loop_video;
    if (queueBox) queueBox.checked = !!prefs.loop_queue;
    logoInfo = prefs.logo || null;
    takeMiniPrefs(prefs);
    lastMiniSig = JSON.stringify(prefs);
    miniVersion += 1; /* redraw the slide minis with the real settings */
    if (state) renderControl();
  } catch (error) {
    /* keep the built-in defaults */
  }
}

/* ================================================================ control */

/* The Background strip is always on: the general background sits behind every
   slide (songs, Scripture, sermons, the idle screen). Only a slide that
   carries its own background (a PowerPoint slide, or a song / sermon slide
   saved with one in Edit) overrides it — the hint says so when that happens. */
function updateBgCard() {
  qs("#bg-card").hidden = false;
}

async function startControl() {
  /* Library ▸ Presentations ▸ Open hands the entry over through the URL */
  const wanted = Number(new URLSearchParams(window.location.search).get("setlist")) || 0;
  if (wanted) await slOpenSaved(wanted);
  Startup.status("Loading songs, slides and media…");
  await loadPickers();
  Startup.status("Applying your settings…");
  await loadControlSettings();
  window.addEventListener("pywebviewready", loadControlSettings);
  Startup.status("Connecting to the presentation service…");
  await fetchState();
  Startup.status("Preparing the interface…");
  setInterval(fetchState, 500);
  initSlideTools();
  initVideoControls();
  setInterval(refreshMiniPrefs, 3000);
  new ResizeObserver(() => updateMiniScale(qs("#slides-view"))).observe(qs("#slides-view"));
  /* the Up Next strip lives in the resizable preview rail: keep its mini
     scaled to the panel as the column (or the window) changes width */
  const upNextBody = qs("#up-next-body");
  if (upNextBody && window.ResizeObserver) {
    new ResizeObserver(() => {
      updateMiniScale(upNextBody);
      fitMinis(upNextBody);
    }).observe(upNextBody);
  }

  /* everything the operator used to reach through the Source picker now
     lives in the Service Setlist (cueItem below); this page only keeps the
     transport, the Background chooser and the settings */

  /* ---- present a video (with sound) ---- */
  /* opts.append = true → queue behind the live deck, screen stays as-is;
     anything else lands in Preview and waits for Go Live (goVideo /
     playVideoFile / goPicture are module-level — the Service Setlist's
     cueItem calls them too) */

  const pcSave = qs("#pc-save");
  if (pcSave) pcSave.addEventListener("click", async () => {
    const payload = {
      output_display: Number(qs("#pc-display").value || 0),
      output_fullscreen: qs("#pc-fullscreen").checked,
      screen_aspect: qs("#pc-aspect").value === "4:3" ? "4:3" : "16:9",
      margin_top: Number(qs("#pc-mtop").value),
      margin_bottom: Number(qs("#pc-mbottom").value),
      margin_left: Number(qs("#pc-mleft").value),
      margin_right: Number(qs("#pc-mright").value),
      text_shadow_on: qs("#ts-on").checked,
      text_shadow_color: qs("#ts-color").value || "#000000",
      text_shadow_blur: Number(qs("#ts-blur").value),
      text_shadow_distance: Number(qs("#ts-dist").value),
      text_shadow_opacity: Number(qs("#ts-op").value),
    };
    try {
      await TPH.patch("/api/settings", payload);
      toast("Settings saved.");
    } catch (error) {
      fail(error);
    }
  });

  qs("#btn-prev").addEventListener("click", () => step(-1));
  qs("#btn-next").addEventListener("click", () => step(1));

  /* ---- Slides view size: the header button opens Large / Medium / Small */
  applySlidesView(slidesViewSize());
  initSlidesTools();
  const viewBtn = qs("#slides-view-btn");
  if (viewBtn) {
    viewBtn.addEventListener("click", (evt) => {
      evt.stopPropagation(); /* the outside-click rule below must not snap it shut */
      if (qs("#slides-view-menu")) closeSlidesViewMenu();
      else openSlidesViewMenu();
    });
  }
  document.addEventListener("click", (evt) => {
    if (!evt.target || !evt.target.closest) return;
    if (!evt.target.closest("#slides-view-menu, #slides-view-btn")) closeSlidesViewMenu();
  });
  /* Escape closes the view menu and nothing else (capture phase: it beats
     the deck's own Escape below, which would otherwise move the slide) */
  document.addEventListener("keydown", (evt) => {
    if (evt.key !== "Escape" || !qs("#slides-view-menu")) return;
    evt.preventDefault();
    evt.stopPropagation();
    closeSlidesViewMenu();
  }, true);

  /* ---- preview rail: the transport under the big preview ---- */
  /* stage-first is the one behaviour now (the old "Preview first" switch is
     gone): clicking a slide always previews it before Go Live (Enter). */
  stageMode = true;
  const railBlank = qs("#rail-blank");
  if (railBlank) railBlank.addEventListener("click", toggleLogoScreen);
  const goLiveBtn = qs("#btn-golive");
  if (goLiveBtn) goLiveBtn.addEventListener("click", () => goLive());
  const railCC = qs("#rail-cc");
  if (railCC) railCC.addEventListener("click", toggleLyricsVisibility);
  const endLive = qs("#rail-end-live");
  if (endLive) endLive.addEventListener("click", async () => {
    if (!state) return;
    mutSeq += 1; /* outranks any PATCH still in the air */
    try {
      takeState(await TPH.post("/api/present/end"));
      stagedIndex = null;
      stagedSig = null;
      lastPreviewSent = null;
      render();
      toast(logoInfo ? "Live ended — showing the logo screen." : "Live ended — the screen is black.");
    } catch (error) {
      fail(error);
    }
  });

  /* blank first slide on/off (its old rail-foot checkbox is gone; the
     stored choice still applies) */
  const blankBox = qs("#blank-first");
  if (blankBox) {
    blankBox.checked = blankFirst;
    blankBox.addEventListener("change", (evt) => {
      blankFirst = evt.target.checked;
      stagedIndex = null;
      try {
        window.localStorage.setItem("tph-blank-first", blankFirst ? "on" : "off");
      } catch (storageError) { /* not saved — still works this session */ }
      lastPreviewSent = null;
      if (state) renderControl();
    });
  }
  initSetlistControl();
  /* A deck edited in the Slides tab while this page was closed only lives in
     the deck library; refresh the service items that link to it on boot, the
     same way a storage event does while the page is open. */
  syncDeckItemsFromLibrary();
  bindScriptureFormat(); /* the Scripture tab's formatting button opens it */
  initSourceToolbar();
  initCountdownControl();

  /* both screens are the output page at 1920×1080, scaled to fit their box */
  const fitMonitors = () => {
    qsa(".mon-frame").forEach((frame) => {
      const inner = qs(".mon-iframe", frame);
      if (!inner || !inner.clientHeight) return;
      /* fit the whole stage inside the box: by width while the frame keeps
         the stage shape, and by both axes (letterboxed, centred) once the
         preview has been dragged to a custom height/depth */
      const scale = Math.min(
        frame.clientWidth / 1920,
        frame.clientHeight / inner.clientHeight
      );
      inner.style.transform = `scale(${scale})`;
      inner.style.left = `${Math.max(0, (frame.clientWidth - 1920 * scale) / 2)}px`;
      inner.style.top = `${Math.max(0, (frame.clientHeight - inner.clientHeight * scale) / 2)}px`;
    });
  };
  fitMonitors();
  qsa(".mon-frame").forEach((frame) => new ResizeObserver(fitMonitors).observe(frame));

  /* drag the vertical lines between the columns to resize them (the
     Service List column and the preview rail; double-click a line for
     its default width). Chosen widths are remembered across visits, and
     the lines track their column boundaries on every resize/collapse. */
  const controlGrid = qs(".control-grid");
  const setlistCol = qs("#col-setlist");
  const centerCol = qs("#col-center");
  const railCol = qs("#col-rail");
  const splitSetlist = qs("#col-split-setlist");
  const splitRail = qs("#col-split-rail");
  if (controlGrid && setlistCol && splitSetlist && splitRail) {
    const SETLIST_W_KEY = "tph-col-setlist-w";
    const RAIL_W_KEY = "tph-col-rail-w";
    const storeW = (key, w) => {
      try {
        if (w) window.localStorage.setItem(key, String(Math.round(w)));
        else window.localStorage.removeItem(key);
      } catch (e) { /* optional */ }
    };
    const readW = (key) => {
      try { return Number(window.localStorage.getItem(key)) || 0; }
      catch (e) { return 0; }
    };
    if (readW(SETLIST_W_KEY) >= 180) {
      controlGrid.style.setProperty("--setlist-w", `${readW(SETLIST_W_KEY)}px`);
    }
    if (readW(RAIL_W_KEY) >= 300) {
      controlGrid.style.setProperty("--rail-w", `${readW(RAIL_W_KEY)}px`);
    }

    const positionSplits = () => {
      const g = controlGrid.getBoundingClientRect();
      const r = setlistCol.getBoundingClientRect();
      if (r.width) splitSetlist.style.left = `${r.right - g.left}px`;
      if (centerCol && railCol) {
        const c = centerCol.getBoundingClientRect();
        const p = railCol.getBoundingClientRect();
        /* beside the centre column only — below it (narrow window) the
           line has nowhere to sit */
        if (p.width && Math.abs(p.top - c.top) < 4) {
          splitRail.style.left = `${p.left - g.left}px`;
        }
      }
    };
    positionSplits();
    if (window.ResizeObserver) {
      const splitObs = new ResizeObserver(positionSplits);
      [controlGrid, setlistCol, centerCol, railCol].forEach(
        (el) => el && splitObs.observe(el)
      );
    }
    window.addEventListener("resize", positionSplits);

    const wireSplit = (el, opts) => {
      let drag = null;
      const apply = (w) => {
        const clamped = Math.max(opts.min, Math.min(w, opts.max()));
        controlGrid.style.setProperty(opts.prop, `${Math.round(clamped)}px`);
        el.setAttribute("aria-valuenow", String(Math.round(clamped)));
        positionSplits();
        return clamped;
      };
      el.addEventListener("pointerdown", (evt) => {
        drag = { x: evt.clientX, w: opts.get() };
        el.setPointerCapture(evt.pointerId);
        document.body.classList.add("col-resizing");
        evt.preventDefault();
      });
      el.addEventListener("pointermove", (evt) => {
        if (!drag) return;
        apply(opts.from(drag.w, evt.clientX - drag.x));
      });
      const end = () => {
        if (!drag) return;
        drag = null;
        document.body.classList.remove("col-resizing");
        storeW(opts.key, opts.get());
      };
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
      el.addEventListener("dblclick", () => {
        controlGrid.style.removeProperty(opts.prop);
        storeW(opts.key, null);
        positionSplits();
      });
      el.addEventListener("keydown", (evt) => {
        const step = evt.shiftKey ? 48 : 12;
        const dir = evt.key === "ArrowRight" ? 1 : evt.key === "ArrowLeft" ? -1 : 0;
        if (!dir) return;
        evt.preventDefault();
        storeW(opts.key, apply(opts.from(opts.get(), dir * step)));
      });
    };
    wireSplit(splitSetlist, {
      prop: "--setlist-w", key: SETLIST_W_KEY, min: 180,
      max: () => Math.round(controlGrid.clientWidth * 0.6),
      get: () => setlistCol.clientWidth,
      from: (w, dx) => w + dx,
    });
    wireSplit(splitRail, {
      prop: "--rail-w", key: RAIL_W_KEY, min: 300,
      max: () => Math.round(controlGrid.clientWidth * 0.75),
      get: () => railCol.clientWidth,
      from: (w, dx) => w - dx,
    });
  }
  qsa(".mon-iframe").forEach((iframe) =>
    iframe.addEventListener("load", () => {
      const frame = iframe.closest(".mon-frame");
      if (frame) frame.classList.add("loaded");
    })
  );
  qs("#preview-iframe").addEventListener("load", () => {
    lastPreviewSent = null; /* a freshly loaded preview knows nothing yet */
    if (state) syncPreview(previewVirtualIndex());
  });
  /* loaded from here, not from the HTML, so the preview page (which is this
     same page) never builds a preview inside itself. The Audience tile is the
     live monitor: it always mirrors the projector, blank / clear included. */
  qs("#preview-iframe").src = "/present?output=1&preview=1";
  qs("#audience-iframe").src = "/present?output=1&preview=1&livemon=1";
  watchOutputWindow();
  openFromLibrary();

  wireBgStrip();
  wireBgDrawer();
  qs("#bg-select").addEventListener("change", (evt) => {
    const value = evt.target.value;
    patch({ background_id: value === "" ? null : Number(value) });
  });

  qs("#open-output").addEventListener("click", async () => {
    if (outputOpening) return; /* the previous press is still on its way */
    outputOpening = true;
    try {
      /* Display settings decide which screen the projector window opens on. */
      let options = {};
      try {
        const data = await TPH.get("/api/settings");
        options = {
          display: data.settings.output_display,
          fullscreen: !!data.settings.output_fullscreen,
        };
      } catch (error) {
        /* fall back to defaults */
      }
      const api = window.pywebview && window.pywebview.api;
      const status = await outputStatus();
      if (status && status.open) {
        /* Already presenting: bring that window back and stop here — pressing
           Present Screen again must never stack a second copy of the live
           screen (the server reuses the window it has, see _reuse_output). */
        if (api && api.show_output) await api.show_output();
        else if (outputWin && !outputWin.closed) outputWin.focus();
        if (outputTick) outputTick();
        return;
      }
      if (api && api.open_window) {
        await api.open_window("/present?output=1", "Output", options);
      } else if (outputWin && !outputWin.closed) {
        outputWin.focus(); /* a browser window: forward, never a twin */
      } else {
        outputWin = window.open("/present?output=1", "_blank", "width=1280,height=720");
      }
      if (outputTick) outputTick();
    } finally {
      outputOpening = false;
    }
  });

  document.addEventListener("keydown", (evt) => {
    /* An editor / dialog is open: every shortcut below belongs to it, never
       to the projector (typing in a slide's contenteditable text, etc.). */
    const editorOpen = !!(qs("#modal-root") || qs("#confirm-root"));
    /* The Scripture workspace has its own scope, so arrows and Enter walk
       and send verses there instead of moving slides. Other keys fall back
       to the normal Present-screen shortcuts. */
    const action =
      (IS_SCRIPTURE_PAGE && shortcutActionFor(evt, "scripture")) ||
      shortcutActionFor(evt);

    /* Ctrl+P (⌘P) is also the browser's Print shortcut: always swallow it. */
    const printCombo = (evt.ctrlKey || evt.metaKey) && !evt.altKey &&
      !evt.shiftKey && String(evt.key).toLowerCase() === "p";
    if (printCombo) {
      evt.preventDefault();
      if (!editorOpen && !evt.repeat && action === "present-screen") {
        qs("#open-output").click();
      }
      if (!action || action === "present-screen") return;
    }

    if (editorOpen) return;
    const tag = (evt.target.tagName || "").toLowerCase();
    if (["input", "textarea", "select"].includes(tag) || evt.target.isContentEditable) return;

    if (action) {
      if (action.startsWith("scripture-")) {
        if (scrShortcut(action)) evt.preventDefault();
        return;
      }
      evt.preventDefault();
      const verse = action.match(/^verse-(\d)$/);
      switch (action) {
        case "next-slide": step(1); break;
        case "prev-slide": step(-1); break;
        case "row-next": stepRow(1); break;
        case "row-prev": stepRow(-1); break;
        case "first-slide": goVirtual(0); break;
        case "go-live": goLive(); break;
        case "blank-screen":
          if (!evt.repeat && state) patch({ blank: !state.blank, clear: false });
          break;
        case "logo-screen":
          if (!evt.repeat && state) toggleLogoScreen();
          break;
        case "hide-screen":
          if (!evt.repeat && state) toggleLyricsVisibility();
          break;
        case "present-screen": qs("#open-output").click(); break;
        case "section-chorus": gotoSection("Chorus"); break;
        case "section-prechorus": gotoSection("Pre-Chorus"); break;
        case "section-bridge": gotoSection("Bridge"); break;
        case "section-tag": gotoSection("Tag"); break;
        default:
          if (verse) gotoVerseNumber(Number(verse[1]));
      }
      return;
    }

    if (evt.key === "Escape" && !evt.ctrlKey && !evt.metaKey && !evt.altKey) {
      /* a deck waiting in preview is only dropped with the Discard button —
         Escape just forgets a single slide staged off the live deck */
      if (!isStaged() && stagedIndex !== null) {
        stagedIndex = null;
        if (state) renderControl();
      }
    }
  });
}

/* Opened from the Library: /present?kind=sermon&id=5, ?kind=lyric&id=3 or
   ?kind=scripture&ref=John%203:16&version=KJV&per=3 — stage that source so
   the operator can send it live. Output/stage windows never act on it. */
async function openFromLibrary() {
  const params = new URLSearchParams(window.location.search);
  const kind = params.get("kind");
  if (!kind || IS_SCREEN) return;
  const forget = () => window.history.replaceState(null, "", window.location.pathname);

  if (kind === "lyric" || kind === "sermon") {
    const id = Number(params.get("id")) || 0;
    if (!id) return forget();
    forget();
    /* Library "Present ▶" goes to Preview first */
    await loadDeck(
      kind === "lyric" ? { kind, lyric_id: id } : { kind, sermon_id: id },
      { stage: true }
    );
    return;
  }

  if (kind === "selection") {
    forget();
    let saved = null;
    try { saved = JSON.parse(window.localStorage.getItem("tph-scripture-selection") || "null"); }
    catch (e) { /* ignore */ }
    if (!saved || !Array.isArray(saved.slides) || !saved.slides.length) return;
    await loadDeck(
      { kind: "custom", sermon_id: -Date.now(), slides: saved.slides },
      { stage: true }
    );
    return;
  }

  if (kind === "scripture") {
    const ref = (params.get("ref") || "").trim();
    forget();
    if (!ref) return;
    const per = Number(params.get("per")) || 0;
    await loadDeck({
      kind: "scripture",
      reference: ref,
      version: params.get("version") || null,
      verses_per_slide: per >= 1 && per <= 8 ? per : null,
    }, { stage: true });
  }
}

/* Go Live: commit the deck waiting in preview to the projector. Loads only
   ever stage, so this (and Enter) is the one path that puts anything out. */
function goLive() {
  if (!state) return;
  if (isStaged()) {
    const v = stagedIndex === null ? 0 : stagedIndex;
    const lead = leadBlank();
    return commitGoLive(lead ? Math.max(0, v - 1) : v, lead && v <= 0);
  }
  if (stagedIndex === null) return;
  const index = stagedIndex;
  stagedIndex = null;
  goVirtual(index); /* an older stage of a slide that is already on screen */
}

async function commitGoLive(slideIndex, clear) {
  mutSeq += 1; /* Go Live outranks anything still in flight */
  try {
    takeState(
      await TPH.post("/api/present/go-live", { slide_index: slideIndex, clear: !!clear })
    );
    stagedIndex = null;
    stagedSig = null;
    lastPreviewSent = null;
    render();
    toast(`Live: ${refWithVersion(state.title)} (${state.total} slide${state.total === 1 ? "" : "s"})`);
  } catch (error) {
    fail(error);
  }
}

/* Throw the preview deck away — the projector keeps whatever it is showing. */
async function discardStaged() {
  if (!isStaged()) return;
  mutSeq += 1; /* throwing the preview away outranks any PATCH in the air */
  try {
    takeState(await TPH.del("/api/present/staged"));
    stagedIndex = null;
    stagedSig = null;
    lastPreviewSent = null;
    render();
    toast("Preview cleared — the projector was not touched.");
  } catch (error) {
    fail(error);
  }
}

/* A live video is the projector's alone: while its slide is on screen the
   small preview tile sits cleared rather than playing the same clip twice.
   A clip staged for preview (or a single slide picked off the video queue)
   still shows there — Go Live is what clears it. */
function previewClears() {
  if (!state || isStaged() || stagedIndex !== null) return false;
  const slides = (state.deck && state.deck.slides) || [];
  const slide = slides[state.slide_index];
  return !!slide && slide.kind === "video";
}

/* What the small Preview tile should show: an explicitly staged slide still
   wins, but otherwise it follows ONE AHEAD of the projector, so the operator
   can see the next slide to be presented while the audience screen is live. */
function previewVirtualIndex() {
  if (stagedIndex !== null) return stagedIndex;
  const total = vTotal();
  if (!total) return 0;
  const next = vIndex() + 1;
  return next < total ? next : 0; /* wrap at the end of the deck */
}

function syncPreview(v) {
  const lead = leadBlank();
  const blank = lead && v === 0;
  const index = lead ? Math.max(0, v - 1) : v;
  const cleared = previewClears();
  const key = `${index}|${blank}|${cleared}`;
  if (key === lastPreviewSent) return;
  const frame = qs("#preview-iframe");
  if (!frame || !frame.contentWindow) return;
  frame.contentWindow.postMessage({ type: "tph-preview", index, blank, cleared }, window.location.origin);
  lastPreviewSent = key;
}

/* Up / Down move one ROW of the slide grid (same column), not one slide.
   The number of columns is read from the layout, so it follows the window
   size. At the first / last row nothing happens. */
/* Bring a slide card into view by scrolling ONLY the slide list (never the
   page behind it, which scrollIntoView can also move). */
function scrollChipIntoList(chip, smooth) {
  const list = chip && chip.closest("#slides-view");
  if (!list) return;
  const c = chip.getBoundingClientRect();
  const l = list.getBoundingClientRect();
  let delta = 0;
  if (c.top < l.top) delta = c.top - l.top - 4;
  else if (c.bottom > l.bottom) delta = c.bottom - l.bottom + 4;
  if (delta) list.scrollBy({ top: delta, behavior: smooth ? "smooth" : "auto" });
}

function stepRow(dir) {
  if (!state || !vTotal()) return;
  /* rows are read from the group that is on stage (the active one) */
  const chips = Array.from(document.querySelectorAll("#slides-view .slide-chip"));
  if (!chips.length) return;
  const top = chips[0].offsetTop;
  let cols = 0;
  while (cols < chips.length && chips[cols].offsetTop === top) cols++;
  cols = Math.max(1, cols);
  const n = vTotal();
  const i = vIndex();
  const row = Math.floor(i / cols);
  const lastRow = Math.floor((n - 1) / cols);
  let dest = i;
  if (dir > 0 && row < lastRow) dest = Math.min(n - 1, i + cols);
  else if (dir < 0 && row > 0) dest = i - cols;
  if (dest === i) return;
  if (!isStaged()) stagedIndex = null; /* staged deck: the preview moves with it */
  goVirtual(dest);
  /* keep the new slide in view once the screen has redrawn */
  setTimeout(() => {
    const cur = qs("#slides-view .slide-chip.current");
    if (cur) scrollChipIntoList(cur, true);
  }, 120);
}

function step(delta) {
  if (!state) return;
  const total = vTotal();
  const cur = vIndex();
  if (total > 0) {
    if (delta > 0 && cur < total - 1) {
      if (!isStaged()) stagedIndex = null;
      return goVirtual(cur + 1);
    }
    if (delta < 0 && cur > 0) {
      if (!isStaged()) stagedIndex = null;
      return goVirtual(cur - 1);
    }
  }
  /* the end (or the start) of one item hands over to the next / previous
     item of the Service Setlist — staged first, exactly like any other load */
  const neighbour = neighbourItem(delta > 0 ? 1 : -1);
  if (neighbour) cueItem(neighbour, delta > 0 ? "first" : "last");
}

/* Jump straight to a named section — C = Chorus, B = Bridge, P = Pre-Chorus,
   T = Tag. Every slide carries the label of its section (makeLabeler carries a
   section's name onto its continuation slides), so the first slide whose label
   reads that name is where the section begins. A deck without one stays put. */
/* makeLabeler carries a section's name onto its continuation slides and is
   therefore STATEFUL: every call advances it. Always label in one forward
   pass — asking for slide i and then i-1 rewrites the carried name to the
   new section, which makes every real section start look like a continuation
   (and Verse 2 / Verse 3 appear to be missing). */
function slideLabels(slides) {
  const label = makeLabeler(target());
  return slides.map((slide) => String(label(slide) || "").trim());
}

/* Section labels come from the song's own pasted markers, so they can read
   "Chorus", "CHORUS 2", "Chorus (reprise)" … Match the word anywhere instead
   of demanding an exact prefix — but never let "Chorus" swallow "Pre-Chorus". */
function sectionMatches(got, want) {
  const word = String(want).toLowerCase();
  if (word === "chorus") return /\bchorus\b/.test(got) && !/\bpre[-\s]chorus\b/.test(got);
  if (word === "pre-chorus") return /\bpre[-\s]?chorus\b/.test(got);
  return new RegExp(`\\b${word.replace(/[-\\"]/g, "\\$&")}\\b`).test(got);
}

/* Remembered position for each section key. Going to Verse 2 between two C
   presses must not reset the chorus back to 1 — the next C continues from
   the chorus the operator last saw. */
let sectionCursorKey = "";
const sectionCursor = Object.create(null);

function gotoSection(name) {
  if (!state) return;
  const deck = target();
  const key = [deck.source_kind, deck.source_id, deck.version_code || ""].join("|");
  if (sectionCursorKey !== key) {
    for (const k of Object.keys(sectionCursor)) delete sectionCursor[k];
    sectionCursorKey = key;
  }
  const labels = slideLabels(vSlides());
  const at = [];
  for (let i = 0; i < labels.length; i += 1) {
    const got = labels[i].toLowerCase();
    const prev = i > 0 ? labels[i - 1].toLowerCase() : "";
    /* A section STARTS where its label changes — continuation slides carry
       the same label and must not count as another chorus. */
    if (sectionMatches(got, name) && got !== prev) at.push(i);
  }
  /* A section key is a convenience jump, not an error: if this item has no
     such section, simply stay where the operator is instead of throwing a
     red toast over the screen. */
  if (!at.length) return;
  if (!isStaged()) stagedIndex = null;
  /* On a section slide, continue from there. Elsewhere, continue from the
     last one this key showed — C1 → Verse 2 → C gives Chorus 2, not 1. */
  const here = at.indexOf(vIndex());
  const prev = sectionCursor[name];
  const next = here >= 0
    ? (here + 1) % at.length
    : (Number.isInteger(prev) ? (prev + 1) % at.length : 0);
  sectionCursor[name] = next;
  return goVirtual(at[next]);
}

/* Number keys jump straight to a verse: 1 → Verse 1, 2 → Verse 2 … 9. */
function gotoVerseNumber(n) {
  if (!state) return;
  const labels = slideLabels(vSlides());
  const want = `verse ${n}`;
  for (let i = 0; i < labels.length; i += 1) {
    const got = labels[i].toLowerCase().replace(/\s+/g, " ");
    const prev = i > 0 ? labels[i - 1].toLowerCase().replace(/\s+/g, " ") : "";
    if ((got === want || (n === 1 && got === "verse")) && got !== prev) {
      if (!isStaged()) stagedIndex = null;
      return goVirtual(i);
    }
  }
  /* same as the named sections: no matching verse = stay put, no error */
}

/* V advances through the Verse sections: each press goes to the next one
   (Verse 1 → 2 → 3 …) and wraps back to the first. */
function gotoVerse() {
  if (!state) return;
  const labels = slideLabels(vSlides());
  const at = [];
  for (let i = 0; i < labels.length; i += 1) {
    const got = labels[i].toLowerCase();
    const prev = i > 0 ? labels[i - 1].toLowerCase() : "";
    if (/^verse(\s|$)/.test(got) && got !== prev) at.push(i);
  }
  if (!at.length) {
    toast("This item has no Verse slide.", "error");
    return;
  }
  const current = at.indexOf(vIndex());
  if (!isStaged()) stagedIndex = null;
  return goVirtual(at[current < 0 ? 0 : (current + 1) % at.length]);
}

async function loadPickers() {
  try {
    const [lyrics, decks, versions, library, clips] = await Promise.all([
      TPH.get("/api/lyrics"),
      TPH.get("/api/sermons"), /* server kind "sermon" = decks / PowerPoints */
      TPH.get("/api/bible/versions"),
      /* the background set: images plus clips short enough to loop behind
         the words — the server drops anything longer (MAX_BACKGROUND_SECONDS) */
      TPH.get("/api/backgrounds?source=library"),
      /* every clip, any length and either group: what Present ▸ Video offers */
      TPH.get("/api/backgrounds?kind=video"),
    ]);

    lyricList = lyrics.lyrics;
    deckList = decks.sermons;
    versionList = versions.versions;
    imageList = library.backgrounds.filter((bg) => bg.media_type === "image");
    /* the Add Video picker is for clips only — short background loops stay
       in the Background strip and must not appear as video selections */
    videoList = clips.backgrounds.filter(
      (bg) => bg.source === "queue" || !bg.as_background
    );

    /* the Service Setlist rows re-render with the fresh lists */
    renderSetlist();

    /* the Library page loads this file for its source bar and has no
       background select of its own — only the control screen fills one */
    const bgSelect = qs("#bg-select");
    if (bgSelect) {
      const keepBg = bgSelect.value;
      bgSelect.innerHTML =
        '<option value="">None (black)</option>' +
        library.backgrounds
          .map(
            (bg) =>
              `<option value="${bg.id}">${esc(bg.name)} (${bg.media_type})</option>`
          )
          .join("");
      if (keepBg) bgSelect.value = keepBg;
    }
    let bgOrder = 1;
    try { bgOrder = window.localStorage.getItem("tph-bg-sort") === "desc" ? -1 : 1; }
    catch (e) { /* optional */ }
    bgLibrary = [...library.backgrounds].sort(
      (a, b) =>
        bgOrder *
        String(a.name).localeCompare(String(b.name), undefined, {
          numeric: true,
          sensitivity: "base",
        })
    );
    renderBgStrip();
  } catch (error) {
    fail(error);
  }
}

/* Import files into the Background library from the drawer itself. The
   Library page no longer has a media tab, so this is the everyday path:
   raw bytes (no multipart), loop on, and a clip's length read first so a long
   one lands in the Videos picker instead of the background grid. */
async function importMediaFiles(files) {
  if (!files.length) return;
  const results = [];
  for (const file of files) {
    const extra = { loop: "true" };
    try {
      if (!file.type || file.type.startsWith("video/")) {
        const seconds = await readVideoDuration(file);
        if (seconds) extra.duration = seconds;
      }
      results.push({ file, created: await TPH.postFile("/api/backgrounds", file, extra) });
    } catch (error) {
      results.push({ file, error });
    }
  }
  await loadPickers();
  const imported = results.filter((row) => row.created).length;
  const failed = results.length - imported;
  toast(
    `${imported} imported${failed ? `, ${failed} failed` : ""}.`,
    failed ? "error" : "ok"
  );
}

/* ---------------------------------------------------- background strip
   Thumbnails in a left-to-right scroller under the Service list. The hidden
   #bg-select still holds the value, so every existing read/write of it keeps
   working; the strip just draws it and sets it. */
/* Video thumbnails: a <video> tag alone often paints black, so a real frame is
   grabbed once per file (seek, draw to a canvas, keep it as a small JPEG) and
   cached. It skips black frames by trying a few moments of the clip, and loads
   one video at a time so a big library never floods the disk. */
const bgThumbData = new Map(); /* video url -> jpeg data URL */
const bgThumbFailed = new Set(); /* urls that could not be read: not retried */
const bgThumbJobs = new Map(); /* video url -> pending promise */
let bgThumbChain = Promise.resolve();

function grabVideoFrame(url) {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "metadata";
    video.playsInline = true;
    const canvas = document.createElement("canvas");
    canvas.width = 224;
    canvas.height = 126;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let best = null;
    let bestLum = -1;
    let times = [];
    let step = 0;
    let done = false;
    let timer = null;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      if (best) resolve(best);
      else reject(err || new Error("no frame"));
    };
    const seekNext = () => {
      if (step >= times.length) return finish();
      video.currentTime = times[step++];
    };
    timer = setTimeout(() => finish(new Error("timeout")), 10000);
    video.addEventListener("loadedmetadata", () => {
      const d = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      times = [Math.min(0.5, d / 2), d * 0.25, d * 0.5, d * 0.75];
      seekNext();
    });
    video.addEventListener("seeked", () => {
      try {
        const vw = video.videoWidth || 16;
        const vh = video.videoHeight || 9;
        const scale = Math.max(canvas.width / vw, canvas.height / vh);
        const w = vw * scale;
        const h = vh * scale;
        ctx.drawImage(video, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let sum = 0;
        let n = 0;
        for (let i = 0; i < px.length; i += 64) {
          sum += px[i] + px[i + 1] + px[i + 2];
          n += 3;
        }
        const lum = sum / n;
        if (lum > bestLum) {
          bestLum = lum;
          best = canvas.toDataURL("image/jpeg", 0.8);
        }
        if (lum > 24) return finish(); /* a real picture, not a black frame */
        seekNext();
      } catch (error) {
        finish(error);
      }
    });
    video.addEventListener("error", () => finish(new Error("video error")));
    video.src = url;
  });
}

function videoThumb(url) {
  if (bgThumbData.has(url)) return Promise.resolve(bgThumbData.get(url));
  if (bgThumbFailed.has(url)) return Promise.reject(new Error("no thumbnail"));
  if (!bgThumbJobs.has(url)) {
    const job = bgThumbChain
      .then(() => grabVideoFrame(url))
      .then((data) => {
        bgThumbData.set(url, data);
        return data;
      })
      .catch((error) => {
        bgThumbFailed.add(url);
        throw error;
      })
      .finally(() => bgThumbJobs.delete(url));
    bgThumbChain = job.catch(() => {});
    bgThumbJobs.set(url, job);
  }
  return bgThumbJobs.get(url);
}

/* fill in every video box that is still waiting for its frame */
function hydrateBgThumbs() {
  qsa("#bg-strip .bg-thumb[data-video], #bg-grid .bg-thumb[data-video]").forEach((thumb) => {
    if (thumb.querySelector("img, video")) return;
    const url = thumb.dataset.video;
    videoThumb(url)
      .then((data) => {
        if (!thumb.isConnected) return;
        const img = document.createElement("img");
        img.src = data;
        img.alt = "";
        img.draggable = false;
        const wait = thumb.querySelector(".bg-fallback");
        if (wait) wait.replaceWith(img);
        else thumb.prepend(img);
      })
      .catch(() => {
        if (!thumb.isConnected) return;
        /* last resort: let the browser paint the clip itself; the strip's
           error listener turns it into a plain "VIDEO" box if that fails too */
        const video = document.createElement("video");
        video.src = `${url}#t=0.5`;
        video.preload = "metadata";
        video.muted = true;
        video.playsInline = true;
        video.tabIndex = -1;
        const wait = thumb.querySelector(".bg-fallback");
        if (wait) wait.replaceWith(video);
        else thumb.prepend(video);
      });
  });
}

function bgThumbHTML(bg, grid = false) {
  let media;
  if (bg.media_type === "image") {
    media = `<img src="${esc(bg.url)}" alt="" draggable="false">`;
  } else {
    const frame = bgThumbData.get(bg.url);
    media = frame
      ? `<img src="${frame}" alt="" draggable="false">`
      : '<span class="bg-fallback">Loading…</span>';
  }
  const isVideo = bg.media_type === "video";
  const badges = isVideo ? '<span class="bg-play" aria-hidden="true"></span><span class="bg-tag">VIDEO</span>' : "";
  const loop = bg.loop ? '<span class="bg-loop-badge" title="Loops">∞</span>' : "";
  /* Grid tiles get the reference hover actions + hint: + to the service,
     ♪ to a song, and a two-line tooltip explaining both. */
  const actions = grid ? `
      <span class="bg-tile-actions">
        <button type="button" class="bg-tile-action" data-bg-act="service" title="Add to service" aria-label="Add to service"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>
        <button type="button" class="bg-tile-action music" data-bg-act="song" title="Add to song" aria-label="Add to song"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></button>
      </span>
      <span class="bg-tile-tip"><b>${esc(bg.name || "Background")}</b>Click to show behind the words. Drag onto a slide for its own background.</span>` : "";
  /* Where the item came from, like a media browser's BUILT-IN / LOCAL label. */
  const origin = grid
    ? `<span class="bg-origin${bg.builtin ? " builtin" : ""}">${
        bg.builtin ? "BUILT-IN" : bg.source === "queue" ? "FROM PRESENT" : "LOCAL"
      }</span>`
    : "";
  /* A div (not a button) so the two nested action buttons stay valid HTML. */
  return `<div class="bg-item" role="option" tabindex="0" data-id="${bg.id}" title="${esc(bg.name || "Background")}">
      <span class="bg-thumb"${isVideo ? ` data-video="${esc(bg.url)}"` : ""}>${media}${loop}${badges}</span>
      <span class="bg-name">${esc(bg.name || "Background")}</span>${origin}${actions}
    </div>`;
}

/* The toolbar chips filter the media grid; "colors" switches to the saved
   color / gradient grid instead of the background library. */
let bgFilter = "all";

/* Drawer order: recent first (the clock chip cycles), then name A→Z / Z→A.
   Kept apart from the Library page's tph-bg-sort so the two never fight. */
const BG_SORTS = ["recent", "asc", "desc"];
const BG_SORT_LABELS = {
  recent: "Sort: Newest first",
  asc: "Sort: Name A → Z",
  desc: "Sort: Name Z → A",
};
let bgSortMode = "recent";
try {
  const savedSort = window.localStorage.getItem("tph-bg-drawer-sort");
  if (BG_SORTS.includes(savedSort)) bgSortMode = savedSort;
} catch (e) { /* optional */ }

function sortedBgLibrary() {
  const list = [...bgLibrary];
  if (bgSortMode === "recent") {
    list.sort(
      (a, b) =>
        String(b.created_at || "").localeCompare(String(a.created_at || "")) ||
        (b.id - a.id)
    );
  } else {
    const dir = bgSortMode === "desc" ? -1 : 1;
    list.sort((a, b) =>
      dir *
      String(a.name).localeCompare(String(b.name), undefined, {
        numeric: true,
        sensitivity: "base",
      })
    );
  }
  return list;
}

/* What the chips + the search box leave of the library, in the active order.
   Shared by the renderer and the footer count. */
function filteredBgLibrary() {
  const term = String(qs("#bg-search")?.value || "").trim().toLowerCase();
  return sortedBgLibrary().filter((bg) => {
    if (bgFilter === "images" && bg.media_type !== "image") return false;
    if (bgFilter === "videos" && bg.media_type !== "video") return false;
    if (bgFilter === "loops" && !bg.loop) return false;
    if (bgFilter === "local" && bg.builtin) return false;
    return !term || String(bg.name || "").toLowerCase().includes(term);
  });
}

function renderBgStrip() {
  const strip = qs("#bg-strip");
  const grid = qs("#bg-grid");
  if (!strip) return;
  const keepScroll = strip.scrollLeft;
  const term = String(qs("#bg-search")?.value || "").trim().toLowerCase();
  const filtered = filteredBgLibrary();
  const noneItem = `<button type="button" class="bg-item" role="option" data-id="" title="None (black)">
      <span class="bg-thumb none">None</span>
      <span class="bg-name">None (black)</span>
    </button>`;
  strip.innerHTML = noneItem + filtered.map((bg) => bgThumbHTML(bg)).join("");
  strip.scrollLeft = keepScroll;
  if (grid) {
    grid.hidden = bgFilter === "colors";
    grid.innerHTML = filtered.length
      ? (bgFilter === "all" ? noneItem : "") + filtered.map((bg) => bgThumbHTML(bg, true)).join("")
      : `<div class="bg-empty">${term ? `No media matches “${esc(term)}”.` : "Nothing in this filter yet."}</div>`;
  }
  const colors = qs("#bg-colors");
  if (colors) colors.hidden = bgFilter !== "colors";
  qsa("[data-bg-filter]").forEach((btn) => {
    const on = btn.dataset.bgFilter === bgFilter;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
  updateBgCounts();
  syncBgFooter(filtered.length);
  bgStripSynced = null; /* new buttons: highlight again, without jumping the scroll */
  syncBgStrip(false);
  hydrateBgThumbs();
}

function updateBgCounts() {
  const set = (id, value) => { const el = qs(id); if (el) el.textContent = String(value); };
  set("#bg-count-all b", bgLibrary.length);
  set("#bg-count-local b", bgLibrary.filter((b) => !b.builtin).length);
  set("#bg-count-images b", bgLibrary.filter((b) => b.media_type === "image").length);
  set("#bg-count-videos b", bgLibrary.filter((b) => b.media_type === "video").length);
  set("#bg-count-loops b", bgLibrary.filter((b) => b.loop).length);
  set("#bg-count-colors b", loadBgColors().length);
}

/* The "24 files (0 uploads · 24 built-in)" line under the library. */
function syncBgFooter(shown) {
  const host = qs("#bg-footer");
  if (!host) return;
  if (bgFilter === "colors") {
    const colors = loadBgColors().length;
    host.textContent = `${colors} color${colors === 1 ? "" : "s"} & gradients`;
    return;
  }
  const total = bgLibrary.length;
  const uploads = bgLibrary.filter((b) => !b.builtin).length;
  const builtin = total - uploads;
  const head = shown === total
    ? `${total} file${total === 1 ? "" : "s"}`
    : `${shown} of ${total} files`;
  const detail = [`${uploads} upload${uploads === 1 ? "" : "s"}`];
  if (builtin) detail.push(`${builtin} built-in`);
  host.textContent = `${head} (${detail.join(" · ")})`;
}

/* The transparent checkerboard only belongs to a song: it appears while a
   lyric deck is loaded (staged or live) and shows pressed while every slide
   of that song is transparent for this presentation. */
function syncBgTransparentBtn() {
  const btn = qs("#bg-transparent-btn");
  if (!btn) return;
  const t = target() || state;
  const slides = (t && t.deck && t.deck.slides) || [];
  const isSong =
    !!t && t.source_kind === "lyric" && ((t.total || 0) > 0 || slides.length > 0);
  btn.hidden = !isSong;
  const on = isSong && !!(t.deck && t.deck.transparent);
  btn.classList.toggle("active", on);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.title = on
    ? "Show this song's background again"
    : "Make every slide of this song transparent";
  btn.setAttribute("aria-label", btn.title);
}

function syncBgStrip(scrollToActive = true) {
  const strip = qs("#bg-strip");
  const select = qs("#bg-select");
  if (!strip || !select) return;
  const value = select.value;
  const changed = value !== bgStripSynced;
  bgStripSynced = value;
  [strip, qs("#bg-grid")].filter(Boolean).forEach((box) => {
    qsa(".bg-item", box).forEach((item) => {
      const on = item.dataset.id === value;
      item.classList.toggle("active", on);
      item.setAttribute("aria-selected", on ? "true" : "false");
      /* bring the picked one into view only when the pick itself changed, so
         the 500 ms state poll never fights the operator's own scrolling */
      if (on && changed && scrollToActive) item.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  });
}

let presentBgMenu = null;

function closePresentBgMenu() {
  if (presentBgMenu) presentBgMenu.remove();
  presentBgMenu = null;
}

function presentSpeedBounds(mediaType) {
  return mediaType === "video"
    ? { min: 0.25, max: 4, step: 0.25 }
    : { min: 3, max: 180, step: 1 };
}

function applyBackgroundToSongFromPresent(bg) {
  TPH.get("/api/lyrics").then((data) => {
    const songs = data.lyrics || [];
    if (!songs.length) return toast("Add a song to the Song Library first.", "error");
    const body = openModal(`Apply “${bg.name}” to a song`, `
      <label class="field"><span>Search</span>
        <input type="search" id="pbg-song-filter" placeholder="Type to filter…"></label>
      <label class="field"><span>Choose one song</span>
        <select id="pbg-song-pick" size="${Math.min(8, Math.max(3, songs.length))}">
          ${songs.map((s, i) => `<option value="${i}">${esc(s.title)}</option>`).join("")}
        </select></label>
      <div class="row" style="justify-content:flex-end;margin-top:12px">
        <button class="btn ghost" type="button" data-close>Cancel</button>
        <button class="btn primary" type="button" id="pbg-song-apply">Apply</button>
      </div>`);
    const filter = qs("#pbg-song-filter", body);
    const select = qs("#pbg-song-pick", body);
    filter.addEventListener("input", () => {
      const want = filter.value.trim().toLowerCase();
      const rows = songs
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => !want || String(s.title).toLowerCase().includes(want));
      select.innerHTML = rows.length
        ? rows.map(({ s, i }) => `<option value="${i}">${esc(s.title)}</option>`).join("")
        : '<option value="-1" disabled>No match</option>';
    });
    qs("#pbg-song-apply", body).addEventListener("click", async () => {
      const song = songs[Number(select.value)];
      if (!song) return;
      try {
        const full = await TPH.get(`/api/lyrics/${song.id}`);
        await TPH.patch(`/api/lyrics/${song.id}`, { ...full, background_id: bg.id });
        closeModal();
        toast(`“${song.title}” now uses ${bg.name}.`);
      } catch (error) {
        fail(error);
      }
    });
    filter.focus();
  }).catch(fail);
}

function openPresentBgMenu(x, y, id) {
  closePresentBgMenu();
  const bg = bgLibrary.find((item) => item.id === id);
  if (!bg) return;
  const bounds = presentSpeedBounds(bg.media_type);
  const menu = document.createElement("div");
  menu.id = "present-bg-menu";
  menu.className = "bg-menu";
  menu.innerHTML = `
    <div class="bg-menu-head"><b title="${esc(bg.name)}">${esc(bg.name)}</b><span class="badge ${bg.media_type === "video" ? "amber" : "green"}">${bg.media_type}</span></div>
    <label class="check"><input type="checkbox" data-bg-menu="loop" ${bg.loop ? "checked" : ""}> Loop</label>
    <label class="field"><span>Speed</span>
      <input type="number" data-bg-menu="speed" value="${bg.speed}"
             min="${bounds.min}" max="${bounds.max}" step="${bounds.step}"></label>
    <div class="row" style="justify-content:flex-end">
      <button class="btn small" type="button" data-bg-menu="song">Apply to a song…</button>
      <button class="btn small" type="button" data-bg-menu="rename">Rename</button>
      ${bg.builtin ? "" : '<button class="btn small danger" type="button" data-bg-menu="delete">Delete</button>'}
    </div>`;
  document.body.appendChild(menu);
  presentBgMenu = menu;
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`;

  const patch = async (fields, message) => {
    try {
      await TPH.patch(`/api/backgrounds/${id}`, fields);
      Object.assign(bg, fields);
      renderBgStrip();
      syncBgStrip(false);
      toast(message);
    } catch (error) {
      fail(error);
    }
  };
  menu.addEventListener("change", (evt) => {
    if (evt.target.dataset.bgMenu === "loop") {
      patch({ loop: evt.target.checked }, evt.target.checked ? "Looping on." : "Loop off.");
    }
    if (evt.target.dataset.bgMenu === "speed") {
      const value = Number(evt.target.value);
      if (Number.isFinite(value)) patch({ speed: value }, `Speed set to ${value}.`);
    }
  });
  menu.addEventListener("click", async (evt) => {
    const action = evt.target.closest("[data-bg-menu]");
    if (!action || action.tagName === "INPUT") return;
    closePresentBgMenu();
    if (action.dataset.bgMenu === "song") applyBackgroundToSongFromPresent(bg);
    if (action.dataset.bgMenu === "rename") {
      const name = await promptBox("Rename background", bg.name);
      if (name && name.trim()) patch({ name: name.trim() }, "Renamed.");
    }
    if (action.dataset.bgMenu === "delete") {
      if (!(await confirmBox(`Delete background “${bg.name}”?`))) return;
      try {
        await TPH.del(`/api/backgrounds/${id}`);
        toast("Background deleted.");
        bgLibrary = bgLibrary.filter((item) => item.id !== id);
        renderBgStrip();
      } catch (error) {
        fail(error);
      }
    }
  });
}

function wireBgStrip() {
  const strip = qs("#bg-strip");
  const grid = qs("#bg-grid");
  if (!strip) return;
  [strip, grid].filter(Boolean).forEach((box) => {
    box.addEventListener("contextmenu", (evt) => {
      const item = evt.target.closest(".bg-item");
      if (!item || !item.dataset.id) return;
      evt.preventDefault();
      openPresentBgMenu(evt.clientX, evt.clientY, Number(item.dataset.id));
    });
    box.addEventListener("scroll", closePresentBgMenu);
    /* dropping files imports them (a tile dragged onto a slide is separate) */
    box.addEventListener("dragover", (evt) => {
      if (!evt.dataTransfer || ![...evt.dataTransfer.types].includes("Files")) return;
      evt.preventDefault();
      box.classList.add("bg-drop-target");
    });
    box.addEventListener("dragleave", () => box.classList.remove("bg-drop-target"));
    box.addEventListener("drop", async (evt) => {
      if (!evt.dataTransfer || ![...evt.dataTransfer.types].includes("Files")) return;
      evt.preventDefault();
      box.classList.remove("bg-drop-target");
      await importMediaFiles([...evt.dataTransfer.files]);
    });
    /* hover actions (delegated: the grid is re-rendered often): + adds the
       backdrop to the service, ♪ opens the apply-to-song dialog */
    box.addEventListener("click", (evt) => {
      const btn = evt.target.closest && evt.target.closest("[data-bg-act]");
      if (!btn) return;
      evt.stopPropagation();
      evt.stopImmediatePropagation();
      const id = Number(btn.closest(".bg-item")?.dataset.id);
      const bg = bgLibrary.find((b) => b.id === id);
      if (!bg) return;
      if (btn.dataset.bgAct === "service") {
        addItem({ type: "image", id: bg.id, name: bg.name });
      } else {
        applyBackgroundToSongFromPresent(bg);
      }
    });
    bind(box, ".bg-item", "click", (_evt, item) => {
      const select = qs("#bg-select");
      select.value = item.dataset.id;
      select.dispatchEvent(new Event("change")); /* same path as the old dropdown */
      syncBgStrip(false);
      item.blur(); /* a later Enter/Space must not re-press it */
    });
    /* the mouse wheel scrolls the strip sideways */
    box.addEventListener(
      "wheel",
      (evt) => {
        if (box === strip && Math.abs(evt.deltaY) > Math.abs(evt.deltaX)) {
          strip.scrollLeft += evt.deltaY;
          evt.preventDefault();
        }
      },
      { passive: false }
    );
    /* a video that cannot be read falls back to a plain box */
    box.addEventListener(
      "error",
      (evt) => {
        const video = evt.target;
        if (!video || video.tagName !== "VIDEO") return;
        const box2 = document.createElement("span");
        box2.className = "bg-fallback";
        box2.textContent = "VIDEO";
        video.replaceWith(box2);
      },
      true
    );
  });
  document.addEventListener("click", (evt) => {
    if (presentBgMenu && !evt.target.closest("#present-bg-menu")) closePresentBgMenu();
  });
  document.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape") closePresentBgMenu();
  });
  window.addEventListener("blur", closePresentBgMenu);
  window.addEventListener("resize", closePresentBgMenu);
}
function wireBgDrawer() {
  const card = qs("#bg-card");
  const handle = qs("#bg-drawer-handle");
  const grip = qs("#bg-drawer-bottom-grip");
  const body = card ? qs(".bg-drawer-body", card) : null;
  if (!card || !handle || !body) return;
  const gripGlyph = grip ? grip.querySelector("span") : null;

  /* drawer open/collapsed — the chevron on the grip says which way it goes:
     ▾ while open (click collapses it), ▴ while shut (click opens it) */
  const collapseBtn = qs("#bg-collapse-btn");
  const apply = (open) => {
    card.classList.toggle("bg-drawer-collapsed", !open);
    if (gripGlyph) gripGlyph.classList.toggle("flip", !open);
    if (grip) {
      grip.title = open
        ? "Click to hide the drawer — drag up/down to resize"
        : "Click to show the drawer";
    }
    if (collapseBtn) {
      collapseBtn.classList.toggle("flip", !open);
      collapseBtn.title = open ? "Hide the drawer" : "Show the drawer";
      collapseBtn.setAttribute("aria-label", collapseBtn.title);
      collapseBtn.setAttribute("aria-expanded", open ? "true" : "false");
    }
    try { window.localStorage.setItem("tph-bg-drawer", open ? "1" : "0"); } catch (e) { /* optional */ }
  };
  let open = true;
  try { open = window.localStorage.getItem("tph-bg-drawer") !== "0"; } catch (e) { /* optional */ }
  apply(open);
  if (collapseBtn) {
    collapseBtn.addEventListener("click", () =>
      apply(card.classList.contains("bg-drawer-collapsed"))
    );
  }

  /* The grip does both jobs — the old header ▾ button is gone, merged into
     it. A press that never moved toggles the drawer; a press that moved
     resizes it (see the drag block below). The header bar itself is just a
     header: only its own controls keep their clicks. */

  /* the drawer is always the media grid (the old strip toggle is gone) */
  card.dataset.view = "grid";

  /* count chips filter the media grid / switch to the colors grid */
  const setFilter = (filter) => {
    bgFilter = filter;
    try { window.localStorage.setItem("tph-bg-filter", filter); } catch (e) { /* optional */ }
    renderBgStrip();
  };
  qsa("[data-bg-filter]").forEach((btn) =>
    btn.addEventListener("click", () => setFilter(btn.dataset.bgFilter))
  );
  let savedFilter = "all";
  try { savedFilter = window.localStorage.getItem("tph-bg-filter") || "all"; } catch (e) { /* optional */ }
  bgFilter = savedFilter;

  /* sort chip: the clock cycles recent → A→Z → Z→A */
  const sortBtn = qs("#bg-sort-btn");
  const paintSort = () => {
    if (!sortBtn) return;
    sortBtn.title = BG_SORT_LABELS[bgSortMode] || BG_SORT_LABELS.recent;
    sortBtn.setAttribute("aria-label", sortBtn.title);
  };
  paintSort();
  if (sortBtn) {
    sortBtn.addEventListener("click", () => {
      bgSortMode = BG_SORTS[(BG_SORTS.indexOf(bgSortMode) + 1) % BG_SORTS.length];
      try { window.localStorage.setItem("tph-bg-drawer-sort", bgSortMode); } catch (e) { /* optional */ }
      paintSort();
      renderBgStrip();
    });
  }
  /* upload: the hidden file input is the real control */
  const uploadBtn = qs("#bg-upload-btn");
  const uploadInput = qs("#bg-upload-file");
  if (uploadBtn && uploadInput) {
    uploadBtn.addEventListener("click", () => uploadInput.click());
    uploadInput.addEventListener("change", async () => {
      const files = [...uploadInput.files];
      uploadInput.value = "";
      await importMediaFiles(files);
    });
  }

  /* transparent: hide every background behind this song's slides for the
     presentation only (the saved song is untouched). Picking a tile in the
     drawer turns it back off — see the server's background_id handling. */
  const transparentBtn = qs("#bg-transparent-btn");
  if (transparentBtn) {
    transparentBtn.addEventListener("click", async () => {
      const t = target() || state;
      if (!t || t.source_kind !== "lyric") return;
      const on = !(t.deck && t.deck.transparent);
      const next = await patch({ transparent: on });
      if (next) {
        toast(
          on
            ? "Every slide of this song is transparent now."
            : "Song background restored."
        );
      }
      syncBgTransparentBtn();
    });
  }

  renderBgStrip();

  /* thumbnail size slider */
  const sizeSlider = qs("#bg-size-slider");
  const setSize = (pct) => {
    const value = Number(pct) || 100;
    card.style.setProperty("--bg-thumb-scale", String(value / 100));
    /* fill the track from its 60–160 range, like the reference bar */
    card.style.setProperty("--bg-size-fill", `${((value - 60) / 100) * 100}%`);
    if (sizeSlider) {
      sizeSlider.title = `Thumbnail size: ${value}%`;
      sizeSlider.setAttribute("aria-valuetext", `${value}%`);
    }
    try { window.localStorage.setItem("tph-bg-size", String(value)); } catch (e) { /* optional */ }
  };
  let savedSize = 100;
  try { savedSize = Number(window.localStorage.getItem("tph-bg-size")) || 100; } catch (e) { /* optional */ }
  setSize(savedSize);
  if (sizeSlider) sizeSlider.addEventListener("input", (evt) => setSize(evt.target.value));

  /* search filters the library grid */
  const search = qs("#bg-search");
  if (search) search.addEventListener("input", () => renderBgStrip());

  /* Drag the grip on the drawer's TOP edge up/down to resize it; a press
     that never moved is the grip's button half and toggles the drawer
     instead (see apply above). The drawer hangs below the Slides card, so
     its bottom edge sits on the column floor and the TOP edge is the free
     one: dragging up grows the drawer, dragging down shrinks it, and the
     edge tracks the pointer 1:1. The height transition is switched off for
     the drag, and each new height lands on the next animation frame so the
     move stays smooth. */
  const bar = qs("#bg-drawer-handle"); /* the header bar grabs the same edge */
  if (grip || handle) {
    let pointerId = null;
    let dragActive = false; /* false while collapsed: the press is a click */
    let moved = false; /* did the pointer travel far enough to be a drag? */
    let startY = 0;
    let startH = 0;
    let wanted = 0;
    let frame = 0;

    /* The drawer is anchored to the bottom of the centre column, so the room
       for it is the column height minus the 150px reserved for the Slides
       card above — the same 150px as `max-height: calc(100% - 150px)` in
       app.css, so the pill's edge and the pointer never disagree. */
    const clamp = (h) => {
      const parent = card.parentElement;
      const pRect = parent ? parent.getBoundingClientRect() : null;
      /* never below the collapsed 46px header — a tiny window must not
         compute a negative room, or `height` becomes invalid at once */
      const room = Math.max(46, (pRect ? pRect.height : window.innerHeight - 12) - 150);
      const floor = Math.min(140, room);
      return Math.max(floor, Math.min(room, h));
    };
    const paint = () => {
      frame = 0;
      card.style.setProperty("--bg-drawer-h", `${Math.round(wanted)}px`);
    };
    const move = (evt) => {
      if (evt.pointerId !== pointerId || !dragActive) return;
      if (!moved && Math.abs(evt.clientY - startY) > 3) moved = true;
      /* the height changes OPPOSITE to the pointer's travel: growing the
         drawer lifts its top edge off the floor */
      wanted = clamp(startH - (evt.clientY - startY));
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const end = (evt) => {
      if (evt.pointerId !== pointerId) return;
      const clickOnly = !moved;
      pointerId = null;
      dragActive = false;
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      card.classList.remove("bg-drawer--resizing");
      if (clickOnly) {
        /* the grip's button half: a press that never moved toggles */
        apply(card.classList.contains("bg-drawer-collapsed"));
        return;
      }
      paint();
      try {
        window.localStorage.setItem("tph-bg-drawer-h", card.style.getPropertyValue("--bg-drawer-h"));
      } catch (e) { /* optional */ }
    };
    const start = (evt, el) => {
      if (evt.pointerType === "mouse" && evt.button !== 0) return;
      /* any other control in the bar keeps its clicks */
      if (evt.target.closest && evt.target.closest("button, input, select, a")) return;
      pointerId = evt.pointerId;
      moved = false;
      /* collapsed there is no room to drag — the header is only 46px — so
         the press stays a click, handled in end(). Capture either way so a
         release off the element cannot strand a stale pointerId. */
      dragActive = !card.classList.contains("bg-drawer-collapsed");
      /* a synthetic pointer (tests, automation) has nothing to capture */
      try { if (el.setPointerCapture) el.setPointerCapture(evt.pointerId); }
      catch (e) { /* keep dragging without capture */ }
      if (!dragActive) return;
      startY = evt.clientY;
      /* the RENDERED height, not --bg-drawer-h: the stored value can exceed
         the column and be capped by max-height, and the drag must start
         from the edge the user actually grabbed */
      startH = card.getBoundingClientRect().height;
      wanted = startH;
      card.classList.add("bg-drawer--resizing"); /* no transition mid-drag */
      evt.preventDefault();
    };
    const wire = (el) => {
      if (!el) return;
      el.addEventListener("pointerdown", (evt) => start(evt, el));
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
      el.addEventListener("lostpointercapture", end);
    };
    wire(grip);
    wire(bar); /* the whole bar grabs the same edge, minus its buttons */

    let savedH = "";
    try { savedH = window.localStorage.getItem("tph-bg-drawer-h") || ""; } catch (e) { /* optional */ }
    if (savedH) card.style.setProperty("--bg-drawer-h", savedH);
  }

  wireBgColors();
}

/* ---- saved colors & gradients -------------------------------------------
   Stored in localStorage as objects so a gradient can keep its stops, type
   and angle. Old string entries are converted on read. */
const BG_COLORS_KEY = "tph-bg-colors";

function loadBgColors() {
  let arr = null;
  try {
    const raw = window.localStorage.getItem(BG_COLORS_KEY);
    if (raw !== null) arr = JSON.parse(raw);
  } catch (e) { arr = null; }
  if (!Array.isArray(arr)) {
    /* First run: a small starter palette, like the reference drawer. */
    arr = [
      { id: "bgc-black", name: "Black", kind: "color", value: "#000000" },
      { id: "bgc-white", name: "White", kind: "color", value: "#ffffff" },
      { id: "bgc-navy", name: "Midnight", kind: "color", value: "#0b1026" },
      { id: "bgc-blue", name: "Royal Blue", kind: "color", value: "#1e3a8a" },
      { id: "bgc-teal", name: "Deep Teal", kind: "color", value: "#0f4c4c" },
      { id: "bgc-burgundy", name: "Burgundy", kind: "color", value: "#6b1026" },
      { id: "bgc-plum", name: "Plum", kind: "color", value: "#4a1d4a" },
      { id: "bgc-slate", name: "Slate", kind: "color", value: "#2b3038" },
      { id: "bgc-cream", name: "Cream", kind: "color", value: "#f5efdc" },
      { id: "bgc-sunset", name: "Sunset", kind: "gradient", gradientType: "linear", angle: 135, stops: [{ color: "#4a2c00", pct: 0 }, { color: "#a2481e", pct: 50 }, { color: "#6a1140", pct: 100 }] },
      { id: "bgc-night", name: "Night", kind: "gradient", gradientType: "linear", angle: 135, stops: [{ color: "#0a1a2f", pct: 0 }, { color: "#1e3a5f", pct: 50 }, { color: "#2d1b4e", pct: 100 }] },
    ];
    try { window.localStorage.setItem(BG_COLORS_KEY, JSON.stringify(arr)); } catch (e) { /* optional */ }
  }
  return arr.map((entry, i) => {
    if (typeof entry !== "string") return entry;
    const isGradient = entry.includes("gradient");
    const hex = (entry.match(/#[0-9a-fA-F]{3,8}/g) || []);
    return {
      id: `bgc-${i}`,
      name: isGradient ? "Gradient" : (entry.toLowerCase() === "#000000" ? "Black" : entry.toLowerCase() === "#ffffff" ? "White" : "Color"),
      kind: isGradient ? "gradient" : "color",
      value: entry,
      gradientType: entry.startsWith("radial") ? "radial" : entry.startsWith("conic") ? "conic" : "linear",
      angle: Number((entry.match(/(\d+)deg/) || [])[1]) || 135,
      stops: isGradient && hex.length > 1
        ? hex.map((c, n) => ({ color: c, pct: Math.round((n / (hex.length - 1)) * 100) }))
        : null,
    };
  });
}

function saveBgColors(arr) {
  try { window.localStorage.setItem(BG_COLORS_KEY, JSON.stringify(arr)); } catch (e) { /* optional */ }
  if (typeof updateBgCounts === "function") updateBgCounts();
}

function bgColorCss(item) {
  if (!item) return "#000000";
  if (item.kind !== "gradient") return item.value || "#000000";
  if (!item.stops || !item.stops.length) return item.value || "#000000";
  const type = item.gradientType || "linear";
  const head = type === "linear" ? `${Number(item.angle) || 135}deg, ` : "";
  return `${type}-gradient(${head}${item.stops.map((s) => `${s.color} ${Number(s.pct) || 0}%`).join(", ")})`;
}

function applyBgColorValue(css) {
  try { window.localStorage.setItem("tph-bg-color", css); } catch (e) { /* optional */ }
  const sel = qs("#bg-select");
  if (sel) { sel.value = ""; sel.dispatchEvent(new Event("change")); }
  syncBgStrip(false);
  toast("Background applied.", "ok");
}

/* small inline SVG icons shared by the two new cards and saved tiles */
const BG_DROP_ICON = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 2.7S5.5 10 5.5 14.6a6.5 6.5 0 0 0 13 0C18.5 10 12 2.7 12 2.7z"/></svg>';
const BG_HALF_ICON = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg>';

function renderBgColors() {
  const grid = qs("#bg-color-grid");
  if (!grid) return;
  const items = loadBgColors();
  const css = bgColorCss;
  grid.innerHTML =
    `<button type="button" class="bg-color-new" id="bg-new-color">${BG_DROP_ICON}<span>New color</span></button>` +
    `<button type="button" class="bg-color-new" id="bg-new-gradient">${BG_HALF_ICON}<span>New gradient</span></button>` +
    items.map((item) => `<button type="button" class="bg-color-tile" data-color-id="${esc(item.id)}" title="${esc(item.name)}">
        <span class="bg-color-swatch-face" style="background:${esc(css(item))}"><span class="bg-drop-badge">${item.kind === "gradient"
          ? '<svg viewBox="0 0 24 24" width="9" height="9" fill="currentColor" aria-hidden="true"><path d="M12 3a9 9 0 0 0 0 18z"/></svg>'
          : '<svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><circle cx="12" cy="12" r="7"/></svg>'}</span></span>
        <span class="bg-color-name">${esc(item.name)}</span>
      </button>`).join("");
  const hint = qs("#bg-color-hint");
  if (hint) hint.textContent = items.length ? `${items.length} saved. Click to use, right-click to delete.` : "Save a color or gradient for the background.";
  qs("#bg-new-color")?.addEventListener("click", () => openBgColorDialog());
  qs("#bg-new-gradient")?.addEventListener("click", () => openBgGradientDialog());
  qsa(".bg-color-tile", grid).forEach((tile) => {
    const item = items.find((x) => x.id === tile.dataset.colorId);
    if (!item) return;
    tile.addEventListener("click", () => {
      qsa(".bg-color-tile", grid).forEach((t) => t.classList.toggle("active", t === tile));
      applyBgColorValue(bgColorCss(item));
    });
    tile.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      if (!confirm(`Delete “${item.name}”?`)) return;
      saveBgColors(loadBgColors().filter((x) => x.id !== item.id));
      renderBgColors();
    });
    tile.addEventListener("dblclick", () => {
      if (item.kind === "gradient") openBgGradientDialog(item);
      else openBgColorDialog(item);
    });
  });
}

const BG_SWATCH_COLORS = [
  "#ffffff", "#1b1b1b", "#f5f5f5", "#c9cdd4", "#ffe066", "#ffb84d",
  "#ff9f43", "#ff6b6b", "#6fd08c", "#48d6f5", "#5a8dee", "#a06bfa", "#8b5cf6",
];

function openBgColorDialog(existing = null) {
  const item = existing || { name: "New color", kind: "color", value: "#1e3a8a" };
  const body = openModal(existing ? "Edit color" : "New color", `
    <div class="bg-editor">
      <div class="bg-editor-preview" id="bg-ed-preview"></div>
      <label class="field"><span>Name</span><input id="bg-ed-name" maxlength="48" value="${esc(item.name)}"></label>
      <label class="field"><span>Color</span><input id="bg-ed-hex" type="text" maxlength="9" value="${esc(item.value)}"></label>
      <div class="bg-editor-swatches" id="bg-ed-swatches">
        ${BG_SWATCH_COLORS.map((c) => `<button type="button" class="bg-editor-swatch" data-color="${c}" style="--sw:${c}" title="${c}"></button>`).join("")}
      </div>
      <div class="bg-editor-actions">
        <button class="btn ghost" type="button" data-close>Cancel</button>
        <button class="btn primary" type="button" id="bg-ed-save">${existing ? "Save" : "Add"}</button>
      </div>
    </div>`);
  body.classList.add("bg-editor");
  const preview = qs("#bg-ed-preview", body);
  const hex = qs("#bg-ed-hex", body);
  const paint = () => { preview.style.background = hex.value || "#000000"; };
  paint();
  hex.addEventListener("input", paint);
  qsa("#bg-ed-swatches [data-color]", body).forEach((b) =>
    b.addEventListener("click", () => { hex.value = b.dataset.color; paint(); })
  );
  qs("#bg-ed-save", body).addEventListener("click", () => {
    const value = String(hex.value || "").trim();
    if (!/^#[0-9a-fA-F]{3,8}$/.test(value)) return toast("Enter a valid hex color (e.g. #1e3a8a).", "error");
    const name = String(qs("#bg-ed-name", body).value || "").trim() || "New color";
    const all = loadBgColors();
    const saved = { id: existing ? existing.id : `bgc-${Date.now()}`, name, kind: "color", value };
    if (existing) {
      const i = all.findIndex((x) => x.id === existing.id);
      if (i >= 0) all[i] = saved; else all.push(saved);
    } else all.push(saved);
    saveBgColors(all);
    closeModal();
    renderBgColors();
    toast(existing ? "Color saved." : "Color added.", "ok");
  });
}

function openBgGradientDialog(existing = null) {
  const item = existing && existing.kind === "gradient"
    ? existing
    : { name: "New gradient", kind: "gradient", gradientType: "linear", angle: 135,
        stops: [{ color: "#0b1026", pct: 0 }, { color: "#1e3a8a", pct: 100 }] };
  const state = {
    name: item.name,
    gradientType: item.gradientType || "linear",
    angle: Number(item.angle) || 135,
    stops: (item.stops || []).map((s) => ({ color: s.color, pct: Number(s.pct) || 0 })),
  };
  const body = openModal(existing ? "Edit gradient" : "New gradient", `
    <div class="bg-editor">
      <div class="bg-editor-preview" id="bg-ed-preview"></div>
      <label class="field"><span>Name</span><input id="bg-ed-name" maxlength="48" value="${esc(state.name)}"></label>
      <div class="bg-type-seg" id="bg-ed-type">
        <button type="button" data-type="linear">Linear</button>
        <button type="button" data-type="radial">Radial</button>
        <button type="button" data-type="conic">Conic</button>
      </div>
      <div class="cd-field-head">Colors</div>
      <div id="bg-ed-stops"></div>
      <button type="button" class="btn small" id="bg-ed-add-stop">+ Add color</button>
      <label class="field bg-editor-angle"><span>Angle <b id="bg-ed-angle-v">${state.angle}°</b></span>
        <input id="bg-ed-angle" class="slider" type="range" min="0" max="360" value="${state.angle}"></label>
      <div class="bg-editor-actions">
        <button class="btn ghost" type="button" data-close>Cancel</button>
        <button class="btn primary" type="button" id="bg-ed-save">${existing ? "Save" : "Add"}</button>
      </div>
    </div>`);
  body.classList.add("bg-editor");
  const preview = qs("#bg-ed-preview", body);
  const stopsHost = qs("#bg-ed-stops", body);
  const css = () => {
    const head = state.gradientType === "linear" ? `${state.angle}deg, ` : "";
    return `${state.gradientType}-gradient(${head}${state.stops.map((s) => `${s.color} ${s.pct}%`).join(", ")})`;
  };
  const paint = () => { preview.style.background = css(); };
  const renderStops = () => {
    stopsHost.innerHTML = state.stops.map((s, i) => `
      <div class="bg-stop-row" data-stop="${i}">
        <input type="color" value="${esc(s.color)}" data-stop-color>
        <input type="text" value="${esc(s.color)}" maxlength="9" data-stop-hex>
        <span class="bg-stop-pct"><input type="number" min="0" max="100" value="${s.pct}" data-stop-pct>%</span>
        <button type="button" class="bg-stop-remove" data-stop-remove title="Remove" aria-label="Remove colour stop"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      </div>`).join("");
    qsa(".bg-stop-row", stopsHost).forEach((row) => {
      const i = Number(row.dataset.stop);
      const color = qs("[data-stop-color]", row);
      const hex = qs("[data-stop-hex]", row);
      const pct = qs("[data-stop-pct]", row);
      color.addEventListener("input", () => { state.stops[i].color = color.value; hex.value = color.value; paint(); });
      hex.addEventListener("input", () => {
        if (/^#[0-9a-fA-F]{3,8}$/.test(hex.value)) { state.stops[i].color = hex.value; color.value = hex.value; paint(); }
      });
      pct.addEventListener("input", () => { state.stops[i].pct = Math.max(0, Math.min(100, Number(pct.value) || 0)); paint(); });
      qs("[data-stop-remove]", row).addEventListener("click", () => {
        if (state.stops.length <= 2) return toast("Keep at least two colors.", "error");
        state.stops.splice(i, 1); renderStops(); paint();
      });
    });
    paint();
  };
  qsa("#bg-ed-type button", body).forEach((b) => b.addEventListener("click", () => {
    state.gradientType = b.dataset.type;
    qsa("#bg-ed-type button", body).forEach((x) => x.classList.toggle("active", x === b));
    paint();
  }));
  qsa("#bg-ed-type button", body).forEach((b) => b.classList.toggle("active", b.dataset.type === state.gradientType));
  qs("#bg-ed-add-stop", body).addEventListener("click", () => {
    if (state.stops.length >= 8) return toast("Maximum 8 colors.", "error");
    state.stops.push({ color: "#ffffff", pct: 100 });
    renderStops();
  });
  qs("#bg-ed-angle", body).addEventListener("input", (evt) => {
    state.angle = Number(evt.target.value);
    qs("#bg-ed-angle-v", body).textContent = `${state.angle}°`;
    paint();
  });
  renderStops();
  qs("#bg-ed-save", body).addEventListener("click", () => {
    const name = String(qs("#bg-ed-name", body).value || "").trim() || "New gradient";
    const all = loadBgColors();
    const saved = {
      id: existing ? existing.id : `bgc-${Date.now()}`,
      name, kind: "gradient", gradientType: state.gradientType,
      angle: state.angle, stops: state.stops.map((s) => ({ color: s.color, pct: s.pct })),
    };
    if (existing) {
      const i = all.findIndex((x) => x.id === existing.id);
      if (i >= 0) all[i] = saved; else all.push(saved);
    } else all.push(saved);
    saveBgColors(all);
    closeModal();
    renderBgColors();
    toast(existing ? "Gradient saved." : "Gradient added.", "ok");
  });
}

function wireBgColors() {
  renderBgColors();
  updateBgCounts();
}

/* ----------------------------------------------------------- video controls
   Shown while the live slide is a video: play / pause, restart, sound,
   volume and a seek bar. They steer the projector window through the server. */
let vidSeeking = false;

function fmtTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function liveVideo() {
  /* the Audience tile is the same output page, so its <video> shows where
     the projector is (same origin, so it can be read) */
  try {
    const frame = qs("#audience-iframe");
    return frame && frame.contentDocument ? frame.contentDocument.querySelector("video") : null;
  } catch (error) {
    return null;
  }
}

/* Media controls answer on the spot too: the play/pause and mute faces follow
   the click immediately, the reply (which also carries the fresh playhead)
   confirms it, and a reply that a later click has superseded is dropped. */
let mediaMutSeq = 0;

function postMedia(body) {
  const seq = ++mediaMutSeq;
  if (state && state.media) {
    const media = { ...state.media };
    let touched = false;
    if (typeof body.playing === "boolean" && media.playing !== body.playing) {
      media.playing = body.playing;
      touched = true;
    }
    if (typeof body.muted === "boolean" && media.muted !== body.muted) {
      media.muted = body.muted;
      touched = true;
    }
    if (body.volume !== undefined && Number.isFinite(Number(body.volume))) {
      media.volume = Number(body.volume);
      touched = true;
    }
    if (touched) { state = { ...state, media }; render(); }
  }
  TPH.post("/api/present/media", body)
    .then((data) => { if (seq === mediaSeq) { takeState(data); render(); } })
    .catch(fail);
}

/* Button faces for the video bar: a crisp icon plus its word. */
const VID_FACE = {
  "pause": "<svg viewBox=\"0 0 24 24\" width=\"15\" height=\"15\" fill=\"currentColor\" stroke=\"none\" aria-hidden=\"true\"><rect x=\"6\" y=\"5\" width=\"4\" height=\"14\" rx=\"1.2\"/><rect x=\"14\" y=\"5\" width=\"4\" height=\"14\" rx=\"1.2\"/></svg><span>Pause</span>",
  "play": "<svg viewBox=\"0 0 24 24\" width=\"15\" height=\"15\" fill=\"currentColor\" stroke=\"none\" aria-hidden=\"true\"><path d=\"M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z\"/></svg><span>Play</span>",
  "soundOn": "<svg viewBox=\"0 0 24 24\" width=\"15\" height=\"15\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M11 5 6.5 9H3.5v6h3L11 19z\"/><path d=\"M15.5 8.6a4.8 4.8 0 0 1 0 6.8\"/><path d=\"M18.4 5.7a9 9 0 0 1 0 12.6\"/></svg><span>Sound on</span>",
  "soundOff": "<svg viewBox=\"0 0 24 24\" width=\"15\" height=\"15\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M11 5 6.5 9H3.5v6h3L11 19z\"/><path d=\"m16 9.5 4.5 5m0-5-4.5 5\"/></svg><span>Sound off</span>"
};

function renderVideoControls(slide) {
  const card = qs("#video-card");
  if (!card) return;
  /* Only a queued video slide gets these controls: a background video (a
     song's or sermon's backdrop) is not theirs to pause or rewind. */
  const isVideo = !!(
    slide && slide.kind === "video" && slide.background && slide.background.media_type === "video"
  );
  card.hidden = !isVideo;
  if (!isVideo) return;
  const media = (state && state.media) || {};
  setFace(qs("#vid-play"), media.playing === false ? VID_FACE.play : VID_FACE.pause);
  setFace(qs("#vid-mute"), media.muted ? VID_FACE.soundOff : VID_FACE.soundOn);
  if (document.activeElement !== qs("#vid-vol")) {
    qs("#vid-vol").value = Math.round((Number.isFinite(Number(media.volume)) ? Number(media.volume) : 1) * 100);
  }
  paintSlider(qs("#vid-vol"));
}

function initVideoControls() {
  if (!qs("#video-card")) return;

  /* Loop toggles: stored with the settings so the projector picks them up on
     its next poll (and they survive a restart). */
  const loopBox = qs("#vid-loop");
  const queueBox = qs("#vid-queue");
  const saveLoop = () => {
    TPH.patch("/api/settings", {
      loop_video: loopBox.checked,
      loop_queue: queueBox.checked,
    }).catch(fail);
  };
  loopBox.addEventListener("change", () => {
    /* Loop video owns the clip forever, so queue looping cannot also run —
       turn it off rather than leaving a box that silently does nothing. */
    if (loopBox.checked && queueBox.checked) {
      queueBox.checked = false;
      saveLoop();
      toast("Queue looping is off — the video now repeats instead.");
    } else {
      saveLoop();
    }
  });
  queueBox.addEventListener("change", () => {
    if (queueBox.checked && loopBox.checked) {
      loopBox.checked = false;
      saveLoop();
      toast("Loop video is off — the queue moves on when each video ends.");
    } else {
      saveLoop();
    }
  });

  qs("#vid-play").addEventListener("click", () => {
    const playing = !state || !state.media || state.media.playing !== false;
    postMedia({ playing: !playing });
  });
  qs("#vid-stop").addEventListener("click", () => {
    /* Stop: pause and rewind to 0:00 (seek bumps seq so the projector applies it). */
    postMedia({ playing: false, seek: 0.0 });
  });
  qs("#vid-restart").addEventListener("click", () => postMedia({ restart: true }));
  qs("#vid-mute").addEventListener("click", () => {
    postMedia({ muted: !(state && state.media && state.media.muted) });
  });
  qs("#vid-vol").addEventListener("change", (evt) => {
    postMedia({ volume: Number(evt.target.value) / 100, muted: false });
  });
  const seek = qs("#vid-seek");
  seek.addEventListener("input", () => { vidSeeking = true; });
  seek.addEventListener("change", () => {
    const video = liveVideo();
    const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
    vidSeeking = false;
    if (duration) postMedia({ seek: (Number(seek.value) / 1000) * duration });
  });
  /* time read-out and seek bar follow the live monitor */
  setInterval(() => {
    if (qs("#video-card").hidden) return;
    const video = liveVideo();
    if (!video) return;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    setText(qs("#vid-time"), fmtTime(video.currentTime));
    setText(qs("#vid-dur"), fmtTime(duration));
    if (!vidSeeking && duration) qs("#vid-seek").value = Math.round((video.currentTime / duration) * 1000);
    paintSlider(qs("#vid-seek"));
  }, 250);
}

/* ============================================================ slide minis
   Every card in the Slides strip is a true miniature of the projector: a
   1920x1080 stage (background + words, laid out with the same settings and
   per-slide look as the output) scaled down to the card width. */
let miniPrefs = {};
let miniVersion = 0;
let lastMiniSig = null;

function takeMiniPrefs(prefs) {
  miniPrefs = prefs || {};
  /* The control page never runs the output's own settings pass, so this is
     where the monitor frames and the slide miniatures pick up the stage
     shape (--ar) and the projector margins. The 3 s settings poll lands
     here too, so a ratio changed in Settings reshapes both screens. */
  applyScreenLayout(miniPrefs);
  prefsFontSize = Number(prefs.font_size) || 48;
  prefsKindSizes = {
    lyric: Number(prefs.font_size_lyric) || null,
    sermon: Number(prefs.font_size_sermon) || null,
    bible: Number(prefs.font_size_bible) || null,
  };
  prefsTextPositions = {
    lyric: prefs.text_position_lyric,
    sermon: prefs.text_position_sermon,
  };
  prefsTextAligns = {
    lyric: prefs.text_align_lyric,
    sermon: prefs.text_align_sermon,
    bible: prefs.text_align_bible,
  };
  prefsHeadAlign = prefs.bible_head_align || "inherit";
  prefsHeadPosition = prefs.bible_head_position === "bottom" ? "bottom" : "top";
  prefsLineSpacing = Number(prefs.line_spacing) || 0;
  /* markup-level Scripture prefs: without these the control screen's
     Preview/minis kept showing (or hiding) verse numbers and the version
     code from page load, whatever the output was set to */
  prefsScriptureHideVersion = !!prefs.scripture_hide_version;
  prefsScriptureShowVerseNumbers = prefs.scripture_show_verse_numbers !== false;
  setScriptureCase(prefs.scripture_case);
  /* the countdown studio mirrors the projector's shape and margins from
     here; tell it when they (re)arrive so a panel opened before the settings
     loaded repaints instead of keeping the built-in defaults */
  try { window.dispatchEvent(new Event("tph-mini-prefs")); } catch (e) { /* optional */ }
}

/* keep the minis in step with Settings edits (font, size, margins, shadow…) */
async function refreshMiniPrefs() {
  try {
    const data = await TPH.get("/api/settings");
    const sig = JSON.stringify(data.settings);
    if (sig === lastMiniSig) return;
    takeMiniPrefs(data.settings);
    lastMiniSig = sig; /* latch only after a successful apply, as on the output */
    miniVersion += 1;
    if (state) renderControl();
  } catch (error) { /* keep what we have */ }
}

/* ---- a Deck Editor slide, drawn exactly as it was designed ---------------
   The deck's objects live on a fixed 1280×720 stage (the editor's canvas);
   the stage is scaled to whatever box it is shown in, so the projector, the
   Preview panel and the little cards all show the same layout. */
const DECK_STAGE_W = 1280;
const DECK_STAGE_H = 720;
const DECK_FX_STRENGTH = {
  shadow: {
    soft: { blur: 12, opacity: 35 },
    medium: { blur: 24, opacity: 55 },
    strong: { blur: 40, opacity: 75 },
  },
  glow: {
    soft: { blur: 10, opacity: 70 },
    medium: { blur: 20, opacity: 85 },
    strong: { blur: 34, opacity: 100 },
  },
};

function deckNum(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}
function deckHexA(hex, alpha = 1) {
  const safe = safeColor(hex);
  if (!safe) return `rgba(0,0,0,${alpha})`;
  let raw = safe.replace("#", "");
  if (raw.length === 3) raw = raw.split("").map((ch) => ch + ch).join("");
  const n = parseInt(raw, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
function deckHAlign(value) {
  return value === "left" ? "flex-start" : value === "right" ? "flex-end" : "center";
}
function deckVJustify(value) {
  return value === "top" ? "flex-start" : value === "bottom" ? "flex-end" : "center";
}

/* Untrusted-ish rich text: the editor's own HTML, minus anything that could
   run code when the projector inserts it. */
function deckSafeHTML(html) {
  const template = document.createElement("template");
  template.innerHTML = String(html || "");
  template.content.querySelectorAll("script,style,iframe,object,embed,link,meta,base").forEach((node) => node.remove());
  template.content.querySelectorAll("*").forEach((node) => {
    [...node.attributes].forEach((attr) => {
      const name = attr.name.toLowerCase();
      const value = String(attr.value || "").trim().toLowerCase();
      if (name.startsWith("on") || name === "srcdoc") node.removeAttribute(attr.name);
      else if ((name === "href" || name === "src" || name === "xlink:href") && value.startsWith("javascript:")) {
        node.removeAttribute(attr.name);
      }
    });
  });
  return template.innerHTML;
}

function deckTextCss(style = {}) {
  const family = /^[^"'\\;{}<>]{1,64}$/.test(String(style.fontFamily || "").trim())
    ? String(style.fontFamily).trim()
    : "Inter";
  const align = ["left", "center", "right", "justify"].includes(style.textAlign) ? style.textAlign : "center";
  let css =
    `font-family:'${family}',sans-serif;` +
    `font-size:${Math.max(1, deckNum(style.fontSize, 64))}px;` +
    `line-height:${Math.max(0.5, deckNum(style.lineHeight, 1.35))};` +
    `letter-spacing:${deckNum(style.letterSpacing, 0)}px;` +
    `color:${safeColor(style.color) || "#ffffff"};` +
    `text-align:${align};` +
    `text-transform:${["uppercase", "capitalize", "lowercase", "none"].includes(style.textTransform) ? style.textTransform : "none"};` +
    `font-weight:${Math.max(100, Math.min(900, deckNum(style.fontWeight, 400)))};` +
    `font-style:${style.fontStyle === "italic" ? "italic" : "normal"};`;
  if (style.textDecoration && style.textDecoration !== "none") {
    css += `text-decoration:${String(style.textDecoration).replace(/[^a-z ]/gi, "")};`;
  }
  const shadows = [];
  if (style.shadow && typeof style.shadow === "object") {
    const shadow = style.shadow;
    const preset = DECK_FX_STRENGTH.shadow[shadow.strength] || null;
    const blur = preset ? preset.blur : deckNum(shadow.blur, 12);
    const opacity = preset ? preset.opacity : deckNum(shadow.opacity, 100);
    shadows.push(`${deckNum(shadow.x, 0)}px ${deckNum(shadow.y, 4)}px ${blur}px ${deckHexA(shadow.color, opacity / 100)}`);
  }
  if (style.glow && typeof style.glow === "object") {
    const glow = style.glow;
    const preset = DECK_FX_STRENGTH.glow[glow.strength] || null;
    const blur = preset ? preset.blur : deckNum(glow.blur, 12);
    const opacity = preset ? preset.opacity : deckNum(glow.opacity, 100);
    shadows.push(`0 0 ${blur}px ${deckHexA(glow.color, opacity / 100)}`);
  }
  if (shadows.length) css += `text-shadow:${shadows.join(",")};`;
  if (style.outline && typeof style.outline === "object") {
    css += `-webkit-text-stroke:${deckNum(style.outline.width, 2)}px ${safeColor(style.outline.color) || "#000000"};`;
  }
  if (style.background && typeof style.background === "object") {
    css += `background:${safeColor(style.background.color) || "transparent"};` +
      `padding:${deckNum(style.background.padding, 8)}px 18px;` +
      `border-radius:${deckNum(style.background.radius, 6)}px;`;
  }
  return css;
}

function deckCountdownHTML(cd) {
  const sizes = { title: 67, time: 267, subtitle: 42, ...(cd.fontSizes || {}) };
  const design = cd.design || {};
  const lineCss = (key, size) => {
    const line = design[key] || {};
    const family = /^[^"'\\;{}<>]{1,64}$/.test(String(line.fontFamily || "")) ? line.fontFamily : "Montserrat";
    let css =
      `font-family:'${family}',sans-serif;font-size:${Math.max(1, deckNum(size, 42))}px;` +
      `color:${safeColor(line.color) || "#ffffff"};text-align:${line.align || "center"};` +
      `letter-spacing:${deckNum(line.spacing, 0)}em;margin-top:${deckNum(line.top, 0)}em;` +
      `margin-bottom:${deckNum(line.bottom, 0)}em;`;
    if (line.glow) {
      const blur = (DECK_FX_STRENGTH.glow[line.strength] || {}).blur || 20;
      css += `text-shadow:0 0 ${blur}px ${deckHexA(line.glowColor, 0.85)};`;
    }
    return css;
  };
  const total = Math.max(0, Math.round(deckNum(cd.duration, 300)));
  const clock = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  const background = cd.background && cd.background.value ? String(cd.background.value).slice(0, 2000) : "transparent";
  return `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;background:${esc(background)}">
    ${cd.title ? `<div style="${lineCss("title", sizes.title)}">${esc(cd.title)}</div>` : ""}
    <div style="${lineCss("time", sizes.time)}">${clock}</div>
    ${cd.subtitle ? `<div style="${lineCss("subtitle", sizes.subtitle)}">${esc(cd.subtitle)}</div>` : ""}
  </div>`;
}

function deckObjectHTML(obj) {
  if (!obj || typeof obj !== "object") return "";
  const box =
    `position:absolute;left:${deckNum(obj.x)}px;top:${deckNum(obj.y)}px;` +
    `width:${Math.max(1, deckNum(obj.w, 100))}px;height:${Math.max(1, deckNum(obj.h, 100))}px;`;
  if (obj.type === "text") {
    const style = obj.style || {};
    /* same box as the editor's canvas object: a column flex that places
       the words, and a shrink-wrapping text block inside */
    return `<div class="deck-object deck-object-text" data-deck-obj="text" style="${box}display:flex;flex-direction:column;padding:0;` +
      `align-items:${deckHAlign(style.textAlign)};` +
      `justify-content:${deckVJustify(style.vAlign)};overflow:hidden">` +
      `<div class="deck-text" style="display:inline-block;max-width:100%;white-space:pre-wrap;` +
      `overflow-wrap:break-word;word-break:break-word;${deckTextCss(style)}">` +
      `${deckSafeHTML(obj.html)}</div></div>`;
  }
  if (obj.type === "image") {
    const src = String(obj.src || "");
    if (!src) return "";
    const media = obj.isVideo
      ? `<video src="${esc(src)}" muted playsinline autoplay loop style="width:100%;height:100%;object-fit:contain"></video>`
      : `<img src="${esc(src)}" alt="" style="width:100%;height:100%;object-fit:contain">`;
    return `<div class="deck-object deck-object-image" data-deck-obj="image" style="${box}">${media}</div>`;
  }
  if (obj.type === "countdown") {
    return `<div class="deck-object deck-object-countdown" data-deck-obj="countdown" style="${box}">${deckCountdownHTML(obj)}</div>`;
  }
  return "";
}

function deckFilterCss(adjust) {
  const values = { brightness: 100, contrast: 100, saturation: 100, hue: 0, ...(adjust || {}) };
  const parts = [];
  if (deckNum(values.brightness, 100) !== 100) parts.push(`brightness(${deckNum(values.brightness, 100)}%)`);
  if (deckNum(values.contrast, 100) !== 100) parts.push(`contrast(${deckNum(values.contrast, 100)}%)`);
  if (deckNum(values.saturation, 100) !== 100) parts.push(`saturate(${deckNum(values.saturation, 100)}%)`);
  if (deckNum(values.hue, 0)) parts.push(`hue-rotate(${deckNum(values.hue, 0)}deg)`);
  return parts.length ? parts.join(" ") : "none";
}
function deckFitCss(fit) {
  if (fit === "fit") return "contain";
  if (fit === "stretch") return "100% 100%";
  return "cover";
}

function deckBackgroundHTML(deck, override) {
  const media = override && override.url
    ? { kind: override.media_type === "video" ? "video" : "image", url: override.url }
    : deck && deck.bgMedia;
  const filter = deckFilterCss(deck && deck.bgAdjust);
  /* The Deck Editor stores a looping clip as kind "loop" (the media card's
     Loop flag), not "video". Both are a <video>: treating "loop" as an image
     painted its .mp4 URL into a background-image, which the browser cannot
     draw, so the slide went black. */
  const isVideo = !!media && (media.kind === "video" || media.kind === "loop");
  if (isVideo) {
    return `<div class="deck-bg" style="filter:${filter};background:#000">` +
      `<video src="${esc(media.url)}" autoplay muted loop playsinline style="object-fit:${deckFitCss(deck.bgFit)}"></video></div>`;
  }
  if (media && media.url) {
    return `<div class="deck-bg" style="filter:${filter};background:#000 url('${esc(media.url)}') center/${deckFitCss(deck.bgFit)} no-repeat"></div>`;
  }
  return `<div class="deck-bg" style="filter:${filter};background:${esc((deck && deck.background) || "#ffffff")}"></div>`;
}

function deckStageInnerHTML(deck, override) {
  const objects = ((deck && deck.objects) || []).map(deckObjectHTML).join("");
  return deckBackgroundHTML(deck, override) + objects;
}

function deckMiniHTML(deck, override) {
  return `<div class="deck-mini"><div class="deck-mini-stage" data-deck-stage>` +
    `${deckStageInnerHTML(deck, override)}</div></div>`;
}

function deckOutputHTML(deck, override) {
  return `<div class="out-deck"><div class="out-deck-stage" data-deck-stage>` +
    `${deckStageInnerHTML(deck, override)}</div></div>`;
}

/* Scale every 1280×720 deck stage to the box it sits in. */
function fitDeckStages(root = document) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll("[data-deck-stage]").forEach((stage) => {
    const host = stage.parentElement;
    if (!host || !host.clientWidth || !host.clientHeight) return;
    const k = Math.min(host.clientWidth / DECK_STAGE_W, host.clientHeight / DECK_STAGE_H);
    stage.style.transform = `scale(${k})`;
  });
}

/* --- Deck slide transitions & object animations --------------------------
   The Deck Editor owns these: every slide carries its own transition (or
   inherits the deck-wide one) and an in/out animation for its objects. The
   output resolves them here so the projector, the Live monitor and the
   Preview tile play exactly what the editor designed. */
const DECK_SPEED_SECONDS = { fast: 0.3, medium: 0.6, slow: 1 };
const DECK_SPLIT_EFFECTS = ["word-fade", "word-rise", "line-reveal", "type-on", "character-cascade", "word-blur-grow", "word-zoom", "word-slide", "word-bounce", "word-flip"];

function deckTransitionOf(deck) {
  const own = (deck && deck.transition) || {};
  const inherited = (deck && deck.deckTransition) || {};
  const type = own.type == null || own.type === "inherit" ? inherited.type || "off" : own.type;
  const raw = own.duration == null
    ? (inherited.duration == null ? 180 : Number(inherited.duration))
    : Number(own.duration);
  return { type: type || "off", duration: Math.max(0, Number.isFinite(raw) ? raw : 180) };
}

function deckAnimDuration(cfg) {
  const custom = parseFloat(cfg && cfg.custom);
  if (!Number.isNaN(custom) && custom > 0) return custom;
  return DECK_SPEED_SECONDS[cfg && cfg.speed] || 0.6;
}

function deckSplitTextNodes(el, mode, cls) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  let idx = 0;
  nodes.forEach((node) => {
    const value = node.nodeValue;
    if (!value || !value.trim()) return;
    const frag = document.createDocumentFragment();
    const parts = mode === "word" ? value.split(/(\s+)/) : Array.from(value);
    parts.forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
      const span = document.createElement("span");
      span.className = cls || (mode === "word" ? "anim-word" : "anim-char");
      span.textContent = part;
      span.style.setProperty("--delay", (idx * (mode === "word" ? 0.06 : 0.02)).toFixed(2) + "s");
      idx += 1;
      frag.appendChild(span);
    });
    node.parentNode.replaceChild(frag, node);
  });
}

/* Apply one slide animation to one drawn object. Returns a cleanup function;
   persist + loop leaves a looping effect running until the slide leaves. */
function deckApplyAnimation(objEl, cfg, opts = {}) {
  if (!objEl || !cfg || !cfg.effect || cfg.effect === "none") return () => {};
  const effect = cfg.effect;
  const dur = deckAnimDuration(cfg);
  const play = cfg.play || "once";
  const target = objEl.querySelector(".deck-text") || objEl;
  const split = DECK_SPLIT_EFFECTS.includes(effect);

  if (split) {
    const original = target.innerHTML;
    const mode = effect === "type-on" || effect === "character-cascade" ? "char" : "word";
    const cls = effect === "line-reveal" ? "anim-line" : mode === "word" ? "anim-word" : "anim-char";
    deckSplitTextNodes(target, mode, cls);
    target.classList.add("anim-" + effect);
    target.querySelectorAll("." + cls).forEach((part) => {
      part.style.animationDuration = dur + "s";
      part.style.animationIterationCount = play === "loop" ? "infinite" : play === "alternate" ? "2" : "1";
      part.style.animationDirection = play === "alternate" ? "alternate" : "normal";
    });
    let done = false;
    const clean = () => {
      if (done) return;
      done = true;
      target.classList.remove("anim-" + effect);
      target.innerHTML = original;
    };
    if (!(opts.persist && play === "loop")) setTimeout(clean, dur * 1000 + 220);
    return clean;
  }

  objEl.classList.add("anim", "anim-" + effect);
  objEl.style.setProperty("--dur", dur + "s");
  objEl.style.animationIterationCount = play === "loop" ? "infinite" : play === "alternate" ? "2" : "1";
  objEl.style.animationDirection = play === "alternate" ? "alternate" : "normal";
  let done = false;
  const clean = () => {
    if (done) return;
    done = true;
    objEl.classList.remove("anim", "anim-" + effect);
    objEl.style.animationIterationCount = "";
    objEl.style.animationDirection = "";
  };
  if (!(opts.persist && play === "loop")) setTimeout(clean, dur * 1000 + 220);
  return clean;
}

function deckAnimateObjects(root, cfg, opts = {}) {
  if (!root || !cfg || !cfg.effect || cfg.effect === "none") return;
  root.querySelectorAll(".deck-object").forEach((el) => deckApplyAnimation(el, cfg, opts));
}

/* Non-fade transitions (slide / zoom / wipe / dissolve) animate the whole
   stage; fade runs through the normal text fade, dissolve crossfades. */
function deckApplyTransitionEffect(trans) {
  const host = qs("#out-body .out-deck");
  if (!host || !trans || !trans.duration) return;
  if (!["dissolve", "slide", "zoom", "wipe"].includes(trans.type)) return;
  const token = String((Number(host.dataset.transToken) || 0) + 1);
  host.dataset.transToken = token;
  host.classList.add("trans-" + trans.type);
  host.style.setProperty("--tdur", trans.duration + "ms");
  setTimeout(() => {
    if (host.dataset.transToken !== token) return;
    host.classList.remove("trans-" + trans.type);
    host.style.removeProperty("--tdur");
  }, trans.duration + 120);
}

function miniHTML(slide, tCtx) {
  /* A slide made in the Deck Editor is drawn from its own objects, so the
     card is a true miniature of the projector instead of a text-only guess. */
  if (slide && slide.deck && Array.isArray(slide.deck.objects)) {
    return `<div class="mini">${deckMiniHTML(slide.deck, slide.background)}</div>`;
  }
  /* the mini is a portrait of what the operator is looking at, so it reads
     the staged deck while one is waiting in preview. Cached group previews
     pass their own context (GET /deck never carries a background), which
     falls back to whatever background is on screen. */
  const t = tCtx || target() || state;
  const kind = t.source_kind;
  const scriptureMini = scriptureLikeNow(t);
  const key = scriptureMini ? "bible" : kind;
  const p = miniPrefs || {};
  /* Scripture follows the Scripture Formatting panel, never a per-slide look
     saved in the past. */
  const look = scriptureMini ? {} : slide.look || {};
  const hasWords = !!((slide.lines || []).length || (slide.verses || []).length);
  /* a blank slide carries the song's backdrop (its deck's first painted
     slide), so the BLANK card previews what the projector will show */
  const deckBg = ((t.deck && t.deck.slides) || []).find((s) => s.background)?.background || null;
  const bg = slide.background || t.background || (slide.blank ? deckBg : null) || null;
  /* a picture that IS the slide (imported PowerPoint) is shown whole */
  const own = !!(slide.background && !hasWords && !slide.blank);
  const fit = own || kind === "video" ? "contain" : "cover";

  /* the slide's own background paint (solid/gradient), fit and adjustment
     ride in its look, exactly as the projector draws them */
  const lookFit = slideBgFitCss(look.bgfit);
  const filt = slideBgFilterCss(look.bgadj);
  const filtStyle = filt !== "none" ? `filter:${filt};` : "";
  const customBg = !bg ? cssFragmentOk(look.bgg, 320) || safeColor(look.bgc) || "" : "";
  let layer = "";
  if (bg && bg.media_type === "video") {
    layer = `<video src="${esc(bg.url)}#t=0.5" preload="metadata" muted playsinline tabindex="-1"
      style="position:absolute;left:0;top:0;width:100%;height:100%;object-fit:${lookFit || fit};${filtStyle}"></video>`;
  } else if (bg) {
    layer = `<div style="position:absolute;left:0;top:0;width:100%;height:100%;background:#000 url('${esc(bg.url)}') center/${lookFit || fit} no-repeat;${filtStyle}"></div>`;
  } else if (customBg) {
    layer = `<div style="position:absolute;left:0;top:0;width:100%;height:100%;background:${customBg};${filtStyle}"></div>`;
  }

  let words = "";
  let fitAttrs = "";
  if (!slide.blank && hasWords) {
    const num = (v, lo, hi) => (Number(v) >= lo && Number(v) <= hi ? Number(v) : 0);
    const max = num(look.bs, 12, 500) || effectiveFontSize();
    const pos = ["top", "center", "bottom"].includes(look.pos)
      ? look.pos
      : t.text_position || (prefsTextPositions || {})[key] || "center";
    const align = ["left", "center", "right", "justify"].includes(look.align)
      ? look.align
      : (prefsTextAligns || {})[key] || "center";

    const baseLh = kind === "scripture" ? 1.5 : 1.42;
    /* exactly the fallback the output uses: this slide's spacing, then the
       Presentation setting for lyrics, then the stylesheet default */
    const lh = Number(look.lh) || (kind === "lyric" ? prefsLineSpacing : 0) || baseLh;
    const placed = look.bx != null && look.by != null;
    const mm = (v, d) => {
      if (v === null || v === undefined || v === "") return d;
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : d;
    };
    const mt = mm(p.margin_top, DEFAULT_MARGIN);
    const mb = mm(p.margin_bottom, DEFAULT_MARGIN);
    const ml = mm(p.margin_left, DEFAULT_H_MARGIN);
    const mr = mm(p.margin_right, DEFAULT_H_MARGIN);
    const clean = (v) => String(v || "").replace(/["'\;{}<>]/g, "").trim();
    const lookFam = /^[^"'\;{}<>]{1,64}$/.test(String(look.font || "").trim())
      ? clean(look.font)
      : "";
    /* Scripture follows the Scripture Formatting panel for its typeface too:
       the mini previews must show the same font the projector will draw. */
    const fam = (scriptureMini && clean(p.scripture_font)) || lookFam || clean(p.font_body);
    const justify = { top: "flex-start", bottom: "flex-end" }[pos] || "center";
    const boxW = Number(look.bw) > 0 ? `width:${Number(look.bw)}%;max-width:none;` : "width:auto;max-width:62%;";
    const boxH = Number(look.bh) > 0 ? `height:${Number(look.bh)}%;` : "";
    const box = placed
      ? `left:${Number(look.bx)}%;top:${Number(look.by)}%;${boxW}${boxH}padding:0;--ln-w:100%;`
      /* top/bottom are a % of the stage height, left/right a % of its width —
         both follow --ar so the miniature keeps the projector's margins */
      : `left:0;top:0;width:1920px;height:${STAGE_H};padding:` +
        `calc(${mt} * 19.2px / var(--ar, 1.7778)) calc(${mr} * 19.2px) ` +
        `calc(${mb} * 19.2px / var(--ar, 1.7778)) calc(${ml} * 19.2px);`;
    const textStyle =
      `position:absolute;${box}display:flex;flex-direction:column;box-sizing:border-box;` +
      `justify-content:${justify};text-align:${align};` +
      `align-items:${align === "center" ? "center" : "stretch"};color:#fff;font-weight:700;` +
      `line-height:${lh};text-shadow:${shadowCss(p)};` +
      (fam ? `font-family:'${fam}',sans-serif;` : "");
    const tint = (c) => (safeColor(c) ? `color:${safeColor(c)};` : "");
    const px = (n) => `font-size:calc(var(--k,1)*${n}px);`;
    /* the reference line may be placed on its own (Settings ▸ Bible). The
       mini's stage is a flex column, so an explicit alignment also has to
       stretch the line — a shrink-wrapped box ignores text-align. */
    const headExplicit = !!prefsHeadAlign && prefsHeadAlign !== "inherit";
    const headAlign = headExplicit ? prefsHeadAlign : align;
    const headBox = headExplicit ? "align-self:stretch;" : "";
    let inner;
    if (slide.verses && slide.verses.length) {
      /* the reference line keeps the gold accent, exactly like the
         projector's own header */
      const verse = (v) =>
        `<span style="font-size:.55em;vertical-align:top;color:#ffd165;margin-right:.25em">${v.verse}</span>${esc(scriptureCaseText(v.text))}`;
      const headLine =
        `<div style="${headBox}${px(max * 0.62)}text-align:${headAlign};color:#ffd165;${prefsHeadPosition === "bottom" ? "margin-top:.4em" : "margin-bottom:.4em"};opacity:.92">${esc(slide.reference || t.title || "")}</div>`;
      const verseLine = `<div style="${px(max)}">${slide.verses.map(verse).join(" ")}</div>`;
      inner = prefsHeadPosition === "bottom" ? verseLine + headLine : headLine + verseLine;
    } else if (kind === "sermon") {
      const pointer = String(slide.reference || "").trim();
      const pointPx = num(look.ps, 12, 500) || Math.round(max * POINTER_RATIO);
      inner =
        (pointer
          ? `<div style="${px(pointPx)}${tint(look.pc)}font-weight:800">${esc(pointer)}</div>`
          : "") +
        `<div style="${px(max)}${tint(look.bc)}white-space:pre-wrap">${linesHTML(slide.lines || [])}</div>`;
    } else {
      /* the mini mirrors the projector. Only an explicit "no box on this
         slide" hides it: everything else in the look (the song's colour, its
         line spacing, the box colour) belongs to the SONG and must not switch
         the song's own box off. */
      const boxedMini = look.lnoff ? "" : look.lbg || "";
      inner = `<div style="${px(max)}${tint(look.bc)}${lyricLookStyle(look, max)}white-space:pre-wrap">${linesHTML(lyricCaseLines(slide.lines || [], look.case), boxedMini)}</div>`;
    }
    words = `<div class="mini-text" style="${textStyle}"><div class="mini-body" style="--k:1">${inner}</div></div>`;
    /* like the projector, bible passages and sermon slides shrink to fit */
    if ((slide.verses && slide.verses.length) || kind === "sermon") {
      if (!placed) fitAttrs = ` data-fit="1" data-max="${max}"`;
    }
  }
  const miniExtras = Array.isArray(look.boxes)
    ? look.boxes
        .map((b) => {
          const bs = b.style || {};
          const bSize = Number(bs.size) >= 12 ? Number(bs.size) : Number(look.bs) >= 12 ? Number(look.bs) : 96;
          const bColor = safeColor(bs.color) ? `color:${safeColor(bs.color)};` : "";
          const bFam = bs.font ? `font-family:'${bs.font}',sans-serif;` : "";
          return `<div class="ly-extra" style="left:${Number(b.bx) || 0}%;top:${Number(b.by) || 0}%;width:${Number(b.bw) || 60}%;height:${Number(b.bh) || 30}%;text-align:${["left", "center", "right", "justify"].includes(b.align) ? b.align : "center"};font-size:calc(var(--k,1)*${bSize}px);${bColor}${bFam}${bs.bold ? "font-weight:800;" : ""}${bs.italic ? "font-style:italic;" : ""}">${esc((b.lines || []).join("\n"))}</div>`;
        })
        .join("")
    : "";
  const isVideo = slide.kind === "video";
  return `<div class="mini${isVideo ? " chip-vid" : ""}"${fitAttrs}
      style="position:relative;width:100%;aspect-ratio:var(--ar, 16/9);overflow:hidden;background:#000;border-radius:6px;margin-top:6px">
      <div class="mini-stage" style="position:absolute;left:0;top:0;width:1920px;height:${STAGE_H};transform-origin:0 0;transform:scale(var(--ms,.2));overflow:hidden">${layer}${words}${miniExtras}</div>
      ${isVideo ? '<span class="chip-vid-badge"><svg viewBox="0 0 24 24" width="9" height="9" fill="currentColor" aria-hidden="true"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z"/></svg> Video</span>' : ""}
    </div>`;
}

function updateMiniScale(strip) {
  if (!strip) return;
  strip.querySelectorAll(".mini").forEach((mini) => {
    if (mini.clientWidth) mini.style.setProperty("--ms", String(mini.clientWidth / 1920));
  });
  fitDeckStages(strip);
}

/* shrink a bible / sermon mini until its words fit between the margins */
function fitMinis(strip) {
  strip.querySelectorAll(".mini[data-fit]").forEach((mini) => {
    const text = qs(".mini-text", mini);
    const body = qs(".mini-body", mini);
    if (!text || !body) return;
    const cs = getComputedStyle(text);
    const roomH =
      text.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    const roomW =
      text.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    if (roomH <= 0 || roomW <= 0) return;
    const fits = () => body.offsetHeight <= roomH && body.scrollWidth <= roomW + 1;
    const set = (k) => body.style.setProperty("--k", String(k));
    set(1);
    if (fits()) return;
    const max = Number(mini.dataset.max) || 48;
    let lo = Math.min(1, MIN_FIT_PX / max);
    let hi = 1;
    for (let i = 0; i < 9; i += 1) {
      const mid = (lo + hi) / 2;
      set(mid);
      if (fits()) lo = mid;
      else hi = mid;
    }
    set(lo);
    /* The first pass can be measured before fonts settle. Verify the final
       size and trim once more so the card never clips words the preview shows. */
    if (!fits()) {
      const scale = Math.min(
        1,
        roomH / Math.max(1, body.offsetHeight),
        roomW / Math.max(1, body.scrollWidth)
      );
      set(Math.max(0.1, lo * scale * 0.94));
    }
  });
}

/* The UP NEXT strip under the preview's transport: the next slide of the
   loaded deck, or the next item of the service once the deck ends. Cached on
   a signature so the once-a-second heartbeat never reloads a video thumb. */
function renderUpNext(t, slides, cur, total) {
  const host = qs("#up-next-body");
  if (!host) return;
  const next = slides[cur + 1];
  const nextItem = next ? null : neighbourItem(1);
  const sig = next
    ? `slide|${cur}|${total}|${next.reference || ""}|${(next.lines || []).join("\n")}|${(next.verses || []).map((v) => v.verse).join(",")}`
    : nextItem
      ? `item|${slLabel(nextItem)}`
      : "end";
  if (host.dataset.sig === sig) return;
  host.dataset.sig = sig;
  if (next) {
    host.innerHTML = `<div class="upnext-slide">${miniHTML(next, t)}</div>
      <div class="upnext-meta"><b>${esc(next.reference || t.title || "Next slide")}</b>
        <span>Slide ${cur + 2} of ${total}</span></div>`;
    updateMiniScale(host);
    fitMinis(host);
  } else if (nextItem) {
    host.innerHTML = `<div class="upnext-item">
      <span class="sl-ico k-${nextItem.type}" aria-hidden="true">${SL_ICON[nextItem.type] || ""}</span>
      <div><b>${esc(slLabel(nextItem))}</b><span>next in the Service List</span></div></div>`;
  } else {
    host.innerHTML = '<span class="hint">End of presentation</span>';
  }
}

function renderControl() {
  /* The stage shape can move on its own (Scripture may carry its own ratio),
     so the two screens are re-synced with every repaint of the rail. */
  applyScreenLayout(currentPrefs || miniPrefs);
  const staged = stagedDeck();
  const inPreview = staged !== null;
  const t = target() || state;
  const slides = vSlides();
  const total = vTotal();
  const loaded = t.source_kind !== "none" && (t.total || 0) > 0;

  if (staged) {
    /* a freshly staged deck starts the preview over at its first slide */
    const sig = `${staged.source_kind}|${staged.source_id}|${staged.title}|${staged.total}`;
    if (sig !== stagedSig) {
      stagedSig = sig;
      stagedIndex = staged.slide_index || 0;
    }
    if (stagedIndex === null || stagedIndex >= total) {
      stagedIndex = Math.max(0, Math.min(Math.max(total - 1, 0), staged.slide_index || 0));
    }
  } else {
    stagedSig = null;
    /* a staged slide that is gone, or has become the live one, is no longer staged */
    if (stagedIndex !== null && (stagedIndex >= total || stagedIndex === vIndex())) {
      stagedIndex = null;
    }
  }
  const cur = vIndex();

  setText(qs("#now-title"), loaded ? refWithVersion(t.title) : "Nothing loaded");
  const KIND_LABEL = { lyric: "Lyrics", sermon: "PowerPoint", scripture: "Scripture", video: "Video", image: "Image" };
  const kindLabel = t.source_kind === "sermon" && scriptureDeck(t)
    ? "Scripture"
    : KIND_LABEL[t.source_kind] || t.source_kind;
  setText(qs("#now-kind"), loaded
    ? kindLabel +
      (state.blank ? " · Background" : "") +
      (state.clear ? " · Clear" : "") +
      (inPreview ? " · Preview" : "")
    : "Idle");
  setText(qs("#now-index"), loaded
    ? `slide ${cur + 1} / ${total}` + (inPreview ? " · preview only" : "")
    : "Add items to the Service Setlist, then press Next");

  /* speaker notes for this slide — control screen only, never projected */
  const currentSlide = slides[cur];
  const notes = qs("#now-notes");
  setText(notes, currentSlide && currentSlide.notes ? currentSlide.notes : "");
  notes.hidden = !notes.textContent;
  /* the transport steers what is actually on the projector, so while a deck
     waits in preview the bar follows the live slide, not the staged one */
  const liveSlides = (state && state.deck && state.deck.slides) || [];
  renderVideoControls(inPreview ? liveSlides[state.slide_index] : currentSlide);

  /* the preview rail's own transport mirrors the two toggles */
  const logoOn = logoWanted();
  const railBlankBtn = qs("#rail-blank");
  if (railBlankBtn) railBlankBtn.classList.toggle("on", logoOn);
  const railCCBtn = qs("#rail-cc");
  /* lit while the words are hidden and it is not the logo showing — the
     logo state belongs to the button beside it, so never both at once */
  if (railCCBtn) railCCBtn.classList.toggle("on", (state.blank || state.clear) && !logoOn);
  const goLiveBtn = qs("#btn-golive");
  if (goLiveBtn) {
    const canGoLive = isStaged() || stagedIndex !== null;
    goLiveBtn.disabled = !canGoLive;
    goLiveBtn.title = canGoLive
      ? "Put the preview on the projector (Enter)"
      : "Nothing staged yet — preview a slide first";
  }

  /* the LIVE bar over the big screen follows the projector, not the preview */
  const liveBar = qs("#rail-live-bar");
  if (liveBar) {
    const liveLoaded = (state.total || 0) > 0 && state.source_kind !== "none";
    const onAir = liveLoaded && !state.blank;
    liveBar.classList.toggle("on", onAir);
    const endBtn = qs("#rail-end-live");
    if (endBtn) endBtn.disabled = !onAir;
  }

  /* Prev / Next cross items too: the end of one item hands over to the next
     (or back to the previous) item of the Service Setlist. With nothing
     loaded, Next starts the service at its first item. */
  qs("#btn-prev").disabled = !((loaded && cur > 0) || neighbourItem(-1));
  qs("#btn-next").disabled = !((loaded && cur < total - 1) || neighbourItem(1));

  /* the Service Setlist rows (slide counts + the "On screen" marker follow
     whatever deck is loaded) and the selected item's slide cards */
  renderSetlist();
  renderGroups();

  /* preview screen: shows the staged slide, or follows the live one */
  syncPreview(previewVirtualIndex());
  renderUpNext(t, slides, cur, total);
  /* the Preview monitor itself says when something is waiting behind it */
  const previewCard = qs("#preview-card");
  if (previewCard) previewCard.classList.toggle("staging", inPreview);
  const slidesMode = qs("#slides-mode");
  if (slidesMode) {
    slidesMode.hidden = !inPreview && stagedIndex === null;
    setText(slidesMode, inPreview
      ? "Preview only — press Go Live to project"
      : stagedIndex !== null
        ? `Slide ${stagedIndex + 1} staged`
        : "");
  }

  /* background selector: it edits the deck waiting in preview, else the live
     one — the projector is only touched by Go Live */
  const bgPick = inPreview ? staged.background : state.background;
  const bgSelect = qs("#bg-select");
  bgSelect.value = bgPick ? String(bgPick.id) : "";
  syncBgStrip();
  syncBgTransparentBtn();
  const shownSlide = currentSlides()[state.slide_index];
  const ownBg = shownSlide && shownSlide.background;
  qs("#bg-hint").textContent = t.deck && t.deck.transparent
    ? "Transparent — every slide of this song shows no background."
    : ownBg && (!bgPick || ownBg.id !== bgPick.id)
    ? "This slide's own background (set in Edit) is shown instead."
    : bgPick
      ? bgPick.media_type === "image"
        ? `${bgPick.speed}s zoom · ${bgPick.loop ? "loops while live" : "static image"}`
        : `${bgPick.speed}x playback · ${bgPick.loop ? "repeats forever" : "plays once"}`
      : "";
  updateBgCard();
}

/* slide tools (right-click menu: move, delete) work on a sermon deck or a
   queue of videos — the two live-only lists the operator builds up. They
   edit the deck on the projector, so they stay off while a different deck
   waits in preview (reordering happens in the source editor instead). */
function slideToolsOn() {
  return !!state && !isStaged() && (state.source_kind === "sermon" || state.source_kind === "video");
}

/* The Edit dialog and the per-slide background picker work on WHICHEVER deck
   is on screen — the preview copy while one waits in preview, the live row
   otherwise — so a slide can be tidied up before Go Live just as well as
   after it. */
function slideEditOn() {
  const t = target() || state;
  /* scripture joins them: a Bible slide gets the same view options (font,
     size, position, background, line spacing) — only its wording is fixed */
  return !!t && ["sermon", "video", "lyric", "scripture"].includes(t.source_kind);
}

/* The Deck Editor owns a slide's design: its per-card Edit button appears
   only on a SLIDE deck (a custom presentation), never on a song / passage. */
function deckEditOn() {
  const t = target() || state;
  return isCustomDeck(t) && currentSlides().length > 0;
}

/* centre-column clicks (delegated, survives re-renders). Order matters:
   slide delete → group buttons → group header cue → slide chips */
const onGroupsClick = async (evt) => {
  /* Scripture preview panel: Go Live commits the passage waiting in preview */
  const goLiveBtn = evt.target.closest("[data-scripture-go-live]");
  if (goLiveBtn) {
    if (!goLiveBtn.disabled) goLive();
    return;
  }
  /* the two per-card buttons: Edit slide / Set Slide Background */
  const chipAct = evt.target.closest("[data-chip-act]");
  if (chipAct) {
    const chip = chipAct.closest(".slide-chip");
    if (!chip) return;
    const real = realSlideIndex(Number(chip.dataset.index));
    if (real < 0 || real >= currentSlides().length) return;
    if (chipAct.dataset.chipAct === "song") {
      const now = target() || state;
      if (now && now.source_kind === "lyric") {
        try {
          const song = await TPH.get(`/api/lyrics/${now.source_id}`);
          openLyricEditor(song, (saved) => afterEdit("lyric", saved), real);
        } catch (error) {
          fail(error);
        }
      }
    }
    else if (chipAct.dataset.chipAct === "edit") openDeckEditor(real);
    else if (chipAct.dataset.chipAct === "bg") openSlideBgPicker(real);
    return;
  }

  const del = evt.target.closest("[data-del]");
  if (del) {
    const index = Number(del.dataset.del) - (leadBlank() ? 1 : 0); /* position in the real deck */
    if (currentSlides().length <= 1) {
      return toast("A presentation needs at least one slide.", "error");
    }
    if (!(await confirmBox(`Remove slide ${index + 1} from what is live?\nThe saved presentation is not changed.`))) {
      return;
    }
    try {
      takeState(await TPH.del(`/api/present/slides/${index}`));
      render();
      toast("Slide removed.");
    } catch (error) {
      fail(error);
    }
    return;
  }

  /* the buttons on a group header (stage / edit / reorder / remove) */
  const btn = evt.target.closest("[data-sl]");
  if (btn) {
    const groupEl = btn.closest(".sl-group");
    if (groupEl && !btn.disabled) groupAction(btn.dataset.sl, Number(groupEl.dataset.idx));
    return;
  }

  /* the rest of the group header = stage that item on its first slide */
  const head = evt.target.closest(".slg-head");
  if (head) {
    const groupEl = head.closest(".sl-group");
    const item = groupEl ? slLoad().items[Number(groupEl.dataset.idx)] : null;
    if (item) cueItem(item, "first");
    return;
  }

  const chip = evt.target.closest(".slide-chip");
  if (!chip) return;
  /* Ctrl/Cmd+Click marks the card for the floating background panel's
     "Selected Slides" scope; a plain click drops the marks again. */
  if (evt.ctrlKey || evt.metaKey) {
    evt.preventDefault();
    const marked = Number(chip.dataset.index);
    if (marked >= leadBlank()) toggleSlideSelection(marked);
    const panel = qs("#slide-bg-float");
    if (panel && panel._paintScope) panel._paintScope();
    return;
  }
  clearSlideSelection();
  const groupEl = chip.closest(".sl-group");
  const index = Number(chip.dataset.index);
  const isActive = !!(groupEl && groupEl.classList.contains("active"));

  if (!isActive) {
    /* a slide of ANOTHER item: stage that item and land on this slide —
       the projector keeps exactly what it has until Go Live */
    const item = groupEl ? slLoad().items[Number(groupEl.dataset.idx)] : null;
    if (!item) return;
    if (item.type === "lyric") {
      /* songs have no stage preview: load it live and land on the slide */
      cueItem(item, index);
      return;
    }
    cueItem(item, index);
    return;
  }

  /* songs never stage a single slide: clicking one puts it on the
     projector immediately (the operator asked for the song live) */
  const now = target() || state;
  if (now && now.source_kind === "lyric") {
    stagedIndex = null;
    goVirtual(index);
    return;
  }

  if (isStaged()) {
    /* the whole deck is only in preview: clicking just moves the preview
       position, nothing is sent anywhere */
    stagedIndex = index;
    renderControl();
    return;
  }
  if (!stageMode) {
    stagedIndex = null;
    goVirtual(index);
    return;
  }
  /* stage it: it shows in the preview, the projector stays as it is */
  stagedIndex = index === vIndex() ? null : index;
  renderControl();
};
on("#slides-view", "click", onGroupsClick);

/* double-click a slide = stage it and go live in one move. It only commits
   when the cue really worked — a failed load (or a countdown, which is an
   overlay) leaves the previously staged deck alone. */
const onGroupsDblclick = async (evt) => {
  if (evt.target.closest("[data-del]") || evt.target.closest("[data-sl]")) return;
  const chip = evt.target.closest(".slide-chip");
  if (!chip || !stageMode) return;
  const groupEl = chip.closest(".sl-group");
  const index = Number(chip.dataset.index);
  const isActive = !!(groupEl && groupEl.classList.contains("active"));
  /* a song's single click is already live: never fall back to staging it */
  const now = target() || state;
  const item = groupEl ? slLoad().items[Number(groupEl.dataset.idx)] : null;
  if ((isActive && now && now.source_kind === "lyric") || (!isActive && item && item.type === "lyric")) return;
  if (isActive) {
    stagedIndex = index;
    goLive();
    return;
  }
  if (!item) return;
  const ok = await cueItem(item, index);
  if (ok) goLive();
};
on("#slides-view", "dblclick", onGroupsDblclick);

/* ============================================================ slide tools
   Right-click a slide card: edit its heading, words and position, move it
   earlier / later, or delete it.
   Everything here changes the LIVE deck only - the saved song, sermon or
   passage is untouched, and Go Live again restores the original. */

/* cards include the extra "Blank" card in front of a song */
const realSlideIndex = (virtual) => virtual - (leadBlank() ? 1 : 0);

function injectSlideToolStyles() {
  if (qs("#slide-tool-styles")) return;
  const style = document.createElement("style");
  style.id = "slide-tool-styles";
  style.textContent = `
    /* body:not(.output) > * in app.css forces position:relative on every
       direct child of <body>, and its specificity beats a plain .slide-menu —
       so name the body child explicitly to keep the menu a real popup.
       width:max-content too: the buttons are width:100%, which against an
       auto-width fixed box resolves to the whole viewport. */
    body:not(.output) > .slide-menu { position: fixed; z-index: 300; min-width: 230px;
      width: max-content; padding: 4px;
      background: var(--panel-2, #1e222d); border: 1px solid var(--line, #2a3142);
      border-radius: 8px; box-shadow: 0 10px 28px rgba(0,0,0,.5); }
    .slide-menu button { display: block; width: 100%; text-align: left; background: transparent;
      border: 0; border-radius: 6px; color: var(--text, #e6e8ee); padding: 8px 10px;
      font: inherit; font-size: 13px; cursor: pointer; }
    .slide-menu button:hover:not(:disabled) { background: rgba(255,255,255,.09); }
    .slide-menu button:disabled { opacity: .4; cursor: default; }
    .slide-menu hr { border: 0; border-top: 1px solid var(--line, #2a3142); margin: 4px 2px; }

    /* right-click > "Set background": the library as a thumbnail grid */
    .bg-pick-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
      gap: 10px; max-height: 56vh; overflow-y: auto; padding: 2px; }
    .bg-pick { display: grid; gap: 6px; padding: 8px; text-align: left; cursor: pointer;
      background: var(--panel-2, #191d26); border: 1px solid var(--line, #2a3142);
      border-radius: 8px; color: inherit; font: inherit; }
    .bg-pick:hover { border-color: #3d4a63; }
    .bg-pick[aria-current] { border-color: #f0b429; box-shadow: 0 0 0 1px #f0b429 inset; }
    .bg-pick .thumb { width: 100%; height: 84px; }
    .bg-pick .thumb.video { display: grid; place-items: center; font-size: 24px; color: var(--muted, #9aa3b5); }
    .bg-pick-name { font-size: 12.5px; line-height: 1.3; overflow: hidden;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
`;
  document.head.appendChild(style);
}

function closeSlideMenu() {
  const menu = qs("#slide-menu");
  if (menu) menu.remove();
}

function openSlideMenu(x, y, real) {
  closeSlideMenu();
  const total = currentSlides().length;
  const tools = slideToolsOn(); /* move / delete: sermons and video queues only */
  const menu = document.createElement("div");
  menu.id = "slide-menu";
  menu.className = "slide-menu";
  const isSlide = isCustomDeck(target());
  /* Scripture slides are not edited in the Deck Editor: their wording is fixed */
  const canEditSlide = isSlide && !slideIsScripture(currentSlides()[real]);
  if (!canEditSlide && !tools) return; /* nothing for this slide to offer */
  menu.innerHTML = `
    ${canEditSlide ? '<button type="button" data-m="edit"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/></svg> Open in Deck Editor…</button>' : ""}
    ${tools
      ? `${canEditSlide ? "<hr>" : ""}<button type="button" data-m="earlier" ${real <= 0 ? "disabled" : ""}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg> Move earlier</button>
    <button type="button" data-m="later" ${real >= total - 1 ? "disabled" : ""}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg> Move later</button>
    <hr>
    <button type="button" data-m="delete" ${total <= 1 ? "disabled" : ""}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg> Delete slide</button>`
      : ""}`;
  menu.addEventListener("click", (evt) => {
    const item = evt.target.closest("[data-m]");
    if (!item || item.disabled) return;
    closeSlideMenu();
    const act = item.dataset.m;
    if (act === "edit") openDeckEditor(real);
    if (act === "earlier") moveLiveSlide(real, real - 1);
    if (act === "later") moveLiveSlide(real, real + 1);
    if (act === "delete") deleteLiveSlide(real);
  });
  document.body.appendChild(menu);
  /* keep the menu fully on screen */
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`;
}

async function moveLiveSlide(from, to) {
  if (!slideToolsOn()) return;
  const total = currentSlides().length;
  const target = Math.max(0, Math.min(to, total - 1));
  if (from < 0 || from >= total || from === target) return;
  try {
    stagedIndex = null;
    takeState(await TPH.post("/api/present/slides/move", { from_index: from, to_index: target }));
    render();
  } catch (error) {
    fail(error);
  }
}

async function deleteLiveSlide(real) {
  if (!slideToolsOn()) return;
  if (currentSlides().length <= 1) {
    return toast("A presentation needs at least one slide.", "error");
  }
  const custom = isCustomDeck(target() || state);
  const question = custom
    ? `Remove slide ${real + 1} from this presentation?`
    : `Remove slide ${real + 1} from what is live?\nThe saved presentation is not changed.`;
  if (!(await confirmBox(question))) return;
  try {
    takeState(await TPH.del(`/api/present/slides/${real}`));
    if (custom) removeCustomSlide(real);
    render();
    toast("Slide removed.");
  } catch (error) {
    fail(error);
  }
}

/* ==================================================== Deck Editor bridge
   The Deck Editor is where a slide's design lives. Instead of a second,
   simpler Edit dialog here, the Edit button hands the deck over through
   localStorage (both pages share the same origin), opens the editor in its
   own window, and the saved result comes straight back to the presentation
   panel and the live output. */
const DECK_BRIDGE_KEY = "tph-deck-bridge";
const DECK_BRIDGE_RESULT = "tph-deck-bridge-result";
const DECK_STORE_KEY = "slides.decks.v1";

function deckBridgeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
function deckBridgeRead(key) {
  try { return JSON.parse(window.localStorage.getItem(key) || "null"); } catch (error) { return null; }
}
function deckBridgeWrite(key, value) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (error) { toast("Could not hand the deck to the Deck Editor.", "error"); return false; }
}

function deckLinesOfHTML(html) {
  const box = document.createElement("div");
  box.innerHTML = String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(div|p|li|h[1-6])>/gi, "\n");
  const lines = box.textContent.replace(/\u00a0/g, " ").split("\n").map((line) => line.trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines;
}

/* A slide deck's slide object, with the editor's defaults for anything a
   hand-made (non-deck) slide does not have. */
function deckSlideShell(partial = {}) {
  return {
    id: deckBridgeId("slide"),
    background: "#ffffff",
    transition: { type: "inherit", duration: null },
    notes: "",
    animation: {
      mode: "in",
      in: { effect: "fade", speed: "medium", custom: "", play: "once" },
      out: { effect: "none", speed: "medium", custom: "", play: "once" },
      autoNext: 0,
    },
    objects: [],
    ...partial,
  };
}

function presentSlideToDeckSlide(slide) {
  if (slide && slide.deck && Array.isArray(slide.deck.objects)) {
    /* deckTransition belongs to the live output snapshot, not to the deck
       itself: the editor carries the deck-wide transition separately. */
    const source = { ...slide.deck };
    delete source.deckTransition;
    return deckSlideShell(JSON.parse(JSON.stringify({ ...source, id: slide.deck.id || deckBridgeId("slide") })));
  }
  const look = (slide && slide.look) || {};
  const heading = String((slide && slide.reference) || "").trim();
  const lines = slide && slide.verses && slide.verses.length
    ? slide.verses.map((verse) => `${verse.verse} ${verse.text}`)
    : (slide && slide.lines) || [];
  const html =
    (heading ? `<div style="font-weight:800;margin-bottom:.25em">${esc(heading)}</div>` : "") +
    lines.map((line) => `<div>${esc(line)}</div>`).join("");
  const style = {
    fontFamily: look.font || "Inter",
    fontSize: Number(look.bs) || 64,
    lineHeight: Number(look.lh) || 1.35,
    letterSpacing: 0,
    color: look.bc || "#1a1f36",
    textAlign: ["left", "center", "right", "justify"].includes(look.align) ? look.align : "center",
    vAlign: look.pos === "top" ? "top" : look.pos === "bottom" ? "bottom" : "middle",
    textTransform: "none",
    fontWeight: 400,
    fontStyle: "normal",
    textDecoration: "none",
    shadow: null,
    glow: null,
    outline: null,
    background: null,
  };
  const bgInfo = (slide && slide.background) || (state && state.background) || null;
  const media = bgInfo && bgInfo.url
    ? { kind: bgInfo.media_type === "video" ? "video" : "image", url: bgInfo.url, name: bgInfo.name || "" }
    : null;
  return deckSlideShell({
    background: media ? "#000000" : "#ffffff",
    bgMedia: media,
    notes: (slide && slide.notes) || "",
    objects: [{
      id: deckBridgeId("obj"),
      type: "text",
      x: 120,
      y: 240,
      w: 1040,
      h: 240,
      html,
      style,
    }],
  });
}

/* One Deck Editor slide → the slide shape the presentation stores. The whole
   design rides along under `deck`, so the output can draw it exactly. */
function deckSlideToPresentSlide(deckSlide, title, deckTransition) {
  const objects = Array.isArray(deckSlide.objects) ? deckSlide.objects : [];
  const lines = objects
    .filter((obj) => obj && obj.type === "text")
    .flatMap((obj) => deckLinesOfHTML(obj.html));
  return {
    kind: "sermon",
    reference: "",
    lines,
    /* /api/present/load reads custom slides as ``text`` (CustomSlideIn), not
       ``lines``: send both so a sync that reloads the deck keeps the words
       instead of rebuilding them empty. */
    text: lines.join("\n"),
    verses: [],
    notes: deckSlide.notes || "",
    look: {},
    deck: {
      id: deckSlide.id || "",
      objects,
      background: deckSlide.background,
      bgMedia: deckSlide.bgMedia || null,
      bgFit: deckSlide.bgFit || null,
      bgAdjust: deckSlide.bgAdjust || null,
      transition: deckSlide.transition || null,
      animation: deckSlide.animation || null,
      /* the deck-wide transition a slide inherits from the Deck Editor */
      deckTransition: deckTransition || null,
      notes: deckSlide.notes || "",
    },
    title: title || "",
  };
}

function deckSlidesForService(deck) {
  const slides = (deck && deck.slides) || [];
  const list = slides.map((slide) => deckSlideToPresentSlide(slide, deck.title, deck.transition));
  return list.length ? list : [{
    kind: "sermon", reference: "", lines: [], verses: [], notes: "", look: {},
    deck: { objects: [] }, title: (deck && deck.title) || "",
  }];
}

/* The Deck Editor opens over this page, the way the lyric editor does: a
   full-window layer with the editor inside, never a second window. The
   editor page talks back through postMessage (saved / close). */
function deckOverlay() {
  return document.getElementById("deck-editor-overlay");
}
function closeDeckOverlay() {
  const node = deckOverlay();
  if (node) node.remove();
}
function openDeckOverlay(url) {
  closeDeckOverlay();
  const layer = document.createElement("div");
  layer.className = "deck-overlay";
  layer.id = "deck-editor-overlay";
  const frame = document.createElement("iframe");
  frame.className = "deck-overlay-frame";
  frame.title = "Deck Editor";
  frame.src = url;
  frame.addEventListener("load", () => {
    try { frame.contentWindow.focus(); } catch (error) { /* cross-origin */ }
  });
  layer.appendChild(frame);
  document.body.appendChild(layer);
  return layer;
}

/* Open the Deck Editor for the slide on screen, or for a service item picked
   from the list (`item`). `newItem` starts a brand-new presentation item (the
   "+ Slide" action); a number opens that slide. */
async function openDeckEditor(options = {}) {
  const opts = typeof options === "object" ? options : {};
  const newItem = !!opts.newItem;
  const editItem = opts.item || null;
  const real = typeof options === "number" ? options : (Number(opts.slide) || 0);
  const t = target() || state;
  if (!t && !editItem) return;
  const service = slLoad();
  /* a brand-new presentation item is an add like any other: the working
     presentation needs its name before the editor even opens */
  if (newItem && !(await ensureServiceNamed())) return;
  const at = editItem ? service.items.indexOf(editItem) : (newItem ? -1 : activeItemIndex(service.items, t));
  const item = editItem || (at >= 0 ? service.items[at] : null);
  const deckId = (item && item.deckId) || deckBridgeId("deck");
  const itemId = item ? Number(item.id) : -Date.now();
  const title = editItem
    ? (item.title || "Untitled deck")
    : (t.title || (item && item.title) || "Untitled deck");
  /* a brand-new presentation starts empty; editing an existing one brings
     its slides (on screen, or the picked list item) over to the editor */
  const sourceSlides = editItem ? customSlides(item) : currentSlides();
  const slides = newItem ? [] : sourceSlides.map(presentSlideToDeckSlide);
  /* slides carry the deck-wide transition they inherited, so hand it back to
     the editor instead of dropping it on the way in */
  const inheritedTransition = !newItem
    ? sourceSlides.map((slide) => slide && slide.deck && slide.deck.deckTransition).find(Boolean)
    : null;
  const deck = {
    id: deckId,
    title: newItem ? "" : title,
    description: "",
    tags: [],
    slides: slides.length ? slides : [deckSlideShell()],
    transition: inheritedTransition || { type: "off", duration: 180 },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const token = deckBridgeId("bridge");
  const sent = deckBridgeWrite(DECK_BRIDGE_KEY, {
    token,
    deck,
    slide: newItem ? 0 : real,
    itemId,
    newItem: newItem || !item,
    title,
  });
  if (!sent) return;
  const url = `/deck?bridge=${encodeURIComponent(token)}&slide=${newItem ? 0 : real}`;
  /* Same window as the lyric editor: the deck page fills this one as an
     overlay, and its Save / Close come back through postMessage. */
  openDeckOverlay(url);
}

/* The Deck Editor saved: put its slides back into the presentation (and the
   setlist item that owns them) and draw the full design on the output. */
async function applyDeckBridgeResult() {
  const result = deckBridgeRead(DECK_BRIDGE_RESULT);
  if (!result || !result.deck || !Array.isArray(result.deck.slides)) return;
  const handoff = deckBridgeRead(DECK_BRIDGE_KEY);
  if (handoff && result.token && handoff.token !== result.token) return;
  try { window.localStorage.removeItem(DECK_BRIDGE_RESULT); } catch (error) { /* private mode */ }

  const deck = result.deck;
  const slides = deckSlidesForService(deck);
  const service = slLoad();
  let item = handoff
    ? service.items.find((entry) => entry && entry.type === "custom" && Number(entry.id) === Number(handoff.itemId))
    : null;
  if (!item && handoff && handoff.newItem) {
    /* joining the service list from the Deck Editor follows the same rule
       as every other add: name the presentation first (here the deck
       itself still previews when the naming is cancelled) */
    if (await ensureServiceNamed()) {
      const named = slLoad();
      service.name = named.name;
      service.date = named.date;
      item = { type: "custom", id: Number(handoff.itemId), title: deck.title || "Presentation", deckId: deck.id, slides };
      service.items.push(item);
    }
  } else if (item) {
    item.slides = slides;
    item.deckId = deck.id;
    if (deck.title) item.title = deck.title;
  }
  if (item) {
    slSave(service);
    renderSetlist();
    renderGroups();
  }
  /* The deck already on screen keeps its source (song, presentation,
     passage): replace only its slides. A brand-new presentation is loaded
     as a custom item instead. An edit made from the service list for an item
     that is not on screen updates the list only. */
  if (item && itemMatches(item, target())) {
    try {
      takeState(await TPH.put("/api/present/slides", { slides }));
      render();
      toast("Deck updated in the presentation panel.");
      return;
    } catch (error) {
      fail(error);
    }
  }
  if (handoff && handoff.newItem) {
    await loadDeck(
      { kind: "custom", sermon_id: item ? item.id : -Date.now(), slides },
      /* a brand-new presentation waits in Preview */
      { stage: true }
    );
  }
  toast("Deck updated in the presentation panel.");
}

/* A deck was saved in the editor while a service item links to it: rebuild
   that item (and the deck on screen) from the saved deck. */
function syncDeckItemsFromLibrary() {
  let decks = [];
  try { decks = JSON.parse(window.localStorage.getItem(DECK_STORE_KEY) || "[]"); } catch (error) { return; }
  if (!Array.isArray(decks)) return;
  const service = slLoad();
  let touched = null;
  service.items.forEach((item) => {
    if (!item || item.type !== "custom" || !item.deckId) return;
    const deck = decks.find((entry) => entry && entry.id === item.deckId);
    if (!deck) return;
    /* Only rebuild when the deck actually changed. The saved deck bumps
       updatedAt on every Save, so a stale copy is refreshed, while edits
       made to this one service item on the control screen survive a reload. */
    const stamp = Number(deck.updatedAt) || 0;
    if (stamp && Number(item.deckUpdatedAt) >= stamp) return;
    item.slides = deckSlidesForService(deck);
    item.deckUpdatedAt = stamp;
    if (deck.title) item.title = deck.title;
    touched = item;
  });
  if (!touched) return;
  slSave(service);
  renderSetlist();
  renderGroups();
  const now = target();
  if (now && Number(now.source_id) === Number(touched.id)) {
    loadDeck({ kind: "custom", sermon_id: touched.id, slides: touched.slides }, { stage: isStaged() });
  }
}

/* Save the dialog's background / line spacing with the song or sermon, so
   Go Live brings them back instead of the old look. Only the keys in
   `changes` are touched — the rest of the saved item is sent back as-is. */
async function persistSlideLook(kind, index, changes) {
  const t = target() || state;
  const id = t && t.source_id;
  if (!id || !Object.keys(changes).length) return;
  if (kind === "lyric") {
    /* one look for the whole song — the lyric PATCH replaces every field */
    const song = await TPH.get(`/api/lyrics/${id}`);
    /* an old song can carry 6+ lines a slide; today's cap is 5 */
    if (Number(song.lines_per_slide) > 5) song.lines_per_slide = 5;
    await TPH.patch(`/api/lyrics/${id}`, { ...song, ...changes });
    return;
  }
  if (kind === "sermon") {
    const data = await TPH.get(`/api/sermons/${id}`);
    const slides = data.slides || [];
    const deckSlide = currentSlides()[index];
    const matched = deckSlide ? sermonSlideFor(deckSlide, index, slides) : null;
    const at = matched ? slides.indexOf(matched) : -1;
    if (at < 0 || !slides[at]) return; /* can't tell which saved slide — leave it */
    Object.assign(slides[at], changes);
    await TPH.patch(`/api/sermons/${id}`, {
      title: data.title,
      speaker: data.speaker || null,
      text_size: data.text_size ?? null,
      slides,
    });
  }
}

/* ---- Set Slide Background: a floating panel -----------------------------
   Right-click / card button > "Set Slide Background…": give slides their own
   background, unique from the rest of the deck. Unlike the other dialogs this
   one FLOATS instead of going modal: the slide cards stay visible (and
   clickable) behind it, so "Selected Slides" can mean the cards marked with
   Ctrl+Click, and the panel itself can be dragged by its header.

   The choice is saved with the source so Go Live brings it back: a song
   keeps its pins in `slide_backgrounds` (slide index -> background id), a
   sermon already stores a background on each of its own slides. The song
   PATCH re-builds the live deck through refresh_live_deck, which applies
   every pin as it lays the slides out — so the deck copy and the saved
   pin end up on the same slide either way. */
let slideSelection = new Set(); /* virtual slide indexes marked for a bulk apply */
let slideSelKey = "";           /* which deck the marks belong to */

function clearSlideSelection() {
  slideSelection.clear();
  qsa("#slides-view .slide-chip.sel").forEach((chip) => chip.classList.remove("sel"));
}

function toggleSlideSelection(virtual) {
  if (slideSelection.has(virtual)) slideSelection.delete(virtual);
  else slideSelection.add(virtual);
  const chip = qs(`#slides-view .slide-chip[data-index="${virtual}"]`);
  if (chip) chip.classList.toggle("sel", slideSelection.has(virtual));
}

function closeSlideBgPicker() {
  const panel = qs("#slide-bg-float");
  if (panel) panel.remove();
}

/* the real slide indexes a scope covers (the extra Blank card is not one) */
function slideBgScope(scope, anchor) {
  const total = currentSlides().length;
  const lead = leadBlank() ? 1 : 0;
  if (scope === "all") return Array.from({ length: total }, (_, i) => i);
  if (scope === "selected") {
    return [...slideSelection]
      .map((v) => v - lead)
      .filter((i) => i >= 0 && i < total)
      .sort((a, b) => a - b);
  }
  return anchor >= 0 && anchor < total ? [anchor] : [];
}

async function openSlideBgPicker(real) {
  const slide = currentSlides()[real];
  if (!slide) return;
  /* whichever deck is on screen — the preview copy, or the live row */
  const t = target() || state;
  const kind = t.source_kind;
  if (kind !== "lyric" && kind !== "sermon") return;
  closeSlideBgPicker();
  const backgrounds = await loadEditorBackgrounds();
  const panel = document.createElement("section");
  panel.id = "slide-bg-float";
  panel.className = "slide-bg-float";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Set Slide Background");
  panel.dataset.real = String(real);
  panel.dataset.scope = "this";
  panel.dataset.type = "video";
  panel.innerHTML = `
    <header class="sbf-head" data-sbf="drag">
      <h2>Set Slide Background</h2>
      <button type="button" class="sbf-close" data-sbf="close" aria-label="Close">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </header>
    <div class="sbf-body">
      <label class="sbf-field"><span>Background Type</span>
        <select data-sbf="type">
          <option value="video">Video (MP4, WebM, MOV)</option>
          <option value="image">Image (JPG, PNG, GIF)</option>
        </select>
      </label>
      <div class="sbf-label" data-sbf="kind-label">Video</div>
      <div class="sbf-actions">
        <button type="button" class="btn primary small" data-sbf="library">Choose Video from Library</button>
        <button type="button" class="btn small" data-sbf="local">Browse Local Media</button>
        <button type="button" class="btn small ghost" data-sbf="clear">Clear</button>
      </div>
      <p class="hint" data-sbf="hint">Only videos are shown.</p>
      <div class="sbf-preview" data-sbf="preview"><div class="sbf-empty">Pick a background to preview it.</div></div>
      <div class="sbf-library" data-sbf="list" hidden></div>
      <input type="file" data-sbf="file" accept="video/*" hidden>
    </div>
    <footer class="sbf-foot">
      <div class="sbf-foot-head"><span>Apply To</span><span class="hint" data-sbf="scope-label"></span></div>
      <div class="sbf-foot-row">
        <div class="sbf-scopes">
          <button type="button" data-scope="this" class="on">This Slide</button>
          <button type="button" data-scope="selected">Selected Slides</button>
          <button type="button" data-scope="all">All Slides</button>
        </div>
        <button type="button" class="btn primary" data-sbf="apply">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 12.5 5 5L20 6.5"/></svg>
          Apply
        </button>
      </div>
    </footer>`;
  document.body.appendChild(panel);
  /* float it over the top-right corner of the Slides card */
  const card = qs(".slides-card");
  const at = card ? card.getBoundingClientRect() : { right: window.innerWidth - 20, top: 80 };
  const width = Math.min(430, window.innerWidth - 24);
  panel.style.width = `${width}px`;
  panel.style.left = `${Math.max(12, Math.min(at.right - width - 16, window.innerWidth - width - 12))}px`;
  panel.style.top = `${Math.max(12, at.top + 8)}px`;

  const find = (name) => qs(`[data-sbf="${name}"]`, panel);
  const list = find("list");
  const preview = find("preview");
  let picked = slide.background && slide.background.url ? slide.background : null;

  const typeLabel = () => (panel.dataset.type === "image" ? "Image" : "Video");
  const paintType = () => {
    const image = panel.dataset.type === "image";
    find("kind-label").textContent = typeLabel();
    find("library").textContent = `Choose ${typeLabel()} from Library`;
    find("hint").textContent = `Only ${image ? "images" : "videos"} are shown.`;
    find("file").accept = image ? "image/*" : "video/*";
    paintList();
  };
  const paintPreview = () => {
    if (!picked) {
      preview.innerHTML = '<div class="sbf-empty">Pick a background to preview it.</div>';
      return;
    }
    if (!picked.url) {
      preview.innerHTML = '<div class="sbf-empty">No background — this slide follows the service background.</div>';
      return;
    }
    preview.innerHTML = picked.media_type === "video"
      ? `<video controls preload="metadata" src="${esc(picked.url)}"></video>`
      : `<img src="${esc(picked.url)}" alt="">`;
  };
  const paintList = () => {
    if (list.hidden) return;
    const image = panel.dataset.type === "image";
    const rows = backgrounds.filter((bg) => bg.media_type === (image ? "image" : "video"));
    list.innerHTML = rows.length
      ? rows
          .map(
            (bg) => `
        <button type="button" class="sbf-bg${picked && picked.id === bg.id ? " on" : ""}" data-bg-id="${bg.id}" title="${esc(bg.name)}">
          ${bg.media_type === "video"
            ? `<video class="thumb" data-src="${esc(bg.url)}#t=0.5" preload="metadata" muted playsinline></video>`
            : `<img class="thumb" src="${esc(bg.url)}" alt="" loading="lazy" decoding="async">`}
          <span>${esc(bg.name)}</span>
        </button>`
          )
          .join("")
      : '<p class="hint" style="margin:0">Nothing of this type in the library yet.</p>';
    /* video tiles fetch their frame only as they scroll into view */
    watchThumbs(list);
  };
  const paintScope = () => {
    const scope = panel.dataset.scope;
    const count = slideBgScope(scope, real).length;
    find("scope-label").textContent = scope === "all"
      ? `All ${count} slide${count === 1 ? "" : "s"}`
      : scope === "selected"
        ? `${count} selected slide${count === 1 ? "" : "s"}`
        : `Slide ${real + 1}`;
    qsa("[data-scope]", panel).forEach((btn) => btn.classList.toggle("on", btn.dataset.scope === scope));
  };
  panel._paintScope = paintScope; /* the slides click handler updates the count */

  const applyPicked = async () => {
    if (!picked) return toast("Pick a background first.", "error");
    const indexes = slideBgScope(panel.dataset.scope, real);
    if (!indexes.length) {
      return toast(
        panel.dataset.scope === "selected"
          ? "Select slides first (Ctrl+Click a slide card)."
          : "There is no slide to apply this to.",
        "error"
      );
    }
    const bgId = picked.id === 0 ? 0 : typeof picked.id === "number" ? picked.id : 0;
    if (picked.id !== 0 && !bgId) return toast("That background is no longer in the library.", "error");
    try {
      for (const index of indexes) {
        /* take the returned state so the cards (and the projector sync)
           show the new background the moment Apply lands, not a
           heartbeat later */
        const updated = await TPH.patch(`/api/present/slides/${index}`, {
          background_id: bgId,
          unique_background: true,
          ...(kind === "lyric" ? { deck_only: false } : {}),
        });
        if (updated && updated.deck) takeState(updated);
        if (!persistCustomSlide({ background_id: bgId || null }, index)) {
          persistSlideOverride(index, { background_id: bgId || null });
          if (kind === "sermon") await persistSlideLook("sermon", index, { background_id: bgId || null });
        }
      }
      closeSlideBgPicker();
      clearSlideSelection();
      render();
      toast(
        bgId
          ? `Background set on ${indexes.length} slide${indexes.length === 1 ? "" : "s"}.`
          : `Background cleared on ${indexes.length} slide${indexes.length === 1 ? "" : "s"}.`
      );
    } catch (error) {
      fail(error);
    }
  };

  paintType();
  paintPreview();
  paintScope();

  panel.addEventListener("click", (evt) => {
    const scopeBtn = evt.target.closest("button[data-scope]");
    if (scopeBtn) {
      panel.dataset.scope = scopeBtn.dataset.scope;
      paintScope();
      return;
    }
    const tile = evt.target.closest("[data-bg-id]");
    if (tile) {
      picked = backgrounds.find((bg) => String(bg.id) === tile.dataset.bgId) || null;
      paintList();
      paintPreview();
      return;
    }
    const act = evt.target.closest("[data-sbf]");
    if (!act) return;
    const what = act.dataset.sbf;
    if (what === "close") return closeSlideBgPicker();
    if (what === "library") {
      list.hidden = !list.hidden;
      paintList();
      return;
    }
    if (what === "local") return find("file").click();
    if (what === "clear") {
      picked = { id: 0, name: "None", media_type: "image", url: "" };
      paintPreview();
      return;
    }
    if (what === "apply") return applyPicked();
  });

  find("type").addEventListener("change", (evt) => {
    panel.dataset.type = evt.target.value;
    picked = null;
    paintType();
    paintPreview();
  });

  /* a file from this computer joins the library first, so it can be applied
     to every scope like any other background */
  find("file").addEventListener("change", async () => {
    const input = find("file");
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    try {
      const extra = { loop: "true" };
      if (file.type.startsWith("video/")) {
        const seconds = await readVideoDuration(file);
        if (seconds) extra.duration = seconds;
      }
      const created = await TPH.postFile("/api/backgrounds", file, extra);
      editorBackgrounds = null; /* the library grew: reload it */
      const fresh = await loadEditorBackgrounds();
      picked = fresh.find((bg) => bg.id === created.id) || created;
      panel.dataset.type = picked.media_type === "video" ? "video" : "image";
      find("type").value = panel.dataset.type;
      paintType();
      paintPreview();
      toast(`Imported “${picked.name}”.`, "ok");
    } catch (error) {
      fail(error);
    }
  });

  /* drag the panel by its header */
  const head = find("drag");
  head.addEventListener("pointerdown", (evt) => {
    if (evt.target.closest("button")) return;
    const box = panel.getBoundingClientRect();
    const dx = evt.clientX - box.left;
    const dy = evt.clientY - box.top;
    head.setPointerCapture(evt.pointerId);
    const move = (moveEvt) => {
      panel.style.left = `${Math.max(4, Math.min(moveEvt.clientX - dx, window.innerWidth - panel.offsetWidth - 4))}px`;
      panel.style.top = `${Math.max(4, Math.min(moveEvt.clientY - dy, window.innerHeight - panel.offsetHeight - 4))}px`;
    };
    const up = () => {
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", up);
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
  });
}

function initSlideTools() {
  injectSlideToolStyles();

  /* right-click a card of the group on stage */
  document.addEventListener("contextmenu", (evt) => {
    const chip = evt.target.closest && evt.target.closest("#slides-view .slide-chip");
    if (!chip || !slideEditOn()) return closeSlideMenu();
    evt.preventDefault();
    closeSlideMenu();
    const real = realSlideIndex(Number(chip.dataset.index));
    if (real < 0 || real >= currentSlides().length) return; /* the Blank card */
    openSlideMenu(evt.clientX, evt.clientY, real);
  });
  document.addEventListener("click", (evt) => {
    if (!evt.target.closest("#slide-menu")) closeSlideMenu();
  });
  document.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape") closeSlideMenu();
  });
  window.addEventListener("blur", closeSlideMenu);
  window.addEventListener("resize", closeSlideMenu);
  document.addEventListener("scroll", closeSlideMenu, true);

  /* the Deck Editor runs inside this page: localStorage is how it hands a
     saved deck back, and how a deck saved from the library reaches a linked
     service item */
  window.addEventListener("storage", (evt) => {
    if (!evt) return;
    if (evt.key === DECK_BRIDGE_RESULT) applyDeckBridgeResult();
    else if (evt.key === DECK_STORE_KEY) syncDeckItemsFromLibrary();
    else if (evt.key === SL_KEY) {
      /* the Deck Editor (or another window) added something to the service */
      renderSetlist();
      renderGroups();
    }
  });

  /* the deck page inside the overlay reports its own Save / Close */
  window.addEventListener("message", (evt) => {
    if (evt.origin !== window.location.origin) return;
    const data = evt.data;
    if (!data || data.type !== "tph-deck-editor") return;
    if (data.action === "saved") {
      applyDeckBridgeResult();
      closeDeckOverlay();
    } else if (data.action === "close") {
      closeDeckOverlay();
    }
  });
}

/* the preview page listens for the slide the control screen has staged */
if (IS_PREVIEW) {
  window.addEventListener("message", (evt) => {
    if (evt.origin !== window.location.origin) return;
    if (!evt.data || evt.data.type !== "tph-preview") return;
    /* the Audience tile mirrors the live output: never let a staged slide
       override what the projector is showing */
    if (IS_LIVE_MON) return;
    previewIndex = Number.isInteger(evt.data.index) ? evt.data.index : null;
    previewBlank = !!evt.data.blank;
    previewCleared = !!evt.data.cleared;
    if (rawState) {
      takeState(rawState);
      render();
    }
  });
}

/* ================================================================= output */

/* ------------------------------------------------------------ logo screen */

function setLogo(logo) {
  const next = logo || null;
  const changed = (next && next.url) !== (logoInfo && logoInfo.url);
  logoInfo = next;
  if (changed) buildLogoLayer();
  refreshLogo();
}

function buildLogoLayer() {
  const layer = qs("#out-logo");
  if (!layer) return;
  layer.innerHTML = "";
  if (!logoInfo) return;
  if (logoInfo.media_type === "video") {
    const video = document.createElement("video");
    video.muted = true;
    video.setAttribute("playsinline", "");
    if (perfMode && !SOUND_OUT) {
      /* Performance mode: the monitors hold the logo's first frame — another
         looping decoder they do not need. */
      video.preload = "auto";
    } else {
      video.autoplay = true;
      video.loop = true;
    }
    video.src = logoInfo.url;
    layer.append(video);
  } else {
    const image = document.createElement("img");
    image.src = logoInfo.url;
    image.alt = "";
    layer.append(image);
  }
}

/* Should the projector be showing the logo screen right now? With a slide
   loaded the logo is the Clear screen (its own toggle); Blank instead
   hides the words over the song's own background. With nothing loaded the
   logo is the idle screen, shown unless the operator has blanked it. */
function logoWanted() {
  if (!state) return false;
  const slides = (state.deck && state.deck.slides) || [];
  const loaded = !!slides[state.slide_index];
  /* the lead blank slide (slide 0 + clear) shows the song's own backdrop
     with no words — it is not the logo screen */
  if (loaded && state.clear && state.slide_index === 0 && state.source_kind === "lyric") return false;
  return loaded ? !!state.clear : !state.blank;
}

/* The two output toggles, shared by the preview rail, the Audience tile's
   rail and the shortcuts — they used to be wired to each other's buttons.
   Logo Screen: with a slide loaded the logo IS the Clear screen; with
   nothing loaded the idle logo is simply "not blanked". CC: the words
   themselves — hidden over the song's own background, or shown again. */
function toggleLogoScreen() {
  if (!state) return;
  const slides = (state.deck && state.deck.slides) || [];
  const loaded = !!slides[state.slide_index];
  if (loaded) patch({ clear: !state.clear, blank: false });
  else patch({ blank: !state.blank, clear: false });
}

function toggleLyricsVisibility() {
  if (!state) return;
  const hidden = state.blank || state.clear;
  patch(hidden ? { blank: false, clear: false } : { blank: true, clear: false });
}

function logoShouldShow() {
  return !!(logoInfo && logoWanted());
}

function refreshLogo() {
  if (!IS_SCREEN) return;
  const show = logoShouldShow();
  document.body.classList.toggle("logo-on", show);
  /* A hidden logo is not "still running": stop its decoder, and start it
     again the moment the screen shows it. Monitors in performance mode keep
     their held still instead of playing it. */
  const video = document.querySelector("#out-logo video");
  if (!video) return;
  if (!show) {
    if (!video.paused) video.pause();
  } else if (!(perfMode && !SOUND_OUT) && video.paused) {
    video.play().catch(() => { /* still refused */ });
  }
}

/* The logo is a short looping animation and the projector plus the two
   monitor tiles each run their own decoder: left alone they drift apart, so
   the Audience tile showed a visibly different frame of the same 6-second
   loop than the Preview did (a crisp logo on one screen, a ghost of it on
   the other). Every output window therefore derives the playhead from the
   shared wall clock instead of from whenever it happened to start loading —
   no master to elect, and all three land on the same frame. A tile that is
   holding a still (performance mode) is left alone: it has no decoder to
   steer. */
function syncLogoVideo() {
  if (!document.body.classList.contains("output")) return;
  if (!document.body.classList.contains("logo-on")) return; /* hidden: nothing to sync */
  const video = document.querySelector("#out-logo video");
  if (!video || video.paused || video.seeking || !Number.isFinite(video.duration) || video.duration < 0.5) return;
  const expected = (Date.now() / 1000) % video.duration;
  if (Math.abs(video.currentTime - expected) <= 0.3) return; /* already on frame */
  try { video.currentTime = expected; } catch (error) { /* not ready yet */ }
}

/* Keep-alive for the projector's videos. When another window (the Stage
   Display opens fullscreen) covers or takes focus from the projector, the
   webview can pause its <video> elements and nothing restarts them — the
   logo loop and background loops then sit frozen. Nobody on the projector
   ever pauses a looping clip on purpose, so any pause that is not the
   operator's (media.playing === false), not a held monitor still, and not a
   clip that simply ended is undone here.

   Two failure modes are covered:
   - paused === true (the element was stopped outright) — play it again,
     restarting the fetch first if the covered window also dropped the data;
   - paused === false but the playhead frozen (the decoder stopped producing
     frames while the window was occluded) — the branch below cannot see a
     pause that did not happen, so a watchdog nudges the playhead whenever
     it has not moved across two ticks, which forces a fresh frame. */
let bgPlayheadT = -1; /* last background playhead seen, and when */
let bgPlayheadAt = 0;

function keepVideosPlaying() {
  if (!document.body.classList.contains("output")) return;
  if (perfMode && !SOUND_OUT) return; /* monitors hold a still on purpose */
  const media = (state && state.media) || {};
  const logo = document.querySelector("#out-logo video");
  if (logo && logo.paused && logo.readyState >= 2 && document.body.classList.contains("logo-on")) {
    logo.play().catch(() => { /* still refused */ });
  }
  if (!bgVideo || bgVideo.ended || bgVideo.seeking) return;
  const operatorPaused = bgOwnVideo && media.playing === false;
  if (bgVideo.paused) {
    if (bgVideo.readyState < 1) {
      /* no data at all: restart the fetch (never while one is already on
         the way, or every tick would begin a new download) */
      if (bgVideo.networkState !== HTMLMediaElement.NETWORK_LOADING) {
        try { bgVideo.load(); } catch (e) { /* ignore */ }
      }
    } else if (!operatorPaused) {
      startVideo(bgVideo);
    }
  } else if (!operatorPaused && bgVideo.readyState >= 2) {
    const now = Date.now();
    const t = bgVideo.currentTime;
    if (Math.abs(t - bgPlayheadT) > 0.01) {
      bgPlayheadT = t;
      bgPlayheadAt = now;
    } else if (now - bgPlayheadAt > 1200) {
      bgPlayheadAt = now;
      try { bgVideo.currentTime = t + 0.05; } catch (e) { /* not seekable */ }
    }
  } else {
    bgPlayheadT = -1; /* deliberately still (or still loading): forget it */
  }
}

/* Display + font preferences: fetched alongside the state so an edit on
   the Settings tab lands on the projector within a second. Same guard as
   fetchState: re-applying identical settings every second is pure waste. */
let lastPrefsSig = null;

/* Performance mode (Settings ▸ Display): video plays only on the real
   projector. The control screen's two small monitors — Preview and Live —
   hold a still frame instead of running a decoder of their own and poll
   once a second instead of three times. Every video surface on an onboard
   GPU costs a decoder plus a full-screen composite, and there were up to
   three of them (projector + two tiles). */
let perfMode = false;
let outputPoll = null;

/* The output documents poll at 300 ms; performance mode slows the two
   monitors to 1 s. Restarting the interval is what lets the change take
   effect without reloading the window. */
function setOutputPoll(ms) {
  if (outputPoll) clearInterval(outputPoll);
  outputPoll = setInterval(fetchState, ms);
}

async function fetchOutputSettings() {
  try {
    const data = await TPH.get("/api/settings");
    const sig = JSON.stringify(data.settings);
    if (sig === lastPrefsSig) return; /* nothing changed in Settings */
    /* latch the signature only AFTER the apply succeeds: recording it
       first meant one failed apply (e.g. a render hiccup on the slide
       being rebuilt) stuck this window on the old settings forever —
       every later poll saw "unchanged" and never retried, so a toggle
       like verse numbers reached the Preview but never the Audience */
    applyOutputSettings(data.settings);
    lastPrefsSig = sig;
  } catch (error) {
    /* keep the current look; the next poll retries the same settings */
  }
}

function applyOutputSettings(prefs) {
  currentPrefs = prefs;
  const root = document.documentElement;
  const quoted = (value) => `"${String(value).replace(/["\\]/g, "")}"`;
  const perfChanged = perfMode !== !!prefs.performance_mode;
  perfMode = !!prefs.performance_mode;
  if (prefs.font_body) {
    root.style.setProperty("--font-body", quoted(prefs.font_body));
  } else {
    root.style.removeProperty("--font-body");
  }
  if (prefs.font_label) {
    root.style.setProperty("--font-label", quoted(prefs.font_label));
  } else {
    root.style.removeProperty("--font-label");
  }
  prefsFontSize = Number(prefs.font_size) || 48;
  prefsKindSizes = {
    lyric: Number(prefs.font_size_lyric) || null,
    sermon: Number(prefs.font_size_sermon) || null,
    bible: Number(prefs.font_size_bible) || null,
  };
  prefsTextPositions = {
    lyric: prefs.text_position_lyric,
    sermon: prefs.text_position_sermon,
  };
  prefsTextAligns = {
    lyric: prefs.text_align_lyric,
    sermon: prefs.text_align_sermon,
    bible: prefs.text_align_bible,
  };
  prefsHeadAlign = prefs.bible_head_align || "inherit";
  prefsHeadPosition = prefs.bible_head_position === "bottom" ? "bottom" : "top";
  prefsLineSpacing = Number(prefs.line_spacing) || 0;
  /* Scripture formatting panel: its draft is stored with the other settings
     and read here like any of them. */
  prefsScriptureFont = prefs.scripture_font || "";
  prefsScriptureColor = safeColor(prefs.scripture_text_color) || "";
  prefsScriptureShadow = prefs.scripture_shadow || "soft";
  prefsScriptureGlow = prefs.scripture_glow || "none";
  prefsScriptureGlowColor = safeColor(prefs.scripture_glow_color) || "#ffffff";
  prefsScriptureOutline = prefs.scripture_outline || "none";
  prefsScriptureStrokeColor = safeColor(prefs.scripture_stroke_color) || "#000000";
  prefsScriptureMaxLines = Math.max(0, Math.min(5, Number(prefs.scripture_max_lines) || 0));
  prefsScriptureHideVersion = !!prefs.scripture_hide_version;
  prefsScriptureShowVerseNumbers = prefs.scripture_show_verse_numbers !== false;
  setScriptureCase(prefs.scripture_case);
  prefsScriptureBackground =
    typeof prefs.scripture_background === "string" ? prefs.scripture_background : "";
  /* the passage reference line follows its own alignment when one is set;
     unset means "same as the words", which is plain inheritance */
  if (prefsHeadAlign && prefsHeadAlign !== "inherit") {
    root.style.setProperty("--bible-head-align", prefsHeadAlign);
  } else {
    root.style.removeProperty("--bible-head-align");
  }
  /* Scripture formatting: font, colour, shadow/glow and outline ride on CSS
     variables read only by the Scripture rules in projector.css. */
  if (prefsScriptureFont) {
    root.style.setProperty("--scripture-font", quoted(prefsScriptureFont));
  } else {
    root.style.removeProperty("--scripture-font");
  }
  root.style.setProperty("--scripture-color", prefsScriptureColor || "#ffffff");
  root.style.setProperty("--scripture-shadow", scriptureShadowCss(prefs));
  root.style.setProperty("--scripture-stroke-w", `${scriptureOutlineEm(prefsScriptureOutline)}em`);
  root.style.setProperty("--scripture-stroke-color", prefsScriptureStrokeColor);
  /* each boxed line hugs its own words, so the box has to sit where the
     words sit — the margin follows the chosen text alignment */
  const kindNow = (state && state.source_kind) || "lyric";
  setLineMargin((prefsTextAligns || {})[styleKeyFor(kindNow)] || "center");
  const seconds = (value) =>
    value === null || value === undefined || value === "" ? null : Number(value);
  prefsTransitions = {
    lyric: seconds(prefs.transition_speed_lyric),
    sermon: seconds(prefs.transition_speed_sermon),
  };
  /* Backdrop changes have their own look + duration in the new Settings. */
  prefsBackgroundTransition = prefs.background_transition || "dissolve";
  prefsBackgroundMs = Number(prefs.background_transition_ms) || 180;
  prefsBackgroundFit = prefs.background_fit || "auto";
  root.style.setProperty("--out-shadow", shadowCss(prefs));
  applyScreenLayout(prefs);
  applyVideoLoops(prefs);
  applyFontScale();
  applyTextPosition();
  setLogo(prefs.logo || null);
  /* A toggle has to re-lay what is already on the monitors: the layers were
     built for the old mode, so rebuild them (an instant cut, no fade — no
     second decoder during the swap). The projector never rebuilds: for it
     perfMode changes nothing, and a restart of the live video would be a
     visible glitch caused by an unrelated settings save. */
  if (perfChanged && !SOUND_OUT) {
    bgSignature = null;
    renderBackground();
    buildLogoLayer();
  }
  /* The Scripture panel changes the markup itself (version code, verse
     numbers) and the backdrop, so rebuild what is on screen. shownKey is
     cleared first: the same slide is repainted at once, without a fade.
     Any in-flight fade/out swap is cancelled too, so its pending guard
     cannot swallow this rebuild and leave the old markup on screen. */
  if (state) {
    shownKey = null;
    pendingKey = null;
    clearTimeout(fadeTimer);
    clearTimeout(deckOutTimer);
    lyricOutPending = false;
    deckOutPending = false;
    renderBackground();
    renderSlide();
  }
  setOutputPoll(perfMode && !SOUND_OUT ? 1000 : 300);
}

async function startOutput() {
  document.body.classList.add("output");
  await fetchState();
  setOutputPoll(300); /* fetchOutputSettings may re-time it to 1 s (performance mode) */
  await fetchOutputSettings();
  setInterval(fetchOutputSettings, 1000);
  renderCountdownOutput();
  setInterval(renderCountdownOutput, 250);
  syncLogoVideo();
  setInterval(syncLogoVideo, 250);
  /* route every video the stage builds onto the audience output device */
  const outRoot = qs("#output-root");
  if (outRoot && typeof tphSetSink === "function" && window.MutationObserver) {
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.tagName === "VIDEO") tphSetSink(node, prefsAudienceDevice);
          if (node.querySelectorAll) {
            node.querySelectorAll("video").forEach((video) => tphSetSink(video, prefsAudienceDevice));
          }
        }
      }
    }).observe(outRoot, { childList: true, subtree: true });
    applyAudienceAudioSink();
  }
  setInterval(keepVideosPlaying, 500);
  document.addEventListener("visibilitychange", keepVideosPlaying);
  window.addEventListener("focus", keepVideosPlaying);
  window.addEventListener("blur", () => setTimeout(keepVideosPlaying, 150));
  window.addEventListener("storage", renderCountdownOutput);
  if (cdChannel) cdChannel.onmessage = renderCountdownOutput;
  /* a deck slide's stage is scaled to the window: re-fit on a resize or a
     fullscreen toggle. The countdown ring re-measures its box on the same
     resize (its rAF driver also watches via ResizeObserver). */
  window.addEventListener("resize", () => { fitDeckStages(qs("#out-body")); renderCountdownOutput(); });

  /* Fallback audio unlock: if WebView2 still refused autoplay with sound,
     the first click/keypress in the projector window counts as a user
     gesture — clear the block and start again, this time audible. */
  const unlock = () => {
    if (!soundBlocked) return;
    soundBlocked = false;
    applyMedia();
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);

  /* Playbeat heartbeat: the real projector is the master clock for video.
     While a slide's own video is playing, publish where it is so the small
     Live-output tile on the control screen can stay locked to the same frame.
     Only the real output (SOUND_OUT) posts; the monitors never do. */
  if (SOUND_OUT) {
    setInterval(() => {
      if (bgOwnVideo && bgVideo && !bgVideo.paused && Number.isFinite(bgVideo.currentTime)) {
        TPH.post("/api/present/media/position", { position: bgVideo.currentTime }).catch(() => {
          /* best-effort: a missed heartbeat only pauses the sync briefly */
        });
      }
    }, 500);
  }
}

function applyImageMotion(element, bg) {
  element.classList.toggle("looping", !!bg.loop);
  element.style.animationDuration = `${bg.speed}s`;
}

/* The background is general: whatever is chosen on the control screen,
   behind every slide — except a slide that carries its own (an imported
   PowerPoint slide is its own picture), which wins while it is on screen. */
function activeBackground() {
  const slide = state && currentSlides()[state.slide_index];
  return (slide && slide.background) || (state && state.background) || null;
}

let bgCleanupTimer = null;
let bgGen = 0; /* which background swap owns the reveal/drop timers right now */
let currentBgUrl = null; /* the url on screen — never prefetch it onto itself */

/* ---------------------------------------------------- background prefetch
   A song's backdrop used to start loading at the moment it was needed, so
   every switch waited for its clip's first frames while the old backdrop
   dropped away into black. The current and next slide's backgrounds are
   warmed instead: an <Image> keeps a still decode-ready, and a parked
   <video preload="auto"> pulls the clip's bytes into the HTTP cache while
   the operator is still on the previous song. renderBackground adopts a
   parked element whole, so a warm clip starts at once instead of
   refetching. Best-effort: any failure here must never break a swap. */
const bgWarmImages = new Map(); /* url -> Image */
const bgWarmVideos = new Map(); /* url -> parked <video> */
const BG_WARM_MAX = 8;

function bgPark() {
  let park = document.getElementById("bg-park");
  if (!park || !park.isConnected) {
    park = document.createElement("div");
    park.id = "bg-park";
    park.setAttribute("aria-hidden", "true");
    park.style.cssText =
      "position:fixed;left:0;bottom:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none;";
    document.body.appendChild(park);
  }
  return park;
}

function warmBackground(bg) {
  if (!bg || !bg.url || bg.url === currentBgUrl) return;
  const url = String(bg.url);
  if (bg.media_type === "image") {
    if (bgWarmImages.has(url)) return;
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    bgWarmImages.set(url, img);
    while (bgWarmImages.size > BG_WARM_MAX * 2) bgWarmImages.delete(bgWarmImages.keys().next().value);
    return;
  }
  if (bg.media_type !== "video" || bgWarmVideos.has(url)) return;
  while (bgWarmVideos.size >= BG_WARM_MAX) {
    const old = bgWarmVideos.keys().next().value;
    const dead = bgWarmVideos.get(old);
    bgWarmVideos.delete(old);
    try { dead.pause(); dead.removeAttribute("src"); dead.load(); dead.remove(); } catch (e) { /* ignore */ }
  }
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("aria-hidden", "true");
  video.style.cssText =
    "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;";
  video.src = url;
  bgPark().appendChild(video);
  bgWarmVideos.set(url, video);
}

function renderBackground() {
  const host = qs("#out-bg");
  /* A transparent song (media drawer checkerboard): no backdrop at all —
     not the deck pick, not a slide's own media, not its saved colour or
     gradient paint. The slides' backgrounds stay in the deck untouched, so
     turning it off brings them straight back. */
  if (state && state.deck && state.deck.transparent) {
    currentBgUrl = null;
    if (bgSignature !== "transparent" || host.querySelector(".bg-layer")) {
      clearTimeout(bgCleanupTimer);
      bgGen += 1; /* a pending crossfade must not resurrect a layer */
      host.querySelectorAll(".bg-layer").forEach((n) => n.remove());
      delete host.dataset.colorBg;
      bgSignature = "transparent";
      bgElement = null;
      bgVideo = null;
      bgOwnVideo = false;
      soundBlocked = false;
    }
    return;
  }
  /* warm this slide's backdrop and the next one's while this one is on */
  try {
    if (state) {
      const warmSlides = currentSlides();
      const here = warmSlides[state.slide_index];
      const next = warmSlides[(state.slide_index || 0) + 1];
      if (here && here.background) warmBackground(here.background);
      if (next && next.background) warmBackground(next.background);
    }
  } catch (e) { /* prefetch is best-effort */ }
  /* The Scripture panel's backdrop wins on Scripture slides (it is chosen
     there, over the general one); every other slide is untouched. */
  const scriptureBg = scriptureLikeNow(state) ? prefsScriptureBackground : "";
  const bg = scriptureBg ? null : activeBackground();
  if (bg) warmBackground(bg);
  currentBgUrl = bg ? bg.url : null;
  /* A slide painted in the Song Editor (solid colour or gradient in its
     look) is its own backdrop: it wins over the song's media background
     while that slide is on screen. Scripture keeps its own panel. */
  const ownSlide = state && currentSlides()[state.slide_index];
  const ownLook = (!scriptureBg && ownSlide && ownSlide.look) || {};
  const customBgCss = cssFragmentOk(ownLook.bgg, 320) || safeColor(ownLook.bgc) || "";
  if (customBgCss && !scriptureLikeNow(state)) {
    const key = `slide:${customBgCss}|${slideBgFilterCss(ownLook.bgadj)}|${ownLook.bgeff || ""}`;
    if (host.dataset.colorBg !== key) {
      host.querySelectorAll(".bg-layer").forEach((n) => n.remove());
      const layer = document.createElement("div");
      layer.className =
        "bg-layer" +
        (ownLook.bgeff === "slow-zoom" ? " bgfx-zoom" : ownLook.bgeff === "drift" ? " bgfx-drift" : "");
      layer.style.cssText = "position:absolute;inset:0;";
      /* assign the shorthand property (never concatenate into cssText) */
      layer.style.background = customBgCss;
      const filt = slideBgFilterCss(ownLook.bgadj);
      if (filt !== "none") layer.style.filter = filt;
      host.appendChild(layer);
      host.dataset.colorBg = key;
      bgElement = null;
      bgVideo = null;
      bgOwnVideo = false;
    }
    return;
  }
  const colorBg = scriptureBg || (function () { try { return window.localStorage.getItem("tph-bg-color"); } catch (e) { return null; } })();
  if (!bg && colorBg) {
    if (host.dataset.colorBg !== colorBg) {
      /* drop only the layers — parked prefetch videos live beside them */
      host.querySelectorAll(".bg-layer").forEach((n) => n.remove());
      const layer = document.createElement("div");
      layer.className = "bg-layer";
      layer.style.cssText = "position:absolute;inset:0;";
      /* assign the shorthand property (never concatenate into cssText): a
         stored value can then only ever be a background, not extra rules */
      layer.style.background = colorBg;
      host.appendChild(layer);
      host.dataset.colorBg = colorBg;
      /* any video that was behind the old layer is gone with it */
      bgElement = null;
      bgVideo = null;
      bgOwnVideo = false;
    }
    return;
  }
  if (host.dataset.colorBg !== undefined) {
    /* the colour backdrop was just cleared (Scripture panel or the
       Background strip): its layer never updated bgSignature, so drop the
       layer and force the normal path below to re-evaluate from scratch */
    delete host.dataset.colorBg;
    host.querySelectorAll(".bg-layer").forEach((node) => node.remove());
    bgSignature = null;
  }
  /* Two different ways a slide can own what is on screen:
     - a queued video IS the slide: it plays with sound and the Video card
       steers it (play / pause / seek);
     - a lyric or sermon background is only ever a background: silent, looped
       on its own setting, never paused or rewound by the media controls, and
       it keeps playing straight through the slide changes.
     A textless slide whose picture IS the slide (an imported PowerPoint
     picture) still shows that picture whole instead of full-bleed. */
  const ownVideo = !!(ownSlide && ownSlide.kind === "video");
  const ownPicture = !!(
    ownSlide &&
    ownSlide.background &&
    ownSlide.background.media_type === "image" &&
    !(ownSlide.lines || []).length &&
    !(ownSlide.verses || []).length &&
    !ownSlide.blank
  );
  const mode = ownVideo ? "video" : ownPicture ? "picture" : "general";
  const signature = bg
    ? `${bg.id}|${bg.media_type}|${bg.url}|${mode}|${slideBgFitCss(ownLook.bgfit)}|${slideBgFilterCss(ownLook.bgadj)}|${ownLook.bgeff || ""}`
    : "none";

  if (signature !== bgSignature) {
    const gen = ++bgGen; /* a later swap supersedes this one's reveal/drop */
    const first = bgSignature === null;
    bgSignature = signature;
    const ms = first ? 0 : backgroundTransitionMs();
    const outgoing = [...host.querySelectorAll(".bg-layer")];
    clearTimeout(bgCleanupTimer);
    bgElement = null;
    bgVideo = null;
    bgOwnVideo = false;
    soundBlocked = false;

    let layer = null;
    /* called once the new layer actually has pixels — the crossfade waits
       for it so a swap never dips into black while a big clip arrives */
    let mediaReady = null;
    if (bg) {
      layer = document.createElement("div");
      layer.className =
        "bg-layer" +
        (ownLook.bgeff === "slow-zoom" ? " bgfx-zoom" : ownLook.bgeff === "drift" ? " bgfx-drift" : "");
      layer.style.cssText = "position:absolute;top:0;right:0;bottom:0;left:0;overflow:hidden;";
      if (bg.media_type === "image") {
        const element = document.createElement("div");
        /* a slide's own picture is shown whole: no overscan, zoom or crop */
        element.className = ownPicture ? "bg-image slide-picture" : "bg-image";
        element.style.backgroundImage = `url("${bg.url}")`;
        if (!ownPicture) {
          const fit = slideBgFitCss(ownLook.bgfit) || bgFitCss();
          if (fit) element.style.backgroundSize = fit;
        }
        applyImageMotion(element, bg);
        const imgFilt = slideBgFilterCss(ownLook.bgadj);
        if (imgFilt !== "none") element.style.filter = imgFilt;
        layer.appendChild(element);
        bgElement = element;
        mediaReady = (go) => {
          const probe = new Image(); /* shares the cache the layer's own fetch uses */
          probe.onload = go;
          probe.onerror = go;
          probe.src = bg.url;
          if (probe.complete) go();
          setTimeout(go, 2500); /* a dead url must not pin the old layer forever */
        };
      } else {
        /* adopt a parked prefetch clip whole when one is warm: its bytes are
           already local, so the swap starts without a refetch */
        const parked = bgWarmVideos.get(bg.url);
        const video = parked || document.createElement("video");
        if (parked) bgWarmVideos.delete(bg.url);
        if (!parked) video.src = bg.url;
        video.style.cssText = ""; /* parked clips carry a 1px placeholder style */
        const fit = slideBgFitCss(ownLook.bgfit) || bgFitCss();
        if (fit && !ownVideo) video.style.objectFit = fit === "100% 100%" ? "fill" : fit;
        /* Performance mode: the small monitors hold the opening frame instead
           of running a decoder for as long as the clip is live — only the
           real projector (SOUND_OUT) ever plays. */
        const still = perfMode && !SOUND_OUT;
        video.autoplay = !still;
        if (still) video.preload = "auto";
        /* A queued video IS the slide: it plays WITH sound on the projector
           window only; the small monitors on the control screen stay silent
           so you never hear it twice. A background video is always silent —
           it is only ever a moving backdrop behind the words. */
        bgOwnVideo = ownVideo;
        video.muted = !(ownVideo && SOUND_OUT);
        video.playsInline = true;
        /* A queued video plays once by default; "Loop video" in the video
           card makes it repeat. Backgrounds keep their own loop setting, so
           a song's backdrop keeps moving for as long as the song is live. */
        video.loop = ownVideo ? prefsLoopVideo : bg.loop;
        video.addEventListener("loadedmetadata", () => {
          if (still) return; /* no rate, no play: the first frame is the picture */
          try { video.playbackRate = bg.speed; } catch (rateError) { /* ignore */ }
          video.play().catch(() => { /* autoplay refused — stay black */ });
        });
        // The first play() can race ahead of the browser's approval — retry
        // once the element is actually ready to show frames.
        video.addEventListener("canplay", () => {
          if (still) return;
          if (video.paused) video.play().catch(() => { /* still refused */ });
        });
        /* A paused video paints its current frame once the data is in, but
           some engines wait for play() before decoding anything — nudge the
           playhead so frame 0 is decoded and shown. One frame, once. */
        if (still) {
          const nudge = () => {
            try {
              if (!video.currentTime && Number.isFinite(video.duration) && video.duration > 0.05) {
                video.currentTime = 0.01;
              }
            } catch (rateError) { /* ignore */ }
          };
          video.addEventListener("loadeddata", nudge);
          /* a parked clip may have loaded before it was adopted — its
             loadeddata already fired, so nudge it here too */
          if (video.readyState >= 1) nudge();
        }
        /* the same applies to play(): a parked clip that already has data
           will not fire loadedmetadata again, so start it by hand */
        if (!still && video.readyState >= 1 && video.paused) {
          try { video.playbackRate = bg.speed; } catch (rateError) { /* ignore */ }
          video.play().catch(() => { /* autoplay refused — stay black */ });
        }
        /* "Loop queue": the video ending is the queue's cue to move on. Only
           the real projector posts, so the control screen and its monitor
           windows can never both advance. "Loop video" restarts the clip
           without firing "ended", so the two modes cannot clash. */
        video.addEventListener("ended", () => {
          if (!ownVideo || !SOUND_OUT || !prefsLoopQueue || prefsLoopVideo) return;
          const total = state ? state.total : 0;
          if (total < 2) return; /* one video alone: nothing to advance to */
          const next = ((state.slide_index || 0) + 1) % total;
          TPH.post("/api/present/state", { slide_index: next }).catch(() => {
            /* best-effort: a missed advance leaves the ended frame on screen */
          });
        });
        mediaReady = (go) => {
          video.addEventListener("loadeddata", go, { once: true });
          if (video.readyState >= 1) go();
          setTimeout(go, 2500); /* a dead url must not pin the old layer forever */
        };
        const vidFilt = slideBgFilterCss(ownLook.bgadj);
        if (vidFilt !== "none") video.style.filter = vidFilt;
        layer.appendChild(video);
        bgVideo = video;
      }
      layer.style.opacity = ms ? "0" : "1";
      host.appendChild(layer);
    }

    const drop = () => {
      outgoing.forEach((old) => {
        old.querySelectorAll("video").forEach((v) => v.pause());
        old.remove();
      });
    };
    const reveal = () => {
      if (gen !== bgGen) return; /* a newer swap owns the layers now */
      if (!ms) {
        drop();
        applyMedia();
        return;
      }
      if (layer) layer.style.transition = `opacity ${ms}ms ease`;
      else {
        outgoing.forEach((old) => {
          old.style.transition = `opacity ${ms}ms ease`;
          old.style.opacity = "0";
        });
      }
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (gen !== bgGen) return;
          if (layer) layer.style.opacity = "1";
        })
      );
      bgCleanupTimer = setTimeout(drop, ms + 60);
      applyMedia();
    };
    /* the current backdrop stays on screen until the new media has frames
       (or the guard timer gives up): a swap never dips to black while a
       large clip is still arriving. With no transition and nothing to keep
       visible there is nothing to wait for. */
    if (mediaReady && (ms || outgoing.length)) {
      let started = false;
      mediaReady(() => {
        if (started) return;
        started = true;
        reveal();
      });
    } else {
      reveal();
    }
    return;
  }

  /* Same media — apply loop/speed edits live without restarting. */
  if (!bg) return;
  if (bg.media_type === "image" && bgElement) applyImageMotion(bgElement, bg);
  if (bg.media_type === "video" && bgVideo) {
    bgVideo.loop = bgOwnVideo ? prefsLoopVideo : bg.loop;
    try { bgVideo.playbackRate = bg.speed; } catch (rateError) { /* ignore */ }
  }
  applyMedia();
}

/* ----------------------------------------------------------- video + sound
   The control screen posts play / pause / volume / seek to the server; every
   output window reads it back with the state and applies it to its <video>. */
let bgOwnVideo = false; /* the video on screen is the slide's own */
let soundBlocked = false; /* the webview refused to start with sound */
let mediaSeq = null;

function startVideo(video) {
  const attempt = video.play();
  if (attempt && attempt.catch) {
    attempt.catch(() => {
      if (!video.muted) {
        /* autoplay with sound refused: still show the picture, silently */
        soundBlocked = true;
        video.muted = true;
        video.play().catch(() => { /* still refused */ });
      }
    });
  }
}

function applyMedia() {
  if (!bgVideo || !bgOwnVideo) return;
  const media = (state && state.media) || {};
  const volume = Number(media.volume);
  bgVideo.volume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1;
  /* An explicit "Sound on" from the operator clears a earlier autoplay
     refusal, so unmuting retries with audio instead of staying silent. */
  if (media.muted === false && soundBlocked) soundBlocked = false;
  const wantMuted = !SOUND_OUT || soundBlocked || !!media.muted;
  if (bgVideo.muted && !wantMuted) {
    bgVideo.muted = false;
    if (bgVideo.paused && media.playing !== false) {
      bgVideo.play().catch(() => { soundBlocked = true; bgVideo.muted = true; });
    }
  } else {
    bgVideo.muted = wantMuted;
  }
  if (media.seq !== undefined && media.seq !== mediaSeq) {
    mediaSeq = media.seq;
    try { bgVideo.currentTime = Number(media.seek) || 0; } catch (seekError) { /* not ready yet */ }
  }
  if (media.playing === false) {
    if (!bgVideo.paused) bgVideo.pause();
  } else if (perfMode && !SOUND_OUT) {
    /* Performance mode: the monitor holds a frame — the projector is the
       master clock, this tile never runs its own decoder. */
    if (!bgVideo.paused) bgVideo.pause();
  } else if (bgVideo.paused && !bgVideo.ended) {
    startVideo(bgVideo);
  }

  /* The Live-output tile follows the real projector's playhead. They are two
     separate <video> elements that each start on their own poll, so without
     this they drift apart. The projector publishes its position twice a second
     (media.position, stamped with the server clock at media.pos_at); we project
     that forward by the time elapsed and snap only when the gap is visible. */
  if (IS_LIVE_MON && media.position !== undefined && media.playing !== false && !bgVideo.paused) {
    const expected = Number(media.position) + Math.max(0, Date.now() / 1000 - (Number(media.pos_at) || 0));
    if (Number.isFinite(expected) && Math.abs(bgVideo.currentTime - expected) > 0.4) {
      try { bgVideo.currentTime = expected; } catch (seekError) { /* not ready yet */ }
    }
  }
}

/* Slide change: the words fade out, swap, and fade back in. The first slide
   (or one shown while blanked) appears at once. */
let shownKey = null; /* what the projector shows right now */
let pendingKey = null; /* what is fading in */
let fadeTimer = null;
let deckOutTimer = null;
let shownDeck = null; /* the deck design on screen, for its out animation */
let shownLyricAnim = null; /* the song slide's Motion config on screen (out + auto-next) */
let shownLyricBoxes = null; /* the outgoing slide's extra boxes, for their out motions */
let lyricAutoTimer = null;
let lyricOutPending = false; /* an out motion is playing: the next press skips it */
let deckOutPending = false;
let blankWasShown = false; /* hidden by blank/clear: reappearing replays the in-motion */
let autoAdvancePending = false; /* the coming swap was triggered by Auto-next */

function renderSlide() {
  const slides = currentSlides();
  const slide = slides[state.slide_index];
  const body = qs("#out-body");
  const corner = qs("#out-ref");
  const text = qs("#out-text");
  /* a slide designed in the Deck Editor is drawn from its objects */
  const deckData = slide && slide.deck && Array.isArray(slide.deck.objects) ? slide.deck : null;
  /* Sent verse selections are staged as custom decks with a negative id;
     render them exactly like a normal Scripture slide. Scripture ignores any
     per-slide look saved in the past: the Scripture Formatting panel is the
     one source for how a passage looks. */
  const scriptureLike = scriptureLikeNow(state);
  const slideLook = scriptureLike ? {} : (slide && slide.look) || {};
  /* A Deck Editor slide brings its own transition; everything else follows
     the Presentation's per-kind fade. */
  const deckTrans = deckData ? deckTransitionOf(deckData) : null;
  const fadeMs = deckData
    ? (deckTrans.type === "fade" ? Math.round(deckTrans.duration / 2) : 0)
    : Math.round(transitionMs(slideLook) / 2); /* out, then in = the full speed */
  text.style.transition = fadeMs ? `opacity ${fadeMs}ms ease` : "none";

  if (!slide) {
    clearTimeout(fadeTimer);
    clearTimeout(deckOutTimer);
    clearTimeout(lyricAutoTimer);
    shownLyricAnim = null;
    shownLyricBoxes = null;
    lyricOutPending = false;
    deckOutPending = false;
    blankWasShown = false;
    document.querySelectorAll("#output-root .ly-extra").forEach((el) => el.remove());
    slidePos = null;
    slideAlign = null;
    slideLh = null;
    slideBox = null;
    shownKey = null;
    pendingKey = null;
    shownDeck = null;
    text.style.opacity = "1";
    text.classList.remove("deck-mode");
    body.innerHTML = '<div class="muted">Nothing loaded</div>';
    corner.textContent = "";
    return;
  }

  /* Bible slides carry the book and verse numbers as a header above the
     words (e.g. "John 3:16-17(NIV)"), with the version code the passage was
     fetched in; lyric and sermon section labels and titles stay on the
     control screen. */
  /* the Scripture formatting CSS only binds to this class */
  document.body.classList.toggle("scripture-look", scriptureLike);
  const ownLook = slideLook;
  const headSize = Number(ownLook.ps) || 0;
  const headStyle = [
    safeColor(ownLook.pc) ? `color:${safeColor(ownLook.pc)}` : "",
    ["left", "center", "right", "justify"].includes(ownLook.align)
      ? `text-align:${ownLook.align}`
      : "",
  ]
    .filter(Boolean)
    .join(";");
  const head = scriptureLike
    ? `<div class="out-head${prefsHeadPosition === "bottom" ? " below" : ""}"${headSize ? ` data-size="${headSize}"` : ""}${headStyle ? ` style="${headStyle}"` : ""}>${esc(refWithVersion(slide.reference || state.title, ""))}</div>`
    : "";
  let nextPos = null;
  let nextAlign = null;
  let nextLh = null;
  let nextBox = null;
  let lyricAnim = null;
  let lyricBoxes = null;
  let markup;
  if (deckData) {
    /* the whole designed slide: its background, every object where the
       editor put it. No text-stage positioning applies to this one. */
    markup = deckOutputHTML(deckData, slide.background);
  } else if (slide.verses && slide.verses.length) {
    const verseTint = safeColor(ownLook.bc) ? ` style="color:${safeColor(ownLook.bc)}"` : "";
    const versesBlock = `<div class="out-verses"${verseTint}>${versesHTML(slide.verses)}</div>`;
    /* the reference follows "Reference position" from Scripture Formatting */
    markup = prefsHeadPosition === "bottom" ? versesBlock + head : head + versesBlock;
  } else if (state.source_kind === "sermon") {
    /* pointer (big) + phrases, each with the look set in the sermon editor —
       with or without a background: a slide's backdrop never hides its words */
    /* the server sends each slide's look with it (`look`); an older server
       is matched against the saved sermon fetched below */
    const sent = "look" in slide;
    const matched = sent ? null : sermonSlideFor(slide, state.slide_index);
    const look = sent ? slide.look || {} : matched ? slideLook(matched) : {};
    const pointer = String(sent ? slide.reference : matched ? matched.heading : "").trim();
    const tint = (color) => (safeColor(color) ? ` style="color:${safeColor(color)}"` : "");
    nextPos = ["top", "center", "bottom"].includes(look.pos) ? look.pos : null;
    nextAlign = ["left", "center", "right", "justify"].includes(look.align) ? look.align : null;
    nextLh = Number(look.lh) || null;
    if (look.bx != null && look.by != null) {
      nextBox = { x: Number(look.bx), y: Number(look.by), w: Number(look.bw) || 0, h: Number(look.bh) || 0 };
    }
    markup =
      (pointer
        ? `<div class="out-point" data-size="${Number(look.ps) || 0}"${tint(look.pc)}>${esc(pointer)}</div>`
        : "") +
      `<div class="out-lines" data-size="${Number(look.bs) || 0}"${tint(look.bc)}>${linesHTML(slide.lines)}</div>`;
  } else {
    /* lyrics (and picture-backed slides): the song's own look — line spacing,
       free placement, text colour and the Song Editor's full style —
       rides in slide.look */
    const songLook = slide.look || {};
    const styleParts = [];
    if (safeColor(songLook.bc)) styleParts.push(`color:${safeColor(songLook.bc)}`);
    const lookCss = lyricLookStyle(songLook, Number(songLook.bs) || 0).replace(/;$/, "");
    if (lookCss) styleParts.push(lookCss);
    /* word motions ride on the per-word spans linesHTML builds, so the
       whole block must not also animate */
    const animCss = LYRIC_WORD_ANIMS[songLook.anim && songLook.anim.i]
      ? ""
      : lyricAnimCss(songLook.anim).replace(/;$/, "");
    lyricAnim = songLook.anim || null;
    lyricBoxes = Array.isArray(songLook.boxes) && songLook.boxes.length ? songLook.boxes : null;
    if (animCss) styleParts.push(animCss);
    /* Every key here — the song's colour, its line spacing, the box colour
       itself — must NOT switch the song's line box off. Only an explicit
       "no box on this slide" does that; a per-slide box colour (lbg) wins
       over the song's shared one. */
    const boxed = songLook.lnoff ? "" : songLook.lbg || "";
    markup = `<div class="out-lines"${styleParts.length ? ` style="${styleParts.join(";")}"` : ""}>${linesHTML(lyricCaseLines(slide.lines, songLook.case), boxed, songLook.anim)}</div>`;
  }
  if (nextPos === null && ["top", "center", "bottom"].includes(slideLook.pos)) {
    nextPos = slideLook.pos; /* set by right-click > Edit on the control screen */
  }
  if (nextAlign === null && ["left", "center", "right", "justify"].includes(slideLook.align)) {
    nextAlign = slideLook.align; /* the song's / slide's own alignment */
  }
  if (nextLh === null && Number(slideLook.lh)) {
    nextLh = Number(slideLook.lh); /* line spacing from the slide editors */
  }
  if (nextBox === null && slideLook.bx != null && slideLook.by != null) {
    nextBox = { x: Number(slideLook.bx), y: Number(slideLook.by), w: Number(slideLook.bw) || 0, h: Number(slideLook.bh) || 0 };
  }
  /* this slide's own font / text size (right-click > Edit on the control screen) */
  const fam = /^[^"'\\;{}<>]{1,64}$/.test(String(ownLook.font || "").trim())
    ? String(ownLook.font).trim()
    : "";
  const ownSize = Number(ownLook.bs) >= 12 && Number(ownLook.bs) <= 500 ? Number(ownLook.bs) : 0;
  const pictureOnly =
    slide.background && !(slide.lines || []).length && !(slide.verses || []).length;
  /* Scripture carries its reference (and version) in the header above the
     words instead, so it never also prints the tag along the bottom. */
  /* SLIDE / BLANK decks carry their heading above the words; no bottom tag. */
  const customDeck = state.source_kind === "sermon" && Number(state.source_id) < 0;
  const cornerText = deckData || pictureOnly || scriptureLike || customDeck ? "" : state.title;

  const key = [state.source_kind, state.source_id, state.slide_index, markup, cornerText, nextPos, nextAlign, nextLh, nextBox ? `${nextBox.x},${nextBox.y},${nextBox.w},${nextBox.h}` : "", fam, ownSize].join("|");
  /* Reappearing after a blank (or clear) replays the in-motion: the same
     slide's key matches, so without this the already-finished animation
     never runs again and the slide just pops in static. */
  let forceReshow = false;
  if (key === shownKey) {
    if (!state.blank && !state.clear && blankWasShown) {
      blankWasShown = false;
      forceReshow = true;
    } else {
      if (state.blank || state.clear) blankWasShown = true;
      applyTextSize(); /* same slide — just keep it fitted (e.g. after a resize) */
      return;
    }
  }
  if (!forceReshow && key === pendingKey) return; /* already on its way in */

  /* a transition other than fade runs its own effect on the new stage */
  const deckEffect =
    deckData && shownKey !== null && !state.blank && deckTrans &&
    !["off", "fade"].includes(deckTrans.type) && deckTrans.duration > 0
      ? deckTrans
      : null;

  const show = () => {
    /* a dissolve keeps the old stage underneath while the new one fades in */
    const dissolve = !!deckEffect && deckEffect.type === "dissolve" && !!body.querySelector(".out-deck");
    let ghost = null;
    if (dissolve) {
      ghost = document.createElement("div");
      ghost.className = "out-ghost";
      ghost.innerHTML = body.innerHTML;
      text.appendChild(ghost);
    }
    body.innerHTML = markup;
    text.classList.toggle("deck-mode", !!deckData);
    if (deckData) {
      fitDeckStages(body);
      if (deckEffect && !dissolve) deckApplyTransitionEffect(deckEffect);
      /* the slide's own in animation, exactly as the Deck Editor plays it */
      deckAnimateObjects(body, deckData.animation && deckData.animation.in, { persist: true });
    } else {
      applySlideFont(body, fam, ownSize);
    }
    if (ghost) {
      const token = String((Number(body.dataset.fadeToken) || 0) + 1);
      body.dataset.fadeToken = token;
      body.style.opacity = "0";
      requestAnimationFrame(() => {
        body.style.transition = `opacity ${deckEffect.duration}ms ease`;
        ghost.style.transition = `opacity ${deckEffect.duration}ms ease`;
        body.style.opacity = "1";
        ghost.style.opacity = "0";
        setTimeout(() => {
          ghost.remove();
          if (body.dataset.fadeToken !== token) return;
          body.style.transition = "";
          body.style.opacity = "";
        }, deckEffect.duration + 80);
      });
    }
    corner.textContent = cornerText;
    shownKey = key;
    shownDeck = deckData || null;
    shownLyricAnim = deckData ? null : lyricAnim;
    shownLyricBoxes = deckData ? null : lyricBoxes;
    blankWasShown = !!state.blank || !!state.clear;
    lyricOutPending = false;
    deckOutPending = false;
    pendingKey = null;
    slidePos = nextPos;
    slideAlign = nextAlign;
    slideLh = nextLh;
    slideBox = nextBox;
    /* a line box sits where its words sit, so it follows this slide's own
       alignment before falling back to the Presentation setting */
    setLineMargin(
      nextAlign ||
        (prefsTextAligns || {})[
          styleKeyFor((state && state.source_kind) || "lyric")
        ] ||
        "center"
    );
    applyTextPosition();
    applyTextSize();
    /* Motion ▸ Auto-next: the real projector (never a preview tile) moves
       on by itself after the chosen seconds */
    clearTimeout(lyricAutoTimer);
    const autoNextSec = Number(shownLyricAnim && shownLyricAnim.an) || 0;
    if (SOUND_OUT && autoNextSec > 0 && !state.blank && state.slide_index < slides.length - 1) {
      lyricAutoTimer = setTimeout(() => {
        autoAdvancePending = true;
        TPH.post("/api/present/state", { slide_index: state.slide_index + 1 }).catch(() => {
          autoAdvancePending = false;
        });
      }, autoNextSec * 1000);
    }
    /* Deck slides carry their own Auto-next in the slide animation */
    if (deckData && SOUND_OUT && !state.blank && state.slide_index < slides.length - 1) {
      const deckAutoSec = Number(deckData.animation && deckData.animation.autoNext) || 0;
      if (deckAutoSec > 0) {
        lyricAutoTimer = setTimeout(() => {
          autoAdvancePending = true;
          TPH.post("/api/present/state", { slide_index: state.slide_index + 1 }).catch(() => {
            autoAdvancePending = false;
          });
        }, deckAutoSec * 1000);
      }
    }
    /* extra text boxes ride inside #out-text so the stage fade covers
       them like the words (outside it they bypass the fade and flash at
       full opacity before their motion starts). Their % are stage-
       relative, so convert them into the main box's percentage space
       when the main box is placed. */
    const outRoot = qs("#output-root");
    if (outRoot) {
      outRoot.querySelectorAll(".ly-extra").forEach((el) => el.remove());
      if (!deckData && Array.isArray(lyricBoxes)) {
        const wordsEl = body.querySelector(".out-lines, .out-verses");
        const fitPx = wordsEl ? getComputedStyle(wordsEl).fontSize : "";
        const base =
          slideBox && Number(slideBox.w) > 0 && Number(slideBox.h) > 0
            ? slideBox
            : { x: 0, y: 0, w: 100, h: 100 };
        lyricBoxes.forEach((b) => {
          const el = document.createElement("div");
          el.className = "ly-extra";
          el.style.left = `${(((Number(b.bx) || 0) - base.x) / base.w) * 100}%`;
          el.style.top = `${(((Number(b.by) || 0) - base.y) / base.h) * 100}%`;
          el.style.width = `${((Number(b.bw) || 60) / base.w) * 100}%`;
          el.style.height = `${((Number(b.bh) || 30) / base.h) * 100}%`;
          el.style.textAlign = ["left", "center", "right", "justify"].includes(b.align) ? b.align : "center";
          /* the box's own style wins over the slide's (its size is NOT
             shrunk by the main text's fit) */
          const bs = b.style || {};
          const boxSize = Number(bs.size);
          if (boxSize >= 12) el.style.fontSize = widthUnits(boxSize / 19.2);
          else if (fitPx) el.style.fontSize = fitPx;
          const boxFam = bs.font || fam;
          if (boxFam) el.style.fontFamily = `"${boxFam}", sans-serif`;
          if (bs.color) el.style.color = bs.color;
          if (bs.bold) el.style.fontWeight = "800";
          if (bs.italic) el.style.fontStyle = "italic";
          if (bs.underline) el.style.textDecoration = "underline";
          if (bs.lineHeight) el.style.lineHeight = String(bs.lineHeight);
          if (Number(bs.spacing) && boxSize >= 12) {
            el.style.letterSpacing = `${(Number(bs.spacing) / boxSize).toFixed(4)}em`;
          }
          /* the box's own motion: word effects split per word/letter,
             everything else animates the whole box */
          const bAnim = b.anim;
          if (bAnim && bAnim.i && bAnim.i !== "none" && LYRIC_WORD_ANIMS[bAnim.i]) {
            const kf = LYRIC_WORD_KF[bAnim.i] || "se-fade";
            const dur = lyricAnimDuration(bAnim);
            const iter = bAnim.pl === "loop" ? "infinite" : "1";
            const isChar = LYRIC_WORD_ANIMS[bAnim.i] === "char";
            let wtick = 0;
            (b.lines || []).forEach((line, li) => {
              const parts = isChar ? Array.from(line) : line.split(/(\s+)/);
              parts.forEach((part) => {
                if (!part) return;
                if (/^\s+$/.test(part)) {
                  el.appendChild(document.createTextNode(part));
                  return;
                }
                const s = document.createElement("span");
                s.className = isChar ? "ly-char" : "ly-word";
                s.style.animation = `${kf} ${dur}s ease ${(wtick * (isChar ? 0.03 : 0.07)).toFixed(2)}s ${iter} both`;
                s.textContent = part;
                el.appendChild(s);
                wtick += 1;
              });
              if (li < (b.lines || []).length - 1) el.appendChild(document.createTextNode("\n"));
            });
          } else {
            el.textContent = (b.lines || []).join("\n");
            if (bAnim && bAnim.i && bAnim.i !== "none") {
              el.style.animation = lyricAnimCss(bAnim, "i").replace(/^animation:/, "").replace(/;$/, "");
            }
          }
          /* Hold the box invisible until its animation's first frames have
             applied — otherwise it can paint once at full opacity and then
             jump to the from-frame (the fade mask covers most cases; this
             guards zero-length fades). */
          el.style.opacity = "0";
          text.appendChild(el);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              if (el.isConnected) el.style.opacity = "";
            })
          );
        });
      }
    }
    text.style.opacity = "1";
  };

  const begin = () => {
    clearTimeout(deckOutTimer);
    clearTimeout(fadeTimer);
    clearTimeout(lyricAutoTimer);
    if (shownKey === null || state.blank || fadeMs === 0) {
      show();
      return;
    }
    pendingKey = key;
    text.style.opacity = "0";
    fadeTimer = setTimeout(show, fadeMs);
  };

  /* Manual Next/Prev swaps instantly — an out motion never delays it, no
     matter the custom speed. Only a scheduled Auto-next advance lets the
     out motion play first (scaled down to at most 0.6s). */
  const wasAutoAdvance = autoAdvancePending;
  autoAdvancePending = false;
  const OUT_MAX_MS = 600;
  /* a Deck Editor slide's out animation plays before the next slide swaps */
  const outCfg = shownDeck && shownDeck.animation ? shownDeck.animation.out : null;
  const outMs =
    outCfg && outCfg.effect && outCfg.effect !== "none"
      ? Math.min(Math.round(deckAnimDuration(outCfg) * 1000), OUT_MAX_MS)
      : 0;
  if (wasAutoAdvance && outMs > 0 && shownKey !== null && !state.blank && !deckOutPending) {
    pendingKey = key;
    deckOutPending = true;
    clearTimeout(deckOutTimer);
    const scaledCfg = { ...outCfg, custom: outMs / 1000 };
    body.querySelectorAll(".deck-object").forEach((el) => deckApplyAnimation(el, scaledCfg, { persist: false }));
    deckOutTimer = setTimeout(() => {
      if (pendingKey === key) begin();
    }, outMs + 60);
    return;
  }
  /* a song slide's own out motion plays on its words before the swap,
     exactly as picked in the editor's Motion pane (sped up to the cap) */
  const lyricOutDur = shownLyricAnim ? lyricAnimDuration(shownLyricAnim) : 0;
  const mainOutMs = lyricOutDur ? Math.min(Math.round(lyricOutDur * 1000), OUT_MAX_MS) : 0;
  const extrasOutMs = (shownLyricBoxes || []).reduce((max, b) => {
    if (!b.anim || !b.anim.o || b.anim.o === "none") return max;
    return Math.max(max, Math.min(Math.round(lyricAnimDuration(b.anim) * 1000), OUT_MAX_MS));
  }, 0);
  const lyricOutMs = Math.max(mainOutMs, extrasOutMs);
  const lyricOutCss =
    mainOutMs > 0 ? lyricAnimCss(shownLyricAnim, "o", "1", mainOutMs / 1000) : "";
  if (wasAutoAdvance && lyricOutMs > 0 && (lyricOutCss || extrasOutMs > 0) && shownKey !== null && !state.blank && !lyricOutPending) {
    pendingKey = key;
    lyricOutPending = true;
    const el = body.querySelector(".out-lines");
    if (el && lyricOutCss) el.style.animation = lyricOutCss.replace(/^animation:/, "").replace(/;$/, "");
    /* extra boxes play their own out motions alongside the words */
    document.querySelectorAll("#output-root .ly-extra").forEach((elEx, i) => {
      const b = shownLyricBoxes && shownLyricBoxes[i];
      if (!b || !b.anim || !b.anim.o || b.anim.o === "none") return;
      const ocss = lyricAnimCss(
        b.anim,
        "o",
        "1",
        Math.min(lyricAnimDuration(b.anim), OUT_MAX_MS / 1000)
      );
      if (ocss) elEx.style.animation = ocss.replace(/^animation:/, "").replace(/;$/, "");
    });
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => {
      if (pendingKey === key) show();
    }, lyricOutMs + 60);
    return;
  }
  begin();
}

/* a slide's own font and text size override the general ones while it shows */
function applySlideFont(body, family, size) {
  if (family) {
    body.querySelectorAll(".out-lines, .out-verses, .out-head, .out-point").forEach((node) => {
      node.style.fontFamily = `"${family}", sans-serif`;
    });
  }
  if (size) {
    const words = body.querySelector(".out-verses, .out-lines");
    if (words) words.dataset.size = String(size);
  }
}

function renderOutput() {
  /* The stage shape may depend on the kind on screen (Scripture can have its
     own aspect ratio), so re-apply it whenever the live deck changes. */
  if (currentPrefs) applyScreenLayout(currentPrefs);
  if (
    state.source_kind === "sermon" &&
    currentSlides().length &&
    !("look" in currentSlides()[0]) &&
    (sermonCache.id !== state.source_id || Date.now() - sermonCache.at > 3000)
  ) {
    fetchSermonStyles();
  }
  document.body.classList.toggle("blacked", !!state.blank);
  document.body.classList.toggle("cleared", !!state.clear);
  refreshLogo();
  renderBackground();
  renderSlide();
  applyTextPosition();
}

/* ================================================================ setlist */

/* Service Setlist: ONE card for the whole service — its date, its name and
   an ordered list of items: songs, Bible passages, PowerPoints, videos,
   announcement files, still images and countdowns. Everything gets on
   screen from here: an item (or one of its slides) is staged into Preview
   first, and only Go Live puts it out. Kept in localStorage like every
   other operator preference. */
const SL_KEY = "tph-service";
const SL_LEGACY_KEY = "tph-setlist"; /* v12: a plain list of song ids */
/* Look applied to every new SLIDE / BLANK deck (the Deck Editor owns edits). */
const SLIDE_DEFAULTS = {
  reference: "",
  text: "",
  font: null,          /* Default from Settings */
  body_size: 200,
  point_size: 90,
  align: null,         /* Default from Settings */
  pos: null,           /* Default from Settings */
  color: "#ffffff",
  head_color: "#ffd165",
  background_id: null, /* None (black) */
  line_height: null,   /* Default */
};

const SL_TYPES = ["lyric", "scripture", "pptx", "custom", "video", "file", "image", "countdown"];
const KIND_BADGE = {
  lyric: "Song",
  scripture: "Scripture",
  pptx: "Deck",
  custom: "Slide",
  video: "Video",
  file: "File",
  image: "Image",
  countdown: "Timer",
};

function todayISO() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

function slEmpty() {
  return { date: todayISO(), name: "", items: [] };
}

function slLoad() {
  try {
    const data = JSON.parse(window.localStorage.getItem(SL_KEY) || "null");
    if (data && Array.isArray(data.items)) {
      return {
        date: String(data.date || ""),
        name: String(data.name || ""),
        items: data.items.filter((item) => item && SL_TYPES.includes(item.type)),
      };
    }
  } catch (e) { /* unreadable — fall through to the legacy shape */ }
  try {
    /* migrated from v12: an ordered list of song ids under the old key */
    const legacy = JSON.parse(window.localStorage.getItem(SL_LEGACY_KEY) || "null");
    if (legacy && Array.isArray(legacy.ids)) {
      return {
        date: todayISO(),
        name: "",
        items: legacy.ids.map((id) => ({ type: "lyric", id: Number(id) })).filter((item) => item.id),
      };
    }
  } catch (e) { /* nothing to migrate */ }
  return slEmpty();
}

function slSave(service) {
  try {
    window.localStorage.setItem(SL_KEY, JSON.stringify(service));
  } catch (e) {
    toast("Could not save the service setlist in this browser.", "error");
  }
  slAutosave();
}

/* One copy of each song per service: every add path asks here first, so a
   song that is already in the list is refused instead of duplicated.
   `exceptIndex` lets a replace keep the song the row already holds. */
function slHasLyric(id, exceptIndex = -1) {
  return slLoad().items.some(
    (item, i) => i !== exceptIndex && item.type === "lyric" && Number(item.id) === Number(id)
  );
}

/* Adding to the service list requires the presentation to have a name.
   A working service can be started blank (New service with no name, or a
   fresh browser profile), but the first item added asks for the name up
   front — items must never land in an unnamed presentation that then
   "doesn't exist" in the dropdown/Library. Cancel or a blank name leaves
   the list untouched; a name is stored on the working service (the same
   place the New-service prompt puts it) and every later add just proceeds. */
async function ensureServiceNamed() {
  const service = slLoad();
  if ((service.name || "").trim()) return true;
  const answer = await promptBox("Presentation name", "", { okText: "OK", maxLength: 60 });
  if (answer === null) return false;
  const name = String(answer).trim().slice(0, 60);
  if (!name) {
    toast("A presentation needs a name before items can be added.", "error");
    return false;
  }
  service.name = name;
  if (!service.date) service.date = todayISO();
  slSave(service);
  /* the named presentation joins the dropdown right away, even before
     its first item lands (the add that follows then updates this entry) */
  slSaveToLibrary({ silent: true, allowEmpty: true });
  renderSetlist();
  return true;
}

/* ---- Presentations library -----------------------------------------------
   Save parks the current service in the app database (Library ▸
   Presentations), so it survives the browser. `slSavedId` remembers which
   entry this setlist came from — Save again updates that entry in place,
   and Clear / a brand-new service starts a fresh one. */
const SL_SAVED_KEY = "tph-service-id";
let slSavedId = Number(window.localStorage.getItem(SL_SAVED_KEY) || 0) || 0;

function slMarkSaved(id) {
  slSavedId = Number(id) || 0;
  try {
    if (slSavedId) window.localStorage.setItem(SL_SAVED_KEY, String(slSavedId));
    else window.localStorage.removeItem(SL_SAVED_KEY);
  } catch (e) { /* storage refused: the link to the entry lasts this session */ }
  /* the header's service dropdown follows the link — app.js listens */
  document.dispatchEvent(new CustomEvent("tph:service", { detail: { action: "link", id: slSavedId } }));
}

async function slSaveToLibrary(opts = {}) {
  const silent = !!(opts && opts.silent);
  const service = slLoad();
  const name = (service.name || "").trim();
  /* the silent autosave only parks a presentation that has earned its
     place in the dropdown: named, and with something in it — unless
     allowEmpty, used when the service is first named so it appears in
     the list right away instead of only after its first item */
  if (silent && !name) return false;
  if (silent && !opts.allowEmpty && !service.items.length) return false;
  const payload = {
    name: name || "Untitled service",
    date: service.date || "",
    items: service.items,
  };
  try {
    let saved = null;
    if (slSavedId) {
      try {
        saved = await TPH.patch(`/api/setlists/${slSavedId}`, payload);
      } catch (error) {
        if (!error || error.status !== 404) throw error;
        saved = null; /* that entry was deleted in the Library — save a new one */
      }
    }
    if (!saved) saved = await TPH.post("/api/setlists", payload);
    slMarkSaved(saved.id); /* also refreshes the header dropdown (app.js listens) */
    if (!silent) toast(`Saved “${saved.name}” to Presentations.`, "ok");
    return true;
  } catch (error) {
    if (silent) return false; /* the working copy is still in the browser; the next change retries */
    fail(error);
    return false;
  }
}

/* The working service lives only in this browser's localStorage, so a
   built service used to vanish from the header dropdown (and the
   Library's Presentations tab) unless it had been saved by hand. Park
   every named, non-empty working service in Presentations automatically:
   slSave schedules this, debounced so a burst of edits (drag-reorder,
   rename, add) becomes one save, and silent so it never toasts per edit.
   The first save creates the dropdown entry (and links it, so later
   saves update that same entry); a brand-new unnamed service creates
   nothing until it is named and holds an item. */
let slAutosaveTimer = null;
function slAutosave() {
  const service = slLoad();
  if (!(service.name || "").trim() || !service.items.length) return;
  window.clearTimeout(slAutosaveTimer);
  slAutosaveTimer = window.setTimeout(() => { slSaveToLibrary({ silent: true }); }, 800);
}

/* Library ▸ Presentations ▸ Open: swap this saved setlist in — it becomes
   the browser copy, and Save now updates this very entry. */
async function slOpenSaved(id) {
  if (!id) return;
  try {
    const saved = await TPH.get(`/api/setlists/${id}`);
    const service = {
      date: String(saved.date || todayISO()),
      name: String(saved.name || ""),
      items: (Array.isArray(saved.items) ? saved.items : [])
        .filter((item) => item && SL_TYPES.includes(item.type)),
    };
    slSave(service);
    slMarkSaved(saved.id);
    renderSetlist();
    renderGroups();
    toast(`Opened “${saved.name}” from Presentations.`, "ok");
  } catch (error) {
    fail(error);
  }
}

/* the part of a file's name people recognise: "C:\clips\ad.mp4" → "ad"
   (the server titles a played file exactly like this) */
function fileStem(raw) {
  const base = String(raw || "").split(/[\\/]/).pop() || "";
  return base.replace(/\.[^.]+$/, "");
}

/* a short label for one item — the library lists fill in the real titles
   once loadPickers has fetched them */
function slLabel(item) {
  if (!item) return "";
  if (item.type === "lyric") {
    const hit = lyricList.find((l) => l.id === item.id);
    return hit ? hit.title : "Missing song";
  }
  if (item.type === "pptx") {
    const hit = deckList.find((d) => d.id === item.id);
    return hit ? hit.title : "Missing presentation";
  }
  if (item.type === "custom") return String(item.name || item.title || "New Presentation");
  if (item.type === "video") {
    const hit = videoList.find((v) => v.id === item.id);
    return hit ? hit.name : "Missing video";
  }
  if (item.type === "image") {
    if (item.path) return fileStem(item.path) || "Still image";
    if (item.name) return String(item.name);
    const hit = imageList.find((v) => v.id === item.id) || bgLibrary.find((v) => v.id === item.id);
    return hit ? hit.name : "Missing image";
  }
  if (item.type === "scripture") {
    /* By default the row reads as the passage itself ("Genesis 1:1-2 (KJV)"):
       the verse list below it is the truth. A saved name, if one exists,
       wins; the passage it shows is never changed from this row. */
    if (item.name) return String(item.name);
    const ref = String(item.ref || "Passage");
    return item.version ? `${ref} (${item.version})` : ref;
  }
  if (item.type === "file") return fileStem(item.path) || "Video file";
  if (item.type === "countdown") {
    const total = Math.max(0, Number(item.duration) || 0);
    const two = (n) => String(n).padStart(2, "0");
    return `${item.label ? String(item.label) : "Countdown"} · ${Math.floor(total / 60)}:${two(total % 60)}`;
  }
  return "Item";
}

/* ---- Song arrangements ---------------------------------------------------
   The Song Editor saves named arrangements (an ordered subset of a song's
   slides) inside the song's editor_state. A service-list song row offers
   them in a dropdown, so one service can carry the short version of a song
   and the next can carry the full one. */
function slSong(item) {
  if (!item || item.type !== "lyric") return null;
  return lyricList.find((song) => Number(song.id) === Number(item.id)) || null;
}

function slArrangements(item) {
  const song = slSong(item);
  const saved = song && song.editor_state;
  const list = saved && Array.isArray(saved.arrangements) ? saved.arrangements : [];
  return list.filter((entry) => entry && typeof entry === "object");
}

function slArrangementIndex(item) {
  const list = slArrangements(item);
  if (!list.length) return 0;
  const index = Number(item && item.arrangement);
  return Number.isInteger(index) && index >= 0 && index < list.length ? index : 0;
}

function slArrangement(item) {
  const list = slArrangements(item);
  return list[slArrangementIndex(item)] || null;
}

/* ---- Service List rail ----------------------------------------------------
   The rail is the same Service Setlist data drawn the compact way: a numbered
   row per item, with a drag grip, its kind's icon and (when it is known) how
   many slides the item carries. Scripture rows open in place to show every
   verse of the passage. Collapsing it leaves a slim vertical strip, so the
   Slides column gets the width when the operator is not editing the service. */
const SL_ICON = {
  lyric: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  scripture: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>',
  pptx: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/></svg>',
  custom: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M7 9h10M7 13h6"/></svg>',
  video: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="14" height="14" rx="2"/><path d="m17 10 4-3v10l-4-3z"/></svg>',
  file: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="m10 13 4 2.5-4 2.5z"/></svg>',
  image: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/></svg>',
  countdown: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9.5V13l2.5 1.5"/><path d="M9 2.5h6"/></svg>',
};

/* The rail row's small action glyphs (reorder, stage, edit, remove) and the
   dotted drag grip, drawn as icons so every row reads like a service list. */
const SL_GRIP_ICON = '<svg viewBox="0 0 10 16" width="10" height="16" fill="currentColor" aria-hidden="true"><circle cx="2.5" cy="3" r="1.15"/><circle cx="7.5" cy="3" r="1.15"/><circle cx="2.5" cy="8" r="1.15"/><circle cx="7.5" cy="8" r="1.15"/><circle cx="2.5" cy="13" r="1.15"/><circle cx="7.5" cy="13" r="1.15"/></svg>';
const SL_ACT_ICON = {
  up: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
  chevronDown: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  cue: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  replace: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h13"/><path d="m13 3 4 4-4 4"/><path d="M20 17H7"/><path d="m11 13-4 4 4 4"/></svg>',
  bg: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/></svg>',
  del: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};

/* The lyric slide count, without asking the server: the same split the
   projector's builder does (a section per heading, blank lines and
   lines-per-slide chunking inside it). 0 means "not known yet". */
const SL_SECTION_RE = /^\s*\[([^\[\]]+)\]\s*$/;
const SL_HEADER_RE = /^\s*(?:intro|outro|verse|chorus|pre[\s-]?chorus|post[\s-]?chorus|bridge|refrain|tag|interlude|instrumental|hook)(?:[\s.:\-]*\d+[a-z]?)?\s*[:.]?\s*$/i;

function slSectionLines(text) {
  const sections = [{ lines: [] }];
  String(text || "").replace(/\r\n/g, "\n").split("\n").forEach((line) => {
    if (SL_SECTION_RE.test(line) || SL_HEADER_RE.test(line)) {
      sections.push({ lines: [] });
    } else {
      sections[sections.length - 1].lines.push(line);
    }
  });
  return sections;
}

/* how many verses a Scripture reference covers ("Genesis 1:1-2" → 2), so the
   row's count badge means something for passages too */
function slVerseCount(ref) {
  const after = String(ref || "").split(":")[1];
  if (!after) return 0;
  return after.split(",").reduce((sum, part) => {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?/);
    if (!m) return sum;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    return to >= from ? sum + to - from + 1 : sum;
  }, 0);
}

function slSlideCount(item) {
  if (!item) return 0;
  if (item.type === "custom") return customSlides(item).length;
  if (item.type === "pptx") {
    const deck = deckList.find((d) => d.id === item.id);
    return deck ? Number(deck.slide_count) || 0 : 0;
  }
  if (item.type !== "lyric") return 0;
  const song = lyricList.find((l) => l.id === item.id);
  if (!song) return 0;
  const per = Math.max(
    1,
    Math.min(
      5,
      Number(song.lines_per_slide) ||
        Number(currentPrefs && currentPrefs.lines_per_slide) ||
        3
    )
  );
  const byStanza = song.slide_mode === "stanza";
  let total = 0;
  slSectionLines(song.lyrics).forEach((section) => {
    let run = 0;
    const flush = () => {
      if (!run) return;
      total += byStanza ? 1 : Math.max(1, Math.ceil(run / per));
      run = 0;
    };
    section.lines.forEach((line) => {
      if (line.trim()) run += 1;
      else flush();
    });
    flush();
  });
  /* a chosen arrangement carries exactly its own ordered subset */
  const arrangement = slArrangement(item);
  const order = arrangement && Array.isArray(arrangement.order) ? arrangement.order : [];
  if (order.length) return order.length;
  return total || 1;
}

/* ---- Scripture rows: show the verses in place ---------------------------
   A Scripture item opens like a folder: one row per verse of the passage,
   grouped exactly as the slide builder groups them (fetched through
   /api/present/deck, so slide overrides and verse-per-slide settings match
   what cueing the item really shows). Clicking a verse rebuilds the passage
   one verse per slide, puts ONLY that verse straight on the projector and
   marks it; the arrow keys walk to the next / previous verse. Only Scripture
   items get this; songs keep their flow panel. */
const SL_OPEN_KEY = "tph-service-open";
let slOpenKeys = new Set();
try {
  const saved = JSON.parse(window.localStorage.getItem(SL_OPEN_KEY) || "[]");
  if (Array.isArray(saved)) slOpenKeys = new Set(saved.map(String));
} catch (e) { /* optional */ }

function slSaveOpenKeys() {
  try {
    window.localStorage.setItem(SL_OPEN_KEY, JSON.stringify([...slOpenKeys]));
  } catch (e) { /* not remembered — still open this session */ }
}

/* The Scripture row being renamed in place (-1 = none), and the one verse row
   the operator last clicked ("owner|verse"). Only one verse is ever marked at
   a time; the arrows walk that single mark up and down the list. */
let slRenamingIndex = -1;
let slVersePick = "";

function startScriptureRename(index) {
  slRenamingIndex = index;
  renderSetlist();
  requestAnimationFrame(() => {
    const input = qs("#sl-list .sl-rename");
    if (!input) return;
    input.focus();
    input.select();
  });
}

function commitScriptureRename(value) {
  if (slRenamingIndex < 0) return;
  const service = slLoad();
  const item = service.items[slRenamingIndex];
  slRenamingIndex = -1;
  if (item && itemIsScripture(item)) {
    const name = String(value || "").trim();
    if (name) item.name = name;
    else delete item.name;
    slSave(service);
  }
  renderSetlist();
}

/* Replace this Scripture row's passage with another one, in place: the
   dialog the "+ Add" flow uses, opened on the existing item, so the new
   reference / version / verses-per-slide take this row's exact position
   instead of appending a new item the operator then has to drag around.
   Unlike Rename (a label only), this changes what the row actually shows. */
function replaceScriptureItem(item, index) {
  if (!item || !itemIsScripture(item)) return;
  addScriptureDialog(item, index);
}

/* Stable across reorders: a scripture row is identified by what it shows. */
function slItemKey(item) {
  if (!item) return "";
  if (item.type === "scripture") {
    return `scripture|${item.ref || ""}|${item.version || ""}|${item.per || ""}`;
  }
  return `${item.type}|${item.id || item.path || item.title || ""}`;
}

const slVerseCache = new Map(); /* key -> { loading, verses, error } */

function slVerses(item) {
  const key = slItemKey(item);
  let entry = slVerseCache.get(key);
  if (entry) return entry;
  if (item.type === "custom") {
    /* a verse-selection item already carries its verses in its slides —
       no lookup to fetch, and nothing for a stale reference to break */
    const verses = [];
    customSlides(item).forEach((slide, at) => {
      (slide.verses || []).forEach((v) => {
        verses.push({ verse: v.verse, text: v.text, slide: at });
      });
    });
    entry = { loading: false, verses, error: "" };
    slVerseCache.set(key, entry);
    return entry;
  }
  entry = { loading: true, verses: [], error: "" };
  slVerseCache.set(key, entry);
  const params = new URLSearchParams({ kind: "scripture", reference: item.ref || "" });
  if (item.version) params.set("version", item.version);
  if (item.per) params.set("verses_per_slide", String(item.per));
  TPH.get(`/api/present/deck?${params.toString()}`)
    .then((deck) => {
      const verses = [];
      ((deck && deck.slides) || []).forEach((slide, at) => {
        (slide.verses || []).forEach((v) => {
          verses.push({ verse: v.verse, text: v.text, slide: at });
        });
      });
      entry.loading = false;
      entry.verses = verses;
      renderSetlist();
    })
    .catch((error) => {
      entry.loading = false;
      entry.error = (error && error.message) || "Could not load the verses.";
      renderSetlist();
    });
  return entry;
}

/* The verse rows under one opened Scripture item. */
function slVersesHTML(item, index) {
  const entry = slVerses(item);
  if (entry.loading) {
    return `<div class="sl-verses" data-owner="${index}"><div class="sl-verse-empty">Loading verses…</div></div>`;
  }
  if (entry.error) {
    return `<div class="sl-verses" data-owner="${index}"><div class="sl-verse-empty">${esc(entry.error)}</div></div>`;
  }
  if (!entry.verses.length) {
    return `<div class="sl-verses" data-owner="${index}"><div class="sl-verse-empty">No verses found.</div></div>`;
  }
  return `<div class="sl-verses" data-owner="${index}">${entry.verses
    .map(
      (v, at) => `
      <button type="button" class="sl-verse" data-owner="${index}" data-slide="${v.slide}" data-verse="${v.verse}" data-pos="${at}"
              title="Show only this verse live" aria-pressed="false">
        <span class="sl-verse-num">${v.verse}</span>
        <span class="sl-verse-text"><b>Verse ${v.verse}</b> - ${esc(scriptureCaseText(v.text))}</span>
      </button>`
    )
    .join("")}</div>`;
}

/* One Scripture row, exactly as the reference: number, grip, passage icon,
   title, the verse badge, then Show verses / Rename slide / Replace passage /
   Remove. Rename only relabels the row; Replace swaps the passage itself,
   in place, through the passage dialog.
   There are deliberately no move or cue arrows here: the row drags to
   reorder, and clicking the passage (or one of its verses) shows it. */
function slScriptureRowHTML(item, index, open, badge, badgeTitle) {
  const renaming = slRenamingIndex === index;
  const title = renaming
    ? `<input class="sl-name sl-rename" type="text" maxlength="120" value="${esc(slLabel(item))}"
             aria-label="Rename this Scripture slide" spellcheck="false">`
    : `<button type="button" class="sl-name" data-sl="cue" title="Show this passage live">${esc(slLabel(item))}</button>`;
  const action = (act, cls, tip, icon, extra = "") =>
    `<button type="button" class="sl-act${cls}" data-sl="${act}" data-tip="${tip}" aria-label="${tip}"${extra}>${icon}</button>`;
  return `
    <div class="sl-item sl-item-scripture${open ? " open" : ""}" data-idx="${index}" data-type="scripture" draggable="true" title="Drag to reorder">
      <span class="sl-num">${index + 1}</span>
      <span class="sl-grip" aria-hidden="true" title="Drag to reorder">${SL_GRIP_ICON}</span>
      <span class="sl-ico k-scripture" title="${KIND_BADGE.scripture}" aria-hidden="true">${SL_ICON.scripture}</span>
      ${title}
      <span class="sl-count"${badge ? ` title="${badgeTitle}"` : ' data-empty="1" aria-hidden="true"'}>${badge || ""}</span>
      <span class="sl-acts">
        ${action("expand", " sl-expand", open ? "Hide verses" : "Show verses", SL_ACT_ICON.chevronDown, ` aria-expanded="${open ? "true" : "false"}"`)}
        ${action("rename", "", "Rename slide", SL_ACT_ICON.edit)}
        ${action("replace", "", "Replace passage", SL_ACT_ICON.replace)}
        ${action("del", " sl-del", "Remove from the service", SL_ACT_ICON.del)}
      </span>
    </div>`;
}

const SL_RAIL_KEY = "tph-service-rail";
let slRailCollapsed = false;
try {
  slRailCollapsed = window.localStorage.getItem(SL_RAIL_KEY) === "collapsed";
} catch (e) { /* optional */ }

function setServiceRailCollapsed(collapsed, remember) {
  slRailCollapsed = !!collapsed;
  const card = qs("#service-card");
  if (!card) return;
  const grid = card.closest(".control-grid");
  card.classList.toggle("collapsed", slRailCollapsed);
  if (grid) grid.classList.toggle("rail-collapsed", slRailCollapsed);
  const btn = qs("#sl-collapse");
  if (btn) {
    btn.setAttribute("aria-expanded", slRailCollapsed ? "false" : "true");
    btn.title = slRailCollapsed
      ? "Expand the Service List rail"
      : "Collapse the Service List rail";
  }
  if (remember) {
    try {
      window.localStorage.setItem(SL_RAIL_KEY, slRailCollapsed ? "collapsed" : "open");
    } catch (e) { /* optional */ }
  }
}

/* ---- group previews ------------------------------------------------------
   The centre column draws ONLY the selected group's slides (the live deck),
   so no other deck is ever fetched for a preview. `deckVersion` counts
   content edits: it is part of renderGroups' signature, so saving an edit
   repaints the group rows. */
let deckVersion = 0;
let stageScrolled = ""; /* last chip we scrolled into view in the centre column */

/* ---- what is loaded, and which item it belongs to ------------------------ */

function normRef(value) {
  return String(value || "").toLowerCase().replace(/\s+/g, "").replace(/[.,;:]+$/, "");
}

/* Does this item describe the deck on screen (or waiting in preview)?
   A countdown is an overlay, never a deck, so it never matches. */
function itemMatches(item, t) {
  if (!item || !t || !t.source_kind || t.source_kind === "none") return false;
  if (item.type === "lyric") return t.source_kind === "lyric" && Number(t.source_id) === Number(item.id);
  if (item.type === "pptx") return t.source_kind === "sermon" && Number(t.source_id) === Number(item.id);
  /* a custom slide is staged as a sermon deck with a NEGATIVE id, so it can
     never be mistaken for one of the saved presentations in the Library */
  if (item.type === "custom") return t.source_kind === "sermon" && Number(t.source_id) === Number(item.id);
  if (item.type === "video") return t.source_kind === "video" && Number(t.source_id) === Number(item.id);
  if (item.type === "image") {
    if (item.path) {
      return t.source_kind === "image" && !t.source_id && t.title === fileStem(item.path);
    }
    return t.source_kind === "image" && Number(t.source_id) === Number(item.id);
  }
  if (item.type === "scripture") {
    return t.source_kind === "scripture" &&
      (normRef(t.title) === normRef(item.ref) || normRef(t.reference) === normRef(item.ref));
  }
  if (item.type === "file") {
    /* a big file played in place: no id, title = the file's name without
       its extension (load_video_file sets exactly that) */
    return t.source_kind === "video" && !t.source_id && String(t.title || "") === fileStem(item.path);
  }
  return false;
}

/* A "New Presentation" item is staged as a sermon deck with a negative id —
   it is the only kind of "sermon" that has no row in the Library. Older saved
   setlists kept one `slide`; newer ones keep a `slides` list. */
function isCustomDeck(t) {
  return !!t && t.source_kind === "sermon" && Number(t.source_id) < 0;
}

function customSlides(item) {
  if (!item) return [];
  if (Array.isArray(item.slides)) return item.slides;
  return item.slide ? [item.slide] : [];
}

/* A slide that carries Bible verses. The Scripture tab builds its passages
   as plain custom slides, so this is what marks them as Scripture. */
function slideIsScripture(slide) {
  return !!(slide && Array.isArray(slide.verses) && slide.verses.length);
}

/* A service item that is a Scripture passage: the dedicated type, or the
   custom deck the Scripture tab sends over (its slides carry verses). */
function itemIsScripture(item) {
  if (!item) return false;
  if (item.type === "scripture") return true;
  if (item.type !== "custom") return false;
  return customSlides(item).some(slideIsScripture);
}

/* The reference a Scripture item shows, whatever shape it travels in. A
   verse-selection item has no ref/version fields: its slides carry
   "Genesis 1:1-3(KJV)" in their reference line, which is where the
   Replace dialog reads its starting point from. */
function customScriptureRef(item) {
  const slides = customSlides(item);
  const slide = slides.find(slideIsScripture) || slides[0] || {};
  const raw = String(slide.reference || (item && item.title) || "").trim();
  const match = raw.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  return match
    ? { ref: match[1].trim(), version: match[2].trim() }
    : { ref: raw, version: "" };
}

function scriptureRefOf(item) {
  if (!item) return { ref: "", version: "" };
  if (item.type === "scripture") {
    return { ref: String(item.ref || ""), version: String(item.version || "") };
  }
  return customScriptureRef(item);
}

/* Write an Edit-dialog change back into the setlist item that owns the custom
   slide. Only the fields the dialog actually changed are sent here, so the
   item's other look settings survive. */
function persistCustomSlide(changes, index = 0) {
  const t = target() || state;
  if (!isCustomDeck(t) || !Object.keys(changes).length) return false;
  const service = slLoad();
  const at = activeItemIndex(service.items, t);
  const item = service.items[at];
  if (!item || item.type !== "custom") return false;
  const list = customSlides(item);
  if (index < 0 || index >= list.length) return false;
  const slide = { ...(list[index] || {}) };
  const names = {
    reference: "reference", text: "text", size: "body_size", head_size: "point_size",
    align: "align", pos: "pos", font: "font", color: "color", head_color: "head_color",
    background_id: "background_id",
    background_file: "background_file", line_height: "line_height",
    line_bg_off: "line_bg_off",
  };
  for (const [key, name] of Object.entries(names)) {
    if (Object.prototype.hasOwnProperty.call(changes, key)) {
      slide[name] = changes[key] || null;
    }
  }
  list[index] = slide;
  item.slides = list;
  delete item.slide; /* migrate an old single-slide item to the list form */
  slVerseCache.delete(slItemKey(item));
  slSave(service);
  deckVersion += 1;
  renderSetlist();
  return true;
}

/* Remove a slide from the custom presentation's saved setlist item as well
   as from the live deck, so cueing it again shows the same shorter deck. */
function removeCustomSlide(index) {
  const t = target() || state;
  if (!isCustomDeck(t)) return false;
  const service = slLoad();
  const at = activeItemIndex(service.items, t);
  const item = service.items[at];
  if (!item || item.type !== "custom") return false;
  const list = customSlides(item);
  if (list.length <= 1) return false;
  list.splice(index, 1);
  item.slides = list;
  delete item.slide;
  slVerseCache.delete(slItemKey(item));
  slSave(service);
  deckVersion += 1;
  renderSetlist();
  return true;
}

/* Save a control-screen slide edit on the setlist item itself, so cueing the
   song again rebuilds the same words / look instead of the saved original. */
function persistSlideOverride(index, changes) {
  const t = target() || state;
  const service = slLoad();
  const at = activeItemIndex(service.items, t);
  const item = service.items[at];
  if (!item || index < 0) return false;
  item.slide_overrides = { ...(item.slide_overrides || {}) };
  item.slide_overrides[index] = {
    ...(item.slide_overrides[index] || {}),
    ...changes,
  };
  slSave(service);
  deckVersion += 1;
  renderSetlist();
  return true;
}

/* the setlist item the current target came from (-1 = none / not in service) */
function activeItemIndex(items, t) {
  const list = items || slLoad().items;
  const now = t || target();
  for (let i = 0; i < list.length; i++) if (itemMatches(list[i], now)) return i;
  return -1;
}

/* the previous / next item of the service (null at the ends). With nothing
   loaded, "next" means the first item — pressing Next starts the service. */
function neighbourItem(dir) {
  const items = slLoad().items;
  if (!items.length) return null;
  const cur = activeItemIndex(items);
  if (cur < 0) return dir > 0 ? items[0] : null;
  const next = cur + dir;
  return next >= 0 && next < items.length ? items[next] : null;
}

/* ---- staging an item -----------------------------------------------------
   Every path lands in Preview first (stage-first): cueItem loads the item
   and reports whether it REALLY became the target, so a failed load — or a
   countdown, which is only an overlay — never lets a double-click commit
   the deck that was staged before it. */
let cueFlight = null; /* {sig, promise, done, at} — a second click rides along */

function runCue(item) {
  try {
    if (item.type === "lyric") {
      /* Songs skip Preview: clicking one in the setlist puts it straight on
         the projector (the operator can still pick a slide afterwards). */
      return loadDeck(
        {
          kind: "lyric",
          lyric_id: item.id,
          overrides: item.slide_overrides || null,
          arrangement: slArrangements(item).length ? slArrangementIndex(item) : null,
        },
        { stage: false }
      );
    }
    if (item.type === "pptx") {
      return loadDeck(
        { kind: "sermon", sermon_id: item.id, overrides: item.slide_overrides || null },
        { stage: true }
      );
    }
    if (item.type === "custom") {
      const slides = customSlides(item);
      if (!slides.length) { toast("That presentation has no slides.", "error"); return Promise.resolve(); }
      return loadDeck(
        { kind: "custom", sermon_id: item.id, slides },
        { stage: true }
      );
    }
    if (item.type === "scripture") {
      if (!item.ref) { toast("This passage has no reference.", "error"); return Promise.resolve(); }
      return loadDeck({
        kind: "scripture",
        reference: item.ref,
        version: item.version || null,
        verses_per_slide: item.per || null,
        overrides: item.slide_overrides || null,
      }, { stage: true });
    }
    if (item.type === "video") {
      if (!item.id) { toast("That video is no longer in the library.", "error"); return Promise.resolve(); }
      return goVideo(item.id);
    }
    if (item.type === "file") return playVideoFile(item.path);
    if (item.type === "image") {
      if (item.path) return goPictureFile(item.path);
      if (!item.id) { toast("That image is no longer in the library.", "error"); return Promise.resolve(); }
      return goPicture(item.id);
    }
    if (item.type === "countdown") { activateCountdown(item); return Promise.resolve(); }
  } catch (error) {
    fail(error);
  }
  return Promise.resolve();
}

/* where a cue should land: the first slide, the last one, or a chosen slide
   (its index in the item's own list, with the song's lead blank accounted for) */
function cueDestination(where) {
  const total = vTotal();
  if (!total) return null;
  let dest = null;
  if (where === "first") dest = 0;
  else if (where === "last") dest = total - 1;
  else if (Number.isFinite(Number(where))) dest = Number(where) + (leadBlank() ? 1 : 0);
  if (dest === null) return null;
  return Math.max(0, Math.min(dest, total - 1));
}

function positionCued(where) {
  const dest = cueDestination(where);
  if (dest !== null) stagedIndex = dest;
}

async function cueItem(item, where) {
  if (!item) return false;
  const sig = JSON.stringify(item);
  const reuse = cueFlight && cueFlight.sig === sig &&
    (!cueFlight.done || Date.now() - cueFlight.at < 700);
  if (!reuse) {
    const flight = { sig, promise: null, done: false, at: Date.now() };
    flight.promise = runCue(item).finally(() => { flight.done = true; flight.at = Date.now(); });
    cueFlight = flight;
  }
  try { await cueFlight.promise; } catch (error) { /* runCue never throws */ }
  const ok = itemMatches(item, target());
  if (ok && item.type === "lyric") {
    /* a song goes straight to live: there is no staged copy or staged slide
       left behind for it (other items keep their preview behaviour). A cue
       that names a slide moves the live deck straight there. */
    stagedIndex = null;
    if (where !== undefined && where !== null) {
      const dest = cueDestination(where);
      if (dest !== null) goVirtual(dest);
    }
  } else if (ok && isStaged() && where !== undefined && where !== null) {
    /* only a staged deck has a preview slide to position */
    positionCued(where);
  }
  if (state) renderControl();
  return ok;
}

/* ---- countdowns from the setlist ---------------------------------------- */

function activateCountdown(item) {
  const isTarget = (item.mode || "down") === "target";
  const duration = isTarget ? 0 : Math.max(1, Number(item.duration) || 300);
  const s = cdLoad();
  s.mode = item.mode || "down";
  s.duration = duration;
  if (item.position) s.position = item.position;
  if (item.align) s.align = item.align;
  /* placement travels with the item: the group offset older items carry and
     the per-text offsets the studio now writes. Missing keys mean "in place",
     so one timer's drag never leaks into the next. */
  ["offsetX", "offsetY", "title_offsetX", "title_offsetY", "time_offsetX", "time_offsetY", "sub_offsetX", "sub_offsetY"]
    .forEach((k) => { s[k] = Number(item[k]) || 0; });
  if (item.spacing !== undefined) s.spacing = Number(item.spacing) || 0;
  if (item.size) s.size = Number(item.size);
  if (item.font !== undefined) s.font = item.font;
  if (item.weight) s.weight = Number(item.weight);
  if (item.color) s.color = item.color;
  if (item.subtext !== undefined) s.subtext = item.subtext;
  if (item.target_time !== undefined) s.target_time = item.target_time;
  if (item.hideAtZero !== undefined) s.hideAtZero = !!item.hideAtZero;
  if (item.background !== undefined) s.background = item.background;
  if (item.background_media !== undefined) s.background_media = item.background_media;
  if (item.clock_style) s.clock_style = item.clock_style;
  /* the rest of the studio look travels with the item too, or the projector
     quietly drifts from the preview it was edited in */
  if (item.title_size !== undefined) s.title_size = Number(item.title_size) || 0;
  if (item.sub_size !== undefined) s.sub_size = Number(item.sub_size) || 0;
  s.title_font = item.title_font !== undefined ? item.title_font : null;
  s.sub_font = item.sub_font !== undefined ? item.sub_font : null;
  if (item.char_spacing !== undefined) s.char_spacing = Number(item.char_spacing) || 0;
  if (item.top_spacing !== undefined) s.top_spacing = Number(item.top_spacing) || 0;
  if (item.bottom_spacing !== undefined) s.bottom_spacing = Number(item.bottom_spacing) || 0;
  if (item.glow_on !== undefined) s.glow_on = !!item.glow_on;
  if (item.overtime !== undefined) s.overtime = !!item.overtime;
  if (item.label_size !== undefined) s.label_size = Number(item.label_size) || 0;
  if (item.label_pos) s.label_pos = item.label_pos;
  if (item.label_color !== undefined) s.label_color = item.label_color;
  if (item.glow_color !== undefined) s.glow_color = item.glow_color;
  if (item.glow_strength !== undefined) s.glow_strength = Number(item.glow_strength) || 0;
  /* per-text design overrides travel with the item; absent ones reset to
     "follow the shared setting" so one timer's tweaks never leak into the next */
  ["title_color", "time_color", "sub_color", "title_align", "time_align", "sub_align", "title_glow_color", "sub_glow_color"]
    .forEach((k) => { s[k] = item[k] !== undefined ? item[k] : null; });
  ["title_char_spacing", "sub_char_spacing", "title_top_spacing", "time_top_spacing", "sub_top_spacing", "title_bottom_spacing", "time_bottom_spacing", "sub_bottom_spacing", "title_glow_strength", "sub_glow_strength"]
    .forEach((k) => { s[k] = item[k] !== undefined && item[k] !== null && item[k] !== "" && Number.isFinite(Number(item[k])) ? Number(item[k]) : null; });
  ["title_glow_on", "sub_glow_on"]
    .forEach((k) => { s[k] = item[k] !== undefined && item[k] !== null ? !!item[k] : null; });
  s.label = String(item.label || "");
  s.show = item.show === undefined ? true : !!item.show;
  if (item.stage !== undefined) s.stage = !!item.stage;
  /* Pressing ▶ on a setlist timer means "run it now" — so it has to be on the
     screen. A countdown parked in the setlist (added, not started) carries
     show:false, which used to hide a clock that was already ticking. Only an
     explicit stage-only item stays off the main output. */
  if (!s.show && !s.stage) s.show = true;
  /* Target Time counts to ONE fixed moment — decided here, at the press of
     ▶ (or Go Live). Without a usable HH:MM there is nothing to count to. */
  if (s.mode === "target") {
    s.targetAt = cdDeadline(s, Date.now());
    if (!s.targetAt) {
      toast("Set a target time (HH:MM) for this countdown first.", "error");
      return;
    }
  } else {
    s.targetAt = 0;
  }
  s.running = false;
  s.baseMs = 0;
  s.startedAt = 0;
  if (item.bg) {
    try { window.localStorage.setItem("tph-cd-bg", item.bg); } catch (e) { /* optional */ }
  }
  s.running = true;
  s.startedAt = Date.now();
  cdMaterializeLines(s); /* each text keeps its own look on the output, whatever shared settings the item carried */
  cdSave(s);
  fillCountdownForm(s);
  toast(`Countdown started: ${slLabel(item)}`);
}

/* the Countdown card mirrors whatever is running (storage is the truth) */
function fillCountdownForm(s) {
  if (!qs("#countdown-card")) return;
  qsa('input[name="cd-mode"]').forEach((r) => { r.checked = r.value === s.mode; });
  qs("#cd-min").value = Math.floor(s.duration / 60);
  qs("#cd-sec").value = s.duration % 60;
  qs("#cd-label").value = s.label || "";
  qs("#cd-hide-zero").checked = !!s.hideAtZero;
  qsa("[data-cd-mode]").forEach((b) => b.classList.toggle("active", b.dataset.cdMode === s.mode));
  qsa("[data-cd-target]").forEach((b) => b.classList.toggle("active", b.dataset.cdTarget === "main"));
  qs("#cd-show").checked = !!s.show;
  qs("#cd-readout").textContent = cdFormat(s);
}

/* The setlist owns the clock: a countdown that leaves the service has to
   close with it, or the projector and the Stage Display keep ticking on a
   timer nobody can see any more. Two timers count as "the same" when they
   would draw the same clock — same label and same length (target timers
   compare their target time instead). */
function countdownSame(a, b) {
  if (!a || !b) return false;
  if (String(a.label || "") !== String(b.label || "")) return false;
  const am = a.mode || "down";
  const bm = b.mode || "down";
  if (am !== bm) return false;
  /* a target timer has no usable length — its target time is its identity */
  if (am === "target") return String(a.target_time || "") === String(b.target_time || "");
  /* neither has a length: a live clock is just the time of day */
  if (am === "now") return true;
  return Math.max(1, Number(a.duration) || 0) === Math.max(1, Number(b.duration) || 0);
}

/* Take the live clock down: stop it and hide it on every window that shows
   it. Used when its setlist item is removed (or the whole service is
   cleared) — the audience output and the stage monitor both follow. */
function closeLiveCountdown() {
  const s = cdLoad();
  if (!s.running && !s.show && !s.stage && cdElapsed(s) <= 0) return; /* already down */
  cdSave({ ...s, running: false, show: false, stage: false, baseMs: 0, startedAt: 0, targetAt: 0 });
}

/* the rows of the Service Setlist card (the date / name boxes are only
   written while they are not being typed in). This is the one list on the
   page: it carries every function the old Service panel had — stage (▶),
   edit, reorder, remove — and the "On screen" marker for a deck that is
   not part of the service. */
function renderSetlist() {
  const host = qs("#sl-list");
  if (!host) return;
  const service = slLoad();
  const dateBox = qs("#sl-date");
  const nameBox = qs("#sl-name");
  if (dateBox && document.activeElement !== dateBox) dateBox.value = service.date || "";
  if (nameBox && document.activeElement !== nameBox) nameBox.value = service.name || "";

  /* which item the deck on screen / waiting in preview came from, so an
     item outside the service can be marked "On screen" at the bottom */
  const t = target() || state;
  const loaded = !!state && !!t && t.source_kind !== "none" && (t.total || 0) > 0;
  const activeIdx = loaded ? activeItemIndex(service.items, t) : -1;

  const countBadge = qs("#sl-count");
  if (countBadge) {
    countBadge.textContent = String(service.items.length);
    countBadge.dataset.zero = service.items.length ? "0" : "1";
  }

  const rows = service.items.map((item, index) => {
    const count = slSlideCount(item);
    const open = itemIsScripture(item) && slOpenKeys.has(slItemKey(item));
    let verses = 0;
    if (item.type === "scripture") verses = slVerseCount(item.ref);
    else if (itemIsScripture(item)) {
      verses = customSlides(item).reduce(
        (n, slide) => n + ((slide.verses || []).length),
        0
      );
    }
    if (open) {
      /* once the verses are listed, the badge counts what is really there
         (a chapter reference has no verse range to parse otherwise) */
      const entry = slVerses(item);
      if (entry.verses && entry.verses.length) verses = entry.verses.length;
    }
    const badge = verses || count;
    const badgeTitle = verses
      ? `${verses} verse${verses === 1 ? "" : "s"}`
      : `${count} slide${count === 1 ? "" : "s"}`;
    const editable = ["lyric", "scripture", "file", "image", "countdown", "custom"].includes(item.type);
    /* Songs get the Song Library's own row shape: note tile, title + count,
       the arrangement picker under it, and just Edit / Remove on the right.
       Clicking the title (or any of its slides) puts the song live at once. */
    const arrangements = item.type === "lyric" ? slArrangements(item) : [];
    const arrangementAt = arrangements.length ? slArrangementIndex(item) : -1;
    const arrangementSelect = arrangements.length
      ? `<select class="sl-arrangement" data-sl="arrangement" title="Arrangement" aria-label="Arrangement">${arrangements
          .map((entry, at) => `<option value="${at}"${at === arrangementAt ? " selected" : ""}>${esc(entry.name || `Arrangement ${at + 1}`)}</option>`)
          .join("")}</select>`
      : "";
    let row;
    if (item.type === "lyric") {
      row = `
      <div class="sl-item sl-item-song" data-idx="${index}" data-type="lyric" draggable="true" title="Drag to reorder">
        <span class="sl-num">${index + 1}</span>
        <span class="sl-grip" aria-hidden="true" title="Drag to reorder">${SL_GRIP_ICON}</span>
        <span class="sl-ico k-lyric" title="Song" aria-hidden="true">${SL_ICON.lyric}</span>
        <div class="sl-song-main">
          <div class="sl-song-title-line">
            <button type="button" class="sl-name" data-sl="cue" title="Show this song live">${esc(slLabel(item))}</button>
            <span class="sl-count"${badge ? ` title="${badgeTitle}"` : ' data-empty="1" aria-hidden="true"'}>${badge || ""}</span>
          </div>
          ${arrangementSelect}
        </div>
        <span class="sl-acts">
          <button type="button" class="sl-act" data-sl="edit" data-tip="Edit" aria-label="Edit">${SL_ACT_ICON.edit}</button>
          <button type="button" class="sl-act sl-del" data-sl="del" data-tip="Remove from the service" aria-label="Remove from the service">${SL_ACT_ICON.del}</button>
        </span>
      </div>`;
    } else if (itemIsScripture(item)) {
      /* every Scripture item gets the Scripture row — the dedicated type
         and the verse-selection decks alike (they used to fall through to
         the generic row, with no verses, rename or replace) */
      row = slScriptureRowHTML(item, index, open, badge, badgeTitle);
    } else {
      row = `
      <div class="sl-item" data-idx="${index}" data-type="${item.type}" draggable="true" title="Drag to reorder">
        <span class="sl-num">${index + 1}</span>
        <span class="sl-grip" aria-hidden="true" title="Drag to reorder">${SL_GRIP_ICON}</span>
        <span class="sl-ico k-${item.type}" title="${KIND_BADGE[item.type] || item.type}" aria-hidden="true">${SL_ICON[item.type] || ""}</span>
        <button type="button" class="sl-name" data-sl="cue" title="Stage this item (Preview first)">${esc(slLabel(item))}</button>
        <span class="sl-count"${badge ? ` title="${badgeTitle}"` : ' data-empty="1" aria-hidden="true"'}>${badge || ""}</span>
        <span class="sl-acts">
          <button type="button" class="sl-act sl-move" data-sl="up" data-tip="Move up" aria-label="Move up" ${index === 0 ? "disabled" : ""}>${SL_ACT_ICON.up}</button>
          <button type="button" class="sl-act sl-move" data-sl="down" data-tip="Move down" aria-label="Move down" ${index === service.items.length - 1 ? "disabled" : ""}>${SL_ACT_ICON.down}</button>
          <button type="button" class="sl-act" data-sl="cue" data-tip="Stage this item" aria-label="Stage">${SL_ACT_ICON.cue}</button>
          ${editable ? `<button type="button" class="sl-act" data-sl="edit" data-tip="Edit" aria-label="Edit">${SL_ACT_ICON.edit}</button>` : ""}
          <button type="button" class="sl-act sl-del" data-sl="del" data-tip="Remove from the service" aria-label="Remove from the service">${SL_ACT_ICON.del}</button>
        </span>
      </div>`;
    }
    return open ? row + slVersesHTML(item, index) : row;
  });

  /* the deck on screen is not part of this service: say so here, exactly as
     the Service panel's "On screen" header used to */
  if (loaded && activeIdx < 0) {
    rows.push(`
      <div class="sl-item sl-off" data-idx="-1">
        <span class="sl-num">•</span>
        <span class="sl-kind k-live">On screen</span>
        <span class="sl-title">${esc(refWithVersion(t.title) || "Not in this service")}</span>
      </div>`);
  }

  const html = rows.length
    ? rows.join("")
    : '<div class="empty" style="text-align:center"><b>No items yet</b><br>Add songs or media to build your service flow</div>';
  /* only touch the DOM when the markup really changed: this runs on every
     state heartbeat, and a rebuild would drop hover and focus each time */
  if (host.dataset.html !== html) {
    host.innerHTML = html;
    host.dataset.html = html;
  }

  /* No row-count cap: the list flex-fills the rail (CSS: #sl-list is
     flex: 1 inside .sl-rail-body) all the way down to the rail's foot —
     and the MP3 widget docked at its bottom-left — scrolling inside
     itself when the items outgrow the panel. (This used to clamp the
     list to seven rows, leaving dead space below it in the panel and
     slicing the next row in half under an expanded Scripture item.) */
  if (host.style.maxHeight) host.style.maxHeight = "";

  const hint = qs("#sl-hint");
  if (hint) {
    hint.textContent = service.items.length
      ? `${service.items.length} item${service.items.length === 1 ? "" : "s"} in this service. Click one to show it: songs and Scripture go live at once, the rest wait in Preview for Go Live.`
      : "Build the service here: songs, Scripture, PowerPoints, videos, announcements, images and countdowns.";
  }
  markSetlist();
}

/* highlight the items on screen / in preview (cheap — runs every second) */
function markSetlist() {
  const list = qs("#sl-list");
  if (!list) return;
  const items = slLoad().items;
  const liveIdx = activeItemIndex(items, state);
  const targetIdx = activeItemIndex(items, target());
  /* a countdown counts as "the current item" while its clock is going —
     compared as a whole timer, so a Target Time item (whose stored length is
     not what the clock is counting) lights up too */
  const cd = cdLoad();
  const cdLive = cd.running || cdElapsed(cd) > 0;
  qsa("#sl-list .sl-item").forEach((node) => {
    const idx = Number(node.dataset.idx);
    const item = items[idx];
    node.classList.toggle("picked", idx === targetIdx && idx !== liveIdx);
    node.classList.toggle("live", idx === liveIdx);
    node.classList.toggle(
      "counting",
      !!item && item.type === "countdown" && cdLive && countdownSame(cd, item)
    );
  });
  /* An opened Scripture item lights ONE verse row: the one last clicked,
     or the first verse of the slide on screen when the arrows moved it.
     The rows are matched by the verses the slide really carries, not by its
     index, because a verse click rebuilds the passage one verse per slide. */
  const now = target() || state;
  const curSlide = currentSlides()[vIndex()] || null;
  const shownVerses = new Set(
    ((curSlide && curSlide.verses) || []).map((v) => String(v.verse))
  );
  qsa("#sl-list .sl-verses").forEach((host) => {
    const owner = Number(host.dataset.owner);
    const item = items[owner];
    const onIt = !!item && itemMatches(item, now);
    const rows = Array.from(host.querySelectorAll(".sl-verse"));
    let marked = null;
    if (onIt) {
      marked =
        rows.find(
          (row) =>
            `${owner}|${row.dataset.verse}` === slVersePick &&
            shownVerses.has(String(row.dataset.verse))
        ) ||
        rows.find((row) => shownVerses.has(String(row.dataset.verse))) ||
        null;
    }
    rows.forEach((row) => {
      const current = row === marked;
      row.classList.toggle("current", current);
      row.setAttribute("aria-pressed", current ? "true" : "false");
    });
  });
}

/* Drag a setlist row with the left mouse button to reorder the service. The
   ↑ / ↓ buttons stay for anyone who prefers (or needs) the keyboard. */
function initSetlistDrag() {
  const host = qs("#sl-list");
  if (!host) return;
  let from = -1;
  let over = null;

  const rowAt = (node) => {
    const row = node && node.closest ? node.closest(".sl-item") : null;
    return row && Number(row.dataset.idx) >= 0 ? row : null;
  };
  const clearMarks = () => {
    if (over) over.classList.remove("drop-before", "drop-after");
    over = null;
    qsa(".sl-item.dragging", host).forEach((row) => row.classList.remove("dragging"));
  };
  const markAt = (row, clientY) => {
    const r = row.getBoundingClientRect();
    const mark = clientY < r.top + r.height / 2 ? "drop-before" : "drop-after";
    if (over === row && row.classList.contains(mark)) return;
    if (over) over.classList.remove("drop-before", "drop-after");
    over = row;
    row.classList.add(mark);
  };

  host.addEventListener("dragstart", (evt) => {
    /* buttons keep their own mouse behaviour: dragging only starts from the
       row's empty space, badge or title */
    const hit = evt.target && evt.target.closest ? evt.target.closest("button, input, select, textarea") : null;
    if (hit) { evt.preventDefault(); return; }
    const row = rowAt(evt.target);
    if (!row) return;
    from = Number(row.dataset.idx);
    if (!Number.isInteger(from)) { from = -1; return; }
    evt.dataTransfer.effectAllowed = "move";
    try { evt.dataTransfer.setData("text/plain", String(from)); } catch (e) { /* optional */ }
    /* style after the browser has taken the drag image, so the ghost stays
       crisp while the source row dims */
    window.setTimeout(() => row.classList.add("dragging"), 0);
  });

  host.addEventListener("dragover", (evt) => {
    if (from < 0) return;
    const row = rowAt(evt.target);
    if (!row || Number(row.dataset.idx) === from) return;
    evt.preventDefault();
    evt.dataTransfer.dropEffect = "move";
    markAt(row, evt.clientY);
  });

  host.addEventListener("dragleave", (evt) => {
    /* moving between rows fires dragleave too — only clear when the pointer
       really leaves the list */
    if (evt.relatedTarget && host.contains(evt.relatedTarget)) return;
    if (over) over.classList.remove("drop-before", "drop-after");
    over = null;
  });

  host.addEventListener("drop", (evt) => {
    if (from < 0) return;
    const row = rowAt(evt.target);
    if (!row) return;
    evt.preventDefault();
    const to = Number(row.dataset.idx);
    const r = row.getBoundingClientRect();
    const before = evt.clientY < r.top + r.height / 2;
    let dest = before ? to : to + 1;
    if (from < dest) dest -= 1; /* the dragged row is taken out first */
    const service = slLoad();
    const items = service.items;
    if (Number.isInteger(to) && to >= 0 && to < items.length && from !== dest && dest >= 0 && dest <= items.length) {
      const [moved] = items.splice(from, 1);
      items.splice(dest, 0, moved);
      slSave(service);
      renderSetlist();
      renderGroups();
      toast(`Moved ${slLabel(moved)} to position ${dest + 1}.`);
    }
    from = -1;
    clearMarks();
  });

  host.addEventListener("dragend", () => {
    from = -1;
    clearMarks();
  });
}

/* The source bar above the service list: each button drops one more item
   into the running service. Add Song opens the song picker, the rest reuse
   the same dialogs the setlist's "+ Add" uses. */
function initSourceToolbar() {
  const bar = qs(".src-toolbar");
  if (!bar) return;
  bar.addEventListener("click", (evt) => {
    const button = evt.target.closest("[data-source]");
    if (!button || button.disabled) return;
    const source = button.dataset.source;
    if (source === "lyric") return addSongDialog();
    if (source === "pptx") return addDeckDialog();
    if (source === "blank") return addBlankSlide();
    if (source === "video") return addVideoDialog();
    if (source === "image") return addImageFileDialog();
  });
}

/* Small custom tooltips for the row actions ("Show verses", "Edit passage"…).
   The list scrolls, so a CSS-only ::after would be clipped by its overflow;
   the tip is a fixed element on <body>, placed under the button. */
function initRailTooltips() {
  const host = qs("#sl-list");
  if (!host) return;
  let tip = null;
  const hide = () => {
    if (tip) tip.remove();
    tip = null;
  };
  const show = (el) => {
    const text = el.dataset.tip;
    if (!text) return hide();
    hide();
    tip = document.createElement("div");
    tip.className = "sl-tip";
    tip.textContent = text;
    document.body.appendChild(tip);
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const left = Math.max(6, Math.min(r.left + r.width / 2 - t.width / 2, window.innerWidth - t.width - 6));
    let top = r.bottom + 6;
    if (top + t.height > window.innerHeight - 6) top = r.top - t.height - 6;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  host.addEventListener("pointerover", (evt) => {
    const el = evt.target.closest && evt.target.closest("[data-tip]");
    if (el && host.contains(el)) show(el);
  });
  host.addEventListener("pointerout", (evt) => {
    const el = evt.target.closest && evt.target.closest("[data-tip]");
    if (!el) return;
    if (evt.relatedTarget && el.contains(evt.relatedTarget)) return;
    hide();
  });
  host.addEventListener("pointerdown", hide);
  window.addEventListener("scroll", hide, true);
  window.addEventListener("resize", hide);
}

function initSetlistControl() {
  if (!qs("#service-card")) return;
  initSetlistDrag();
  initRailTooltips();
  setServiceRailCollapsed(slRailCollapsed, false);
  qs("#sl-collapse").addEventListener("click", () =>
    setServiceRailCollapsed(!slRailCollapsed, true)
  );
  qs("#sl-add-btn").addEventListener("click", () => openAddDialog(qs("#sl-type").value));

  qs("#sl-list").addEventListener("change", async (evt) => {
    const select = evt.target.closest(".sl-arrangement");
    if (!select) return;
    const row = select.closest(".sl-item");
    const index = row ? Number(row.dataset.idx) : -1;
    const service = slLoad();
    const item = service.items[index];
    if (!item) return;
    item.arrangement = Math.max(0, Number(select.value) || 0);
    slSave(service);
    renderSetlist();
    /* if that song is already on screen, rebuild it in the new arrangement
       right away (staying on the same slide when it still exists);
       otherwise the pick applies the next time it is cued */
    if (state && itemMatches(item, state)) {
      const keep = vIndex();
      await cueItem(item, "first");
      if (vTotal()) goVirtual(Math.min(keep, vTotal() - 1));
    } else {
      renderGroups();
    }
  });

  qs("#sl-list").addEventListener("click", (evt) => {
    /* the arrangement picker has its own change handler above */
    if (evt.target.closest(".sl-arrangement")) return;
    /* the rename box is typing, not a row click */
    if (evt.target.closest(".sl-rename")) return;
    /* One verse at a time: clicking a verse row marks just that verse and
       puts ONLY it on the projector at once (no Preview stop). The passage is
       rebuilt one verse per slide and parked on the clicked verse, so a
       multi-verse slide grouping never puts its neighbours on screen too. */
    const verse = evt.target.closest(".sl-verse");
    if (verse) {
      const owner = Number(verse.dataset.owner);
      const pos = Number(verse.dataset.pos);
      const item = slLoad().items[owner];
      if (item) {
        slVersePick = `${owner}|${verse.dataset.verse}`;
        const where = Number.isFinite(pos) ? pos : Number(verse.dataset.slide);
        const slides = currentSlides();
        const onePerSlide =
          slides.length > 0 &&
          slides.every((slide) => ((slide.verses || []).length <= 1));
        if (item.type === "custom") {
          /* a verse-selection item carries its slides in the setlist, so
             there is no lookup to rebuild one-verse-per-slide from:
             split its own slides that way on the fly and show this verse */
          const split = [];
          customSlides(item).forEach((slide) => {
            (slide.verses || []).forEach((v) => {
              split.push({ ...slide, verses: [v] });
            });
          });
          cueItem({ ...item, slides: split }, where).then((ok) => {
            if (ok) goLive();
            markSetlist();
          });
        } else if (!isStaged() && onePerSlide && itemMatches(item, state)) {
          /* already one verse per slide (a previous pick): just walk to it */
          goVirtual(where);
          markSetlist();
        } else {
          /* keep only the clicked slide's saved edit, re-pinned to the verse's
             own one-per-slide position (overrides are keyed by slide index) */
          const group = Number(verse.dataset.slide);
          const saved = item.slide_overrides && item.slide_overrides[group];
          const oneVerse = {
            ...item,
            per: 1,
            slide_overrides: saved ? { [where]: saved } : null,
          };
          cueItem(oneVerse, where).then((ok) => {
            if (ok) goLive();
            markSetlist();
          });
        }
      }
      return;
    }
    const row = evt.target.closest(".sl-item");
    if (!row) return;
    const index = Number(row.dataset.idx);
    if (index < 0) return; /* the "On screen" marker is not a service item */
    const button = evt.target.closest("[data-sl]");
    /* anywhere else on the row stages the item — the Service panel's
       click-the-header-to-cue behaviour, now living in this list */
    if (!button) return cueItem(slLoad().items[index], "first");
    if (button.disabled) return;
    groupAction(button.dataset.sl, index);
  });

  /* Rename box: Enter saves, Escape cancels, leaving it saves too. */
  qs("#sl-list").addEventListener("keydown", (evt) => {
    const input = evt.target.closest(".sl-rename");
    if (input) {
      if (evt.key === "Enter") {
        evt.preventDefault();
        commitScriptureRename(input.value);
      } else if (evt.key === "Escape") {
        evt.preventDefault();
        slRenamingIndex = -1;
        renderSetlist();
      }
      return;
    }
    /* Arrow keys walk the one marked verse: Down/Right next, Up/Left back.
       They work from a verse row, and from the Show verses button of an
       opened passage (Down starts at the first verse, Up at the last). The
       row keeps focus, so the next press keeps working. */
    const verse = evt.target.closest(".sl-verse");
    const expand = evt.target.closest('.sl-item-scripture.open [data-sl="expand"]');
    if (!verse && !expand) return;
    const dir = evt.key === "ArrowDown" || evt.key === "ArrowRight"
      ? 1
      : evt.key === "ArrowUp" || evt.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    evt.preventDefault();
    evt.stopPropagation();
    const rows = Array.from(qs("#sl-list").querySelectorAll(".sl-verse"));
    if (!rows.length) return;
    const at = verse ? rows.indexOf(verse) : -1;
    const next = at < 0 ? rows[dir > 0 ? 0 : rows.length - 1] : rows[at + dir];
    if (next) {
      next.focus({ preventScroll: true });
      next.click();
    }
  });

  qs("#sl-list").addEventListener("focusout", (evt) => {
    const input = evt.target.closest(".sl-rename");
    if (!input || slRenamingIndex < 0) return;
    /* the pencil is pressed: its click handler saves (or keeps editing) */
    const next = evt.relatedTarget;
    if (next && next.closest && next.closest('[data-sl="rename"]')) return;
    commitScriptureRename(input.value);
  });
}

/* one action on one setlist item: reorder, remove, edit or stage it */
async function groupAction(action, index) {
  const service = slLoad();
  const items = service.items;
  const item = items[index];
  if (!item) return;
  if (action === "up" || action === "down") {
    const to = index + (action === "up" ? -1 : 1);
    if (to < 0 || to >= items.length) return;
    [items[index], items[to]] = [items[to], items[index]];
    slSave(service);
    renderSetlist();
    renderGroups();
    return;
  }
  if (action === "del") {
    const removed = items.splice(index, 1)[0];
    /* A countdown that leaves the service closes with it: the audience
       output and the Stage Display follow the setlist, so the clock it owns
       stops ticking and disappears from both windows. A different timer —
       or another copy of this one still in the service — keeps running. */
    if (
      removed && removed.type === "countdown" &&
      !items.some((other) => other.type === "countdown" && countdownSame(other, removed)) &&
      countdownSame(cdLoad(), removed)
    ) {
      closeLiveCountdown();
    }
    slSave(service);
    renderSetlist();
    renderGroups();
    return;
  }
  if (action === "expand") {
    const key = slItemKey(item);
    if (slOpenKeys.has(key)) slOpenKeys.delete(key);
    else slOpenKeys.add(key);
    slSaveOpenKeys();
    renderSetlist();
    return;
  }
  if (action === "rename") {
    startScriptureRename(index);
    return;
  }
  if (action === "replace") {
    return replaceScriptureItem(item, index);
  }
  if (action === "edit") {
    return editSetlistItem(item, index);
  }
  if (action === "cue") return cueItem(item, "first");
}

async function editSetlistItem(item, index) {
  /* a slide deck is designed in the Deck Editor, opened on this item */
  if (item.type === "custom") return openDeckEditor({ item, slide: 0 });
  if (item.type === "lyric") {
    /* Edit opens the full Song Editor (the same window the Library uses),
       not the Lyrics Flow drawer: the editor covers the words and every
       slide's look in one place. afterEdit refreshes the deck if this song
       is what is live or waiting in preview. */
    try {
      const song = await TPH.get(`/api/lyrics/${item.id}`);
      openLyricEditor(song, (saved) => afterEdit("lyric", saved));
    } catch (error) {
      fail(error);
    }
    return;
  }
  if (item.type === "countdown") return openCountdownPage(index);
  if (item.type === "file") return addFileDialog(item, index);
  if (item.type === "image") return addImageFileDialog(item, index);
  return toast("This item cannot be edited here.", "error");
}

async function addItem(item) {
  if (item.type === "lyric" && slHasLyric(item.id)) {
    toast(`“${slLabel(item)}” is already in the service list.`, "error");
    return false;
  }
  if (!(await ensureServiceNamed())) return false;
  const service = slLoad();
  service.items.push(item);
  slSave(service);
  renderSetlist();
  renderGroups();
  if (typeof libSetlistHint === "function") libSetlistHint();
  toast(`Added: ${slLabel(item)}`);
  return true;
}

function replaceItem(index, item, message) {
  const service = slLoad();
  if (index < 0 || index >= service.items.length) return;
  if (item.type === "lyric" && slHasLyric(item.id, index)) {
    toast(`“${slLabel(item)}” is already in the service list.`, "error");
    return;
  }
  service.items[index] = item;
  slSave(service);
  renderSetlist();
  renderGroups();
  toast(message || "Item updated.");
}

/* Video gets its own picker: library clips only (no background loops), plus
   a local file that plays in place without importing anything. */
function addVideoDialog() {
  const size = Math.min(8, Math.max(3, videoList.length || 3));
  const body = openModal(
    "Add a video",
    `<div class="row" style="justify-content:flex-end;margin-bottom:12px">
      <button class="btn primary" type="button" id="vid-local"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="m6 10 6-6 6 6"/><path d="M4 20h16"/></svg> Import file…</button>
    </div>
    <label class="field"><span>Search</span>
      <input type="search" id="vid-filter" placeholder="Type to filter…"
             autocomplete="off" spellcheck="false"></label>
    <label class="field"><span>Choose one</span>
      <select id="vid-pick" size="${size}">${
        videoList.length
          ? videoList
              .map((v, i) => `<option value="${i}">${esc(v.name)}</option>`)
              .join("")
          : '<option value="-1" disabled>No clips in the library</option>'
      }</select></label>
    <div class="row" style="justify-content:flex-end;margin-top:12px">
      <button class="btn ghost" type="button" data-close>Cancel</button>
      <button class="btn primary" type="button" id="vid-add"${videoList.length ? "" : " disabled"}>Add</button>
    </div>`
  );
  const filter = qs("#vid-filter", body);
  const select = qs("#vid-pick", body);
  filter.addEventListener("input", () => {
    const want = filter.value.trim().toLowerCase();
    const rows = videoList
      .map((v, i) => ({ v, i }))
      .filter(({ v }) => !want || String(v.name).toLowerCase().includes(want));
    select.innerHTML = rows.length
      ? rows.map(({ v, i }) => `<option value="${i}">${esc(v.name)}</option>`).join("")
      : '<option value="-1" disabled>No match</option>';
    qs("#vid-add", body).disabled = !rows.length;
  });
  qs("#vid-add", body).addEventListener("click", () => {
    const v = videoList[Number(select.value)];
    if (!v) return;
    closeModal();
    addItem({ type: "video", id: v.id, name: v.name });
  });
  qs("#vid-local", body).addEventListener("click", async () => {
    const api = window.pywebview && window.pywebview.api;
    if (!api || !api.choose_video_file) {
      return toast("Browse needs the desktop app — paste the path instead.", "error");
    }
    try {
      const picked = await api.choose_video_file();
      if (!picked) return;
      closeModal();
      addItem({ type: "file", path: String(picked) });
    } catch (error) {
      fail(error);
    }
  });
  filter.focus();
}

/* ---- "+ Add" dialogs, one per item type ---------------------------------- */

function openAddDialog(type) {
  if (type === "lyric") {
    return pickOne("Add a song", lyricList, (l) => l.title, (l) => addItem({ type: "lyric", id: l.id }));
  }
  if (type === "pptx") return addDeckDialog();
  /* a slide is built in the Deck Editor, never in a popup form */
  if (type === "custom") return openDeckEditor({ newItem: true });
  if (type === "video") return addVideoDialog();
  if (type === "image") return addImageFileDialog();
  if (type === "scripture") return addScriptureDialog(null, -1);
  if (type === "file") return addFileDialog(null, -1);
  if (type === "countdown") return openCountdownPage();
}

/* ---- Add Song: a floating picker over the service ------------------------
   Search covers everything a song is (title, author, words), and every row's
   + drops it into the service list without leaving the panel. New Song opens
   the full Song Editor, then comes back here with the fresh list. */
function songPickRow(song, inService = false) {
  const count = slSlideCount({ type: "lyric", id: song.id });
  return `<button type="button" class="song-pick-row${inService ? " in-list" : ""}" data-id="${song.id}"${inService ? ' aria-label="Already in the service list"' : ""}>
    <span class="song-pick-info">
      <b>${esc(song.title)}</b>
      <span>${esc(song.author || "Unknown")} · ${count} slide${count === 1 ? "" : "s"}</span>
    </span>
    <span class="song-pick-plus" aria-hidden="true">${inService
      ? '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12.5 5 5L20 6.5"/></svg>'
      : '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>'}</span>
  </button>`;
}

function addSongDialog() {
  const body = openModal(
    "Add Song",
    `<div class="song-pick-search">
       <label class="song-pick-field">
         <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>
         <input id="song-pick-filter" type="search" placeholder="Search by title, author, or lyrics..."
                autocomplete="off" spellcheck="false">
       </label>
       <button type="button" class="btn primary" id="song-pick-new">
         <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
         New Song
       </button>
     </div>
     <div class="song-pick-list" id="song-pick-list"></div>`,
    { className: "song-picker-modal", autosave: true }
  );
  const filter = qs("#song-pick-filter", body);
  const list = qs("#song-pick-list", body);
  const render = () => {
    const needle = filter.value.trim().toLowerCase();
    const rows = lyricList.filter((song) => {
      if (!needle) return true;
      return [song.title, song.author, song.lyrics]
        .map((value) => String(value || "").toLowerCase())
        .join("\n")
        .includes(needle);
    });
    const inService = new Set(
      slLoad().items.filter((item) => item.type === "lyric").map((item) => Number(item.id))
    );
    list.innerHTML = rows.length
      ? rows.map((song) => songPickRow(song, inService.has(Number(song.id)))).join("")
      : `<div class="song-pick-empty">${
          needle
            ? `No song matches “${esc(filter.value.trim())}”.`
            : "No songs yet — press New Song to write the first one."
        }</div>`;
  };
  render();
  filter.addEventListener("input", render);
  filter.addEventListener("keydown", (evt) => {
    if (evt.key !== "Enter") return;
    const first = qs(".song-pick-row", list);
    if (first) first.click();
  });
  list.addEventListener("click", (evt) => {
    const row = evt.target.closest(".song-pick-row");
    if (!row) return;
    const song = lyricList.find((item) => Number(item.id) === Number(row.dataset.id));
    if (!song) return;
    if (slHasLyric(song.id)) {
      toast(`“${song.title}” is already in the service list.`, "error");
      return; /* keep the picker open */
    }
    closeModal();
    addItem({ type: "lyric", id: song.id });
  });
  qs("#song-pick-new", body).addEventListener("click", () => {
    openLyricEditor(null, async () => {
      await loadPickers();
      addSongDialog();
    });
  });
  filter.focus();
}

/* Blank: one empty slide in the service, carrying the previous song's
   background so it never drops to a bare black screen mid-service. */
function addBlankSlide() {
  const service = slLoad();
  let backgroundId = null;
  for (let i = service.items.length - 1; i >= 0; i--) {
    const prev = service.items[i];
    if (prev.type === "lyric" && prev.id) {
      const lyric = lyricList.find((l) => l.id === prev.id);
      backgroundId = (lyric && lyric.background_id) || null;
      break;
    }
  }
  addItem({
    type: "custom",
    id: -Date.now(),
    title: "Blank",
    slides: [{ ...SLIDE_DEFAULTS, title: "Blank", background_id: backgroundId }],
  });
}

/* ---- PowerPoint: import a deck here, or pick one already in the Library ---
   The import endpoint already lives behind the Sermons editor; exposing it in
   the setlist's "+ Add" dialog means an operator never has to leave Present
   to put a .pptx into the running service. */
function addDeckDialog() {
  const body = openModal(
    "Add a PowerPoint presentation",
    `<p class="hint" style="margin-top:0">Import a .pptx, or pick one already in the Library.</p>
     <label class="field"><span>PowerPoint file</span>
       <input type="file" id="pptx-file" accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation">
     </label>
     <label class="field"><span>Import as</span>
       <select id="pptx-mode">
         <option value="design">Keep the design (every slide as a picture)</option>
         <option value="text">Text only — editable, no design</option>
       </select>
     </label>
     <p class="hint">Design mode needs LibreOffice. Without it, import as text.</p>
     <div class="row" style="justify-content:flex-end;margin-top:12px;gap:8px">
       <button class="btn ghost" type="button" data-close>Cancel</button>
       <button class="btn" type="button" id="pptx-pick">Choose from Library…</button>
       <button class="btn primary" type="button" id="pptx-import">Import &amp; add</button>
     </div>`
  );
  qs("#pptx-pick", body).addEventListener("click", () => {
    closeModal();
    pickOne(
      "Add a PowerPoint / slide deck",
      deckList,
      (d) => d.title,
      (d) => addItem({ type: "pptx", id: d.id, title: d.title }),
      async (d) => {
        if (!(await confirmBox(`Delete “${d.title}” from the Library?`))) {
          return false; // keep it in the list
        }
        await TPH.del(`/api/sermons/${d.id}`);
      }
    );
  });
  qs("#pptx-import", body).addEventListener("click", async (button) => {
    const file = qs("#pptx-file", body).files[0];
    if (!file) return toast("Pick a .pptx file first.", "error");
    button.disabled = true;
    try {
      const mode = qs("#pptx-mode", body).value;
      const data = await TPH.postFile("/api/sermons/import-pptx", file, { mode });
      const sermon = data.sermon || {};
      if (!(await addItem({ type: "pptx", id: sermon.id, title: sermon.title || file.name }))) {
        button.disabled = false;
        return;
      }
      closeModal();
      toast(`Imported ${data.slides || sermon.slide_count || 0} slide(s) — in Preview, press Go Live ▶.`);
    } catch (error) {
      fail(error);
      button.disabled = false;
    }
  });
}

/* ---- Custom slide: type the words, pick the look, keep it in the service --- */

/* a plain chooser for everything that already exists in a library.
   The search box narrows the options as you type; option values stay the
   ORIGINAL list indices, so filtering never shifts which entry gets added. */
function pickOne(title, list, labelOf, onPick, onDelete = null) {
  if (!list.length) return toast("Nothing to add yet — import something first.", "error");
  const size = Math.min(8, Math.max(3, list.length));
  const body = openModal(title, `
    <label class="field"><span>Search</span>
      <input type="search" id="pick-filter" placeholder="Type to filter…"
             autocomplete="off" spellcheck="false" style="width:100%">
    </label>
    <label class="field"><span>Choose one</span>
      <select id="pick-one" size="${size}" style="width:100%"></select>
    </label>
    <div class="row" style="justify-content:flex-end;margin-top:12px">
      <button class="btn ghost" type="button" data-close>Cancel</button>
      ${onDelete ? '<button class="btn small danger" type="button" id="pick-delete">Delete</button>' : ""}
      <button class="btn primary" type="button" id="pick-go">Add</button>
    </div>`);
  const select = qs("#pick-one", body);
  const filter = qs("#pick-filter", body);
  const fill = (needle) => {
    const want = (needle || "").trim().toLowerCase();
    const options = list
      .map((entry, i) => ({ entry, i, label: String(labelOf(entry)) }))
      .filter((row) => !want || row.label.toLowerCase().includes(want));
    select.innerHTML = options.length
      ? options
          .map((row, n) => `<option value="${row.i}"${n === 0 ? " selected" : ""}>${esc(row.label)}</option>`)
          .join("")
      : '<option value="-1" disabled selected>No match</option>';
  };
  fill("");
  filter.addEventListener("input", () => fill(filter.value));
  filter.addEventListener("keydown", (evt) => {
    if (evt.key === "Enter") {
      evt.preventDefault();
      go();
    }
    if (evt.key === "Escape") {
      filter.value = "";
      fill("");
    }
  });
  const go = () => {
    const entry = list[Number(select.value)];
    if (!entry) return;
    closeModal();
    onPick(entry);
  };
  const deleteBtn = qs("#pick-delete", body);
  if (deleteBtn) {
    deleteBtn.addEventListener("click", async () => {
      const entry = list[Number(select.value)];
      if (!entry) return;
      deleteBtn.disabled = true;
      try {
        const done = await onDelete(entry);
        if (done === false) return; /* the operator kept it */
        const at = list.indexOf(entry);
        if (at >= 0) list.splice(at, 1);
        fill(filter.value);
        toast("Deleted from the Library.");
      } catch (error) {
        fail(error);
      } finally {
        deleteBtn.disabled = false;
      }
    });
  }
  qs("#pick-go", body).addEventListener("click", go);
  select.addEventListener("dblclick", go);
  filter.focus();
}

/* The same scrollable reading view as the Library's Scripture tab, used
   inside the setlist's Add-passage dialog. */
function scriptureReaderHTML(found, addLabel) {
  const verses = (found.groups || []).flatMap((group) => group.verses || []);
  return `
    <div class="scripture-reader">
      <div class="reader-bar"><b>${esc(found.reference)}</b>
        <span class="badge">${esc(found.version.code)} · ${found.verse_count} verse(s) · ${(found.groups || []).length} slide(s)</span>
      </div>
      <div class="reader-body">
        <aside class="verse-rail">${verses
          .map((v) => `<button type="button" class="vnum-chip" data-v="${Number(v.verse)}">${v.verse}</button>`)
          .join("")}</aside>
        <div class="verse-list">${verses
          .map((v) => `<div class="verse-row" data-v="${Number(v.verse)}"><span class="vnum">${v.verse}</span><span>${esc(scriptureCaseText(v.text))}</span></div>`)
          .join("")}</div>
      </div>
      <div class="reader-foot">
        <button class="btn ghost" type="button" data-reader="clear">Clear</button>
        <span class="grow"></span>
        <button class="btn" type="button" data-reader="add">${addLabel || "＋ Add to presentation"}</button>
        <button class="btn primary" type="button" data-reader="send"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z"/></svg> Send to Output</button>
      </div>
    </div>`;
}

async function addScriptureDialog(existing, index) {
  /* A Bible imported while the app is open must appear here at once: refresh
     the version list from the database every time the dialog opens instead
     of trusting the copy cached at page load. */
  try {
    const data = await TPH.get("/api/bible/versions");
    versionList = data.versions || [];
  } catch (error) { /* keep the cached list */ }
  /* one row per translation, whatever the database holds */
  const versions = [];
  const seenCodes = new Set();
  versionList.forEach((version) => {
    const code = String(version.code || "").toLowerCase();
    if (!code || seenCodes.has(code)) return;
    seenCodes.add(code);
    versions.push(version);
  });
  /* a verse-selection item keeps its passage in its slides, not in
     ref/version fields — read the starting reference from there */
  const existingRef = existing ? scriptureRefOf(existing) : { ref: "", version: "" };
  const existingLabel = existing
    ? String(existing.ref || existingRef.ref || existing.title || "Passage")
    : "";
  const body = openModal(existing ? "Replace passage" : "Add a Scripture passage", `
    <form id="sl-scripture-form">
      <label class="field"><span>Reference</span>
        <input name="ref" maxlength="120" placeholder="John 3:16-17" value="${esc(existing ? existingRef.ref : "")}">
      </label>
      <label class="field"><span>Version</span>
        <select name="version">
          <option value="">default version</option>
          ${versions.map((v) => `<option value="${esc(v.code)}"${existing && existingRef.version === v.code ? " selected" : ""}>${esc(v.code)} — ${esc(v.name)}</option>`).join("")}
        </select>
      </label>
      <label class="field"><span>Verses per slide</span>
        <select name="per">
          <option value="">from settings</option>
          ${[1, 2, 3, 4, 5].map((n) => `<option value="${n}"${existing && Number(existing.per) === n ? " selected" : ""}>${n}</option>`).join("")}
        </select>
      </label>
      ${existing ? '<p class="hint">Replaces this passage in place — the row keeps its position in the service list.</p>' : ""}
      <div id="sl-scripture-preview"></div>
      <div class="row" style="justify-content:flex-end;margin-top:12px">
        <button class="btn ghost" type="button" data-close>Cancel</button>
        <button class="btn" type="button" id="sl-scripture-preview-btn">Preview</button>
        <button class="btn primary" type="submit">${existing ? "Replace" : "Add"}</button>
      </div>
    </form>`);
  body.classList.add("modal-wide");
  const form = qs("#sl-scripture-form", body);
  stopSubmit(form);
  const previewHost = qs("#sl-scripture-preview", body);
  let foundData = null;
  const picked = new Set();
  /* Replacing a passage that is already on screen (or waiting in Preview):
     re-cue the new one at the same slide once it is saved, clamped to what
     the new passage actually has. Captured before anything is swapped. */
  const wasActive = existing ? itemMatches(existing, target()) : false;
  const keepSlide = wasActive ? vIndex() : 0;
  const refreshIfActive = async (item) => {
    if (!wasActive) return;
    await cueItem(item, "first");
    if (vTotal()) goVirtual(Math.min(keepSlide, vTotal() - 1));
  };
  /* a replaced row must not keep the old passage's expanded verse list, its
     marked verse, or its cached verses: an opened row stays open, now on
     the new passage. */
  const clearReplacedState = (newItem) => {
    if (!existing) return;
    const oldKey = slItemKey(existing);
    const wasOpen = slOpenKeys.has(oldKey);
    slVerseCache.delete(oldKey);
    if (slVersePick.startsWith(`${index}|`)) slVersePick = "";
    if (wasOpen) {
      slOpenKeys.delete(oldKey);
      if (newItem) slOpenKeys.add(slItemKey(newItem));
      slSaveOpenKeys();
    }
  };
  qs("#sl-scripture-preview-btn", body).addEventListener("click", async () => {
    const ref = form.elements["ref"].value.trim();
    if (!ref) return toast("Type a reference first.", "error");
    const params = new URLSearchParams({ ref });
    if (form.elements["version"].value) params.set("version", form.elements["version"].value);
    if (form.elements["per"].value) params.set("verses_per_slide", form.elements["per"].value);
    try {
      const found = await TPH.get(`/api/bible/lookup?${params}`);
      foundData = found;
      picked.clear();
      previewHost.innerHTML = scriptureReaderHTML(
        found,
        existing ? "＋ Replace in presentation" : "＋ Add to presentation"
      );
      const sync = () => {
        qsa(".vnum-chip", previewHost).forEach((b) =>
          b.classList.toggle("active", picked.has(Number(b.dataset.v)))
        );
        qsa(".verse-row", previewHost).forEach((r) =>
          r.classList.toggle("active", picked.has(Number(r.dataset.v)))
        );
      };
      /* tap as many verses as needed — the highlight accumulates */
      qsa(".vnum-chip, .verse-row", previewHost).forEach((node) =>
        node.addEventListener("click", () => {
          const n = Number(node.dataset.v);
          if (picked.has(n)) picked.delete(n);
          else picked.add(n);
          sync();
        })
      );
      const selectedSlides = () => {
        /* keep the passage's own verse groupings so a sent selection looks
           exactly like the normal Scripture deck (one slide per range). */
        return (found.groups || [])
          .map((group) => {
            const verses = (group.verses || []).filter(
              (v) => !picked.size || picked.has(Number(v.verse))
            );
            return verses.length
              ? {
                  title: found.reference,
                  reference: `${group.reference || found.reference}(${found.version.code})`,
                  text: "",
                  verses: verses.map((v) => ({ verse: v.verse, text: v.text })),
                }
              : null;
          })
          .filter(Boolean);
      };
      const act = (button) => {
        const kind = button.dataset.reader;
        if (kind === "clear") {
          picked.clear();
          previewHost.innerHTML = "";
          foundData = null;
          return;
        }
        if (picked.size && foundData) {
          const slides = selectedSlides();
          const item = {
            type: "custom",
            id: -Date.now(),
            title: foundData.reference,
            slides,
          };
          closeModal();
          clearReplacedState(item);
          if (existing) {
            replaceItem(index, item, `Replaced “${existingLabel}” with “${foundData.reference}”.`);
          }
          if (kind === "send") {
            loadDeck({ kind: "custom", sermon_id: item.id, slides }, { stage: true });
          } else if (existing) {
            refreshIfActive(item);
          } else {
            addItem(item);
          }
          return;
        }
        form.dataset.send = kind === "send" ? "1" : "";
        form.requestSubmit();
      };
      qsa("[data-reader]", previewHost).forEach((button) =>
        button.addEventListener("click", () => act(button))
      );
    } catch (error) {
      fail(error);
    }
  });
  form.addEventListener("submit", async () => {
    const ref = form.elements["ref"].value.trim();
    if (!ref) return toast("Type a reference like John 3:16.", "error");
    const item = {
      type: "scripture",
      ref,
      version: form.elements["version"].value || "",
      per: Number(form.elements["per"].value) || 0,
    };
    /* Replacing swaps out a passage that works today, so the new reference
       must resolve before the row is touched — a typo or an unimported
       version keeps the dialog open and the old passage in place. The
       canonical label from the lookup ("John 3:16-17") is stored, so the
       row, its verse badge and its verse list all read the new passage. */
    if (existing) {
      const params = new URLSearchParams({ ref: item.ref });
      if (item.version) params.set("version", item.version);
      if (item.per) params.set("verses_per_slide", String(item.per));
      try {
        const found = await TPH.get(`/api/bible/lookup?${params}`);
        item.ref = found.reference || item.ref;
      } catch (error) {
        return fail(error);
      }
    }
    closeModal();
    rememberScriptureRef(item.ref);
    rememberScriptureSearch({ ref: item.ref, version: item.version, per: item.per || 3 });
    const send = form.dataset.send === "1";
    clearReplacedState(item);
    if (existing) replaceItem(index, item, `Replaced “${existingLabel}” with “${item.ref}”.`);
    else addItem(item);
    if (send) cueItem(item, "first");
    else if (existing) refreshIfActive(item);
  });
  const refInput = qs('[name="ref"]', form);
  attachScriptureAutocomplete(refInput); /* same book / chapter suggestions as the Bible tab */
  refInput.focus();
}

function addFileDialog(existing, index) {
  const body = openModal(existing ? "Edit announcement video" : "Add an announcement video (file)", `
    <form id="sl-file-form">
      <label class="field"><span>Video file on this computer</span>
        <div class="row" style="gap:8px">
          <input name="path" style="flex:1 1 auto;min-width:0" placeholder="C:\\Videos\\welcome.mp4"
                 value="${esc(existing ? existing.path : "")}">
          <button class="btn" type="button" id="sl-pick">Browse…</button>
        </div>
      </label>
      <p class="hint">Not imported or copied — it plays from where it lives.
         Sound plays on the projector window.</p>
      <div class="row" style="justify-content:flex-end;margin-top:12px">
        <button class="btn ghost" type="button" data-close>Cancel</button>
        <button class="btn primary" type="submit">${existing ? "Save" : "Add"}</button>
      </div>
    </form>`);
  const form = qs("#sl-file-form", body);
  stopSubmit(form);
  qs("#sl-pick", body).addEventListener("click", async () => {
    const api = window.pywebview && window.pywebview.api;
    if (!api || !api.choose_video_file) {
      return toast("Browse needs the desktop app — paste the full path instead.", "error");
    }
    try {
      const picked = await api.choose_video_file();
      if (picked) form.elements["path"].value = String(picked);
    } catch (error) {
      fail(error);
    }
  });
  form.addEventListener("submit", () => {
    const path = form.elements["path"].value.trim().replace(/^["']+|["']+$/g, "");
    if (!path) return toast("Pick a video file first.", "error");
    closeModal();
    const item = { type: "file", path };
    if (existing) replaceItem(index, item);
    else addItem(item);
  });
  qs('[name="path"]', form).focus();
}

/* A still image from disk: same as an announcement video — no upload, no
   library row, and the picture stays wherever it lives on this computer. */
function addImageFileDialog(existing, index) {
  const body = openModal(existing ? "Edit still image" : "Add a still image (file)", `
    <form id="sl-image-form">
      <label class="field"><span>Image file on this computer</span>
        <div class="row" style="gap:8px">
          <input name="path" style="flex:1 1 auto;min-width:0" placeholder="C:\\Pictures\\welcome.png"
                 value="${esc(existing && existing.path ? existing.path : "")}">
          <button class="btn" type="button" id="sl-image-pick">Browse…</button>
        </div>
      </label>
      <p class="hint">Not imported or copied — it shows from where it lives and never enters the Background library.</p>
      <div class="row" style="justify-content:flex-end;margin-top:12px">
        <button class="btn ghost" type="button" data-close>Cancel</button>
        <button class="btn primary" type="submit">${existing ? "Save" : "Add"}</button>
      </div>
    </form>`);
  const form = qs("#sl-image-form", body);
  stopSubmit(form);
  qs("#sl-image-pick", body).addEventListener("click", async () => {
    const api = window.pywebview && window.pywebview.api;
    if (!api || !api.choose_image_file) {
      return toast("Browse needs the desktop app — paste the full path instead.", "error");
    }
    try {
      const picked = await api.choose_image_file();
      if (picked) form.elements["path"].value = String(picked);
    } catch (error) {
      fail(error);
    }
  });
  form.addEventListener("submit", () => {
    const path = form.elements["path"].value.trim().replace(/^["']+|["']+$/g, "");
    if (!path) return toast("Pick an image file first.", "error");
    closeModal();
    const item = { type: "image", path };
    if (existing) replaceItem(index, item);
    else addItem(item);
  });
  qs('[name="path"]', form).focus();
}

/* "Add a countdown" reuses the Countdown card's own controls so the setlist
   item carries the exact look the operator picked. IDs are prefixed because
   the real card stays in the control screen underneath the dialog. The
   bindings themselves live in mountCountdownStudio — the Countdown top-nav
   page (?countdown=1) mounts the very same markup inline and reuses them. */
function addCountdownDialog(existing, index) {
  const source = qs("#countdown-template");
  if (!source) return;
  /* The control IDs inside the template are rewritten to cda-* so two copies
     (the dialog and its frozen preview) never collide in the same document. */
  const markup = source.innerHTML
    .replace(/id="cd-([a-z0-9-]+)"/g, (_, name) => `id="cda-${name}"`);

  const draft = { ...cdLoad(), ...(existing || {}) };
  /* This panel never puts the countdown on the screens: only the panel's Go
     Live button (or cueing the item in the Service) does. Closing or Adding
     leaves it parked off screen, and whatever was on screen when the panel
     opened is put back on close. */
  const before = cdLoad();
  let ended = false;
  let studio = null; /* the mount's handle, set once the modal exists */
  const restoreOnClose = () => {
    if (ended) return;
    ended = true;
    observer.disconnect();
    if (studio && studio.wentLive()) return; /* an explicit Go Live keeps running */
    cdSave(
      before.show || before.stage
        ? before
        : { ...before, show: false, stage: false, running: false, baseMs: 0, startedAt: 0 }
    );
  };
  const observer = new MutationObserver(() => {
    if (!ended && !qs("#modal-root")) restoreOnClose();
  });
  observer.observe(document.body, { childList: true });
  const body = openModal(existing ? "Edit countdown" : "Add a countdown", `
    <div class="countdown-editor">${markup}</div>
    <div class="cd-dialog-foot">
      <button class="btn ghost" type="button" data-close>Cancel</button>
      <button class="btn primary" type="button" id="cda-add">${existing ? "Save" : "Add"}</button>
    </div>`);
  body.classList.add("modal-wide", "cd-studio-modal");
  studio = mountCountdownStudio(body, {
    prefix: "cda-",
    mode: "dialog",
    draft,
    existing,
    index,
    /* Adding parks the clock (unless it went live) and closes the modal. */
    onAdded: () => { ended = true; observer.disconnect(); closeModal(); },
  });
}

/* Bind the countdown studio markup that already sits inside `body` — its ids
   rewritten to `opts.prefix`. Used twice: by the dialog above (mode
   "dialog": a modal that restores the clock it found when it closes) and by
   the Countdown page (mode "page": a permanent studio whose settings lock
   while the clock runs, whose Go Live doubles as Stop, and which follows the
   live state through the returned handle). */
function mountCountdownStudio(body, opts) {
  const prefix = opts.prefix;
  const page = opts.mode === "page";
  const draft = opts.draft;
  /* snapshot each text's resolved look into its own fields up front, so
     editing one text (e.g. the Time's font) can never drag the others.
     Per-text fields the opened item does not carry reset to "follow"
     first, so a previous clock's tweaks cannot leak into this one. */
  const existingItem = opts.existing || {};
  ["title_font", "sub_font", "title_color", "time_color", "sub_color",
   "title_char_spacing", "sub_char_spacing",
   "title_top_spacing", "time_top_spacing", "sub_top_spacing",
   "title_bottom_spacing", "time_bottom_spacing", "sub_bottom_spacing",
   "title_align", "time_align", "sub_align",
   "title_glow_on", "sub_glow_on", "title_glow_strength", "sub_glow_strength",
   "title_glow_color", "sub_glow_color",
  ].forEach((k) => { if (!(k in existingItem)) draft[k] = null; });
  cdMaterializeLines(draft);
  let wentLive = false;
  const field = (name) => qs(`#${prefix}${name}`, body);
  const activate = (selector, chosen) =>
    qsa(selector, body).forEach((button) => button.classList.toggle("active", button === chosen));
  const two = (n) => String(n).padStart(2, "0");
  /* the page's foot carries one more button than the dialog's: park this
     timer in the service setlist without leaving the studio */
  if (page) {
    const foot = qs(".cd-foot", body);
    const footReset = field("reset");
    if (foot && footReset && !field("add")) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "btn";
      addBtn.id = `${prefix}add`;
      addBtn.textContent = opts.existing ? "Save changes" : "+ Add to service";
      addBtn.title = opts.existing
        ? "Save this timer back to the service item"
        : "Add this timer to the service setlist";
      foot.insertBefore(addBtn, footReset);
    }
  }
  /* the drag / nudge / resize handlers below never move a running clock */
  const lockedNow = () => page && !!cdLoad().running;

  /* ---------------- saved templates -------------------------------------- */
  const TPL_KEY = "tph-cd-templates";
  const loadTemplates = () => {
    try { return JSON.parse(window.localStorage.getItem(TPL_KEY) || "[]"); }
    catch (e) { return []; }
  };
  const saveTemplates = (list) => {
    try { window.localStorage.setItem(TPL_KEY, JSON.stringify(list)); } catch (e) { /* optional */ }
    renderTemplates();
  };
  const numOrNull = (v) => {
    const n = Number(v);
    return v === undefined || v === null || v === "" || !Number.isFinite(n) ? null : n;
  };
  const pickFields = () => ({
    duration: Number(draft.duration) || 0,
    label: draft.label || "", subtext: draft.subtext || "",
    mode: draft.mode, target_time: draft.target_time || "",
    position: draft.position, align: draft.align || "center",
    spacing: Number(draft.spacing) || 0, size: Number(draft.size),
    font: draft.font, title_font: draft.title_font === undefined ? null : draft.title_font, sub_font: draft.sub_font === undefined ? null : draft.sub_font,
    title_size: Number(draft.title_size) || 67, sub_size: Number(draft.sub_size) || 42,
    weight: Number(draft.weight) || 800,
    color: draft.color, label_color: draft.label_color || "",
    title_color: draft.title_color === undefined ? null : draft.title_color, time_color: draft.time_color === undefined ? null : draft.time_color, sub_color: draft.sub_color === undefined ? null : draft.sub_color,
    title_align: draft.title_align || "", time_align: draft.time_align || "", sub_align: draft.sub_align || "",
    title_char_spacing: numOrNull(draft.title_char_spacing), sub_char_spacing: numOrNull(draft.sub_char_spacing),
    title_top_spacing: numOrNull(draft.title_top_spacing), time_top_spacing: numOrNull(draft.time_top_spacing), sub_top_spacing: numOrNull(draft.sub_top_spacing),
    title_bottom_spacing: numOrNull(draft.title_bottom_spacing), time_bottom_spacing: numOrNull(draft.time_bottom_spacing), sub_bottom_spacing: numOrNull(draft.sub_bottom_spacing),
    title_glow_on: draft.title_glow_on === undefined || draft.title_glow_on === null ? null : !!draft.title_glow_on,
    sub_glow_on: draft.sub_glow_on === undefined || draft.sub_glow_on === null ? null : !!draft.sub_glow_on,
    title_glow_strength: numOrNull(draft.title_glow_strength), sub_glow_strength: numOrNull(draft.sub_glow_strength),
    title_glow_color: draft.title_glow_color === undefined ? null : draft.title_glow_color, sub_glow_color: draft.sub_glow_color === undefined ? null : draft.sub_glow_color,
    char_spacing: Number(draft.char_spacing) || 0,
    top_spacing: Number(draft.top_spacing) || 0,
    bottom_spacing: Number(draft.bottom_spacing) || 0,
    offsetX: Number(draft.offsetX) || 0, offsetY: Number(draft.offsetY) || 0,
    title_offsetX: Number(draft.title_offsetX) || 0, title_offsetY: Number(draft.title_offsetY) || 0,
    time_offsetX: Number(draft.time_offsetX) || 0, time_offsetY: Number(draft.time_offsetY) || 0,
    sub_offsetX: Number(draft.sub_offsetX) || 0, sub_offsetY: Number(draft.sub_offsetY) || 0,
    glow_on: draft.glow_on !== false, glow_color: draft.glow_color || "",
    glow_strength: Number(draft.glow_strength) || 0,
    overtime: !!draft.overtime, hideAtZero: !!draft.hideAtZero,
    clock_style: draft.clock_style || "classic",
    background: draft.background || "#000000",
    background_media: draft.background_media && draft.background_media.url
      ? { type: draft.background_media.type === "video" ? "video" : "image", url: draft.background_media.url }
      : null,
  });
  const renderTemplates = () => {
    const sel = field("template");
    const list = loadTemplates();
    const current = draft.template_id || "";
    sel.innerHTML = '<option value="">Select a template</option>' +
      list.map((t) => `<option value="${esc(t.id)}">${esc(t.name || "Untitled")}</option>`).join("");
    sel.value = current && list.some((t) => t.id === current) ? current : "";
    const hint = field("template-hint");
    if (hint) hint.textContent = list.length ? `${list.length} saved template${list.length === 1 ? "" : "s"}.` : "No saved countdown templates yet.";
  };
  const applyTemplate = (t) => {
    if (!t) return;
    /* a template speaks in the shared settings (plus any per-text fields
       it saved): clear the draft's own per-text overrides first, then
       re-snapshot, so the template's look lands on all three texts */
    Object.keys(draft).forEach((k) => {
      if (k.startsWith("title_") || k.startsWith("sub_") || ["time_color", "time_top_spacing", "time_bottom_spacing", "time_align"].includes(k)) delete draft[k];
    });
    Object.assign(draft, t, { template_id: t.id });
    cdMaterializeLines(draft);
    bgSource = draft.background_media ? "media"
      : /url\(/.test(String(draft.background || "")) ? "library"
        : /gradient/.test(String(draft.background || "")) ? "gradient" : "color";
    syncAll();
    publish();
  };

  /* What the Timer pane shows depends on the mode: the hint explains what it
     does, and the rows that mean nothing step aside — a Target Time has no
     length to set, a Current Time has neither (it is the wall clock). */
  const MODE_HINTS = {
    down: "Counts down a set length of time.",
    target: "Hits 0:00 at this exact time",
    now: "Shows the live clock on the output instead of counting down. Stop ends it.",
  };
  const syncTimerRows = () => {
    const hint = field("mode-hint");
    if (hint) hint.textContent = MODE_HINTS[draft.mode] || MODE_HINTS.down;
    field("target-row").hidden = draft.mode !== "target";
    /* a wall clock has no zero to run past; a Target Time deadline does */
    field("overtime-row").hidden = draft.mode === "now";
    const hideRow = field("hide-zero-row");
    if (hideRow) hideRow.hidden = draft.mode === "now"; /* a wall clock never reaches zero */
    const dur = field("min").closest(".cd-duration");
    if (dur) {
      const counted = draft.mode !== "target" && draft.mode !== "now";
      dur.hidden = !counted;                                  /* 5 min : 0 sec */
      if (dur.nextElementSibling) dur.nextElementSibling.hidden = !counted;   /* 1m 3m 5m … */
      if (dur.previousElementSibling) dur.previousElementSibling.hidden = !counted; /* DURATION title */
    }
  };

  /* SHOW ON is one segmented control over the two window switches: Both
     lights up Main Output and Stage Display, the other two pick one. */
  const SHOW_INFO = {
    both: "Countdown shown on all connected displays",
    main: "Countdown shown on the main output only",
    stage: "Countdown shown on connected displays only - main output stays unchanged",
  };
  const syncShowSeg = () => {
    const key = draft.stage && draft.show !== false ? "both" : draft.stage ? "stage" : "main";
    activate("[data-cd-show]", qs(`[data-cd-show="${key}"]`, body));
    const info = field("show-info") && field("show-info").querySelector("span");
    if (info) info.textContent = SHOW_INFO[key];
  };

  /* Background source: Colour / Gradient / Library / Local Media. The two
     grids are the same swatch buttons the studio has always had; the source
     only decides which row is on show (Library opens the picker). */
  let bgSource = /url\(/.test(String(draft.background || ""))
    ? "library"
    : /gradient/.test(String(draft.background || "")) ? "gradient" : "color";
  const BG_INFO = {
    color: "Solid color background for the countdown.",
    gradient: "Gradient background for the countdown.",
    library: "Pick media from the library to sit behind the countdown.",
    media: "Use a file from this computer as the countdown background.",
  };
  const syncBgRows = () => {
    qsa("[data-cd-bg-src]", body).forEach((b) =>
      b.classList.toggle("active", b.dataset.cdBgSrc === bgSource));
    field("bg-colors").hidden = bgSource !== "color";
    field("bg-gradients").hidden = bgSource !== "gradient";
    field("bg-media").hidden = bgSource !== "media";
    const info = field("bg-info") && field("bg-info").querySelector("span");
    if (info) info.textContent = BG_INFO[bgSource] || "";
  };

  /* ---------------- form initialisation ----------------------------------- */
  field("min").value = Math.floor(draft.duration / 60);
  field("sec").value = draft.duration % 60;
  field("label").value = draft.label || "The service is about to start";
  field("preview-label").textContent = draft.label || "The service is about to start";
  field("preview-sub").textContent = draft.subtext || "";
  field("readout").textContent = draft.mode === "now" ? nowClockText()
    : `${Math.floor(draft.duration / 60)}:${two(draft.duration % 60)}`;
  field("subtext").value = draft.subtext || "";
  field("overtime").checked = !!draft.overtime;
  field("hide-zero").checked = !!draft.hideAtZero;
  field("show").checked = !!draft.show;
  field("stage").checked = !!draft.stage;
  syncTimerRows();
  field("target-time").value = draft.target_time || "";
  field("font").value = draft.font || "";
  field("font-time").value = draft.title_font || "";
  field("design-font").value = draft.title_font || draft.font || "";
  field("title-size").value = Number(draft.title_size) || 67;
  field("size-slider").value = Number(draft.size) || 307;
  field("size-slider-2").value = Number(draft.size) || 307;
  field("sub-size").value = Number(draft.sub_size) || 42;
  field("sub-size-2").value = Number(draft.sub_size) || 42;
  field("spacing").value = Math.round((Number(draft.char_spacing) || 0) * 100);
  field("top-spacing").value = Math.round((Number(draft.top_spacing) || 0) * 100);
  field("bottom-spacing").value = Math.round((Number(draft.bottom_spacing) || 0) * 100);
  field("color").value = draft.color || "#ffffff";
  field("glow-color").value = draft.glow_color || "#ffffff";
  field("glow-on").checked = draft.glow_on !== false;
  const strength = Number(draft.glow_strength) || 0;
  activate("[data-cd-glow]", qs(`[data-cd-glow="${strength < 30 ? "soft" : strength < 65 ? "medium" : "strong"}"]`, body));
  activate("[data-cd-mode]", qs(`[data-cd-mode="${draft.mode}"]`, body));
  activate("[data-cd-align]", qs(`[data-cd-align="${draft.align || "center"}"]`, body));
  activate("[data-cd-style]", qs(`[data-cd-style="${draft.clock_style || "classic"}"]`, body));
  activate("[data-cd-preset]", null);
  const preset = qsa("[data-cd-preset]", body).find((b) => Number(b.dataset.cdPreset) === Number(draft.duration));
  if (preset) preset.classList.add("active");
  qsa("[data-cd-edit]", body).forEach((b) => b.classList.toggle("active", b.dataset.cdEdit === "time"));
  /* The Text tab shows all fields at once, like the reference editor. The
     Editing segmented control only highlights which one is being tweaked. */
  qsa("[data-cd-group]", body).forEach((g) => { g.hidden = false; });
  const bg = draft.background || "#000000";
  cdApplyBackground(qs(".cd-preview", body), draft);
  activate("[data-cd-bg]", qsa("[data-cd-bg]", body).find((b) => b.dataset.cdBg === bg));
  renderTemplates();

  const em = (v) => `${(v / 100).toFixed(2)}em`;
  /* which of the three texts the design card is showing the position of */
  let pickedKey = "time";
  const updateValueLabels = () => {
    const set = (id, text) => { const el = field(id); if (el) el.textContent = text; };
    set("title-size-v", `${Number(field("title-size").value)}px`);
    set("size-v", `${Number(field("size-slider").value)}px`);
    set("size-v-2", `${Number(field("size-slider-2").value)}px`);
    set("sub-size-v", `${Number(field("sub-size").value)}px`);
    set("sub-size-v-2", `${Number(field("sub-size-2").value)}px`);
    set("spacing-v", em(Number(field("spacing").value)));
    set("top-spacing-v", em(Number(field("top-spacing").value)));
    set("bottom-spacing-v", em(Number(field("bottom-spacing").value)));
    const keys = CD_OFFSETS[pickedKey] || CD_OFFSETS.time;
    const x = Math.round(Number(draft[keys[0]]) || 0);
    const y = Math.round(Number(draft[keys[1]]) || 0);
    const xInput = field("pos-x");
    const yInput = field("pos-y");
    if (xInput && document.activeElement !== xInput) xInput.value = String(x);
    if (yInput && document.activeElement !== yInput) yInput.value = String(y);
  };
  /* the design card edits ONE text at a time (pickedKey): every control
     below reads/writes only that text's own keys, falling back to the
     shared settings until the operator tweaks it */
  const lineKeys = () => CD_LINE_KEYS[pickedKey];
  const syncSwatches = () => {
    const color = String(cdResolvedColor(draft, pickedKey) || "#ffffff").toLowerCase();
    const glow = String(cdResolvedGlow(draft, pickedKey).color || color).toLowerCase();
    qsa(`#${prefix}swatches [data-color]`, body).forEach((b) =>
      b.classList.toggle("active", b.dataset.color.toLowerCase() === color));
    qsa(`#${prefix}glow-swatches [data-glow]`, body).forEach((b) =>
      b.classList.toggle("active", b.dataset.glow.toLowerCase() === glow));
    const dot = field("text-color-dot");
    if (dot) dot.style.background = color;
    const hex = field("text-color-hex");
    if (hex) hex.textContent = color;
    const glowDot = field("glow-color-dot");
    if (glowDot) glowDot.style.background = glow;
    const glowHex = field("glow-color-hex");
    if (glowHex) glowHex.textContent = glow;
    field("glow-opts").hidden = !cdResolvedGlow(draft, pickedKey).on;
  };
  /* -- fonts for the design card: every family installed on this computer
     (GET /api/fonts/system, via app.js's cached loader) plus any fonts
     imported into the app's library. Older saved stacks ("Arial,
     Helvetica, sans-serif") keep working: their primary family is shown
     and the exact saved value is preserved until the operator picks. -- */
  let cdFontFamilies = null;
  const cdFontPrimary = (v) => String(v || "").split(",")[0].trim().replace(/^['"]|['"]$/g, "");
  const fillCdFontSelect = (select, families) => {
    if (!select) return;
    const current = select.value;
    const primary = cdFontPrimary(current);
    select.innerHTML = '<option value="">Default font</option>';
    if (primary && !families.includes(primary)) {
      const opt = document.createElement("option");
      opt.value = current;
      opt.textContent = primary;
      opt.style.fontFamily = `'${primary.replace(/'/g, "")}', sans-serif`;
      select.appendChild(opt);
    }
    families.forEach((family) => {
      const opt = document.createElement("option");
      opt.value = family;
      opt.textContent = family;
      opt.style.fontFamily = `'${String(family).replace(/'/g, "")}', sans-serif`;
      select.appendChild(opt);
    });
    select.value = [...select.options].some((o) => o.value === current) ? current
      : families.includes(primary) ? primary : "";
  };
  const fillCdFontSelects = (families) => {
    [field("design-font"), field("font"), field("font-time")].forEach((sel) => fillCdFontSelect(sel, families));
  };
  const loadCdFonts = async () => {
    if (cdFontFamilies) return cdFontFamilies;
    let families = [];
    try {
      families = typeof loadSystemFonts === "function" ? await loadSystemFonts() : [];
    } catch (e) { families = []; }
    try {
      const data = await TPH.get("/api/fonts");
      for (const font of data.fonts || []) {
        if (font.family && !families.includes(font.family)) families.push(font.family);
      }
    } catch (e) { /* installed fonts only */ }
    cdFontFamilies = families;
    return families;
  };
  const setCdFontSelect = (select, rawValue) => {
    if (!select) return;
    const primary = cdFontPrimary(rawValue);
    if (primary && ![...select.options].some((o) => o.value === rawValue || o.value === primary)) {
      const opt = document.createElement("option");
      opt.value = rawValue;
      opt.textContent = primary;
      opt.style.fontFamily = `'${primary.replace(/'/g, "")}', sans-serif`;
      select.insertBefore(opt, select.options[1] || null);
    }
    select.value = [...select.options].some((o) => o.value === rawValue) ? rawValue : primary;
  };
  const CD_SIZE_RANGES = { title: [12, 180], time: [80, 600], subtitle: [12, 180] };
  const syncDesignCard = () => {
    const keys = lineKeys();
    const editTitle = qs(".cd-edit-title", body);
    if (editTitle) editTitle.textContent = pickedKey === "subtitle" ? "Subtext" : pickedKey.charAt(0).toUpperCase() + pickedKey.slice(1);
    setCdFontSelect(field("design-font"), cdResolvedFont(draft, pickedKey));
    setCdFontSelect(field("font"), cdResolvedFont(draft, "time"));
    setCdFontSelect(field("font-time"), cdResolvedFont(draft, "title"));
    const sizeEl = field("design-size");
    if (sizeEl) {
      const range = CD_SIZE_RANGES[pickedKey] || CD_SIZE_RANGES.time;
      sizeEl.min = range[0];
      sizeEl.max = range[1];
      sizeEl.value = Number(draft[keys.size]) || (pickedKey === "time" ? 307 : pickedKey === "title" ? 67 : 42);
      const v = field("design-size-v");
      if (v) v.textContent = `${sizeEl.value}px`;
    }
    field("spacing").value = Math.round(cdResolvedChar(draft, pickedKey) * 100);
    field("top-spacing").value = Math.round(cdResolvedTop(draft, pickedKey) * 100);
    field("bottom-spacing").value = Math.round(cdResolvedBottom(draft, pickedKey) * 100);
    field("color").value = /^#[0-9a-f]{6}$/i.test(String(cdResolvedColor(draft, pickedKey))) ? cdResolvedColor(draft, pickedKey) : "#ffffff";
    const glow = cdResolvedGlow(draft, pickedKey);
    field("glow-on").checked = glow.on;
    field("glow-color").value = /^#[0-9a-f]{6}$/i.test(String(glow.color)) ? glow.color : "#ffffff";
    activate("[data-cd-glow]", qs(`[data-cd-glow="${glow.strength < 30 ? "soft" : glow.strength < 65 ? "medium" : "strong"}"]`, body));
    activate("[data-cd-align]", qs(`[data-cd-align="${cdResolvedAlign(draft, pickedKey)}"]`, body));
    updateValueLabels();
    syncSwatches();
  };
  /* The preview's selection frame lives in the block below; paintPreview
     moves it after every repaint, so it is wired through this no-op first
     (paintPreview runs on mount, before that block exists). */
  let refreshSelection = () => {};
  /* The preview is the projector's stage scaled down: one 1080p pixel is
     this many on-screen pixels. Measured rather than fixed, so the preview
     keeps the output's proportions at any panel width. The resize handles
     convert their own travel back with it too. */
  const previewScale = () => {
    const prev = qs(".cd-preview", body);
    return prev && prev.clientHeight ? prev.clientHeight / 1080 : 0.34;
  };
  const paintPreview = () => {
    const prev = qs(".cd-preview", body);
    const label = field("preview-label");
    const timeEl = field("readout");
    const sub = field("preview-sub");
    if (prev) {
      cdApplyBackground(prev, draft);
      /* the projector's stage shape and margin box, mirrored: the preview is
         the same picture scaled down, not a different one */
      const ratio = { "16:9": 16 / 9, "16:10": 16 / 10, "4:3": 4 / 3 }[miniPrefs.screen_aspect] ||
        (Number(miniPrefs.screen_width) || 16) / (Number(miniPrefs.screen_height) || 9);
      prev.style.aspectRatio = String(ratio);
      /* top/bottom margins are a share of the stage height, left/right of
         its width */
      const mm = (v, d) => {
        if (v === null || v === undefined || v === "") return d;
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : d;
      };
      const w = prev.clientWidth;
      const h = prev.clientHeight;
      prev.style.padding =
        `${(h * mm(miniPrefs.margin_top, DEFAULT_MARGIN)) / 100}px ` +
        `${(w * mm(miniPrefs.margin_right, DEFAULT_H_MARGIN)) / 100}px ` +
        `${(h * mm(miniPrefs.margin_bottom, DEFAULT_MARGIN)) / 100}px ` +
        `${(w * mm(miniPrefs.margin_left, DEFAULT_H_MARGIN)) / 100}px`;
    }
    /* after the stage shape is set, so the scale is the one the texts are
       drawn in (one 1080p pixel in on-screen pixels) */
    const scale = previewScale();
    /* scale the 1080p pixel sizes down to the small on-screen preview */
    label.style.fontSize = `${(Number(draft.title_size) || 67) * scale}px`;
    label.style.fontFamily = cdResolvedFont(draft, "title") || "var(--font-label, var(--font-body, inherit))";
    label.style.color = cdResolvedColor(draft, "title");
    label.style.letterSpacing = `${cdResolvedChar(draft, "title")}em`;
    timeEl.style.fontSize = `${(Number(draft.size) || 307) * scale}px`;
    timeEl.style.fontFamily = cdResolvedFont(draft, "time") || "var(--font-body, inherit)";
    timeEl.style.letterSpacing = `${cdResolvedChar(draft, "time")}em`;
    const over = !!draft.overtime && (draft.mode === "down" || draft.mode === "target") && Number(draft.duration) > 0 && (Number(draft.duration) * 1000 <= 0);
    timeEl.style.color = over ? "#ff4d4d" : cdResolvedColor(draft, "time");
    sub.style.fontSize = `${(Number(draft.sub_size) || 42) * scale}px`;
    sub.style.fontFamily = cdResolvedFont(draft, "subtitle") || "var(--font-label, inherit)";
    sub.style.color = cdResolvedColor(draft, "subtitle");
    sub.style.letterSpacing = `${cdResolvedChar(draft, "subtitle")}em`;
    cdLayTexts(prev, { label, time: timeEl, sub }, draft, (n) => `${n * scale}px`);
    cdApplyOffset(label, draft, "title");
    cdApplyOffset(timeEl, draft, "time");
    cdApplyOffset(sub, draft, "subtitle");
    const shadowFor = (key, node) => {
      const g = cdResolvedGlow(draft, key);
      return g.on && g.strength > 0
        ? `0 0 ${Math.round(g.strength * 0.6 * scale)}px ${g.color || node.style.color}, 0 0 ${Math.round(g.strength * 1.4 * scale)}px ${g.color || node.style.color}`
        : "none";
    };
    label.style.textShadow = shadowFor("title", label);
    timeEl.style.textShadow = shadowFor("time", timeEl);
    sub.style.textShadow = shadowFor("subtitle", sub);
    /* The drag offset is stored in % of the stage, the same way the output
       window applies it to #out-countdown (which fills the stage). On the
       small preview that is a pixel nudge of its own width/height. */
    const offX = Number(draft.offsetX) || 0;
    const offY = Number(draft.offsetY) || 0;
    const tx = prev ? (offX / 100) * prev.clientWidth : 0;
    const ty = prev ? (offY / 100) * prev.clientHeight : 0;
    [label, timeEl, sub].forEach((n) => {
      n.style.transform = offX || offY ? `translate(${tx}px, ${ty}px)` : "";
    });
    const ringOn = (draft.clock_style || "classic") === "ring";
    if (prev) prev.classList.toggle("cd-style-ring", ringOn);
    cdDrawRing(prev, timeEl, cdProgress(draft), over ? "#ff4d4d" : cdResolvedColor(draft, "time"), ringOn);
    refreshSelection();
  };
  /* Settings can land after this panel opens (the countdown page mounts on
     startup): mirror the projector's shape and margins as soon as they do. */
  const onMiniPrefs = () => {
    if (!body.isConnected) { window.removeEventListener("tph-mini-prefs", onMiniPrefs); return; }
    paintPreview();
  };
  window.addEventListener("tph-mini-prefs", onMiniPrefs);
  const syncAll = () => {
    field("min").value = Math.floor((Number(draft.duration) || 0) / 60);
    field("sec").value = (Number(draft.duration) || 0) % 60;
    field("readout").textContent = draft.mode === "now"
      ? nowClockText()
      : `${Math.floor((Number(draft.duration) || 0) / 60)}:${two((Number(draft.duration) || 0) % 60)}`;
    field("label").value = draft.label || "";
    field("preview-label").textContent = draft.label || "";
    field("subtext").value = draft.subtext || "";
    field("preview-sub").textContent = draft.subtext || "";
    field("title-size").value = Number(draft.title_size) || 67;
    field("size-slider").value = Number(draft.size) || 307;
    field("size-slider-2").value = Number(draft.size) || 307;
    field("sub-size").value = Number(draft.sub_size) || 42;
    field("sub-size-2").value = Number(draft.sub_size) || 42;
    field("overtime").checked = !!draft.overtime;
    field("hide-zero").checked = !!draft.hideAtZero;
    field("show").checked = draft.show !== false;
    field("stage").checked = !!draft.stage;
    syncTimerRows();
    syncShowSeg();
    syncBgRows();
    field("target-time").value = draft.target_time || "";
    activate("[data-cd-mode]", qs(`[data-cd-mode="${draft.mode}"]`, body));
    activate("[data-cd-style]", qs(`[data-cd-style="${draft.clock_style || "classic"}"]`, body));
    activate("[data-cd-preset]", qsa("[data-cd-preset]", body).find((b) => Number(b.dataset.cdPreset) === Number(draft.duration)));
    activate("[data-cd-bg]", qsa("[data-cd-bg]", body).find((b) => b.dataset.cdBg === (draft.background || "#000000")));
    syncDesignCard(); /* fonts, spacing, colours, glow, alignment, size: the picked text's own */
    paintPreview();
  };
  updateValueLabels();
  syncSwatches();
  paintPreview();
  syncAll(); /* the fields start from the draft (a setlist item, or the clock) */
  /* offer every font installed on this computer (plus imported ones) */
  loadCdFonts().then((families) => {
    if (!body.isConnected) return;
    fillCdFontSelects(families);
    syncDesignCard();
  }).catch(() => {});

  /* Every change to the panel updates the saved clock state. It never puts
     the countdown on the screens: the overlay appears only when Go Live
     starts it (and Stop takes it down again). */
  const publish = (overrides = {}) => {
    const live = cdLoad();
    /* The Countdown page is read-only while the clock runs — the lock banner
       says so, and no edit may quietly stop a live timer. */
    if (page && live.running) return;
    /* Same in the dialog: a run in progress owns the clock and the screens,
       so editing another timer never touches it. */
    if (!page && live.running && overrides.running === undefined) return;
    const f = pickFields();
    cdSave({
      ...live,
      ...f,
      label_size: f.title_size, /* backwards compatibility with older setlists */
      show: false,
      stage: false,
      running: false,
      baseMs: 0,
      startedAt: 0,
      targetAt: 0, /* not a run: no deadline is being counted to */
      ...overrides,
    });
    refreshSelection(); /* Go Live grabs the frame away; Stop gives it back */
  };
  if (!page) publish(); /* dialog: park the countdown off screen as soon as
     the panel opens (a run in progress stays as it is). The page never
     writes on mount — the clock it finds may already be running. */

  /* The panel's own readout keeps up with what the screen will show: the real
     clock in Current Time mode, the time still left until a Target Time (the
     projector counts to it live too). The interval stops itself as soon as
     the dialog is gone. */
  const tickReadout = setInterval(() => {
    if (!body.isConnected) { clearInterval(tickReadout); return; }
    /* while the clock runs, the page's own 250 ms tick owns the readout */
    if (page && cdLoad().running) return;
    if (document.activeElement === field("readout")) return; /* the operator is typing in it */
    if (draft.mode === "now") field("readout").textContent = nowClockText();
    else if (draft.mode === "target") {
      field("readout").textContent = cdFormat({ ...draft, targetAt: 0, running: false, baseMs: 0, startedAt: 0 });
    }
    /* keep the ring dial in step with the clock while it runs: getters, so
       the painter's rAF driver sweeps it smoothly between these ticks */
    const ringOn = (draft.clock_style || "classic") === "ring";
    const prev = qs(".cd-preview", body);
    if (prev) prev.classList.toggle("cd-style-ring", ringOn);
    cdDrawRing(prev, field("readout"),
      () => cdProgress(cdLoad()),
      () => (cdOvertimeRed(cdLoad()) ? "#ff4d4d" : cdResolvedColor(cdLoad(), "time")),
      ringOn);
  }, 1000);

  const setClock = (m, s) => {
    draft.duration = m * 60 + s;
    field("min").value = m;
    field("sec").value = s;
    field("readout").textContent = draft.mode === "now" ? nowClockText() : `${m}:${two(s)}`;
    activate("[data-cd-preset]", qsa("[data-cd-preset]", body).find((b) => Number(b.dataset.cdPreset) === draft.duration));
    paintPreview(); publish();
  };
  const readDuration = () => setClock(
    Math.max(0, Math.min(999, Number(field("min").value) || 0)),
    Math.max(0, Math.min(59, Number(field("sec").value) || 0))
  );
  ["min", "sec"].forEach((n) => {
    field(n).addEventListener("input", readDuration);
    field(n).addEventListener("change", readDuration);
  });
  field("readout").addEventListener("input", () => {
    const parts = String(field("readout").textContent || "").trim().split(":");
    if (parts.length >= 2) setClock(
      Math.max(0, Math.min(999, Number(parts[0]) || 0)),
      Math.max(0, Math.min(59, Number(parts[1]) || 0))
    );
  });
  qsa("[data-cd-preset]", body).forEach((button) =>
    button.addEventListener("click", () => {
      draft.mode = "down";
      setClock(Math.floor(Number(button.dataset.cdPreset) / 60), Number(button.dataset.cdPreset) % 60);
      activate("[data-cd-mode]", qs('[data-cd-mode="down"]', body));
      syncTimerRows();
    })
  );
  qsa("[data-cd-mode]", body).forEach((button) =>
    button.addEventListener("click", () => {
      draft.mode = button.dataset.cdMode;
      activate("[data-cd-mode]", button);
      syncAll(); /* the readout and every mode-dependent row follow the new mode */
      publish();
    })
  );
  field("target-time").addEventListener("change", (evt) => { draft.target_time = evt.target.value; publish(); });
  field("overtime").addEventListener("change", (evt) => { draft.overtime = evt.target.checked; paintPreview(); publish(); });
  field("hide-zero").addEventListener("change", (evt) => { draft.hideAtZero = evt.target.checked; publish(); });
  field("show").addEventListener("change", (evt) => { draft.show = evt.target.checked; syncShowSeg(); publish(); });
  field("stage").addEventListener("change", (evt) => { draft.stage = evt.target.checked; syncShowSeg(); publish(); });
  qsa("[data-cd-show]", body).forEach((button) =>
    button.addEventListener("click", () => {
      const key = button.dataset.cdShow;
      draft.show = key !== "stage";
      draft.stage = key !== "main";
      field("show").checked = draft.show;
      field("stage").checked = draft.stage;
      syncShowSeg();
      publish();
    })
  );

  /* text + sizes */
  const bindText = (inputId, key, previewId) => {
    const input = field(inputId);
    if (!input) return;
    const write = () => {
      draft[key] = input.value;
      if (previewId) field(previewId).textContent = input.value;
      paintPreview(); publish();
    };
    input.addEventListener("input", write);
    input.addEventListener("change", write);
  };
  bindText("label", "label", "preview-label");
  bindText("subtext", "subtext", "preview-sub");
  field("preview-label").addEventListener("input", (evt) => {
    draft.label = evt.target.textContent;
    field("label").value = draft.label;
    paintPreview(); publish();
  });
  field("preview-sub").addEventListener("input", (evt) => {
    draft.subtext = evt.target.textContent;
    field("subtext").value = draft.subtext;
    paintPreview(); publish();
  });
  field("readout").addEventListener("blur", () => {
    field("readout").textContent = draft.mode === "now"
      ? nowClockText()
      : `${Math.floor((Number(draft.duration) || 0) / 60)}:${two((Number(draft.duration) || 0) % 60)}`;
  });
  const bindSize = (inputId, key, labelId) =>
    field(inputId).addEventListener("input", (evt) => {
      draft[key] = Number(evt.target.value) || 0;
      updateValueLabels(); syncDesignCard(); paintPreview(); publish();
    });
  bindSize("title-size", "title_size", "title-size-v");
  bindSize("sub-size", "sub_size", "sub-size-v");
  bindSize("sub-size-2", "sub_size", "sub-size-v-2");
  field("size-slider").addEventListener("input", (evt) => {
    draft.size = Number(evt.target.value) || 307;
    field("size-slider-2").value = draft.size;
    updateValueLabels(); syncDesignCard(); paintPreview(); publish();
  });
  field("size-slider-2").addEventListener("input", (evt) => {
    draft.size = Number(evt.target.value) || 307;
    field("size-slider").value = draft.size;
    updateValueLabels(); syncDesignCard(); paintPreview(); publish();
  });
  /* The design card's font/size apply to the PICKED text only (title, time
     or subtext): switching the Editing tab (or clicking a text on the
     preview) re-points the card at that text's own font and size. The
     hidden font/font-time selects keep tracking the time/title fonts for
     older saved countdowns that read them. */
  field("design-font")?.addEventListener("change", (evt) => {
    draft[lineKeys().font] = evt.target.value;
    paintPreview(); publish();
  });
  field("font")?.addEventListener("change", (evt) => {
    draft.font = evt.target.value;
    paintPreview(); publish();
  });
  field("font-time")?.addEventListener("change", (evt) => {
    draft.title_font = evt.target.value;
    paintPreview(); publish();
  });
  field("design-size")?.addEventListener("input", (evt) => {
    const key = lineKeys().size;
    draft[key] = Number(evt.target.value) || 0;
    if (key === "title_size") field("title-size").value = draft[key];
    else if (key === "sub_size") { field("sub-size").value = draft[key]; field("sub-size-2").value = draft[key]; }
    else { field("size-slider").value = draft[key]; field("size-slider-2").value = draft[key]; }
    updateValueLabels(); paintPreview(); publish();
  });

  /* main tabs: Timer / Text / Design / Background */
  qsa("[data-cd-tab]", body).forEach((button) =>
    button.addEventListener("click", () => {
      activate("[data-cd-tab]", button);
      qsa(".cd-pane", body).forEach((pane) => {
        pane.hidden = pane.dataset.cdPane !== button.dataset.cdTab;
      });
    })
  );

  /* editing tabs: picking a text re-points the whole design card at it */
  qsa("[data-cd-edit]", body).forEach((button) =>
    button.addEventListener("click", () => {
      pickedKey = button.dataset.cdEdit;
      activate("[data-cd-edit]", button);
      qsa("[data-cd-group]", body).forEach((g) => { g.hidden = false; });
      const picked = { title: "preview-label", time: "readout", subtitle: "preview-sub" }[button.dataset.cdEdit];
      qsa(".cd-preview-label, .cd-preview-time, .cd-preview-sub", body).forEach((n) => n.classList.toggle("cd-picked", n === field(picked)));
      syncDesignCard();
      updateValueLabels();
    })
  );
  qsa(".cd-preview-label, .cd-preview-time, .cd-preview-sub", body).forEach((node) => {
    node.addEventListener("focus", () => {
      const key = node === field("preview-label") ? "title" : node === field("readout") ? "time" : "subtitle";
      pickedKey = key;
      syncDesignCard();
      updateValueLabels();
      activate("[data-cd-edit]", qs(`[data-cd-edit="${key}"]`, body));
      qsa("[data-cd-group]", body).forEach((g) => { g.hidden = false; });
      qsa(".cd-preview-label, .cd-preview-time, .cd-preview-sub", body).forEach((n) => n.classList.toggle("cd-picked", n === node));
    });
  });

  /* design tab: every control writes only the picked text's own keys */
  ["spacing", "top-spacing", "bottom-spacing"].forEach((id) =>
    field(id).addEventListener("input", (evt) => {
      const key = id === "spacing" ? lineKeys().char : id === "top-spacing" ? lineKeys().top : lineKeys().bottom;
      draft[key] = Number(evt.target.value) / 100;
      updateValueLabels(); paintPreview(); publish();
    })
  );
  qsa(`#${prefix}swatches [data-color]`, body).forEach((b) =>
    b.addEventListener("click", () => { draft[lineKeys().color] = b.dataset.color; field("color").value = draft[lineKeys().color]; syncSwatches(); paintPreview(); publish(); })
  );
  field("color").addEventListener("input", (evt) => { draft[lineKeys().color] = evt.target.value; syncSwatches(); paintPreview(); publish(); });
  field("glow-on").addEventListener("change", (evt) => { draft[lineKeys().glowOn] = evt.target.checked; syncSwatches(); paintPreview(); publish(); });
  qsa("[data-cd-glow]", body).forEach((b) =>
    b.addEventListener("click", () => {
      draft[lineKeys().glowStrength] = { soft: 15, medium: 40, strong: 85 }[b.dataset.cdGlow];
      draft[lineKeys().glowOn] = true;
      field("glow-on").checked = true;
      activate("[data-cd-glow]", b);
      syncSwatches(); paintPreview(); publish();
    })
  );
  qsa(`#${prefix}glow-swatches [data-glow]`, body).forEach((b) =>
    b.addEventListener("click", () => { draft[lineKeys().glowColor] = b.dataset.glow; field("glow-color").value = draft[lineKeys().glowColor]; syncSwatches(); paintPreview(); publish(); })
  );
  field("glow-color").addEventListener("input", (evt) => { draft[lineKeys().glowColor] = evt.target.value; syncSwatches(); paintPreview(); publish(); });
  qsa("[data-cd-align]", body).forEach((b) =>
    b.addEventListener("click", () => { draft[lineKeys().align] = b.dataset.cdAlign; activate("[data-cd-align]", b); paintPreview(); publish(); })
  );
  qsa("[data-cd-style]", body).forEach((b) =>
    b.addEventListener("click", () => { draft.clock_style = b.dataset.cdStyle; activate("[data-cd-style]", b); paintPreview(); publish(); })
  );
  field("reset-position").addEventListener("click", () => {
    /* the picked text's own offsets only — the other two keep theirs */
    (CD_OFFSETS[pickedKey] || []).forEach((k) => { draft[k] = 0; });
    updateValueLabels(); paintPreview(); publish();
  });
  /* exact position fields: type a percentage instead of dragging */
  [["pos-x", 0], ["pos-y", 1]].forEach(([id, at]) => {
    const input = field(id);
    if (!input) return;
    input.addEventListener("change", (evt) => {
      const keys = CD_OFFSETS[pickedKey] || CD_OFFSETS.time;
      draft[keys[at]] = Math.max(-45, Math.min(45, Number(evt.target.value) || 0));
      updateValueLabels(); paintPreview(); publish();
    });
  });
  qsa("[data-cd-bg]", body).forEach((button) =>
    button.addEventListener("click", () => {
      draft.background = button.dataset.cdBg;
      draft.background_media = null; /* a colour/gradient replaces library media */
      bgSource = /gradient/.test(draft.background) ? "gradient" : "color";
      activate("[data-cd-bg]", button);
      syncBgRows();
      paintPreview(); publish();
    })
  );

  /* ---- background source: the library picker and a local file ----------- */
  let libItems = [];
  let libFilter = "all";
  let libPick = null;
  const libCardHTML = (bg) => {
    const thumb = bg.media_type === "video"
      ? `<video src="${esc(bg.url)}#t=0.5" muted preload="metadata" playsinline></video>`
      : `<img src="${esc(bg.url)}" alt="" loading="lazy" decoding="async">`;
    return `
      <div class="cd-lib-card${libPick === bg.id ? " selected" : ""}" data-lib-id="${bg.id}" role="button" tabindex="0">
        <div class="cd-lib-thumb">
          ${thumb}
          ${bg.loop ? '<span class="cd-lib-loop" title="Loops">∞</span>' : ""}
        </div>
        <div class="cd-lib-meta">
          <h3 title="${esc(bg.name)}">${esc(bg.name)}</h3>
          <div class="cd-lib-origin${bg.builtin ? "" : " local"}">${bg.builtin ? "BUILT-IN" : "LOCAL"}</div>
        </div>
      </div>`;
  };
  const renderLib = () => {
    const counts = { all: libItems.length, image: 0, video: 0, loop: 0 };
    libItems.forEach((bg) => {
      if (bg.media_type === "image") counts.image += 1;
      if (bg.media_type === "video") counts.video += 1;
      if (bg.loop) counts.loop += 1;
    });
    qsa("[data-lib-filter]", body).forEach((button) => {
      const key = button.dataset.libFilter;
      button.classList.toggle("active", key === libFilter);
      const badge = button.querySelector("b");
      if (badge) badge.textContent = counts[key] ?? 0;
    });
    const rows = libItems.filter((bg) =>
      libFilter === "image" ? bg.media_type === "image"
        : libFilter === "video" ? bg.media_type === "video"
          : libFilter === "loop" ? !!bg.loop : true);
    const sort = field("lib-sort") ? field("lib-sort").value : "newest";
    const stamp = (bg) => `${bg.created_at || ""}|${String(bg.id).padStart(12, "0")}`;
    if (sort === "name") {
      rows.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: "base" }));
    } else {
      rows.sort((a, b) => stamp(a).localeCompare(stamp(b)));
      if (sort === "newest") rows.reverse();
    }
    const grid = field("lib-grid");
    if (grid) {
      grid.innerHTML = rows.length
        ? rows.map(libCardHTML).join("")
        : '<div class="cd-lib-empty">No media matches.</div>';
    }
    const use = field("lib-use");
    if (use) use.disabled = libPick === null || !libItems.some((bg) => bg.id === libPick);
  };
  const openLib = async () => {
    const overlay = field("lib-overlay");
    if (!overlay) return;
    overlay.hidden = false;
    if (!libItems.length) {
      try {
        const data = await TPH.get("/api/backgrounds?source=library");
        libItems = data.backgrounds || [];
      } catch (error) {
        fail(error);
      }
    }
    renderLib();
  };
  qsa("[data-cd-bg-src]", body).forEach((button) =>
    button.addEventListener("click", () => {
      bgSource = button.dataset.cdBgSrc;
      syncBgRows();
      if (bgSource === "library") openLib();
    })
  );
  qsa("[data-lib-filter]", body).forEach((button) =>
    button.addEventListener("click", () => { libFilter = button.dataset.libFilter; renderLib(); })
  );
  if (field("lib-sort")) field("lib-sort").addEventListener("change", renderLib);
  if (field("lib-grid")) field("lib-grid").addEventListener("click", (evt) => {
    const card = evt.target.closest("[data-lib-id]");
    if (!card) return;
    libPick = Number(card.dataset.libId);
    renderLib();
  });
  ["lib-close", "lib-cancel"].forEach((id) => {
    const button = field(id);
    if (button) button.addEventListener("click", () => { field("lib-overlay").hidden = true; });
  });
  if (field("lib-overlay")) field("lib-overlay").addEventListener("click", (evt) => {
    if (evt.target === evt.currentTarget) evt.currentTarget.hidden = true;
  });
  if (field("lib-use")) field("lib-use").addEventListener("click", () => {
    const item = libItems.find((bg) => bg.id === libPick);
    if (!item) return;
    draft.background = `url("${item.url}") center / cover no-repeat #000`;
    /* the structured media is what actually paints — a video picked here
       used to become a CSS url() and silently show black */
    draft.background_media = { type: item.media_type === "video" ? "video" : "image", url: item.url };
    bgSource = "library";
    activate("[data-cd-bg]", null);
    field("lib-overlay").hidden = true;
    syncBgRows(); paintPreview(); publish();
  });

  /* Local Media: import the picked file into the library and use its URL, so
     the choice survives a reload the way every other background does. */
  if (field("bg-file-btn")) field("bg-file-btn").addEventListener("click", () => field("bg-file").click());
  if (field("bg-file")) field("bg-file").addEventListener("change", async (evt) => {
    const file = evt.target.files && evt.target.files[0];
    if (!file) return;
    evt.target.value = ""; /* picking the same file again re-triggers change */
    const name = field("bg-file-name");
    if (name) name.textContent = file.name;
    try {
      const created = await TPH.postFile("/api/backgrounds", file, { loop: "true" });
      draft.background = `url("${created.url}") center / cover no-repeat #000`;
      draft.background_media = {
        type: created.media_type === "video" || cdIsVideoUrl(created.url) ? "video" : "image",
        url: created.url,
      };
      bgSource = "media";
      if (name) name.textContent = created.name;
      activate("[data-cd-bg]", null);
      syncBgRows(); paintPreview(); publish();
    } catch (error) {
      fail(error);
    }
  });

  /* templates */
  field("template").addEventListener("change", (evt) => {
    const t = loadTemplates().find((x) => x.id === evt.target.value);
    if (t) applyTemplate(t);
  });
  field("template-delete").addEventListener("click", () => {
    const id = field("template").value;
    if (!id) return toast("Select a template to delete.", "error");
    saveTemplates(loadTemplates().filter((t) => t.id !== id));
    draft.template_id = "";
    toast("Template deleted.");
  });
  field("template-save").addEventListener("click", () => {
    const name = String(field("template-name").value || "").trim();
    if (!name) return toast("Give the template a name first.", "error");
    const id = `cdt-${Date.now()}`;
    const tpl = { id, name, ...pickFields() };
    saveTemplates([...loadTemplates(), tpl]);
    draft.template_id = id;
    field("template").value = id;
    field("template-name").value = "";
    toast(`Saved template “${name}”.`);
  });

  /* drag / nudge / resize on the preview */
  const preview = qs(".cd-preview", body);
  if (preview) {
    preview.tabIndex = 0;
    let picked = null, drag = null, sizing = null;
    const TEXT_SEL = ".cd-preview-label, .cd-preview-time, .cd-preview-sub";
    const textNodes = () => qsa(TEXT_SEL, body);

    /* Alignment guides: while a text is dragged it snaps to the canvas
       centre or an edge, with a quiet gold line showing what it snapped to. */
    const SNAP_PX = 6;
    const clampOffset = (value) => Math.max(-45, Math.min(45, value));
    const guideV = document.createElement("span");
    guideV.className = "cd-guide cd-guide-v";
    guideV.hidden = true;
    const guideH = document.createElement("span");
    guideH.className = "cd-guide cd-guide-h";
    guideH.hidden = true;
    preview.append(guideV, guideH);
    const hideGuides = () => { guideV.hidden = true; guideH.hidden = true; };
    const nearestSnap = (targets) => {
      let best = null;
      targets.forEach(([delta, at]) => {
        if (Math.abs(delta) > SNAP_PX) return;
        if (!best || Math.abs(delta) < Math.abs(best.delta)) best = { delta, at };
      });
      return best;
    };
    const snapSelection = (node, kx, ky) => {
      const pr = preview.getBoundingClientRect();
      const r = node.getBoundingClientRect();
      const xHit = nearestSnap([
        [r.left + r.width / 2 - (pr.left + pr.width / 2), 50],
        [r.left - pr.left, 0],
        [pr.right - r.right, 100],
      ]);
      const yHit = nearestSnap([
        [r.top + r.height / 2 - (pr.top + pr.height / 2), 50],
        [r.top - pr.top, 0],
        [pr.bottom - r.bottom, 100],
      ]);
      if (xHit) {
        draft[kx] = clampOffset((Number(draft[kx]) || 0) - (xHit.delta / pr.width) * 100);
        guideV.style.left = `${xHit.at}%`;
      }
      if (yHit) {
        draft[ky] = clampOffset((Number(draft[ky]) || 0) - (yHit.delta / pr.height) * 100);
        guideH.style.top = `${yHit.at}%`;
      }
      guideV.hidden = !xHit;
      guideH.hidden = !yHit;
      return !!(xHit || yHit);
    };

    /* what the frame edits: one font size per text, with the same bounds as
       the sliders on the Text tab */
    const sizeKey = (node) => node === field("preview-label") ? "title_size"
      : node === field("preview-sub") ? "sub_size" : "size";
    const sizeBounds = (node) => node === field("readout") ? [80, 600] : [12, 180];
    const sizeInputs = (node) => node === field("preview-label") ? [field("title-size")]
      : node === field("preview-sub") ? [field("sub-size"), field("sub-size-2")]
      : [field("size-slider"), field("size-slider-2")];
    const writeSize = (node, value) => {
      draft[sizeKey(node)] = value;
      sizeInputs(node).forEach((input) => { if (input) input.value = value; });
    };

    /* The frame around the picked text: a border with eight handles (four
       corners, four edges) and the live px badge from the mock-up. */
    const frame = document.createElement("div");
    frame.className = "cd-selection";
    frame.hidden = true;
    frame.innerHTML = '<b class="cd-size-badge"></b>' +
      ["nw", "n", "ne", "e", "se", "s", "sw", "w"]
        .map((dir) => `<span class="cd-handle ${dir}" data-cd-resize="${dir}"></span>`).join("");
    preview.appendChild(frame);
    const badge = qs(".cd-size-badge", frame);

    function placeSelection() {
      /* a running clock locks the studio: no frame, nothing to drag */
      if (!picked || !picked.isConnected || lockedNow()) { frame.hidden = true; return; }
      const pr = preview.getBoundingClientRect();
      const r = picked.getBoundingClientRect();
      const left = r.left - pr.left - preview.clientLeft;
      const top = r.top - pr.top - preview.clientTop;
      frame.hidden = false;
      frame.style.left = `${left}px`;
      frame.style.top = `${top}px`;
      frame.style.width = `${r.width}px`;
      frame.style.height = `${r.height}px`;
      badge.textContent = sizing
        ? `${Math.round(r.width)} × ${Math.round(r.height)}`
        : `${Math.round(Number(draft[sizeKey(picked)]) || 0)}px`;
      /* near the top the badge would be clipped: tuck it inside instead */
      badge.classList.toggle("inside", top < 26);
    }
    refreshSelection = placeSelection;

    const pick = (node, focusPreview) => {
      picked = node;
      pickedKey = node === field("preview-label") ? "title" : node === field("preview-sub") ? "subtitle" : "time";
      textNodes().forEach((n) => n.classList.toggle("cd-picked", n === node));
      if (focusPreview) preview.focus();
      placeSelection();
      updateValueLabels(); /* the Position readout follows the picked text */
    };
    /* which of the three texts a node is: each keeps its own drag offset */
    const offsetKey = (node) => node === field("preview-label") ? "title"
      : node === field("preview-sub") ? "subtitle" : "time";
    const startDrag = (evt, node) => {
      if (lockedNow()) return;
      hideGuides();
      const [kx, ky] = CD_OFFSETS[offsetKey(node)];
      drag = { x: evt.clientX, y: evt.clientY, ox: Number(draft[kx]) || 0, oy: Number(draft[ky]) || 0, kx, ky };
    };

    textNodes().forEach((node) =>
      node.addEventListener("mousedown", (evt) => {
        if (evt.button !== 0) return;
        /* already typing in it? the press is a caret / text selection, so
           leave the focus there and never start a move */
        const editing = document.activeElement === node;
        pick(node, !editing);
        if (editing) return;
        evt.preventDefault(); /* no text selection while moving it */
        startDrag(evt, node);
      })
    );
    preview.addEventListener("mousedown", (evt) => {
      if (evt.button !== 0 || lockedNow()) return;
      if (evt.target.closest(TEXT_SEL) || evt.target.closest("[data-cd-resize]")) return;
      if (!picked) pick(field("readout"), true);
      startDrag(evt, picked);
    });

    /* hold an edge or corner of the frame and drag: the picked text grows
       and shrinks, the badge counts the pixels, the sliders stay in step.
       Pointer capture keeps the drag fed even when the cursor outruns the
       handle (touch included), and the size is scaled from the text box the
       drag started on — so the handle tracks the cursor on its own axis
       instead of sprinting ahead of it (growing the font 1px moves the
       east handle ~2-3px, which made precise sizes nearly impossible). */
    const endSizing = () => {
      if (!sizing) return;
      sizing = null;
      frame.classList.remove("cd-resizing");
      placeSelection();
      publish();
    };
    frame.addEventListener("pointerdown", (evt) => {
      const handle = evt.target.closest("[data-cd-resize]");
      if (!handle || !picked || lockedNow()) return;
      evt.preventDefault();
      evt.stopPropagation();
      try { frame.setPointerCapture(evt.pointerId); } catch (e) { /* window drag below still ends it */ }
      const [min, max] = sizeBounds(picked);
      const rect = picked.getBoundingClientRect();
      sizing = {
        node: picked, min, max,
        x: evt.clientX, y: evt.clientY,
        base: Number(draft[sizeKey(picked)]) ||
          (picked === field("readout") ? 307 : picked === field("preview-label") ? 67 : 42),
        baseW: rect.width, baseH: rect.height,
        hx: handle.dataset.cdResize.includes("e") ? 1 : handle.dataset.cdResize.includes("w") ? -1 : 0,
        hy: handle.dataset.cdResize.includes("s") ? 1 : handle.dataset.cdResize.includes("n") ? -1 : 0,
      };
      frame.classList.add("cd-resizing");
    });
    frame.addEventListener("pointermove", (evt) => {
      if (!sizing) return;
      evt.preventDefault();
      const dx = evt.clientX - sizing.x;
      const dy = evt.clientY - sizing.y;
      let next;
      if (sizing.baseW && sizing.baseH) {
        const relX = sizing.hx ? (dx * sizing.hx) / sizing.baseW : 0;
        const relY = sizing.hy ? (dy * sizing.hy) / sizing.baseH : 0;
        const rel = sizing.hx && sizing.hy ? (relX + relY) / 2 : relX + relY;
        next = sizing.base * (1 + rel);
      } else {
        const travel = sizing.hx && sizing.hy ? (dx * sizing.hx + dy * sizing.hy) / 2
          : sizing.hx ? dx * sizing.hx : dy * sizing.hy;
        next = sizing.base + travel / previewScale();
      }
      next = Math.round(Math.max(sizing.min, Math.min(sizing.max, next)));
      writeSize(sizing.node, next);
      updateValueLabels();
      paintPreview();
    });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((name) =>
      frame.addEventListener(name, endSizing));

    window.addEventListener("mousemove", (evt) => {
      /* a handle drag in flight belongs to the frame's pointer capture;
         this listener only carries text dragging now (plus the release
         safety net in mouseup below) */
      if (sizing) return;
      if (!drag) return;
      const dx = ((evt.clientX - drag.x) / Math.max(1, preview.clientWidth)) * 100;
      const dy = ((evt.clientY - drag.y) / Math.max(1, preview.clientHeight)) * 100;
      draft[drag.kx] = clampOffset(drag.ox + dx);
      draft[drag.ky] = clampOffset(drag.oy + dy);
      paintPreview();
      if (picked && snapSelection(picked, drag.kx, drag.ky)) paintPreview();
      updateValueLabels();
    });
    window.addEventListener("mouseup", () => {
      if (sizing) { endSizing(); return; } /* capture missed the release */
      if (!drag) return;
      drag = null;
      hideGuides();
      publish();
    });

    preview.addEventListener("dblclick", (evt) => {
      const node = evt.target.closest(TEXT_SEL);
      if (node) { pick(node, false); node.focus(); }
    });
    preview.addEventListener("keydown", (evt) => {
      if (lockedNow()) return;
      /* typing in a text keeps the keys for the caret */
      if (document.activeElement && document.activeElement.isContentEditable) return;
      const step = evt.shiftKey ? 5 : 1;
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (moves[evt.key]) {
        evt.preventDefault();
        const node = picked || field("readout");
        const [kx, ky] = CD_OFFSETS[offsetKey(node)];
        draft[kx] = Math.max(-45, Math.min(45, (Number(draft[kx]) || 0) + moves[evt.key][0]));
        draft[ky] = Math.max(-45, Math.min(45, (Number(draft[ky]) || 0) + moves[evt.key][1]));
        paintPreview(); updateValueLabels(); publish();
      } else if ((evt.ctrlKey || evt.metaKey) && (evt.key === "+" || evt.key === "=" || evt.key === "-")) {
        evt.preventDefault();
        const node = picked || field("readout");
        const [min, max] = sizeBounds(node);
        writeSize(node, Math.max(min, Math.min(max, (Number(draft[sizeKey(node)]) || 0) + (evt.key === "-" ? -10 : 10))));
        updateValueLabels(); paintPreview(); publish();
      } else if (evt.key === "Enter" && !evt.ctrlKey && picked && picked !== field("readout")) {
        evt.preventDefault(); picked.focus();
      }
    });

    /* the box tracks the text through window resizes, font loads and text
       edits (paintPreview covers the edits it makes itself). A resize also
       changes the preview's scale, so the texts are repainted first. */
    window.addEventListener("resize", paintPreview);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(paintPreview).catch(() => {});
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => {
        if (!preview.isConnected) { ro.disconnect(); return; }
        paintPreview();
      });
      ro.observe(preview);
    }

    /* the Time tab is active on mount: frame its text right away */
    if (!lockedNow()) pick(field("readout"), false);
  }

  const goBtn = field("go");
  if (goBtn) goBtn.addEventListener("click", () => {
    /* On the Countdown page this same button is a red Stop while the clock
       runs: it takes the timer off every screen, exactly like the setlist's
       delete-sync does. */
    if (page && cdLoad().running) {
      closeLiveCountdown();
      toast("Countdown stopped.");
      return;
    }
    const at = draft.mode === "target" ? cdDeadline(draft, Date.now()) : 0;
    if (draft.mode === "target" && !at) return toast("Set the target time first.", "error");
    wentLive = true;
    publish({ show: true, stage: true, running: true, baseMs: 0, startedAt: Date.now(), targetAt: at });
    toast(draft.mode === "target" ? `Live — counting to ${draft.target_time}.` : "Countdown is live.");
  });
  const resetBtn = field("reset");
  if (resetBtn) resetBtn.addEventListener("click", () => {
    publish({ running: false, baseMs: 0, startedAt: 0, targetAt: 0 });
  });

  const addBtn = field("add");
  if (addBtn) addBtn.addEventListener("click", () => {
    readDuration();
    if (draft.mode === "target" && !cdDeadline(draft, Date.now())) return toast("Set the target time first.", "error");
    if (draft.mode !== "target" && draft.mode !== "now" && !draft.overtime && draft.duration < 1) return toast("Set minutes or seconds first.", "error");
    const item = {
      type: "countdown",
      ...pickFields(),
      label_size: Number(draft.title_size) || 67,
      show: draft.show !== false,
      stage: !!draft.stage,
    };
    /* Adding to the setlist does NOT start the clock. It parks the countdown
       off screen at its full time; cueing the item (or Go Live) starts it.
       A clock that is already running is left alone. */
    if (!wentLive && !cdLoad().running) {
      cdSave({
        ...draft,
        label_size: Number(draft.title_size) || 67,
        show: false, stage: false, running: false, baseMs: 0, startedAt: 0, targetAt: 0,
      });
      fillCountdownForm(cdLoad());
    }
    if (opts.onAdded) opts.onAdded(); /* the dialog closes; the page stays */
    else if (page) { Object.assign(draft, cdLoad()); syncAll(); }
    if (opts.existing) replaceItem(opts.index, item);
    else addItem(item);
  });

  /* the page's chrome (live bar, lock banner, Stop label) drives itself from
     cdLoad(); it only needs these two edges of the studio's own state */
  return {
    wentLive: () => wentLive,
    resync: () => { Object.assign(draft, cdLoad()); syncAll(); },
    refresh: () => refreshSelection(),
  };
}

/* Every timer flow lands on the Countdown feature page instead of a floating
   panel: the source bar's Timer button, the setlist's + Add, and the ✎ on a
   countdown row (edit=<index> loads that item back into the studio). */
function openCountdownPage(editIndex) {
  const index = editIndex === null || editIndex === undefined ? -1 : Number(editIndex);
  window.location.assign(
    Number.isInteger(index) && index >= 0
      ? `/present?countdown=1&edit=${index}`
      : "/present?countdown=1"
  );
}

/* ============================================================ countdown page
   /present?countdown=1 — the Countdown tab. The studio markup mounts inline
   inside #countdown-page (ids rewritten to the page's cdp-* prefix), the
   setlist and slides columns step aside and the preview rail stays. Above
   the studio runs the live-state chrome: the REMAINING bar with its ±adjust
   buttons, the lock banner while the timer is live, a LIVE badge on the
   preview, and Go Live turning into a red Stop. Everything reads cdLoad()
   four times a second, so a start from the setlist, a delete-sync close or
   a second window lands here within a quarter of a second. */
function mountCountdownPage() {
  const page = qs("#countdown-page");
  const source = qs("#countdown-template");
  const host = qs("#cd-studio-host");
  if (!page || !source || !host) return;
  document.body.classList.add("cd-page-mode");
  /* this tab, not Presentation, is the active one */
  qsa(".topbar-nav .nav-link").forEach((link) => link.classList.remove("active"));
  const nav = qs("#nav-countdown");
  if (nav) nav.classList.add("active");

  const markup = source.innerHTML
    .replace(/id="cd-([a-z0-9-]+)"/g, (_, name) => `id="cdp-${name}"`);
  host.innerHTML = markup;
  page.hidden = false;

  /* ?edit=<index> reopens a setlist countdown in the studio (the ✎ on a
     countdown row comes through here). A stale index — the service changed
     in another window meanwhile — quietly falls back to a fresh timer. */
  const editRaw = new URLSearchParams(window.location.search).get("edit");
  const editParam = editRaw === null ? -1 : Number(editRaw);
  const items = slLoad().items;
  const existing = Number.isInteger(editParam) && editParam >= 0 &&
    items[editParam] && items[editParam].type === "countdown"
    ? items[editParam]
    : null;

  const api = mountCountdownStudio(page, {
    prefix: "cdp-",
    mode: "page",
    draft: { ...cdLoad(), ...(existing || {}) },
    existing,
    index: existing ? editParam : -1,
  });

  /* LIVE badge on the preview while the clock is on the screens */
  const preview = qs(".cd-preview", host);
  let badge = null;
  if (preview) {
    badge = document.createElement("span");
    badge.className = "cd-preview-live";
    badge.innerHTML = "<i></i>LIVE";
    badge.hidden = true;
    preview.appendChild(badge);
  }

  const liveTime = qs("#cd-live-time");
  const progressRow = qs("#cd-live-progress");
  const fill = qs("#cd-live-fill");
  const adjustRow = qs("#cd-adjust");
  const banner = qs("#cd-lock-banner");
  const completeBar = qs("#cd-complete");
  const completeReset = qs("#cd-complete-reset");
  const goBtn = qs("#cdp-go");
  let wasLocked = null;

  const tick = () => {
    const s = cdLoad();
    const locked = !!s.running;
    const clock = cdFormat(s);
    /* past the end: the same red the projector uses for overtime */
    const over = (s.mode === "down" || s.mode === "target") &&
      Number(cdShownMs(s)) <= 0 && cdElapsed(s) > 0 &&
      (!!s.overtime || s.mode === "target");
    /* the counted clock ran out: offer a Reset instead of a dead 0:00 */
    const ended = !locked && s.mode === "down" && Number(s.duration) > 0 &&
      cdShownMs(s) <= 0 && cdElapsed(s) > 0;
    if (completeBar) completeBar.hidden = !ended;

    if (liveTime) {
      setText(liveTime, clock);
      liveTime.classList.toggle("over", over);
    }

    /* how much of the clock is already spent — a wall clock has no bar */
    if (progressRow) {
      const counted = s.mode !== "now";
      if (progressRow.hidden !== !counted) progressRow.hidden = !counted;
      let pct = 0;
      if (counted) {
        if (s.mode === "target") {
          /* a live target run measures from its start to the deadline */
          if (locked && Number(s.targetAt) > 0) {
            const start = Number(s.startedAt) - Number(s.baseMs || 0);
            const total = Number(s.targetAt) - start;
            if (total > 0) pct = (Date.now() - start) / total;
          }
        } else {
          const total = (Number(s.duration) || 0) * 1000;
          if (total > 0) pct = cdElapsed(s) / total;
        }
        pct = Math.max(0, Math.min(1, pct));
      }
      if (fill) {
        const width = `${(pct * 100).toFixed(1)}%`;
        if (fill.style.width !== width) fill.style.width = width;
        fill.classList.toggle("over", over);
      }
    }
    if (adjustRow) {
      const hide = s.mode === "now"; /* nothing to nudge on a wall clock */
      if (adjustRow.hidden !== hide) adjustRow.hidden = hide;
    }

    /* lock: while the clock runs the studio is read-only. The tabs still
       browse — only anything that would CHANGE the timer switches off. */
    if (locked !== wasLocked) {
      const justStopped = wasLocked === true && !locked;
      wasLocked = locked;
      page.classList.toggle("cd-locked", locked);
      qsa("button, input, select, textarea", host).forEach((el) => {
        el.disabled = locked && !el.closest(".cd-tabs") && el !== goBtn;
      });
      qsa("[contenteditable]", host).forEach((node) =>
        node.setAttribute("contenteditable", locked ? "false" : "true"));
      if (banner) banner.hidden = !locked;
      /* the selection frame belongs to an editable preview: it goes away
         while the clock runs and comes back when it stops */
      api.refresh();
      /* coming back from a run: whatever the service did to the clock while
         we were away is the truth the studio shows again. The first tick
         keeps the draft it mounted with (a setlist item being edited). */
      if (justStopped) api.resync();
    }

    /* while locked, the studio's own preview counts down with the screen */
    if (locked) {
      const readout = qs("#cdp-readout", host);
      if (readout && document.activeElement !== readout) setText(readout, clock);
      /* the ring style follows the running clock too, not just edits —
         getters drive it every frame, so the locked preview sweeps as
         smoothly as the projector */
      const prev = qs(".cd-preview", host);
      const ringOn = (s.clock_style || "classic") === "ring";
      if (prev) prev.classList.toggle("cd-style-ring", ringOn);
      cdDrawRing(prev, readout,
        () => cdProgress(cdLoad()),
        () => (cdOvertimeRed(cdLoad()) ? "#ff4d4d" : cdResolvedColor(cdLoad(), "time")),
        ringOn);
    }

    /* Go Live doubles as a red Stop while the clock runs */
    if (goBtn) {
      const want = locked ? "stop" : "go";
      if (goBtn.dataset.state !== want) {
        goBtn.dataset.state = want;
        goBtn.innerHTML = locked
          ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg> Stop'
          : '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z"/></svg> Go Live';
      }
      goBtn.classList.toggle("cd-stopping", locked);
    }
    if (badge) badge.hidden = !(locked && (s.show || s.stage));
  };
  tick();
  setInterval(tick, 250);
  if (cdChannel) cdChannel.onmessage = tick;

  /* the completion banner's Reset returns the clock to the studio's full
     time, exactly like the footer's reset button */
  if (completeReset) completeReset.addEventListener("click", () => {
    const s = cdLoad();
    cdSave({ ...s, show: false, stage: false, running: false, baseMs: 0, startedAt: 0, targetAt: 0 });
    api.resync();
    tick();
  });

  /* ± adjust: move the deadline (Target Time) or the length (Duration) by
     the pressed amount, live while the clock runs, on the preview before it */
  qsa("[data-cd-adjust]").forEach((button) =>
    button.addEventListener("click", () => {
      const delta = Number(button.dataset.cdAdjust) || 0; /* seconds */
      const s = cdLoad();
      if (s.mode === "now") return;
      if (s.mode === "target") {
        const base = s.running && Number(s.targetAt) > 0
          ? Number(s.targetAt)
          : cdDeadline(s, Date.now());
        if (!base) return toast("Set the target time first.", "error");
        const at = base + delta * 1000;
        /* a running clock moves its fixed deadline; a preview just shows the
           next occurrence of the shifted time */
        s.targetAt = s.running ? at : 0;
        const d = new Date(at);
        s.target_time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      } else {
        /* the reading may never go below zero: clamp the floor at the time
           already elapsed (a paused clock keeps its place) */
        const floor = Math.ceil(cdElapsed(s) / 1000);
        s.duration = Math.max(floor, (Number(s.duration) || 0) + delta);
      }
      cdSave(s);
      api.resync();
      tick(); /* the readout follows at once, not a quarter second later */
    })
  );
}



/* ============================================ centre: grouped slide rows
   One group per setlist item: a header (number, kind badge, title, slide
   count, actions) and that item's slides as big miniature cards. The group
   of the loaded deck is the live one — its chips carry the preview /
   staged / current marks and the slide tools; every other group shows its
   cached preview fetched through GET /api/present/deck. */

/* Lyrics: a slide with no section label of its own (the server gives it the
   song title) carries the label of the section it belongs to, so a long
   Verse 1 reads "Verse 1" on every one of its slides, never the title.
   Before the first section — or for a song with no sections at all — the
   title is the only label there is. One labeler per group keeps a group
   independent of every other one. */
function makeLabeler(deckT) {
  let sectionLabel = "";
  const kind = deckT ? deckT.source_kind : "";
  const title = deckT ? deckT.title : "";
  const deckSlides = deckT && deckT.deck && deckT.deck.slides ? deckT.deck.slides : [];
  /* Songs pasted without any [Section] markers still have one slide per
     stanza. Give those slides positional Verse names so the 1-9 keys have
     somewhere to go on EVERY song, not just marked ones. */
  const marked = kind === "lyric" && deckSlides.some((s) => {
    const ref = String(s.reference || "").trim();
    return /^(?:verse|chorus|bridge|pre-chorus|tag|blank)(?:\s|\]|$)/i.test(ref) &&
      ref.toLowerCase() !== String(title || "").trim().toLowerCase();
  });
  let verseNo = 0;
  return (slide) => {
    if (kind !== "lyric") return slide.reference || title;
    if (slide.blank) return slide.reference;
    const ref = String(slide.reference || "").trim();
    const isTitle = !ref || ref.toLowerCase() === String(title || "").trim().toLowerCase();
    if (!isTitle) sectionLabel = ref;
    if (sectionLabel) return sectionLabel;
    /* A marker typed as "Verse 1]" (no opening bracket) was treated as a
       lyric line when the song was saved — still use it as a section name. */
    const firstLine = String(((slide.lines || [])[0]) || "").trim();
    const broken = firstLine.match(/^(verse|chorus|bridge|pre-chorus|tag)\s*(\d*)\s*\]$/i);
    if (broken) {
      sectionLabel = `${broken[1]}${broken[2] ? ` ${broken[2]}` : ""}`;
      return sectionLabel;
    }
    if (!marked) {
      verseNo += 1;
      return `Verse ${verseNo}`;
    }
    return title;
  };
}

/* ---- Slides view size: Large / Medium / Small icons ----------------------
   The button beside the "Slides" title opens the menu (image-2 style); the
   choice is remembered in localStorage like "start songs with a blank slide",
   so it survives a reload and stays personal to this machine. The cards are
   16:9 portraits: the grid's minimum column width is all that sets their
   size, and applySlidesView re-runs updateMiniScale so the words inside
   re-fit the new card width straight away. */
const SLIDES_VIEW_KEY = "tph-slides-view";
const SLIDES_VIEWS = [
  ["large", "Large icons"],
  ["medium", "Medium icons"],
  ["small", "Small icons"],
];

function slidesViewSize() {
  let saved = "";
  try {
    saved = window.localStorage.getItem(SLIDES_VIEW_KEY) || "";
  } catch (storageError) { /* private mode: keep the default */ }
  return SLIDES_VIEWS.some(([id]) => id === saved) ? saved : "medium";
}

function applySlidesView(size) {
  const view = qs("#slides-view");
  if (view) {
    view.dataset.view = size;
    updateMiniScale(view); /* the cards changed width: re-scale their words */
  }
  const entry = SLIDES_VIEWS.find(([id]) => id === size) || SLIDES_VIEWS[1];
  const btn = qs("#slides-view-btn");
  if (btn) btn.title = `Slides view: ${entry[1]} — click to change`;
}

function closeSlidesViewMenu() {
  const menu = qs("#slides-view-menu");
  if (menu) menu.remove();
}

function openSlidesViewMenu() {
  closeSlidesViewMenu();
  const btn = qs("#slides-view-btn");
  if (!btn) return;
  const current = slidesViewSize();
  const menu = document.createElement("div");
  menu.id = "slides-view-menu";
  menu.className = "slide-menu"; /* same look as the slide card's menu */
  menu.innerHTML = SLIDES_VIEWS.map(
    ([id, label]) => `<button type="button" data-size="${id}">${label}${id === current ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 12.5 5 5L20 6.5"/></svg>' : ""}</button>`
  ).join("");
  menu.addEventListener("click", (evt) => {
    const item = evt.target.closest("[data-size]");
    if (!item) return;
    try {
      window.localStorage.setItem(SLIDES_VIEW_KEY, item.dataset.size);
    } catch (storageError) { /* not remembered — still applies for now */ }
    applySlidesView(item.dataset.size);
    closeSlidesViewMenu();
  });
  document.body.appendChild(menu);
  /* hang the menu under its button, right-aligned to it (the button sits at
     the right end of the Slides header), kept on screen */
  const at = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  menu.style.left = `${Math.max(4, Math.min(at.right - w, window.innerWidth - w - 4))}px`;
  menu.style.top = `${Math.min(at.bottom + 6, window.innerHeight - menu.offsetHeight - 4)}px`;
}

/* Colours on the lyric slide labels: Verse 1 green, Verse 2 red, Chorus blue,
   and a distinct hue for Bridge / Pre-Chorus / Tag / Blank. The first card of
   each section also wears its jump key — 1…9 for verses, C / B / P / T for the
   named sections — on the little gold badge. */
const SECTION_PALETTE = {
  verse: ["#7cb342", "#ef5350", "#9575cd", "#ffa726", "#00acc1", "#5c6bc0", "#d81b60", "#00897b", "#8d6e63"],
  chorus: ["#29b6f6", "#26c6da", "#5c6bc0", "#42a5f5", "#00acc1"],
  bridge: ["#ffb300"],
  "pre-chorus": ["#26a69a"],
  tag: ["#ec407a"],
  blank: ["#78909c"],
};
const SECTION_KEYS = { chorus: "C", bridge: "B", "pre-chorus": "P", tag: "T" };

function sectionInfo(label, kind, isBlank) {
  if (kind && kind !== "lyric") return null;
  const raw = String(label || "").trim().toLowerCase();
  const name = isBlank
    ? "blank"
    : (raw.match(/^(verse|chorus|bridge|pre-chorus|tag)(?:\s|$)/) || [])[1];
  if (!name) return null;
  const n = Number((raw.match(/^(?:verse|chorus|bridge|pre-chorus|tag)\s+(\d+)/) || [])[1]) || 1;
  const palette = SECTION_PALETTE[name] || ["#78909c"];
  const key = name === "verse"
    ? (n >= 1 && n <= 9 ? String(n) : "") /* no zero key */
    : (SECTION_KEYS[name] || "");
  return { name, n, color: palette[(n - 1) % palette.length], key, id: `${name}|${n}` };
}

/* ---- Slides layout: Grid / Group / List + slides per row -----------------
   Grid is the flat board of cards; Group stacks them under their section
   label; List is one row per slide with a thumbnail and its words. Slides per
   row only shapes the Grid. Both choices are remembered per machine. */
const SLIDES_LAYOUT_KEY = "tph-slides-layout";
const SLIDES_PER_ROW_KEY = "tph-slides-per-row";
const SLIDES_LAYOUTS = ["grid", "group", "list"];
let slidesLayout = "grid";
let slidesPerRow = 3;
let reorderMode = false; /* Reorder mode: drag the cards into a new order */
try {
  const savedLayout = window.localStorage.getItem(SLIDES_LAYOUT_KEY);
  if (SLIDES_LAYOUTS.includes(savedLayout)) slidesLayout = savedLayout;
  const savedPer = Number(window.localStorage.getItem(SLIDES_PER_ROW_KEY));
  if (savedPer >= 1 && savedPer <= 6) slidesPerRow = savedPer;
} catch (storageError) { /* the defaults stand */ }

function applySlidesLayout() {
  const view = qs("#slides-view");
  if (view) {
    view.dataset.layout = slidesLayout;
    view.style.setProperty("--per-row", String(slidesPerRow));
    view.dataset.sig = ""; /* the layout is part of the render signature */
    view.dataset.html = "";
  }
  qsa("#slides-views [data-layout]").forEach((btn) =>
    btn.classList.toggle("on", btn.dataset.layout === slidesLayout)
  );
  const slider = qs("#slides-per-row");
  if (slider) slider.value = String(slidesPerRow);
  const val = qs("#slides-per-row-val");
  if (val) val.textContent = String(slidesPerRow);
  const perLabel = qs(".slides-per-row");
  if (perLabel) perLabel.title = `Slides per row: ${slidesPerRow}`;
  if (state) renderGroups();
}

function setSlidesLayout(layout) {
  if (!SLIDES_LAYOUTS.includes(layout) || layout === slidesLayout) return;
  slidesLayout = layout;
  try { window.localStorage.setItem(SLIDES_LAYOUT_KEY, layout); } catch (storageError) { /* still applies */ }
  applySlidesLayout();
}

function setSlidesPerRow(per) {
  const n = Math.max(1, Math.min(6, Math.round(Number(per) || 3)));
  if (n === slidesPerRow) return;
  slidesPerRow = n;
  try { window.localStorage.setItem(SLIDES_PER_ROW_KEY, String(n)); } catch (storageError) { /* still applies */ }
  applySlidesLayout();
}

/* Per-slide label + section colour + "first slide of its part" flag, shared
   by the three layouts so a chip reads the same wherever it is drawn. */
function slideMeta(slides, context) {
  const labeler = makeLabeler(context);
  const kind = context && context.source_kind;
  let lastSection = null;
  return slides.map((slide) => {
    const label = labeler(slide) || "";
    const info = sectionInfo(label, kind, !!slide.blank);
    const first = !!info && info.id !== lastSection;
    if (info) lastSection = info.id;
    return { label, info, first };
  });
}

/* The per-card buttons on a slide, bottom-right like the reference board.
   A SLIDE deck's pencil opens the Deck Editor; a SONG's pencil opens the
   Song Editor at that slide (the Deck Editor's save path only applies to
   custom decks); the background button serves songs, sermons and passages.
   A Scripture slide keeps its fixed wording: background only, no pencil. */
function chipActionsHTML(i) {
  if (!slideEditOn() && !deckEditOn()) return "";
  if (i < leadBlank()) return ""; /* the extra Blank card has no slide behind it */
  /* a Scripture passage has fixed wording: no Deck Editor pencil for it */
  const scriptureSlide = slideIsScripture(currentSlides()[i - leadBlank()]);
  const t = target() || state;
  const isSong = !!t && t.source_kind === "lyric";
  return `<span class="chip-acts">
      ${deckEditOn() && !scriptureSlide ? `<button type="button" class="chip-act" data-chip-act="edit" title="Edit in Deck Editor" aria-label="Edit in Deck Editor">${SL_ACT_ICON.edit}</button>` : ""}
      ${isSong ? `<button type="button" class="chip-act" data-chip-act="song" title="Edit song" aria-label="Edit song">${SL_ACT_ICON.edit}</button>` : ""}
      ${slideEditOn() ? `<button type="button" class="chip-act" data-chip-act="bg" title="Set Slide Background" aria-label="Set Slide Background">${SL_ACT_ICON.bg}</button>` : ""}
    </span>`;
}

function chipHTML(slide, i, context, isActive, meta) {
  const info = meta ? meta.info : null;
  const label = meta ? meta.label : "";
  /* the number is always the slide's own position; a section's jump key
     (1…9 / C / B / P / T) rides along as a tooltip instead of replacing it */
  const badge = `<span class="chip-num"${meta && meta.first && info && info.key ? ` title="Press ${info.key} to jump here"` : ""}>${i + 1}</span>`;
  const canDrag = reorderMode && i >= leadBlank();
  const actions = isActive ? chipActionsHTML(i) : "";
  const canDelete = !slide.blank && isActive && slideToolsOn();
  /* A slide designed in the Deck Editor already carries its whole design:
     the bottom bar only repeated the deck title over and over, so it is left
     off. The slide number and the hover actions stay on the card itself. */
  const deckSlide = !!(slide.deck && Array.isArray(slide.deck.objects));
  if (deckSlide) {
    return `
    <div class="slide-chip" data-index="${i}"${canDrag ? ' draggable="true"' : ""}>
      ${badge}
      ${actions}
      ${canDelete ? `<button type="button" class="chip-del chip-del-float" data-del="${i}" title="Delete this slide" aria-label="Delete this slide"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>` : ""}
      ${miniHTML(slide, context)}
    </div>`;
  }
  return `
    <div class="slide-chip" data-index="${i}"${info ? ` data-sec="${info.name}" style="--sec-color:${info.color}"` : ""}${canDrag ? ' draggable="true"' : ""}>
      <div class="chip-head${actions ? " has-acts" : ""}">
        ${badge}
        <span class="chip-pos">${i + 1}</span>
        <b>${esc(label)}</b>
        ${actions}
        ${canDelete ? `<button type="button" class="chip-del" data-del="${i}" title="Delete this slide" aria-label="Delete this slide"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>` : ""}
      </div>
      ${miniHTML(slide, context)}
    </div>`;
}

function chipsHTML(slides, context, isActive) {
  const meta = slideMeta(slides, context);
  return slides.map((slide, i) => chipHTML(slide, i, context, isActive, meta[i])).join("");
}

function groupedChipsHTML(slides, context, isActive) {
  const meta = slideMeta(slides, context);
  const groups = [];
  slides.forEach((slide, i) => {
    const m = meta[i];
    const key = m.label || "Slides";
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label: m.label, info: m.info, items: [] };
      groups.push(group);
    }
    group.items.push(chipHTML(slide, i, context, isActive, m));
  });
  return groups
    .map(
      (group) => `
      <section class="slg-sec"${group.info ? ` style="--sec-color:${group.info.color}"` : ""}>
        <header class="slg-sec-head">
          <span class="slg-sec-name">${esc(group.label || "Slides")}</span>
          <span class="slg-sec-count">${group.items.length} slide${group.items.length === 1 ? "" : "s"}</span>
        </header>
        <div class="slg-chips">${group.items.join("")}</div>
      </section>`
    )
    .join("");
}

function listChipsHTML(slides, context, isActive) {
  const meta = slideMeta(slides, context);
  return `<div class="slg-list">${slides
    .map((slide, i) => {
      const m = meta[i];
      const text = slidePreview(slide);
      const canDrag = reorderMode && i >= leadBlank();
      return `
        <div class="slide-chip slide-row" data-index="${i}"${m.info ? ` data-sec="${m.info.name}" style="--sec-color:${m.info.color}"` : ""}${canDrag ? ' draggable="true"' : ""}>
          <span class="row-pos">${i + 1}</span>
          <div class="row-thumb">${miniHTML(slide, context)}</div>
          <div class="row-body">
            <span class="row-sec">${esc(m.label || "Slide")}</span>
            <span class="row-text">${esc(text || "(blank)")}</span>
          </div>
          ${isActive ? chipActionsHTML(i) : ""}
        </div>`;
    })
    .join("")}</div>`;
}

/* ---- Reorder mode -------------------------------------------------------
   The lock in the slides toolbar turns the cards into draggable tiles. The
   new order goes to POST /api/present/slides/reorder (the preview copy while
   one waits, so the projector is untouched until Go Live); a custom deck
   also saves its new order in the Service List item, because those slides
   live there. */
function setReorderMode(on) {
  reorderMode = !!on;
  const bar = qs("#slides-reorder-bar");
  if (bar) bar.hidden = !reorderMode;
  const btn = qs("#slides-lock-btn");
  if (btn) {
    btn.classList.toggle("on", reorderMode);
    btn.setAttribute("aria-pressed", reorderMode ? "true" : "false");
    btn.title = reorderMode ? "Disable reorder mode" : "Enable reorder mode";
    btn.setAttribute("aria-label", btn.title);
  }
  if (state) renderGroups();
}

/* A server started before /slides/reorder existed answers 405 there (it only
   knows DELETE /slides/{index}). Replay the same permutation through
   /slides/move, which has been there all along, so Reorder mode keeps working
   until the app is restarted. A staged preview has no equivalent there, so
   the caller keeps the original error in that case. */
async function moveSlidesIntoOrder(order) {
  const currentOrder = order.map((_, index) => index);
  let next = null;
  for (let target = 0; target < order.length; target += 1) {
    const wanted = order[target];
    const from = currentOrder.indexOf(wanted);
    if (from === target) continue;
    next = await TPH.post("/api/present/slides/move", { from_index: from, to_index: target });
    const [moved] = currentOrder.splice(from, 1);
    currentOrder.splice(target, 0, moved);
  }
  return next || (await TPH.get("/api/present/state"));
}

async function applySlideOrder(order) {
  if (!state) return;
  const t = target();
  const wasStaged = isStaged();
  const lead = leadBlank() ? 1 : 0;
  const current = vIndex() - lead;
  stageScrolled = "";
  try {
    mutSeq += 1;
    let next;
    try {
      next = await TPH.post("/api/present/slides/reorder", { order });
    } catch (error) {
      if (!error || error.status !== 405 || wasStaged) throw error;
      next = await moveSlidesIntoOrder(order);
    }
    takeState(next);
    if (wasStaged) stagedIndex = order.indexOf(current) + lead;
    const now = target() || t;
    if (isCustomDeck(now)) {
      const service = slLoad();
      const at = activeItemIndex(service.items, now);
      const item = service.items[at];
      if (item) {
        const old = customSlides(item);
        item.slides = order.map((i) => old[i]);
        delete item.slide;
        if (item.slide_overrides) {
          const flipped = {};
          order.forEach((oldIndex, newIndex) => {
            if (item.slide_overrides[oldIndex]) flipped[newIndex] = item.slide_overrides[oldIndex];
          });
          item.slide_overrides = flipped;
        }
        slSave(service);
      }
    }
    render();
    toast("Slides reordered.");
  } catch (error) {
    fail(error);
  }
}

function reorderSlides(fromVirtual, toVirtual, before) {
  const lead = leadBlank() ? 1 : 0;
  const from = fromVirtual - lead;
  const to = toVirtual - lead;
  const total = currentSlides().length;
  if (from < 0 || to < 0 || from >= total || to >= total || from === to) return;
  let dest = before ? to : to + 1;
  if (from < dest) dest -= 1; /* the dragged card is taken out first */
  if (dest === from) return;
  const order = Array.from({ length: total }, (_, i) => i);
  const [moved] = order.splice(from, 1);
  order.splice(dest, 0, moved);
  applySlideOrder(order);
}

function initSlidesReorder() {
  const view = qs("#slides-view");
  if (!view) return;
  let from = -1;
  const clearMarks = () => {
    qsa(".slide-chip.drop-before, .slide-chip.drop-after", view).forEach((node) =>
      node.classList.remove("drop-before", "drop-after")
    );
  };
  const chipAt = (node) => (node && node.closest ? node.closest(".slide-chip") : null);

  view.addEventListener("dragstart", (evt) => {
    const chip = chipAt(evt.target);
    if (!reorderMode || !chip) {
      evt.preventDefault();
      return;
    }
    /* buttons keep their own mouse behaviour: drag from the card itself */
    if (evt.target.closest("button, input, select, textarea")) {
      evt.preventDefault();
      return;
    }
    from = Number(chip.dataset.index);
    if (!Number.isInteger(from) || from < leadBlank()) {
      from = -1;
      evt.preventDefault();
      return;
    }
    evt.dataTransfer.effectAllowed = "move";
    try { evt.dataTransfer.setData("text/plain", String(from)); } catch (e) { /* optional */ }
    window.setTimeout(() => chip.classList.add("dragging"), 0);
  });

  view.addEventListener("dragover", (evt) => {
    if (from < 0) return;
    const chip = chipAt(evt.target);
    if (!chip) return;
    const to = Number(chip.dataset.index);
    if (!Number.isInteger(to) || to === from || to < leadBlank()) return;
    evt.preventDefault();
    evt.dataTransfer.dropEffect = "move";
    clearMarks();
    const r = chip.getBoundingClientRect();
    const horizontal = slidesLayout !== "list";
    const before = horizontal
      ? evt.clientX < r.left + r.width / 2
      : evt.clientY < r.top + r.height / 2;
    chip.classList.add(before ? "drop-before" : "drop-after");
  });

  view.addEventListener("dragleave", (evt) => {
    if (evt.relatedTarget && view.contains(evt.relatedTarget)) return;
    clearMarks();
  });

  view.addEventListener("drop", (evt) => {
    if (from < 0) return;
    const chip = chipAt(evt.target);
    if (!chip) return;
    evt.preventDefault();
    const to = Number(chip.dataset.index);
    const before = chip.classList.contains("drop-before");
    const fromVirtual = from;
    from = -1;
    clearMarks();
    qsa(".slide-chip.dragging", view).forEach((node) => node.classList.remove("dragging"));
    reorderSlides(fromVirtual, to, before);
  });

  view.addEventListener("dragend", () => {
    from = -1;
    clearMarks();
    qsa(".slide-chip.dragging", view).forEach((node) => node.classList.remove("dragging"));
  });
}

/* ---- Lyrics Flow --------------------------------------------------------
   The loaded song's words in a drawer that slides in from the right. Every
   edit is saved back to the song (debounced) and the server rebuilds the
   live / preview deck, so the slides update while typing. */
const LF_HISTORY_MAX = 80;
let lfOpen = false;
let lfSong = null;
let lfHistory = [];
let lfFuture = [];
let lfDirty = false;
let lfSaveTimer = 0;
let lfSaving = false;
let lfSaveAgain = false;

function lfCanOpen() {
  const t = target();
  return !!(t && t.source_kind === "lyric" && t.source_id);
}

function lfSetButtons() {
  const btn = qs("#slides-flow-btn");
  if (!btn) return;
  btn.classList.toggle("on", lfOpen);
  btn.setAttribute("aria-expanded", lfOpen ? "true" : "false");
  btn.title = lfCanOpen() ? "Lyrics Flow" : "Load a song to edit its Lyrics Flow";
  btn.setAttribute("aria-label", btn.title);
  btn.classList.toggle("off", !lfCanOpen());
}

function lfSetPer(n) {
  const per = Math.max(1, Math.min(5, Number(n) || 3));
  const host = qs("#lf-per");
  if (!host) return;
  host.dataset.per = String(per);
  qsa("#lf-per [data-per]").forEach((btn) =>
    btn.classList.toggle("on", Number(btn.dataset.per) === per)
  );
}
function lfPer() {
  const host = qs("#lf-per");
  return Number(host && host.dataset.per) || 3;
}

function lfRenderHistory() {
  const undo = qs("#lf-undo");
  const redo = qs("#lf-redo");
  if (undo) undo.disabled = lfHistory.length <= 1;
  if (redo) redo.disabled = !lfFuture.length;
}

function lfPush(value) {
  if (lfHistory[lfHistory.length - 1] === value) return;
  lfHistory.push(value);
  if (lfHistory.length > LF_HISTORY_MAX) lfHistory.shift();
  lfFuture = [];
  lfRenderHistory();
}

async function openLyricsFlow() {
  const t = target();
  if (!t || t.source_kind !== "lyric" || !t.source_id) {
    return toast("Load a song first to edit its lyrics flow.", "error");
  }
  const panel = qs("#lyrics-flow");
  if (!panel) return;
  lfSong = lyricList.find((l) => l.id === t.source_id) || null;
  if (!lfSong) {
    try {
      lfSong = await TPH.get(`/api/lyrics/${t.source_id}`);
    } catch (error) {
      return fail(error);
    }
  }
  const text = qs("#lf-text");
  text.value = lfSong.lyrics || "";
  lfHistory = [text.value];
  lfFuture = [];
  lfDirty = false;
  lfSetPer(Number(lfSong.lines_per_slide) || Number(currentPrefs && currentPrefs.lines_per_slide) || 3);
  qs("#lf-song").textContent = lfSong.title || t.title || "Song";
  lfOpen = true;
  panel.classList.add("open");
  panel.setAttribute("aria-hidden", "false");
  lfSetButtons();
  lfRenderHistory();
  /* open at the first line: focusing puts the caret at the end, which would
     scroll the words past the header on long songs */
  text.setSelectionRange(0, 0);
  text.focus({ preventScroll: true });
  /* the focus / caret scroll can land a frame late, so pin the top twice */
  const lfTop = () => {
    text.scrollTop = 0;
    panel.scrollTop = 0;
  };
  lfTop();
  requestAnimationFrame(lfTop);
}

function closeLyricsFlow() {
  const panel = qs("#lyrics-flow");
  if (panel) {
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
  }
  if (lfSaveTimer) {
    window.clearTimeout(lfSaveTimer);
    lfSaveTimer = 0;
  }
  if (lfDirty) saveLyricsFlow();
  lfOpen = false;
  lfSetButtons();
}

function lfScheduleSave() {
  if (lfSaveTimer) window.clearTimeout(lfSaveTimer);
  lfSaveTimer = window.setTimeout(() => {
    lfSaveTimer = 0;
    saveLyricsFlow();
  }, 600);
}

async function saveLyricsFlow() {
  if (!lfSong || !lfDirty) return;
  if (lfSaving) {
    lfSaveAgain = true;
    return;
  }
  const t = target();
  if (!t || t.source_kind !== "lyric" || Number(t.source_id) !== Number(lfSong.id)) return;
  lfSaving = true;
  const text = qs("#lf-text").value;
  const per = lfPer();
  try {
    const saved = await TPH.patch(`/api/lyrics/${lfSong.id}`, {
      ...lfSong,
      lyrics: text,
      lines_per_slide: per,
    });
    lfSong = saved;
    const hit = lyricList.find((l) => l.id === saved.id);
    if (hit) Object.assign(hit, saved);
    /* only clean when nothing was typed while the save was in flight */
    if (qs("#lf-text").value === text && lfPer() === per && !lfSaveAgain) lfDirty = false;
    await fetchState(); /* the server rebuilt the deck: show it now */
  } catch (error) {
    fail(error);
  } finally {
    lfSaving = false;
    if (lfSaveAgain) {
      lfSaveAgain = false;
      saveLyricsFlow();
    }
  }
}

function lfUndo() {
  if (lfHistory.length <= 1) return;
  const text = qs("#lf-text");
  lfFuture.push(lfHistory.pop());
  text.value = lfHistory[lfHistory.length - 1];
  lfRenderHistory();
  lfDirty = true;
  lfScheduleSave();
}

function lfRedo() {
  if (!lfFuture.length) return;
  const text = qs("#lf-text");
  const value = lfFuture.pop();
  lfHistory.push(value);
  text.value = value;
  lfRenderHistory();
  lfDirty = true;
  lfScheduleSave();
}

function initSlidesTools() {
  applySlidesLayout();
  const views = qs("#slides-views");
  if (views) {
    views.addEventListener("click", (evt) => {
      const btn = evt.target.closest("[data-layout]");
      if (btn) setSlidesLayout(btn.dataset.layout);
    });
  }
  const per = qs("#slides-per-row");
  if (per) per.addEventListener("input", () => setSlidesPerRow(Number(per.value)));
  const lock = qs("#slides-lock-btn");
  if (lock) lock.addEventListener("click", () => setReorderMode(!reorderMode));
  const flow = qs("#slides-flow-btn");
  if (flow) flow.addEventListener("click", () => (lfOpen ? closeLyricsFlow() : openLyricsFlow()));
  const close = qs("#lf-close");
  if (close) close.addEventListener("click", closeLyricsFlow);
  const undo = qs("#lf-undo");
  if (undo) undo.addEventListener("click", lfUndo);
  const redo = qs("#lf-redo");
  if (redo) redo.addEventListener("click", lfRedo);
  const text = qs("#lf-text");
  if (text) {
    text.addEventListener("input", () => {
      lfPush(text.value);
      lfDirty = true;
      lfScheduleSave();
    });
  }
  const perHost = qs("#lf-per");
  if (perHost) {
    perHost.addEventListener("click", (evt) => {
      const btn = evt.target.closest("[data-per]");
      if (!btn) return;
      lfSetPer(btn.dataset.per);
      lfDirty = true;
      lfScheduleSave();
    });
  }
  initSlidesReorder();
}

/* Media (a picture or a clip added to the service) in the centre column,
   like Scripture: one large preview of the item itself — a clip plays
   muted in the panel, at its saved speed — with the PREVIEW badge over
   it and the Go Live button underneath. */
function mediaStageHTML(slide, t, inPreview) {
  if (!slide) return "";
  const badge = inPreview ? "PREVIEW" : "LIVE";
  const bg = slide.background || {};
  const url = bg.url || "";
  const isVideo = bg.media_type === "video" || slide.kind === "video";
  const rate = Math.min(4, Math.max(0.25, Number(bg.speed) || 1));
  const media = isVideo && url
    ? `<video src="${esc(url)}" autoplay muted playsinline ${bg.loop ? "loop" : ""}
         onloadedmetadata="try { this.playbackRate = ${rate}; } catch (e) {}"></video>`
    : url
      ? `<img src="${esc(url)}" alt="">`
      : miniHTML(slide, t);
  return `
    <div class="scripture-stage">
      <div class="scripture-preview media-preview">
        <span class="scripture-preview-badge${inPreview ? "" : " live"}" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>
          ${badge}
        </span>
        ${media}
      </div>
      <button type="button" class="scripture-golive" data-scripture-go-live
              ${inPreview ? "" : "disabled"} title="${inPreview ? "Put this media on the projector" : "This media is already live"}">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
        Go Live
      </button>
    </div>`;
}

/* Scripture in the centre column: one large preview of the passage slide,
   the PREVIEW badge over it and the Go Live button underneath. Songs,
   PowerPoints and the rest keep the slide board. */
function scriptureStageHTML(slide, t, inPreview) {
  if (!slide) return "";
  const badge = inPreview ? "PREVIEW" : "LIVE";
  return `
    <div class="scripture-stage">
      <div class="scripture-preview">
        <span class="scripture-preview-badge${inPreview ? "" : " live"}" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>
          ${badge}
        </span>
        ${miniHTML(slide, t)}
      </div>
      <button type="button" class="scripture-golive" data-scripture-go-live
              ${inPreview ? "" : "disabled"} title="${inPreview ? "Put this passage on the projector" : "This passage is already live"}">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
        Go Live
      </button>
    </div>`;
}

function renderGroups() {
  /* state can still be null here (first heartbeat failed): an empty target
     keeps the column rendering nothing instead of throwing */
  const t = target() || state || {};
  const loaded = !!state && !!t && t.source_kind !== "none" && (t.total || 0) > 0;
  const inPreview = stagedDeck() !== null;
  const activeIdx = loaded ? activeItemIndex(slLoad().items, t) : -1;
  /* Scripture gets the single-slide preview panel instead of the slide board:
     one big view of the passage with a PREVIEW badge and Go Live underneath.
     A media item (picture/clip) cued from the service list gets the same
     panel treatment: the item itself big, Go Live beneath it. */
  const scriptureMode = loaded && scriptureLikeNow(t);
  const mediaMode = loaded && (t.source_kind === "image" || t.source_kind === "video");
  const stageMode = scriptureMode || mediaMode;
  const slidesCard = qs(".slides-card");
  if (slidesCard) {
    slidesCard.classList.toggle("scripture-mode", scriptureMode);
    slidesCard.classList.toggle("media-mode", mediaMode);
  }

  /* the Ctrl+Click marks belong to one deck: a new one starts clean */
  const selKey = loaded ? `${t.source_kind}|${t.source_id}|${vTotal()}` : "";
  if (selKey !== slideSelKey) {
    slideSelKey = selKey;
    clearSlideSelection();
  }

  /* the selected presentation's slide cards fill the centre column */
  const view = qs("#slides-view");
  if (view) {
    view.classList.toggle("scripture-preview-mode", stageMode);
    /* the words belong in the signature: an Edit dialog rewords a slide in
       place, and the grid draws those words — without them the card would
       keep showing the old lines until something else rebuilt the deck.
       Backgrounds belong there too: applying one rewrites only the slide's
       background/look, and a signature blind to that kept serving the old
       (black) thumbnail until the deck was reloaded. */
    const words = loaded
      ? JSON.stringify(vSlides().map((s) => [
          s.reference || "",
          s.lines || [],
          (s.verses || []).map((v) => [v.verse, v.text || ""]),
          s.background ? s.background.url || s.background.id || "" : "",
          s.look
            ? [s.look.bgc || "", s.look.bgg || "", s.look.bgfit || "", s.look.bgeff || "", s.look.bgadj ? JSON.stringify(s.look.bgadj) : ""]
            : "",
        ]))
      : "";
    const viewSig = JSON.stringify([
      activeIdx, loaded ? 1 : 0, miniVersion,
      t.source_kind, t.source_id, t.title, t.text_position || "",
      (t.background && (t.background.url || t.background.id)) || "",
      deckFontSize || "", inPreview ? 1 : 0, slideToolsOn() ? 1 : 0,
      blankFirst ? 1 : 0, deckVersion, loaded ? vTotal() : 0, words,
      slidesLayout, slidesPerRow, reorderMode ? 1 : 0, slideEditOn() ? 1 : 0,
      stageMode ? vIndex() : 0,
    ]);
    if (view.dataset.sig !== viewSig) {
      let viewHtml;
      if (loaded && mediaMode) {
        const slides = vSlides();
        viewHtml = mediaStageHTML(slides[vIndex()] || slides[0], t, inPreview);
      } else if (loaded && scriptureMode) {
        const slides = vSlides();
        viewHtml = scriptureStageHTML(slides[vIndex()] || slides[0], t, inPreview);
      } else if (loaded) {
        const slides = vSlides();
        const inner = slidesLayout === "list"
          ? listChipsHTML(slides, t, true)
          : slidesLayout === "group"
            ? groupedChipsHTML(slides, t, true)
            : `<div class="slg-chips">${chipsHTML(slides, t, true)}</div>`;
        viewHtml = `<section class="sl-group active" data-idx="${activeIdx}">${inner}</section>`;
      } else {
        viewHtml = '<div class="empty" style="text-align:center">Nothing loaded yet.</div>';
      }
      if (view.dataset.html !== viewHtml) {
        view.innerHTML = viewHtml;
        view.dataset.html = viewHtml;
        /* video thumbs: badge with the clip's length, or the plain VIDEO box */
        view.querySelectorAll(".chip-vid").forEach((box) => {
          const video = qs("video", box);
          if (!video) return;
          video.addEventListener("error", () => box.classList.add("failed"));
          video.addEventListener("loadedmetadata", () => {
            const badge = qs(".chip-vid-badge", box);
            if (badge && Number.isFinite(video.duration)) {
              badge.textContent = `Video · ${fmtTime(video.duration)}`;
            }
          });
        });
        updateMiniScale(view);
        fitMinis(view);
        stageScrolled = "";
      }
      /* only once the build succeeded — a throw above must not poison the
         signature and strand the grid empty forever */
      view.dataset.sig = viewSig;
    }
  }

  /* selection only: cheap class toggles on the selected deck's cards */
  const active = view ? qs(".sl-group.active", view) : null;
  if (active) {
    const cur = vIndex();
    const chips = active.querySelectorAll(".slide-chip");
    chips.forEach((chip) => {
      const index = Number(chip.dataset.index);
      chip.classList.toggle("current", index === cur);
      chip.classList.toggle("sel", slideSelection.has(index));
      /* while a deck waits in preview every chip belongs to it — the amber
         "staged" mark is only for a single slide picked off the live deck */
      chip.classList.toggle("staged", !inPreview && index === stagedIndex);
      chip.classList.toggle("previewing", inPreview);
      /* the card after the current one wears the red "next" strip */
      chip.classList.toggle("next", index === cur + 1);
    });
    const curChip = active.querySelector(".slide-chip.current");
    const scrollKey = `${activeIdx}|${cur}`;
    if (curChip && scrollKey !== stageScrolled) {
      stageScrolled = scrollKey;
      scrollChipIntoList(curChip, false);
    }
  }
  lfSetButtons();
  /* the flow belongs to ONE song: cueing another item closes it (a pending
     edit is saved only when it is still the same song, so nothing leaks). */
  if (lfOpen && lfSong) {
    const now = target();
    if (!now || now.source_kind !== "lyric" || Number(now.source_id) !== Number(lfSong.id)) {
      closeLyricsFlow();
    }
  }
  markSetlist();
}

/* ============================================================== countdown */

/* Timer / countdown shown over the projector screen. The control screen owns
   the state; it is kept in localStorage (and announced on a BroadcastChannel),
   and the output window reads it ~4x a second, so no server change is needed. */
const CD_KEY = "tph-countdown";
const CD_DEFAULT = {
  mode: "down",        /* "down" = countdown, "up" = count up, "target" = to a clock time, "now" = current time */
  duration: 300,       /* seconds: countdown length / count-up target */
  target_time: "13:00", /* "HH:MM" used when mode === "target" */
  targetAt: 0,         /* epoch ms of the moment a target run counts TO — fixed when the run starts */
  running: false,
  startedAt: 0,        /* Date.now() when it last started */
  baseMs: 0,           /* elapsed ms before the current run */
  show: false,
  stage: false,      /* also show the clock on the stage / live monitor */
  label: "The service is about to start",
  subtext: "Please take your seats",  /* second line of text on screen */
  position: "center",  /* center / top / bottom */
  align: "center",     /* left / center / right */
  spacing: 0,          /* extra gap (px at 1080p) between label and clock */
  size: 307,           /* px at 1080p, scaled by screen height */
  hideAtZero: false,
  font: "",            /* CSS font-family; "" = same as the slides */
  weight: 800,
  color: "#ffffff",
  label_size: 0,       /* px at 1080p; 0 = 62% of the clock size */
  label_pos: "above",  /* above / below the clock */
  label_color: "",     /* "" = same as the clock */
  glow_color: "#ffffff",
  glow_strength: 85,   /* 0..100 */
  glow_on: true,       /* text glow enabled */
  overtime: false,     /* keep counting up in red past 0:00 */
  title_size: 67,      /* px at 1080p, title */
  sub_size: 42,        /* px at 1080p, subtext */
  title_font: null,    /* per-element font families (null = follow the clock font) */
  sub_font: null,
  /* Per-element design overrides (Design tab): a null/"" field means
     "follow the shared setting" (color / char_spacing / top_spacing /
     bottom_spacing / align / glow_*), so older saved clocks keep their
     look until the operator tweaks that one text. */
  title_color: null, time_color: null, sub_color: null,
  title_char_spacing: null, sub_char_spacing: null,
  title_top_spacing: null, time_top_spacing: null, sub_top_spacing: null,
  title_bottom_spacing: null, time_bottom_spacing: null, sub_bottom_spacing: null,
  title_align: "", time_align: "", sub_align: "",
  title_glow_on: null, sub_glow_on: null,
  title_glow_strength: null, sub_glow_strength: null,
  title_glow_color: null, sub_glow_color: null,
  char_spacing: 0.32,  /* em, design tab */
  top_spacing: -0.20,  /* em */
  bottom_spacing: -0.05, /* em */
  offsetX: 0,          /* % of stage, legacy group drag position */
  offsetY: 0,
  title_offsetX: 0,    /* % of stage, per-text drag positions */
  title_offsetY: 0,
  time_offsetX: 0,
  time_offsetY: 0,
  sub_offsetX: 0,
  sub_offsetY: 0,
  template_id: "",     /* saved template used */
  clock_style: "classic", /* classic | ring: how the clock is drawn */
  background: "#000000", /* countdown background (behind text) */
  background_media: null, /* library media behind the countdown: {type:"image"|"video", url} */
};
let cdChannel = null;
try { cdChannel = new BroadcastChannel("tph-countdown"); } catch (e) { /* optional */ }

function cdLoad() {
  try {
    return cdNormalizeLegacy({ ...CD_DEFAULT, ...JSON.parse(window.localStorage.getItem(CD_KEY) || "{}") });
  } catch (e) {
    return { ...CD_DEFAULT };
  }
}

function cdSave(next) {
  try { window.localStorage.setItem(CD_KEY, JSON.stringify(next)); } catch (e) { /* not saved */ }
  if (cdChannel) { try { cdChannel.postMessage(next); } catch (e) { /* ignore */ } }
}

/* Each text of the countdown moves on its own. The offsets are percentages
   of the stage, applied as relative left/top so the studio preview and the
   projector agree at any size. */
const CD_OFFSETS = {
  title: ["title_offsetX", "title_offsetY"],
  time: ["time_offsetX", "time_offsetY"],
  subtitle: ["sub_offsetX", "sub_offsetY"],
};

/* Each of the countdown's three texts carries its OWN design settings
   (font, colour, letter/top/bottom spacing, alignment, glow). The keys
   below name where each text's values live on the saved clock; anything
   unset falls back to the shared legacy setting, so a clock saved before
   per-text design existed still draws exactly as it did — until the
   operator tweaks that one text, which then writes only its own keys. */
const CD_LINE_KEYS = {
  title: { font: "title_font", color: "title_color", char: "title_char_spacing", top: "title_top_spacing", bottom: "title_bottom_spacing", align: "title_align", glowOn: "title_glow_on", glowStrength: "title_glow_strength", glowColor: "title_glow_color", size: "title_size" },
  time: { font: "font", color: "time_color", char: "char_spacing", top: "time_top_spacing", bottom: "time_bottom_spacing", align: "time_align", glowOn: "glow_on", glowStrength: "glow_strength", glowColor: "glow_color", size: "size" },
  subtitle: { font: "sub_font", color: "sub_color", char: "sub_char_spacing", top: "sub_top_spacing", bottom: "sub_bottom_spacing", align: "sub_align", glowOn: "sub_glow_on", glowStrength: "sub_glow_strength", glowColor: "sub_glow_color", size: "sub_size" },
};
function cdLineNum(s, key, field, fallback) {
  const v = s ? s[CD_LINE_KEYS[key][field]] : undefined;
  const n = Number(v);
  return v !== undefined && v !== null && v !== "" && Number.isFinite(n) ? n : fallback;
}
function cdLineText(s, key, field, fallback) {
  const v = s ? s[CD_LINE_KEYS[key][field]] : undefined;
  return v === undefined || v === null || v === "" ? fallback : v;
}
function cdResolvedFont(s, key) {
  if (!s) return "";
  if (key === "time") return s.font || "";
  /* null/undefined = follow the clock font; "" = explicitly the default
     font (set when the studio snapshots a text's own settings on open) */
  const own = s[CD_LINE_KEYS[key].font];
  return own === null || own === undefined ? (s.font || "") : own;
}
function cdResolvedColor(s, key) {
  if (!s) return "#ffffff";
  if (key === "time") return s.time_color || s.color || "#ffffff";
  const own = s[CD_LINE_KEYS[key].color];
  return own === null || own === undefined ? (s.label_color || s.color || "#ffffff") : own || "#ffffff";
}
function cdResolvedChar(s, key) {
  return cdLineNum(s, key, "char", Number(s && s.char_spacing) || 0);
}
function cdResolvedTop(s, key) {
  return cdLineNum(s, key, "top", key === "title" ? (Number(s && s.top_spacing) || 0) : 0);
}
function cdResolvedBottom(s, key) {
  return cdLineNum(s, key, "bottom", key === "subtitle" ? (Number(s && s.bottom_spacing) || 0) : key === "title" ? 0.2 : 0);
}
function cdResolvedAlign(s, key) {
  return cdLineText(s, key, "align", (s && s.align) || "center");
}
function cdResolvedGlow(s, key) {
  if (!s) return { on: true, strength: 0, color: "" };
  const onRaw = s[CD_LINE_KEYS[key].glowOn];
  const on = onRaw === undefined || onRaw === null || onRaw === "" ? s.glow_on !== false : !!onRaw;
  const ownColor = s[CD_LINE_KEYS[key].glowColor];
  return {
    on,
    strength: cdLineNum(s, key, "glowStrength", Number(s.glow_strength) || 0),
    /* null = follow the shared glow colour; "" = explicitly the text colour */
    color: ownColor === null || ownColor === undefined ? (s.glow_color || "") : ownColor,
  };
}
/* Snapshot each text's CURRENT resolved design into its own fields.
   Called when the studio opens and when a setlist timer is cued, so from
   then on every text is fully independent: changing the Time's font,
   colour, spacing or glow can no longer drag the Title/Subtext along
   via the shared fallbacks. Legacy "" string fields (which used to mean
   "follow") are read with the old fallback chain before being written
   out as explicit values, preserving the look they had. */
function cdMaterializeLines(s) {
  if (!s || typeof s !== "object") return s;
  const oldFont = (key) => {
    if (key === "time") return s.font || "";
    return s[CD_LINE_KEYS[key].font] || s.font || "";
  };
  const oldColor = (key) => {
    const own = s[CD_LINE_KEYS[key].color];
    if (key === "time") return own || s.color || "#ffffff";
    return own || s.label_color || s.color || "#ffffff";
  };
  ["title", "time", "subtitle"].forEach((key) => {
    const k = CD_LINE_KEYS[key];
    if (key !== "time") {
      const own = s[k.font];
      if (own === null || own === undefined || own === "") s[k.font] = oldFont(key);
    }
    if (s[k.color] === null || s[k.color] === undefined || s[k.color] === "") s[k.color] = oldColor(key);
    s[k.char] = cdResolvedChar(s, key);
    s[k.top] = cdResolvedTop(s, key);
    s[k.bottom] = cdResolvedBottom(s, key);
    if (s[k.align] === null || s[k.align] === undefined || s[k.align] === "") s[k.align] = cdResolvedAlign(s, key);
    const g = cdResolvedGlow(s, key);
    s[k.glowOn] = g.on;
    s[k.glowStrength] = g.strength;
    if (key !== "time") {
      const ownGlow = s[k.glowColor];
      if (ownGlow === null || ownGlow === undefined || ownGlow === "") s[k.glowColor] = s.glow_color || "";
    }
  });
  return s;
}
/* Legacy stored clocks wrote "" for "follow the shared setting". Convert
   those to the explicit value they resolved to, so the null-means-follow
   resolvers above keep older clocks looking exactly as they did. */
function cdNormalizeLegacy(s) {
  if (!s || typeof s !== "object") return s;
  /* colours/glow colours only: a legacy "" there meant "follow", and the
     resolved fallback is always a concrete colour. Fonts are NOT touched:
     "" is now the explicit-default marker the studio snapshots write, and
     converting it back to the shared font on every load would re-couple
     the Title/Subtext to the Time's font (the bug this fixes). */
  ["title", "subtitle"].forEach((key) => {
    const ck = CD_LINE_KEYS[key].color;
    if (s[ck] === "") s[ck] = s.label_color || s.color || "#ffffff";
    const gk = CD_LINE_KEYS[key].glowColor;
    if (s[gk] === "") s[gk] = s.glow_color || "";
  });
  if (s.time_color === "") s.time_color = s.color || "#ffffff";
  return s;
}
function cdApplyOffset(el, s, key) {
  const keys = CD_OFFSETS[key];
  if (!el || !keys) return;
  const x = Number(s[keys[0]]) || 0;
  const y = Number(s[keys[1]]) || 0;
  el.style.position = x || y ? "relative" : "";
  el.style.left = x ? `${x}%` : "";
  el.style.top = y ? `${y}%` : "";
}
function cdHasOffset(s) {
  const moved = Object.values(CD_OFFSETS).some(([kx, ky]) => (Number(s[kx]) || 0) || (Number(s[ky]) || 0));
  return moved || (Number(s.offsetX) || 0) !== 0 || (Number(s.offsetY) || 0) !== 0;
}

/* The share of the clock still ahead, 0..1: the ring style draws this as a
   dial. A wall clock has no length, so its ring stays full; a Target Time run
   measures against the fixed deadline it is counting to. */
function cdProgress(s) {
  if (!s) return 1;
  const clamp01 = (n) => Math.max(0, Math.min(1, n));
  if (s.mode === "now") return 1;
  if (s.mode === "target") {
    const at = Number(s.targetAt) || 0;
    if (at > 0) {
      const start = Number(s.startedAt) - Number(s.baseMs || 0);
      const span = at - start;
      return span > 0 ? clamp01((at - Date.now()) / span) : 0;
    }
    return 1; /* frozen preview: nothing is being counted yet */
  }
  const total = (Number(s.duration) || 0) * 1000;
  if (total <= 0) return 1;
  if (s.mode === "up") return clamp01(cdElapsed(s) / total);
  return clamp01(1 - cdElapsed(s) / total);
}

/* Red = overtime: a plain countdown only when the operator asked to run past
   0:00; a Target Time deadline always. Shared by the text colour and the ring
   colour getters so the two can never disagree. */
function cdOvertimeRed(s) {
  if (!s || (s.mode !== "down" && s.mode !== "target")) return false;
  return cdShownMs(s) <= 0 && cdElapsed(s) > 0 && (!!s.overtime || s.mode === "target");
}

/* ---- countdown background: colour / gradient / library media ------------ */
function cdIsVideoUrl(url) {
  return /\.(mp4|webm|mov|m4v)([?#].*)?$/i.test(String(url || ""));
}

/* The media behind the countdown, if any. Newer saves carry an explicit
   background_media ({type, url}); older saves only have the CSS string the
   library picker built (`url("…") center / cover …`) — its URL is read back
   out, and a video file in it is recognised by extension. A video can never
   paint through a CSS background (that was the library picker's bug: videos
   silently fell back to the black in the shorthand), so media always rides
   on its own <img>/<video> layer instead. */
function cdBgMedia(s) {
  const media = s && s.background_media;
  if (media && media.url) {
    return { type: media.type === "video" ? "video" : "image", url: String(media.url) };
  }
  const match = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(String((s && s.background) || ""));
  if (!match) return null;
  return { type: cdIsVideoUrl(match[1]) ? "video" : "image", url: match[1] };
}

/* Paint a countdown host's background (studio preview or projector output).
   Colour/gradient goes on the host itself; library media goes on a reused
   .cd-bg-layer child (keyed by type+url, so the 4×/second output tick never
   restarts a video). `enabled=false` is the Stage Display: transparent, with
   no layer, so the words behind the clock stay readable. */
function cdApplyBackground(host, s, enabled = true) {
  if (!host) return;
  const media = enabled ? cdBgMedia(s || {}) : null;
  if (!media) {
    const layer = host.querySelector(":scope > .cd-bg-layer");
    if (layer) layer.remove();
    host.style.background = enabled ? (s && s.background) || "" : "";
    return;
  }
  host.style.background = "#000";
  let layer = host.querySelector(":scope > .cd-bg-layer");
  if (!layer) {
    layer = document.createElement("div");
    layer.className = "cd-bg-layer";
    layer.setAttribute("aria-hidden", "true");
    host.insertBefore(layer, host.firstChild);
  }
  const key = `${media.type}|${media.url}`;
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  layer.innerHTML = "";
  if (media.type === "video") {
    const video = document.createElement("video");
    video.src = media.url;
    video.muted = true;
    video.loop = true;
    video.setAttribute("playsinline", "");
    video.playsInline = true;
    video.autoplay = true;
    video.preload = "auto";
    layer.appendChild(video);
    const play = () => { const p = video.play(); if (p && p.catch) p.catch(() => {}); };
    play();
    video.addEventListener("canplay", play, { once: true });
  } else {
    const img = document.createElement("img");
    img.src = media.url;
    img.alt = "";
    layer.appendChild(img);
  }
}

/* Ring style: a progress pill drawn around the clock text. The SVG is laid
   over the text's measured box, so it hugs any time string at any size; the
   studio preview and the projector share this one painter.
   `progress`/`color` may be values or getters: with a getter the painter
   keeps a requestAnimationFrame driver on the host that re-reads the value
   every frame (the ring sweeps smoothly instead of stepping once a second)
   and re-measures the box only when a ResizeObserver says it moved — a
   window resize, a fullscreen toggle, a bigger font, a drag in the preview
   all land on the next frame, paused or running. */
const cdRingLive = new WeakMap(); /* host -> {timeEl, progress, color, raf, ro, geomDirty} */
function cdRingResolve(value) { return typeof value === "function" ? value() : value; }

function cdRingEnsureSvg(host) {
  let svg = host.querySelector(":scope > svg.cd-ring");
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "cd-ring");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = '<rect class="cd-ring-track"></rect><rect class="cd-ring-fill" pathLength="100"></rect>';
    host.appendChild(svg);
  }
  /* absolute even if a surface missed the stylesheet rule: in the output's
     flex column a static SVG becomes a flex item and takes the top slot */
  svg.style.position = "absolute";
  svg.style.pointerEvents = "none";
  return svg;
}

function cdRingGeometry(host, timeEl) {
  const hostRect = host.getBoundingClientRect();
  const timeRect = timeEl.getBoundingClientRect();
  if (!timeRect.width || !timeRect.height) return null;
  const pad = Math.max(4, timeRect.height * 0.14);
  return {
    /* the containing block is the host's padding box, inside its border */
    left: timeRect.left - hostRect.left - host.clientLeft - pad,
    top: timeRect.top - hostRect.top - host.clientTop - pad,
    width: timeRect.width + pad * 2,
    height: timeRect.height + pad * 2,
  };
}

function cdRingApplyGeom(svg, geom) {
  const key = [geom.left, geom.top, geom.width, geom.height]
    .map((n) => Math.round(n * 2) / 2).join("|");
  if (svg.dataset.geom === key) return;
  svg.dataset.geom = key;
  const stroke = Math.max(2, Math.min(12, geom.height * 0.03));
  svg.setAttribute("viewBox", `0 0 ${geom.width} ${geom.height}`);
  svg.style.left = `${geom.left}px`;
  svg.style.top = `${geom.top}px`;
  svg.style.width = `${geom.width}px`;
  svg.style.height = `${geom.height}px`;
  const rects = { x: stroke / 2, y: stroke / 2, width: geom.width - stroke, height: geom.height - stroke, rx: (geom.height - stroke) / 2 };
  ["cd-ring-track", "cd-ring-fill"].forEach((cls) => {
    const rect = svg.querySelector(`.${cls}`);
    if (!rect) return;
    rect.setAttribute("fill", "none");
    rect.setAttribute("stroke-width", stroke);
    Object.entries(rects).forEach(([k, v]) => rect.setAttribute(k, v));
  });
  const track = svg.querySelector(".cd-ring-track");
  if (track) track.setAttribute("stroke", "rgba(255,255,255,0.16)");
}

function cdRingApplyProgress(svg, progress, color) {
  const fill = svg.querySelector(".cd-ring-fill");
  if (!fill) return;
  const pct = Math.max(0, Math.min(1, Number(progress) || 0)) * 100;
  const strokeColor = color || "#ffffff";
  const offset = (100 - pct).toFixed(2);
  if (svg.dataset.pct === `${offset}|${strokeColor}`) return;
  svg.dataset.pct = `${offset}|${strokeColor}`;
  fill.setAttribute("stroke", strokeColor);
  fill.setAttribute("stroke-linecap", "round");
  fill.setAttribute("stroke-dasharray", "100");
  fill.setAttribute("stroke-dashoffset", offset);
  /* an empty dash with a round cap still paints a dot */
  fill.style.display = pct > 0.5 ? "" : "none";
  fill.style.transition = "none"; /* the rAF driver is the smoothing now */
}

function cdRingStop(host) {
  const live = cdRingLive.get(host);
  if (!live) return;
  cdRingLive.delete(host);
  if (live.raf) cancelAnimationFrame(live.raf);
  if (live.ro) live.ro.disconnect();
}

function cdDrawRing(host, timeEl, progress, color, enabled) {
  if (!host || !timeEl) return;
  if (!enabled) {
    cdRingStop(host);
    const existing = host.querySelector(":scope > svg.cd-ring");
    if (existing) existing.remove();
    return;
  }
  const svg = cdRingEnsureSvg(host);
  const geom = cdRingGeometry(host, timeEl);
  if (!geom) { svg.style.display = "none"; return; }
  svg.style.display = "";
  cdRingApplyGeom(svg, geom);
  cdRingApplyProgress(svg, cdRingResolve(progress), cdRingResolve(color));
  const isLive = typeof progress === "function" || typeof color === "function";
  let live = cdRingLive.get(host);
  if (live) {
    live.timeEl = timeEl;
    if (isLive) { live.progress = progress; live.color = color; }
    live.geomDirty = true; /* a static paint (preview edit) still re-measures */
    return;
  }
  if (!isLive) return; /* one static paint; the next repaint re-measures anyway */
  live = { timeEl, progress, color, raf: 0, ro: null, geomDirty: true };
  cdRingLive.set(host, live);
  if (window.ResizeObserver) {
    live.ro = new ResizeObserver(() => { live.geomDirty = true; });
    live.ro.observe(host);
    if (timeEl !== host) live.ro.observe(timeEl);
  }
  const step = () => {
    const current = cdRingLive.get(host);
    /* superseded, torn down, or the output clock was hidden: stop quietly.
       A hidden output is restarted by its next renderCountdownOutput call. */
    if (current !== live || !host.isConnected || !live.timeEl.isConnected ||
        (host.id === "out-countdown" && !host.classList.contains("on"))) {
      if (current === live) cdRingStop(host);
      return;
    }
    const ringSvg = host.querySelector(":scope > svg.cd-ring");
    if (ringSvg) {
      if (live.geomDirty) {
        live.geomDirty = false;
        const fresh = cdRingGeometry(host, live.timeEl);
        if (fresh) { ringSvg.style.display = ""; cdRingApplyGeom(ringSvg, fresh); }
      }
      cdRingApplyProgress(ringSvg, cdRingResolve(live.progress), cdRingResolve(live.color));
    }
    live.raf = requestAnimationFrame(step);
  };
  live.raf = requestAnimationFrame(step);
}

/* One set of layout rules for the countdown's three texts, shared by the
   studio preview and the projector / Stage Display, so the operator edits
   exactly what the audience gets: title, clock, then the subtext as a caption
   under them (title below the clock when label_pos says so), the same gap from
   the spacing value, the same margins, line heights and alignment.
   `unit(px)` turns a 1080p pixel into a CSS length for the surface being drawn
   (stage units on the screen, scaled pixels in the preview). */
function cdLayTexts(container, parts, s, unit) {
  const { label, time, sub } = parts;
  const below = (s.label_pos || "above") === "below";
  /* each text carries its own spacing/alignment (falling back to the
     shared legacy settings), so tweaking one never moves the others */
  if (label) {
    label.style.order = below ? "2" : "1";
    label.style.marginTop = `${cdResolvedTop(s, "title")}em`;
    label.style.marginBottom = `${cdResolvedBottom(s, "title")}em`;
    label.style.fontWeight = "800";
    label.style.lineHeight = "1.5";
    label.style.whiteSpace = "pre-wrap";
    label.style.textAlign = cdResolvedAlign(s, "title");
  }
  if (time) {
    time.style.order = below ? "1" : "2";
    time.style.marginTop = `${cdResolvedTop(s, "time")}em`;
    time.style.marginBottom = `${cdResolvedBottom(s, "time")}em`;
    time.style.fontWeight = "550";
    time.style.lineHeight = "1.5";
    time.style.whiteSpace = "pre-wrap";
    time.style.textAlign = cdResolvedAlign(s, "time");
  }
  if (sub) {
    /* the subtext is the caption under the group, whichever side of the
       clock the title sits on */
    sub.style.order = "3";
    sub.style.marginTop = `${cdResolvedTop(s, "subtitle")}em`;
    sub.style.marginBottom = `${cdResolvedBottom(s, "subtitle")}em`;
    sub.style.fontWeight = "600";
    sub.style.lineHeight = "1.2";
    sub.style.whiteSpace = "pre-wrap";
    sub.style.textAlign = cdResolvedAlign(s, "subtitle");
  }
  /* letter-spacing leaves a trailing gap after the last glyph, so centred
     text sits half a gap left of centre. Pull that gap back out of the box.
     Each text tracks at its own spacing. */
  [["title", label], ["time", time], ["subtitle", sub]].forEach(([key, node]) => {
    if (!node) return;
    const tracking = cdResolvedChar(s, key);
    node.style.letterSpacing = `${tracking}em`;
    node.style.marginRight = tracking ? `${-tracking}em` : "";
  });
  if (!container) return;
  container.style.gap = unit(Number(s.spacing) || 0);
  container.style.justifyContent = { top: "flex-start", bottom: "flex-end" }[s.position] || "center";
  const align = s.align || "center";
  container.style.textAlign = align;
  container.style.alignItems = align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center";
}

function cdElapsed(s) {
  return s.baseMs + (s.running ? Math.max(0, Date.now() - s.startedAt) : 0);
}

function cdTargetDuration(s) {
  const t = String(s.target_time || "").trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return Number(s.duration) || 0;
  const h = Number(m[1]), mm = Number(m[2]);
  if (h > 23 || mm > 59) return Number(s.duration) || 0;
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, mm, 0, 0);
  let diff = Math.round((target - now) / 1000);
  if (diff <= 0) diff += 24 * 3600; /* tomorrow if the time already passed */
  return diff;
}

/* Target Time is a DEADLINE: the clock counts to one fixed moment instead of
   a length. That moment is decided ONCE, when the run starts — recomputing it
   every tick made the countdown run at double speed and jump to ~24:00 the
   instant the target passed. Kept is the occurrence of HH:MM closest to the
   start: today's when the run begins before it (10:00 target, started 09:55),
   tomorrow's when today's is far behind (00:30 target, started 23:50) — and
   today's when it was just missed (10:00 target, started 10:05), which puts
   the clock straight into red overtime, which is what a deadline is for. */
function cdDeadline(s, from) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s.target_time || "").trim());
  if (!m) return 0;
  const h = Number(m[1]), mm = Number(m[2]);
  if (h > 23 || mm > 59) return 0;
  const at = Number(from) || Date.now();
  const d = new Date(at);
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, mm, 0, 0).getTime();
  const tomorrow = today + 24 * 3600 * 1000;
  return at - today <= tomorrow - at ? today : tomorrow;
}

/* what the clock shows, in ms */
function cdShownMs(s) {
  if (s.mode === "now") return Date.now();
  if (s.mode === "target") {
    /* a live run counts to its fixed deadline; at or past it the reading is
       zero and cdFormat counts the overtime up from there. Before the first
       run (the frozen preview) it shows the time until the next occurrence. */
    const at = Number(s.targetAt) || 0;
    if (at > 0) return Math.max(0, at - Date.now());
    return Math.max(0, cdTargetDuration(s) * 1000);
  }
  const isDown = s.mode === "down";
  const duration = Number(s.duration) || 0;
  const elapsed = cdElapsed(s);
  if (isDown) return Math.max(0, duration * 1000 - elapsed);
  /* Count up runs TO the set time and stops there, just as the countdown runs
     down to zero. A duration of zero stays a stopwatch (counts forever). */
  return duration > 0 ? Math.min(elapsed, duration * 1000) : elapsed;
}

/* the time of day, the way the Current Time clock writes it: the real,
   actual clock — hours, minutes, seconds, zero padded, 24-hour */
function nowClockText() {
  const n = new Date();
  const two = (x) => String(x).padStart(2, "0");
  return `${two(n.getHours())}:${two(n.getMinutes())}:${two(n.getSeconds())}`;
}

function cdFormat(s) {
  if (s.mode === "now") return nowClockText();
  const ms = cdShownMs(s);
  const isDown = s.mode === "down" || s.mode === "target";
  /* Overtime: once a countdown hits zero, keep counting UP from zero so the
     speaker can see how far over they are (rendered in red by the output).
     A Target Time clock ALWAYS does this — the point of a deadline is showing
     how far past it the service has run — while a plain countdown still asks
     for the "Continue past 0:00" switch. */
  const overtime = isDown && ms <= 0 && (!!s.overtime || s.mode === "target");
  const overtimeMs = s.mode === "target" && Number(s.targetAt) > 0
    ? Date.now() - Number(s.targetAt)               /* past the deadline */
    : cdElapsed(s) - (Number(s.duration) || 0) * 1000;
  const seconds = overtime
    ? Math.floor(overtimeMs / 1000)
    : (isDown ? Math.ceil(ms / 1000) : Math.floor(ms / 1000));
  const total = Math.max(0, seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const two = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

/* ---- output side: draw it on the projector ---- */
function renderCountdownOutput() {
  const el = qs("#out-countdown");
  if (!el) return;
  const s = cdLoad();
  const isDown = s.mode === "down" || s.mode === "target";
  const effDuration = s.mode === "target" ? cdTargetDuration(s) : (Number(s.duration) || 0);
  /* Freeze the clock at its target: down at 0:00, up at the set time. The
     timer card is gone — the operator sets it in the setlist dialog — so the
     output windows are the ones that notice the finish and persist it.
     Only a COUNTED length ever freezes: a Target Time clock is a deadline
     (it runs past the moment in red) and Current Time is the wall clock
     itself — neither has a zero to stop at. */
  const counts = s.mode === "down" || s.mode === "up";
  if (s.running && counts && !s.overtime && effDuration > 0 &&
      ((isDown && cdShownMs(s) <= 0) ||
       (!isDown && cdElapsed(s) >= effDuration * 1000))) {
    s.running = false;
    s.baseMs = effDuration * 1000;
    cdSave(s);
  }
  const finished = isDown && cdShownMs(s) <= 0 && cdElapsed(s) > 0;
  /* Each window answers to its own switch in the countdown panel: the
     audience projector (and its small previews) follows SHOW ON ▸ Main
     Output, the Stage Display follows SHOW ON ▸ Stage Display. So a timer
     taken off the projector stays on the stage, and one flagged stage-only
     never leaks onto the main output. */
  const visible = (IS_STAGE ? !!s.stage : !!s.show) && !(s.hideAtZero && finished);
  el.classList.toggle("on", visible);
  if (!visible) return;
  /* Runs 4×/second for hours: only touch the style/text when the countdown
     itself (or its clock second) actually changed. */
  const sub = qs(".cd-sub", el);
  const time = qs(".cd-time", el);
  const label = qs(".cd-label", el);
  const clock = cdFormat(s);
  /* The countdown's own style wins; the general text size is only the
     fallback for older setlist items saved before those controls existed. */
  const px = Number(s.size) || prefsKindSizes.bible || prefsFontSize;
  const titlePx = Number(s.title_size) || Number(s.label_size) || Math.round(px * 0.22);
  const subPx = Number(s.sub_size) || Math.round(titlePx * 0.63);
  /* The Stage Display keeps its own minimized clock (a small fixed box in
     the corner — see app.css body.stage-page #out-countdown), so the
     audience size does not apply there: same texts, shrunk to fit a pill
     the worship leader can glance at without it covering the words. */
  const stageScale = IS_STAGE ? 0.32 : 1;
  const pxEff = Math.round(px * stageScale);
  const titlePxEff = Math.round(titlePx * stageScale);
  const subPxEff = Math.round(subPx * stageScale);
  const position = s.position || "center";
  /* each text resolves its own font/colour/spacing/glow (shared legacy
     settings are only the fallback) */
  const font = cdResolvedFont(s, "time");
  const titleFont = cdResolvedFont(s, "title");
  const subFont = cdResolvedFont(s, "subtitle");
  const labelColor = cdResolvedColor(s, "title");
  const subColor = cdResolvedColor(s, "subtitle");
  const labelPos = s.label_pos || "above";
  const align = s.align || "center";
  const spacing = Number(s.spacing) || 0;
  const offX = Number(s.offsetX) || 0;
  const offY = Number(s.offsetY) || 0;
  const titleOffX = Number(s.title_offsetX) || 0, titleOffY = Number(s.title_offsetY) || 0;
  const timeOffX = Number(s.time_offsetX) || 0, timeOffY = Number(s.time_offsetY) || 0;
  const subOffX = Number(s.sub_offsetX) || 0, subOffY = Number(s.sub_offsetY) || 0;
  /* Red = overtime. A Target Time clock turns red on its own the moment the
     chosen time passes, with or without the "Continue past 0:00" switch. */
  const overtime = isDown && cdShownMs(s) <= 0 && cdElapsed(s) > 0 &&
    (!!s.overtime || s.mode === "target");
  const timeColor = overtime ? "#ff4d4d" : cdResolvedColor(s, "time");
  const clockStyle = s.clock_style || "classic";
  const glowFor = (key, baseColor) => {
    const g = cdResolvedGlow(s, key);
    return g.on && g.strength > 0
      ? `0 0 ${Math.round(g.strength * 0.6)}px ${g.color || baseColor}, 0 0 ${Math.round(g.strength * 1.4)}px ${g.color || baseColor}`
      : "";
  };
  const timeGlow = glowFor("time", timeColor);
  const titleGlow = glowFor("title", labelColor);
  const subGlow = glowFor("subtitle", subColor);
  const lineSig = (key) => {
    const g = cdResolvedGlow(s, key);
    return `${cdResolvedFont(s, key)}|${cdResolvedColor(s, key)}|${cdResolvedChar(s, key)}|${cdResolvedTop(s, key)}|${cdResolvedBottom(s, key)}|${cdResolvedAlign(s, key)}|${g.on}|${g.color}|${g.strength}`;
  };
  const sig = `${s.mode}|${clock}|${s.label || ""}|${s.subtext || ""}|${timeColor}|${px}|${titlePx}|${subPx}|${position}|${labelPos}|${align}|${spacing}|${offX}|${offY}|${titleOffX}|${titleOffY}|${timeOffX}|${timeOffY}|${subOffX}|${subOffY}|${lineSig("title")}|${lineSig("time")}|${lineSig("subtitle")}|${s.background || ""}|${s.background_media ? `${s.background_media.type}|${s.background_media.url}` : ""}|${clockStyle}`;
  /* The ring reads live state through getters, so its sweep and its box stay
     right between the full repaints: smoothly (every animation frame) while
     the clock runs, and exactly on the text after a window resize even when
     the clock is paused and nothing else in `sig` ever changes. */
  const ringOnNow = clockStyle === "ring";
  const ringProgress = () => cdProgress(cdLoad());
  const ringColor = () => (cdOvertimeRed(cdLoad()) ? "#ff4d4d" : cdResolvedColor(cdLoad(), "time"));
  if (el.dataset.sig === sig) {
    if (ringOnNow) cdDrawRing(el, time, ringProgress, ringColor, true);
    return;
  }
  el.dataset.sig = sig;
  /* the countdown's own background (the studio's Background tab) fills the
     stage on the audience output — colour/gradient on the host, library
     media on its layer. The Stage Display keeps its clock transparent, so
     the words the worship leader reads stay visible behind it. */
  cdApplyBackground(el, s, !IS_STAGE);
  time.style.display = "";
  label.style.display = "";
  if (sub) sub.style.display = "";
  time.style.fontSize = stageUnits(pxEff / 10.8);
  label.style.fontSize = stageUnits(titlePxEff / 10.8);
  if (sub) sub.style.fontSize = stageUnits(subPxEff / 10.8);
  time.style.fontFamily = font;
  label.style.fontFamily = titleFont;
  if (sub) sub.style.fontFamily = subFont;
  time.style.color = timeColor;
  label.style.color = labelColor;
  if (sub) sub.style.color = subColor;
  /* letter-spacing is set per text inside cdLayTexts */
  /* stacking, gap, margins, line heights and alignment: the one layout the
     studio preview draws with too, so the two cannot drift apart */
  cdLayTexts(el, { label, time, sub }, s, (n) => stageUnits((n * stageScale) / 10.8));
  /* The Stage Display keeps the clock in its own minimized fixed box in
     the bottom-right corner (app.css), out of the words the worship
     leader reads; the audience projector stays where the operator placed
     it, offsets and all. So on stage the audience offsets do not apply. */
  if (IS_STAGE) {
    el.style.justifyContent = "flex-end";
    el.style.alignItems = "flex-end";
    el.style.textAlign = "right";
    el.style.transform = "";
    [label, time, sub].forEach((node) => {
      if (!node) return;
      node.style.position = "";
      node.style.left = "";
      node.style.top = "";
    });
  } else {
    cdApplyOffset(label, s, "title");
    cdApplyOffset(time, s, "time");
    if (sub) cdApplyOffset(sub, s, "subtitle");
  }
  setText(time, clock);
  setText(label, s.label || "");
  if (sub) setText(sub, s.subtext || "");
  const shadowFor = (glow) => glow ? `${glow}, var(--out-shadow, 0 3px 18px rgba(0,0,0,0.9))` : "var(--out-shadow, 0 3px 18px rgba(0,0,0,0.9))";
  time.style.textShadow = shadowFor(timeGlow);
  label.style.textShadow = shadowFor(titleGlow);
  if (sub) sub.style.textShadow = shadowFor(subGlow);
  el.style.transform = !IS_STAGE && (offX || offY) ? `translate(${offX}%, ${offY}%)` : "";
  el.classList.toggle("cd-style-ring", ringOnNow);
  cdDrawRing(el, time, ringProgress, ringColor, ringOnNow);
}

/* ---- control side: the Countdown card ---- */
function initCountdownControl() {
  if (!qs("#countdown-card")) return;
  const s0 = cdLoad();
  /* fill the form from what was saved */
  qsa('input[name="cd-mode"]').forEach((r) => { r.checked = r.value === s0.mode; });
  qsa("[data-cd-mode]").forEach((b) => b.classList.toggle("active", b.dataset.cdMode === s0.mode));
  qs("#cd-min").value = Math.floor(s0.duration / 60);
  qs("#cd-sec").value = s0.duration % 60;
  qs("#cd-label").value = s0.label;
  qs("#cd-hide-zero").checked = !!s0.hideAtZero;
  try {
    const bg = window.localStorage.getItem("tph-cd-bg");
    if (bg) qs("#countdown-card .cd-preview").style.background = bg;
  } catch (e) { /* optional */ }

  const update = (change) => {
    const s = cdLoad();
    change(s);
    cdSave(s);
    paint();
  };
  const readDuration = () => {
    const m = Math.max(0, Math.min(999, Number(qs("#cd-min").value) || 0));
    const sec = Math.max(0, Math.min(59, Number(qs("#cd-sec").value) || 0));
    return m * 60 + sec;
  };
  const reset = (s) => { s.running = false; s.baseMs = 0; s.startedAt = 0; s.targetAt = 0; };

  const paint = () => {
    const s = cdLoad();
    /* Write-once: this ticks four times a second for as long as the page is
       open, and unlike a style property a textContent assignment always
       replaces the text node — same value or not — so an unchanged clock
       still costs a DOM mutation (see setText). */
    setText(qs("#cd-readout"), cdFormat(s));
    setText(qs("#cd-preview-label"), s.label || "Countdown");
    const started = s.running || cdElapsed(s) > 0;
    setText(qs("#cd-start"), s.running ? "Pause" : started ? "Resume" : "Start");
    const showBox = qs("#cd-show");
    const showOn = !!s.show;
    if (showBox.checked !== showOn) showBox.checked = showOn;
    const row = qs("#cd-duration-row");
    const hideRow = s.mode === "now";
    if (row.hidden !== hideRow) row.hidden = hideRow;
    /* the control screen is the one that notices a timer has reached its end:
       down at 0:00, up at the set time. Both freeze on their final reading. */
    const target = s.duration * 1000;
    if (s.running && s.duration > 0 &&
        ((s.mode === "down" && cdShownMs(s) <= 0) ||
         (s.mode === "up" && cdElapsed(s) >= target))) {
      s.running = false;
      s.baseMs = target;
      cdSave(s);
      setText(qs("#cd-start"), "Start");
    }
  };

  qsa('input[name="cd-mode"]').forEach((r) =>
    r.addEventListener("change", () => {
      if (!r.checked) return;
      update((s) => { s.mode = r.value; reset(s); });
    })
  );
  ["#cd-min", "#cd-sec"].forEach((id) =>
    qs(id).addEventListener("change", () =>
      update((s) => { s.duration = readDuration(); if (!s.running) s.baseMs = 0; })
    )
  );
  qsa("[data-cd-preset]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const total = Number(btn.dataset.cdPreset);
      qs("#cd-min").value = Math.floor(total / 60);
      qs("#cd-sec").value = total % 60;
      update((s) => { s.mode = "down"; s.duration = total; reset(s); });
      qsa('input[name="cd-mode"]').forEach((r) => { r.checked = r.value === "down"; });
    })
  );
  qs("#cd-label").addEventListener("input", (evt) =>
    update((s) => { s.label = evt.target.value; })
  );
  qs("#cd-hide-zero").addEventListener("change", (evt) =>
    update((s) => { s.hideAtZero = evt.target.checked; })
  );
  qsa("#countdown-card [data-cd-mode]").forEach((button) =>
    button.addEventListener("click", () => {
      const mode = button.dataset.cdMode;
      qsa('input[name="cd-mode"]').forEach((r) => { r.checked = r.value === mode; });
      qsa("[data-cd-mode]").forEach((b) => b.classList.toggle("active", b === button));
      update((s) => { s.mode = mode; reset(s); });
    })
  );
  qsa("#countdown-card [data-cd-target]").forEach((button) =>
    button.addEventListener("click", () => {
      qsa("[data-cd-target]").forEach((b) => b.classList.toggle("active", b === button));
      update((s) => { s.show = true; s.stage = false; });
    })
  );
  qsa("#countdown-card [data-cd-tab]").forEach((button) =>
    button.addEventListener("click", () => {
      qsa("#countdown-card [data-cd-tab]").forEach((b) => b.classList.toggle("active", b === button));
      qsa("#countdown-card .cd-pane").forEach((pane) => {
        pane.hidden = pane.dataset.cdPane !== button.dataset.cdTab;
      });
    })
  );
  qsa("#countdown-card [data-cd-bg]").forEach((button) =>
    button.addEventListener("click", () => {
      qsa("[data-cd-bg]").forEach((b) => b.classList.toggle("active", b === button));
      const gradient = button.dataset.cdBg;
      try { window.localStorage.setItem("tph-cd-bg", gradient); } catch (e) { /* optional */ }
      qs("#countdown-card .cd-preview").style.background = gradient;
    })
  );
  qs("#cd-go").addEventListener("click", () => {
    if (cdLoad().mode === "target" && !cdDeadline(cdLoad(), Date.now())) {
      return toast("Set the target time first.", "error");
    }
    update((s) => {
      s.show = true;
      s.stage = true;
      if (s.duration > 0 && s.baseMs >= s.duration * 1000) s.baseMs = 0; /* start over */
      s.running = true;
      s.startedAt = Date.now();
      s.targetAt = s.mode === "target" ? cdDeadline(s, Date.now()) : 0;
    });
    toast("Countdown is live.");
  });
  qs("#cd-show").addEventListener("change", (evt) =>
    update((s) => { s.show = evt.target.checked; })
  );
  qs("#cd-reset").addEventListener("click", () => update((s) => reset(s)));
  qs("#cd-start").addEventListener("click", () => {
    update((s) => {
      if (s.running) {
        s.baseMs = cdElapsed(s); /* pause */
        s.running = false;
        return;
      }
      s.duration = s.mode === "down" ? readDuration() || s.duration : s.duration;
      if (s.mode === "down" && s.duration <= 0) {
        toast("Set minutes or seconds first.", "error");
        return;
      }
      if (s.duration > 0 && s.baseMs >= s.duration * 1000) s.baseMs = 0; /* ran out: start over */
      if (s.mode === "target") {
        s.targetAt = cdDeadline(s, Date.now());
        if (!s.targetAt) { toast("Set the target time first.", "error"); return; }
      } else {
        s.targetAt = 0;
      }
      s.running = true;
      s.startedAt = Date.now();
      s.show = true; /* starting puts it on the screen */
    });
  });

  paint();
  setInterval(paint, 250);
}

/* ========================================================== stage display
   /present?stage=1 — the private view for the person leading worship.
   The words come from the same live row the projector draws, so the stage
   can never run ahead of or behind the screen. Its settings live in
   localStorage (written by the Stage Display Settings dialog on the control
   screens) and repaint the moment another window changes them. */

const STAGE_FONT_STEPS = { small: 30, normal: 40, large: 54, xlarge: 72 };

/* Lyrics / Scripture Case: the lines as the leader wants to read them. */
function stageCase(line, mode) {
  return caseText(line, mode === "none" ? "original" : mode);
}

/* Fit a stage panel's words to the panel. The size from the settings is a
   MAXIMUM: a passage that would be sliced by the panel's edge shrinks until
   every line sits inside it — the text never crosses its own grid panel.
   Only absurd content (past the 14px floor) still scrolls. */
function fitStagePanel(el) {
  if (!el) return;
  el.style.fontSize = ""; /* back to the CSS size before measuring */
  const avail = el.clientHeight;
  if (!avail) return;
  let size = parseFloat(window.getComputedStyle(el).fontSize) || 40;
  for (let i = 0; i < 30 && size > 14; i += 1) {
    const used = el.scrollHeight;
    if (used <= avail) break; /* even 1px of overflow shows a scrollbar */
    /* proportional step (height scales with the font), damped so a change
       in line-wrapping never overshoots into needlessly small text */
    const next = size * (avail / used) * 0.98;
    size = Math.max(14, Math.max(next, size * 0.75));
    el.style.fontSize = `${Math.floor(size)}px`;
  }
}

/* The part a song slide belongs to: only the first slide of a section
   carries its label, so later slides look back to the nearest one. */
function stageSectionLabel(slides, index) {
  for (let i = Math.min(index, slides.length - 1); i >= 0; i -= 1) {
    const label = String((slides[i] && slides[i].reference) || "").trim();
    if (label) return label;
  }
  return "";
}

function renderStage() {
  const root = qs("#stage-root");
  if (!root || !state) return;
  const set = stageSettings();
  /* Layout + panel toggles are plain data attributes: the CSS presets key
     off them, and nothing here reaches the audience output document. */
  root.dataset.layout = STAGE_LAYOUTS.some(([id]) => id === set.layout) ? set.layout : "classic";
  root.dataset.clock = set.showClock ? "on" : "off";
  root.dataset.timer = set.showTimer ? "on" : "off";
  root.dataset.counter = set.showCounter ? "on" : "off";
  root.dataset.next = set.showNext ? "on" : "off";
  root.dataset.labels = set.showLabels ? "on" : "off";
  const scale = Math.max(70, Math.min(140, Number(set.textScale) || 100)) / 100;
  const bg = Number(set.bgOpacity);
  root.style.setProperty("--stage-scale", String(scale));
  root.style.setProperty("--stage-bg-opacity", `${Number.isFinite(bg) ? Math.max(0, Math.min(100, bg)) : 100}%`);
  const sized = (value) => `${Math.round(value * scale)}px`;
  root.style.setProperty("--stage-font", sized(STAGE_FONT_STEPS[set.font] || STAGE_FONT_STEPS.normal));
  root.style.setProperty("--stage-lyric-font", sized(Math.max(24, Math.min(140, Number(set.lyricSize) || 60))));
  root.style.setProperty("--stage-scripture-font", sized(Math.max(24, Math.min(140, Number(set.scriptureSize) || 60))));

  const slides = currentSlides();
  const slide = slides[state.slide_index];
  const service = qs("#stage-service");
  const counter = qs("#stage-count");
  const sample = qs("#stage-sample");
  const ref = qs("#stage-ref");
  const words = qs("#stage-words");
  const nextBody = qs("#stage-next-body");
  const section = qs("#stage-section");
  if (!service || !counter || !sample || !ref || !words || !nextBody) return;

  /* top bar: the service name; counter row: "14 / 25  sample" */
  const serviceName = (slLoad().name || "").trim();
  service.textContent = serviceName || state.title || "Stage Display";
  counter.textContent = slides.length
    ? `${Math.min(state.slide_index + 1, slides.length)} / ${slides.length}`
    : "0 / 0";
  sample.textContent = state.title || "";

  /* blank / nothing: the stage says so instead of showing words the
     congregation cannot see. Clearing the lyrics on the projector is
     deliberately ignored here: the stage is the worship leader's private
     view, so it keeps showing the words. */
  if (section) {
    section.hidden = true;
    section.textContent = "";
  }
  if (state.blank || !slide) {
    ref.textContent = "";
    words.dataset.lyric = "";
    words.dataset.kind = "";
    words.classList.add("stage-idle");
    words.textContent = state.blank ? "Screen blanked" : "Nothing loaded";
  } else {
    words.classList.remove("stage-idle");
    const verses = Array.isArray(slide.verses) && slide.verses.length ? slide.verses : null;
    const isLyric = state.source_kind === "lyric";
    const isSermon = state.source_kind === "sermon";
    /* The chip names what is on screen: a song's part (Verse 1, Chorus …),
       the passage, or the sermon heading. */
    const chip = verses
      ? state.version_code || "Scripture"
      : isLyric
        ? stageSectionLabel(slides, state.slide_index) || String(state.title || "Song").trim()
        : isSermon
          ? String(slide.reference || state.title || "Sermon").trim()
          : String(state.title || "").trim();
    if (section && chip) {
      section.textContent = chip;
      section.hidden = false;
    }
    /* Scripture carries its reference above the words; a sermon slide its
       pointer (heading) — the same two headers the projector draws. */
    ref.textContent = verses
      ? refWithVersion(slide.reference || state.title || "")
      : isSermon && String(slide.reference || "").trim()
        ? String(slide.reference).trim()
        : "";
    let lines = verses
      ? verses.map((verse) => `${verse.verse} ${verse.text}`)
      : (slide.lines || []).map((line) => String(line == null ? "" : line));
    if (isLyric) lines = lines.map((line) => stageCase(line, set.lyricsCase));
    if (verses) lines = lines.map((line) => stageCase(line, set.scriptureCase));
    words.dataset.lyric = isLyric ? "1" : "";
    words.dataset.kind = verses ? "scripture" : isLyric ? "song" : isSermon ? "sermon" : "";
    words.innerHTML = lines.length
      ? lines.map((line) => `<div class="stage-line">${esc(line) || "&nbsp;"}</div>`).join("")
      : '<div class="stage-none">No words on this slide</div>';
  }

  /* NEXT: the lines of the slide after this one — and when the item runs
     out, the next item in the service (or the end of the service). */
  const isLyricNext = state.source_kind === "lyric";
  const nextSlide = slides[state.slide_index + 1];
  let nextHtml = "";
  if (nextSlide) {
    const verses = Array.isArray(nextSlide.verses) && nextSlide.verses.length ? nextSlide.verses : null;
    let lines = verses
      ? verses.map((verse) => `${verse.verse} ${verse.text}`)
      : (nextSlide.lines || []).map((line) => String(line == null ? "" : line));
    if (isLyricNext) lines = lines.map((line) => stageCase(line, set.lyricsCase));
    if (verses) lines = lines.map((line) => stageCase(line, set.scriptureCase));
    if (lines.length) {
      nextHtml = lines
        .slice(0, 5)
        .map((line) => `<div class="stage-next-line">${esc(line) || "&nbsp;"}</div>`)
        .join("");
      const nextRef = verses
        ? refWithVersion(nextSlide.reference || "")
        : String(nextSlide.reference || "").trim();
      if (nextRef) nextHtml += `<div class="stage-next-ref">${esc(nextRef)}</div>`;
    }
  }
  if (!nextHtml) {
    const next = neighbourItem(1);
    nextHtml = next
      ? `<span class="stage-next-kind">${esc(KIND_BADGE[next.type] || "Item")}</span><span class="stage-next-title">${esc(slLabel(next))}</span>`
      : '<span class="stage-next-title stage-next-end">End of service</span>';
  }
  /* the next lines are drawn at the same size as the current ones */
  nextBody.classList.toggle("is-lyric", !!nextSlide && isLyricNext);
  nextBody.classList.toggle("is-scripture", !!nextSlide && !!(nextSlide.verses && nextSlide.verses.length));
  nextBody.innerHTML = nextHtml;

  /* Speaker notes: the operator's own notes for the live slide, shown only
     when the layout or the Notes toggle asks for them. */
  const notes = qs("#stage-notes");
  const notesBody = qs("#stage-notes-body");
  if (notes && notesBody) {
    const note = slide ? String(slide.notes || "").trim() : "";
    notesBody.textContent = note;
    notes.hidden = !(set.showNotes && note);
  }

  /* keep every line inside its panel — no passage may be sliced by the
     edge of the grid cell it lives in */
  fitStagePanel(words);
  fitStagePanel(nextBody);
}

async function startStage() {
  document.body.classList.add("stage-page");
  /* the titles behind "Next:" — the same lists the setlist picker uses */
  try {
    const [lyrics, decks, library, clips] = await Promise.all([
      TPH.get("/api/lyrics"),
      TPH.get("/api/sermons"),
      TPH.get("/api/backgrounds?source=library"),
      TPH.get("/api/backgrounds?kind=video"),
    ]);
    lyricList = lyrics.lyrics;
    deckList = decks.sermons;
    imageList = library.backgrounds.filter((bg) => bg.media_type === "image");
    videoList = clips.backgrounds.filter((bg) => bg.source === "queue" || !bg.as_background);
  } catch (error) { /* labels fall back to their generic names */ }

  await fetchState();
  setOutputPoll(300);
  renderStage();

  /* the clock: PH_TIME (clock.js) formats Asia/Manila locally; the service
     stopwatch next to it shares clock.js's persisted start */
  const tickClock = () => {
    const clock = qs("#stage-clock");
    if (clock) clock.textContent = PH_TIME.format(new Date());
    const elapsed = qs("#stage-elapsed b");
    if (elapsed) elapsed.textContent = formatElapsed(Date.now() - serviceStart());
  };
  tickClock();
  setInterval(tickClock, 1000);

  /* the countdown: the Stage Display runs its own copy of the clock so the
     worship leader sees it ticking here too (gated by SHOW ON ▸ Stage
     Display). Same source of truth as the projector — localStorage plus the
     BroadcastChannel — so start/pause/stop on the control screen lands on
     this window within a quarter of a second. */
  renderCountdownOutput();
  setInterval(renderCountdownOutput, 250);
  if (cdChannel) cdChannel.onmessage = renderCountdownOutput;

  /* fullscreen: the header button or F — the stage is meant to own a whole
     monitor, so filling the screen (and leaving it again) is one press away.
     Desktop: the NATIVE window fills the monitor it was opened on (pywebview).
     Browser: the Fullscreen API. If the host refuses both, the press still
     lights the button instead of being a dead end. */
  const fsBtn = qs("#stage-fs");
  /* ?fs=1 is written by openStageWindow when it opens the window fullscreen;
     the API is asked for the truth so a reload after toggling stays in sync */
  let fsWinOn = new URLSearchParams(window.location.search).has("fs");
  /* some hosts answer fullscreen requests instantly, some never answer at
     all — nothing may hang the button waiting for them */
  const settle = (promise, ms) =>
    Promise.race([
      Promise.resolve(promise).then(
        (value) => ({ done: true, value }),
        (error) => ({ done: false, error })
      ),
      new Promise((resolve) => setTimeout(() => resolve({ hung: true }), ms)),
    ]);
  const syncFs = () => {
    fsBtn?.classList.toggle(
      "on",
      !!document.fullscreenElement ||
        fsWinOn ||
        document.body.classList.contains("stage-fs-fake")
    );
  };
  const winFullscreen = async (mark) => {
    const web = window.pywebview && window.pywebview.api;
    if (!web || typeof web.toggle_window_fullscreen !== "function") return null;
    try {
      const res = await settle(web.toggle_window_fullscreen(mark || STAGE_MARK), 2500);
      return res.done && res.value ? res.value : null;
    } catch (error) { return null; }
  };
  const toggleFullscreen = async () => {
    /* --- leaving: whichever mode we happen to be in --------------------- */
    if (document.fullscreenElement) {
      try { await settle(document.exitFullscreen(), 1500); } catch (error) { /* refused */ }
      syncFs();
      return;
    }
    if (document.body.classList.contains("stage-fs-fake")) {
      document.body.classList.remove("stage-fs-fake");
      syncFs();
      return;
    }
    if (fsWinOn) {
      const back = await winFullscreen();
      if (back && back.ok) { fsWinOn = false; syncFs(); return; }
    }
    /* --- entering: the native window first — it covers the whole monitor */
    const open = await winFullscreen();
    if (open && open.ok) { fsWinOn = !!open.fullscreen; syncFs(); return; }
    /* --- browser: the Fullscreen API (the click is the gesture it wants) */
    try {
      const req = document.documentElement.requestFullscreen();
      if (req && typeof req.then === "function") {
        const res = await settle(req, 1200);
        if (res.done && res.value !== undefined) { syncFs(); return; }
        if (res.done) { /* refused — fall through to the state below */ }
        else {
          /* the host never answers: light up now, and if it eventually
             grants fullscreen anyway, follow it then */
          req.then(
            () => { document.body.classList.remove("stage-fs-fake"); syncFs(); },
            () => {}
          );
        }
      } else { syncFs(); return; }
    } catch (error) { /* refused synchronously — fall through */ }
    /* --- last resort: never let the press do nothing visible ------------ */
    document.body.classList.add("stage-fs-fake");
    syncFs();
  };
  fsBtn?.addEventListener("click", () => { toggleFullscreen(); });
  document.addEventListener("fullscreenchange", syncFs);

  /* the window may already be fullscreen (it opens that way on the chosen
     display) — say so on the button before the first press */
  try {
    const web = window.pywebview && window.pywebview.api;
    if (web && typeof web.window_fullscreen === "function") {
      const s = await settle(web.window_fullscreen(STAGE_MARK), 1500);
      if (s.done && s.value && s.value.ok) fsWinOn = !!s.value.fullscreen;
    }
  } catch (error) { /* keep the URL guess */ }
  syncFs();

  document.addEventListener("keydown", (evt) => {
    if (!evt || String(evt.key || "").toLowerCase() !== "f") return;
    if (evt.ctrlKey || evt.metaKey || evt.altKey) return;
    const node = evt.target;
    const tag = node && node.tagName ? node.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select" || (node && node.isContentEditable)) return;
    evt.preventDefault();
    toggleFullscreen();
  });

  /* the settings dialog saves in localStorage — repaint as soon as it does */
  window.addEventListener("storage", (evt) => {
    if (evt && evt.key === STAGE_SET_KEY) renderStage();
    if (evt && evt.key === CD_KEY) renderCountdownOutput();
  });

  /* the panels change size with the window (or a fullscreen toggle): re-fit
     so a line is never sliced by an edge that moved */
  window.addEventListener("resize", () => {
    fitStagePanel(qs("#stage-words"));
    fitStagePanel(qs("#stage-next-body"));
  });
}

function render() {
  if (!state) return;
  if (IS_STAGE) {
    renderStage();
  } else if (IS_SCREEN) {
    renderOutput();
  } else if (qs("#service-card")) {
    /* the Library loads this file for its source bar only: it has none of
       the control screen's chrome, so there is nothing here to repaint */
    renderControl();
  }
}

/* ================================================================== boot */

document.addEventListener("DOMContentLoaded", () => {
  /* Critical boot work is registered with Startup (app.js), which keeps the
     opening splash up until it settles. Tab content mounts afterwards: it is
     non-critical and paints its own loading states. */
  const boot = async () => {
    if (IS_STAGE) {
      await Startup.hold(startStage(), "Preparing the stage display");
    } else if (IS_OUTPUT) {
      await Startup.hold(startOutput(), "Opening the presentation output");
    } else if (qs("#service-card")) {
      await Startup.hold(startControl(), "Loading the service and presentation engine");
      if (IS_CD_PAGE) mountCountdownPage(); /* the Countdown tab's studio */
      if (IS_SCRIPTURE_PAGE) mountScripturePage(); /* the Scripture browser */
      if (IS_STAGE_SETTINGS_PAGE) mountStageSettingsPage(); /* Stage settings */
    }
    Startup.done();
  };
  boot().catch((error) => console.error(error));
});
