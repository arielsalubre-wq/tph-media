/* The deck editor runs both as its own page (/deck, deck.html) and embedded
   inside the Library's Slides tab. Wrapping it keeps its helpers ($, esc,
   clamp…) and state out of the page's global scope when it is embedded. */
(function () {
'use strict';

/* ============================================================
   Helpers
   ============================================================ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = (p = 'id') => `${p}-${Math.random().toString(36).slice(2, 9)}`;
const clone = (v) => JSON.parse(JSON.stringify(v));
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function hexA(hex, a = 1) {
  if (!hex || typeof hex !== 'string') return `rgba(0,0,0,${a})`;
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  if (Number.isNaN(n)) return `rgba(0,0,0,${a})`;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
function rgbToHex(rgb) {
  const m = String(rgb).match(/\d+(\.\d+)?/g);
  if (!m || m.length < 3) return '#000000';
  return '#' + [0, 1, 2].map((i) => Math.round(Number(m[i])).toString(16).padStart(2, '0')).join('');
}
function hasVisibleText(html = '') {
  const d = document.createElement('div');
  d.innerHTML = html;
  return !!d.textContent.trim() || !!d.querySelector('img, video');
}
function timeAgo(ts) {
  const s = Math.max(1, Math.floor((Date.now() - (ts || Date.now())) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}
function hAlign(v) { return v === 'left' ? 'flex-start' : v === 'right' ? 'flex-end' : 'center'; }
function vJustify(v) { return v === 'top' ? 'flex-start' : v === 'bottom' ? 'flex-end' : 'center'; }

/* ============================================================
   Defaults & model
   ============================================================ */
const STORE_KEY = 'slides.decks.v1';
/* The Present page's handoff: it drops a deck here, opens this page, and
   listens for the saved deck coming back under the result key. */
const BRIDGE_KEY = 'tph-deck-bridge';
const BRIDGE_RESULT = 'tph-deck-bridge-result';

/* When the editor is embedded (the Present page's overlay), tell the host
   page that it saved or closed so it can hand the deck back and drop the
   overlay. A standalone /deck page has no host and does nothing. */
function notifyHost(action) {
  if (window.parent === window) return;
  try {
    window.parent.postMessage({ type: 'tph-deck-editor', action }, window.location.origin);
  } catch (error) { /* no host to talk to */ }
}

const FX_DEFAULTS = {
  shadow: { color: '#000000', strength: 'soft', x: 0, y: 4, blur: 12, opacity: 35 },
  glow: { color: '#ffffff', strength: 'soft', blur: 12, opacity: 70 },
  outline: { color: '#000000', width: 2 },
  background: { color: '#f5c451', padding: 8, radius: 6 }
};

/* Soft / Medium / Strong map to the blur + opacity pairs the renderer uses. */
const FX_STRENGTH = {
  shadow: {
    soft: { blur: 12, opacity: 35 },
    medium: { blur: 24, opacity: 55 },
    strong: { blur: 40, opacity: 75 }
  },
  glow: {
    soft: { blur: 10, opacity: 70 },
    medium: { blur: 20, opacity: 85 },
    strong: { blur: 34, opacity: 100 }
  }
};

const ANIM_EFFECTS = [
  ['none', 'None'], ['fade', 'Fade'], ['slide-up', 'Slide Up'], ['slide-down', 'Slide Down'],
  ['slide-left', 'Slide Left'], ['slide-right', 'Slide Right'], ['zoom-in', 'Zoom In'], ['zoom-out', 'Zoom Out'],
  ['word-fade', 'Word Fade'], ['word-rise', 'Word Rise'], ['line-reveal', 'Line Reveal'], ['type-on', 'Type On'],
  ['character-cascade', 'Character Cascade'], ['pulse', 'Pulse'], ['shimmer', 'Shimmer'], ['blur-in', 'Blur In'],
  ['shake', 'Shake'], ['bounce', 'Bounce'], ['roll', 'Roll'], ['skate', 'Skate'], ['clarify', 'Clarify'],
  ['ascend', 'Ascend'], ['shift', 'Shift'], ['merge', 'Merge'],
  ['blur-grow', 'Blur Grow'], ['grow', 'Grow'], ['shrink', 'Shrink'], ['spin-in', 'Spin In'],
  ['flip-in', 'Flip In'], ['float-up', 'Float Up'], ['wipe', 'Wipe'], ['dissolve', 'Dissolve'],
  ['word-blur-grow', 'Word Blur Grow'], ['word-zoom', 'Word Zoom'], ['word-slide', 'Word Slide'],
  ['word-bounce', 'Word Bounce'], ['word-flip', 'Word Flip']
];

const SPEED_SECONDS = { fast: 0.3, medium: 0.6, slow: 1 };
const SPLIT_EFFECTS = ['word-fade', 'word-rise', 'line-reveal', 'type-on', 'character-cascade', 'word-blur-grow', 'word-zoom', 'word-slide', 'word-bounce', 'word-flip'];

const DEFAULT_TEXT_STYLE = {
  fontFamily: 'Inter', fontSize: 64, lineHeight: 1.35, letterSpacing: 0,
  color: '#1a1f36', textAlign: 'center', vAlign: 'middle', textTransform: 'none',
  fontWeight: 400, fontStyle: 'normal', textDecoration: 'none',
  shadow: null, glow: null, outline: null, background: null
};

function makeTextObject(partial = {}) {
  const { style, ...rest } = partial;
  return {
    id: uid('obj'), type: 'text',
    x: 120, y: 240, w: 1040, h: 240, html: '',
    ...rest,
    style: { ...DEFAULT_TEXT_STYLE, ...(style || {}) }
  };
}

/* ---- Countdown model ---- */
const CD_GLOW_BLUR = { soft: 10, medium: 20, strong: 34 };
const CD_TEXT_COLORS = ['#ffffff', '#000000', '#9ca3af', '#facc15', '#fb923c', '#ef4444', '#4ade80', '#22d3ee', '#3b82f6', '#a855f7'];
const CD_GLOW_COLORS = ['#ffffff', '#22d3ee', '#4ade80', '#3b82f6', '#a855f7', '#facc15', '#fb7185'];
const CD_BG_COLORS = ['#0a0a0c', '#ffffff', '#111827', '#0b2e24', '#1c1728', '#f8f5ef', '#0f172a', '#1f2937', '#f3e8ff', '#fee2e2'];
const CD_BG_GRADIENTS = [
  'linear-gradient(135deg,#7c2d12 0%,#0f172a 100%)',
  'linear-gradient(135deg,#ea580c 0%,#1e1b4b 100%)',
  'linear-gradient(135deg,#1d4ed8 0%,#0b1120 100%)',
  'linear-gradient(135deg,#0e7490 0%,#111827 100%)',
  'linear-gradient(135deg,#be123c 0%,#1f2937 100%)',
  'linear-gradient(135deg,#166534 0%,#052e16 100%)',
  'linear-gradient(135deg,#4c1d95 0%,#0b1120 100%)',
  'linear-gradient(135deg,#92400e 0%,#111827 100%)',
  'linear-gradient(135deg,#0f766e 0%,#042f2e 100%)',
  'linear-gradient(135deg,#6d28d9 0%,#111827 100%)',
  'linear-gradient(135deg,#9f1239 0%,#111827 100%)',
  'linear-gradient(135deg,#1e40af 0%,#020617 100%)',
  'linear-gradient(135deg,#52525b 0%,#18181b 100%)',
  'linear-gradient(135deg,#7f1d1d 0%,#0a0a0c 100%)'
];
const CD_MODE_INFO = {
  duration: 'Counts down a set length of time.',
  target: 'Timer will hit 0:00 at this exact time',
  current: 'Displays the live wall-clock time large on the output instead of counting down. Stops when you press Stop.'
};
const CD_SHOW_INFO = {
  both: 'Countdown shown on all connected displays',
  main: 'Countdown shown on the main output only',
  stage: 'Countdown shown on connected displays only - main output stays unchanged'
};
const CD_BG_INFO = {
  color: 'Solid color background for the countdown.',
  gradient: 'Gradient background for the countdown.',
  library: 'Pick a gradient from the library.',
  media: 'Local media backgrounds are not available in this build.'
};

function makeCdLine(overrides = {}) {
  return {
    fontFamily: 'Montserrat', spacing: 0.32, top: -0.2, bottom: -0.05,
    color: '#ffffff', glow: true, strength: 'strong', glowColor: '#ffffff',
    x: 0, y: 7, align: 'center',
    ...overrides
  };
}

function makeCountdown(partial = {}) {
  return {
    id: uid('obj'), type: 'countdown',
    x: 110, y: 150, w: 1060, h: 420,
    timerMode: 'duration', duration: 300, target: '13:00', overtime: true, showOn: 'both',
    title: 'The service is about to start', subtitle: 'Please take your seats',
    fontSizes: { title: 67, time: 267, subtitle: 42 },
    design: { title: makeCdLine(), time: makeCdLine(), subtitle: makeCdLine() },
    background: { source: 'gradient', value: CD_BG_GRADIENTS[0] },
    ...partial
  };
}

function makeSlide(opts = {}) {
  return {
    id: uid('slide'),
    background: '#ffffff',
    transition: { type: 'inherit', duration: null },
    notes: '',
    animation: {
      mode: 'in',
      in: { effect: 'fade', speed: 'medium', custom: '', play: 'once' },
      out: { effect: 'none', speed: 'medium', custom: '', play: 'once' },
      autoNext: 0
    },
    objects: [makeTextObject()],
    ...opts
  };
}

function makeDeck() {
  return {
    id: uid('deck'), title: '', description: '', tags: [],
    slides: [makeSlide()],
    transition: { type: 'off', duration: 180 },
    createdAt: Date.now(), updatedAt: Date.now()
  };
}

/* ============================================================
   Persistence
   ============================================================ */
let savedDecks = loadDecks();

function loadDecks() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function persistDecks() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(savedDecks)); }
  catch (e) { console.warn('Could not save decks', e); toast('Storage is full — could not save'); }
}

/* ============================================================
   State
   ============================================================ */
let ed = null;
let savedRange = null;
let pendingSnapshot = null;
let bgPop = null;
let presentState = null;
let previewCleanup = null;
let bridgeInfo = null; /* set when the Present page handed this deck over */
let lastHoveredChip = null;
let toastTimer = null;

const editorEl = $('#editor');
const decksEmpty = $('#decksEmpty');
const decksGrid = $('#decksGrid');
const stageEl = $('#stage');
const stageWrapEl = $('#stageWrap');
const objectsLayer = $('#objectsLayer');
const canvasScroll = $('#canvasScroll');
const inspector = $('#inspector');
const slideListEl = $('#slideList');
const bgBar = $('#bgBar');
const bgPopover = $('#bgPopover');
const presentOverlay = $('#presentOverlay');
const presentStage = $('#presentStage');
const scriptureModal = $('#scriptureModal');
const countdownModal = $('#countdownModal');
const toastEl = $('#toast');
const tipEl = $('#tooltip');

/* ============================================================
   Deck library view
   ============================================================ */
const DECK_SORTS = {
  updated: { label: 'Updated', fn: (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) },
  created: { label: 'Created', fn: (a, b) => (a.createdAt || 0) - (b.createdAt || 0) },
  name: { label: 'Name A–Z', fn: (a, b) => String(a.title || '').localeCompare(String(b.title || '')) },
  'name-desc': { label: 'Name Z–A', fn: (a, b) => String(b.title || '').localeCompare(String(a.title || '')) }
};
let deckQuery = '';
let deckSort = 'updated';
let deckMenu = null;

function deckMatches(deck, query) {
  if (!query) return true;
  const hay = [deck.title || '', deck.description || '', ...(deck.tags || [])].join(' ').toLowerCase();
  return hay.includes(query);
}

/* The service this page sits in: the working setlist present.js keeps in
   localStorage. The library's hint names it, and the + action appends to it. */
function serviceName() {
  try {
    const data = JSON.parse(localStorage.getItem('tph-service') || 'null');
    if (data && String(data.name || '').trim()) return String(data.name).trim();
  } catch { /* unreadable storage */ }
  return 'Untitled service';
}

function renderDeckHint() {
  const text = $('#decksHintText');
  if (text) text.textContent = `Double-click or press + to add to “${serviceName()}”`;
}

function renderDecks() {
  const total = savedDecks.length;
  const query = deckQuery.trim().toLowerCase();
  const ordered = savedDecks.filter((d) => deckMatches(d, query)).sort(DECK_SORTS[deckSort].fn);
  const none = total === 0;
  decksEmpty.classList.toggle('hidden', !none);
  decksGrid.classList.toggle('hidden', none || !ordered.length);
  const noMatch = $('#decksNoMatch');
  if (noMatch) noMatch.classList.toggle('hidden', none || ordered.length > 0);
  const count = $('#deckCount');
  if (count) count.textContent = `${ordered.length} of ${total} deck${total === 1 ? '' : 's'}`;
  const sortLabel = $('#deckSortLabel');
  if (sortLabel) sortLabel.textContent = DECK_SORTS[deckSort].label;

  decksGrid.innerHTML = ordered.map((d) => {
    const count = (d.slides || []).length;
    return `<article class="deck-card" data-id="${d.id}">
      <span class="deck-row-icon" aria-hidden="true"><svg><use href="#i-layers"/></svg></span>
      <div class="deck-row-main">
        <div class="deck-title-line">
          <span class="deck-title-txt">${esc(d.title || 'Untitled deck')}</span>
          <span class="deck-badge" title="${count} slide${count === 1 ? '' : 's'}">${count}</span>
        </div>
        <div class="deck-sub">
          <span class="deck-updated"><svg><use href="#i-clock"/></svg>${timeAgo(d.updatedAt)}</span>
        </div>
      </div>
      <div class="deck-actions">
        <button class="deck-act edit" data-edit="${d.id}" type="button" title="Edit deck"><svg><use href="#i-edit"/></svg></button>
        <button class="deck-act add" data-add="${d.id}" type="button" title="Add to service"><svg><use href="#i-plus"/></svg></button>
        <button class="deck-act del" data-del="${d.id}" type="button" title="Delete deck"><svg><use href="#i-trash"/></svg></button>
      </div>
    </article>`;
  }).join('');
  requestAnimationFrame(scaleDeckPreviews);
}

/* ---- add a deck to the current service setlist --------------------------
   Each slide travels with its whole design (`deck`: objects, background,
   effects) so the Present page and the projector draw exactly what was
   built here. `text` stays as a readable fallback for lists and search. */
function deckServiceSlides(deck) {
  const strip = (html) => {
    const box = document.createElement('div');
    box.innerHTML = html || '';
    return box.textContent.replace(/\s+/g, ' ').trim();
  };
  const slides = (deck.slides || []).map((slide) => {
    const text = (slide.objects || [])
      .filter((o) => o.type === 'text')
      .map((o) => strip(o.html))
      .filter(Boolean)
      .join('\n');
    return {
      title: deck.title || 'Untitled deck',
      reference: '',
      text,
      slideId: slide.id,
      deck: {
        id: slide.id,
        objects: slide.objects || [],
        background: slide.background,
        bgMedia: slide.bgMedia || null,
        bgFit: slide.bgFit || null,
        bgAdjust: slide.bgAdjust || null,
        transition: slide.transition || null,
        /* the deck-wide transition a slide inherits, so the output resolves
           "Inherit" exactly the way the editor does */
        deckTransition: deck.transition || null,
        animation: slide.animation || null,
        notes: slide.notes || ''
      }
    };
  });
  return slides.length
    ? slides
    : [{ title: deck.title || 'Untitled deck', reference: '', text: '', deck: { objects: [] } }];
}

function addDeckToService(id) {
  const deck = savedDecks.find((d) => d.id === id);
  if (!deck) return;
  let service;
  try {
    service = JSON.parse(localStorage.getItem('tph-service') || 'null');
  } catch { service = null; }
  if (!service || !Array.isArray(service.items)) {
    const today = new Date().toISOString().slice(0, 10);
    service = { date: today, name: '', items: [] };
  }
  service.items.push({
    type: 'custom',
    id: -Date.now(),
    title: deck.title || 'Untitled deck',
    deckId: deck.id,
    slides: deckServiceSlides(deck)
  });
  try {
    localStorage.setItem('tph-service', JSON.stringify(service));
    toast(`Added “${deck.title || 'Untitled deck'}” to the service`);
    renderDeckHint();
  } catch {
    toast('Storage is full — could not add the deck');
  }
}

function closeDeckMenu() {
  if (deckMenu) {
    deckMenu.remove();
    deckMenu = null;
  }
}

function scaleDeckPreviews() {
  $$('.deck-preview').forEach((p) => {
    const mini = p.querySelector('.mini-slide');
    if (mini) mini.style.transform = `scale(${p.clientWidth / 1280})`;
  });
}

/* Editor thumbnails: a 1280x720 slide scaled into whatever width the slide
   rail actually has. The old fixed CSS scale left uncovered strips (white,
   from .thumb-stage) along the right and bottom edges at other widths. */
function scaleSlideThumbs(root = slideListEl) {
  if (!root) return;
  $$('.thumb-stage', root).forEach((box) => {
    const mini = box.querySelector('.mini-slide');
    if (mini && box.clientWidth) mini.style.transform = `scale(${box.clientWidth / 1280})`;
  });
}

/* ============================================================
   Editor lifecycle
   ============================================================ */
function openEditor(deck) {
  const d = clone(deck);
  if (!d.slides || !d.slides.length) d.slides = [makeSlide()];
  if (previewCleanup) { previewCleanup(); previewCleanup = null; }
  bgPop = null;
  bgBrowsing = null;
  bgAdjustLive = false;
  bgPopover.className = 'bg-popover hidden';
  pendingSnapshot = null;
  lastHoveredChip = null;
  ed = {
    deck: d,
    saved: JSON.stringify(d),
    curId: d.slides[0].id,
    selId: null,
    editId: null,
    tab: 'style',
    undo: [],
    redo: [],
    dirty: false,
    bgCollapsed: false,
    applyAll: false,
    bgDest: 'this',          /* background changes go to: this | selected | all */
    markedSlides: new Set(), /* slide ids ticked while bgDest is 'selected' */
    openFx: new Set(),
    scale: 1,
    editSnapshot: null,
    editPushed: false
  };
  editorEl.classList.remove('hidden');
  renderAll();
  requestAnimationFrame(() => {
    fitStage();
    scaleDeckPreviews();
  });
}

function closeEditor(force = false) {
  if (!ed) return;
  closeLoopsModal();
  endEditing();
  if (!force && ed.dirty) {
    openDiscard();
    return;
  }
  editorEl.classList.add('hidden');
  ed = null;
  bgPop = null;
  bgPopover.className = 'bg-popover hidden';
  renderDecks();
  notifyHost('close');
}

/* The unsaved-changes dialog: Keep Editing leaves the deck open, Discard
   throws the working copy away and returns to the library. */
function openDiscard() {
  const modal = $('#discardModal');
  if (modal) modal.classList.remove('hidden');
}
function closeDiscard() {
  const modal = $('#discardModal');
  if (modal) modal.classList.add('hidden');
}

function saveDeck() {
  if (!ed) return;
  const d = ed.deck;
  if (!d.title.trim()) d.title = 'Untitled deck';
  d.updatedAt = Date.now();
  const i = savedDecks.findIndex((x) => x.id === d.id);
  if (i >= 0) savedDecks[i] = clone(d); else savedDecks.unshift(clone(d));
  persistDecks();
  ed.saved = JSON.stringify(d);
  ed.dirty = false;
  $('#deckTitle').value = d.title;
  updateStatus();
  renderDecks();
  if (bridgeInfo) {
    /* the Present page opened this deck: hand the saved result straight
       back so its panel and the live output update without a reload */
    try {
      localStorage.setItem(BRIDGE_RESULT, JSON.stringify({ token: bridgeInfo.token, deck: clone(d), at: Date.now() }));
      notifyHost('saved');
      toast('Deck saved and sent to the Presentation panel');
      return;
    } catch (error) {
      toast('Deck saved, but it could not be sent back to Present', 'error');
      return;
    }
  }
  toast('Deck saved');
}

function checkDirty() {
  if (!ed) return;
  const dirty = JSON.stringify(ed.deck) !== ed.saved;
  if (dirty !== ed.dirty) { ed.dirty = dirty; updateStatus(); }
}
const checkDirtySoon = debounce(checkDirty, 300);

function markDirty() {
  if (!ed) return;
  ed.dirty = true;
  updateStatus();
  checkDirtySoon();
}

function updateStatus() {
  const label = $('#dirtyLabel');
  if (!ed) return;
  label.classList.toggle('saved', !ed.dirty);
  label.innerHTML = ed.dirty
    ? '<span class="dot warn"></span>Unsaved changes'
    : '<span class="dot"></span>All changes saved';
}

/* ============================================================
   History
   ============================================================ */
function pushSnapshot(snap) {
  if (!ed || !snap) return;
  ed.undo.push(snap);
  if (ed.undo.length > 80) ed.undo.shift();
  ed.redo = [];
  updateToolbarStates();
}
function pushUndo() {
  if (!ed) return;
  pushSnapshot({ deck: clone(ed.deck), curId: ed.curId });
}
function undo() {
  if (!ed || !ed.undo.length) return;
  endEditing();
  ed.redo.push({ deck: clone(ed.deck), curId: ed.curId });
  const s = ed.undo.pop();
  ed.deck = s.deck;
  ed.curId = s.curId;
  if (!ed.deck.slides.some((x) => x.id === ed.curId)) ed.curId = ed.deck.slides[0].id;
  ed.selId = null;
  renderAll();
  markDirty();
}
function redo() {
  if (!ed || !ed.redo.length) return;
  endEditing();
  ed.undo.push({ deck: clone(ed.deck), curId: ed.curId });
  const s = ed.redo.pop();
  ed.deck = s.deck;
  ed.curId = s.curId;
  if (!ed.deck.slides.some((x) => x.id === ed.curId)) ed.curId = ed.deck.slides[0].id;
  ed.selId = null;
  renderAll();
  markDirty();
}

/* ============================================================
   Current slide / object accessors
   ============================================================ */
function currentSlide() {
  if (!ed) return null;
  return ed.deck.slides.find((s) => s.id === ed.curId) || ed.deck.slides[0];
}
function currentIndex() {
  if (!ed) return 0;
  const i = ed.deck.slides.findIndex((s) => s.id === ed.curId);
  return i < 0 ? 0 : i;
}
function findObject(id, slide = currentSlide()) {
  return slide ? slide.objects.find((o) => o.id === id) : null;
}
function objectEl(id) {
  return objectsLayer.querySelector(`.object[data-id="${id}"]`);
}
function targetTextObj() {
  const slide = currentSlide();
  if (!slide) return null;
  if (ed.selId) {
    const sel = slide.objects.find((o) => o.id === ed.selId && o.type === 'text');
    if (sel) return sel;
  }
  return slide.objects.find((o) => o.type === 'text') || null;
}

/* ============================================================
   Rendering: head / slides / canvas / inspector
   ============================================================ */
function renderAll() {
  renderHead();
  renderSlideList();
  renderCanvas();
  renderInspector();
  renderBgBar();
  updatePager();
  updateStatus();
  updateToolbarStates();
}

function renderHead() {
  const t = $('#deckTitle');
  const d = $('#deckDesc');
  if (document.activeElement !== t) t.value = ed.deck.title;
  if (document.activeElement !== d) d.value = ed.deck.description || '';
  $('#tagList').innerHTML = ed.deck.tags.map((tag) =>
    `<span class="tag">${esc(tag)}<button data-tag="${esc(tag)}" type="button"><svg><use href="#i-x"/></svg></button></span>`
  ).join('');
}

function miniSlideHTML(slide) {
  const inner = slide.objects.map((o) => objHTML(o)).join('');
  const media = bgMediaOf(slide);
  const isImage = media && media.kind === 'image';
  /* "loop" is a looping video, exactly like "video": one frame of it is the
     thumbnail, not a black box. */
  const isVideo = media && (media.kind === 'video' || media.kind === 'loop');
  const bg = media
    ? (isImage ? `#111 url('${media.url}') center / cover no-repeat` : '#000')
    : slide.background;
  const clip = isVideo
    ? `<video class="mini-bg" src="${esc(media.url)}#t=0.5" muted playsinline preload="metadata"></video>`
    : '';
  return `<div class="mini-slide" style="background:${bg}">${clip}${inner}</div>`;
}

function renderSlideList() {
  const slides = ed.deck.slides;
  $('#slideCount').textContent = slides.length;
  slideListEl.innerHTML = slides.map((s, i) => {
    const empty = !s.objects.some((o) => (o.type === 'text' ? hasVisibleText(o.html) : true));
    return `<div class="slide-thumb ${s.id === ed.curId ? 'selected' : ''}${ed.markedSlides.has(s.id) ? ' marked' : ''}" data-id="${s.id}">
      <div class="thumb-stage">
        ${miniSlideHTML(s)}
        ${empty ? '<div class="thumb-empty">Empty slide</div>' : ''}
      </div>
      <span class="thumb-num">${i + 1}</span>
      ${ed.bgDest === 'selected' ? `<button type="button" class="thumb-mark${ed.markedSlides.has(s.id) ? ' on' : ''}" data-mark="${s.id}" data-tip="${ed.markedSlides.has(s.id) ? 'Unmark slide' : 'Mark slide for Apply Background'}" aria-pressed="${ed.markedSlides.has(s.id)}" aria-label="Mark slide ${i + 1}">${ed.markedSlides.has(s.id) ? '<svg><use href="#i-check"/></svg>' : ''}</button>` : ''}
      <div class="thumb-actions">
        <button data-act="dup" data-tip="Duplicate slide" type="button"><svg><use href="#i-copy"/></svg></button>
        <button data-act="del" class="del" data-tip="Delete slide" type="button"><svg><use href="#i-trash"/></svg></button>
      </div>
    </div>`;
  }).join('');
  scaleSlideThumbs();
  const sel = slideListEl.querySelector('.slide-thumb.selected');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
}

function renderCanvas() {
  const slide = currentSlide();
  if (!slide) return;
  /* The background (and its adjustment filter) lives on its own layer under
     the objects, so brightness/hue never repaint the text. */
  stageEl.style.background = 'transparent';
  renderStageBg(slide);
  objectsLayer.innerHTML = '';
  slide.objects.forEach((obj, i) => {
    const el = createObjectEl(obj, i);
    objectsLayer.appendChild(el);
  });
}

/* ---- Countdown rendering ---- */
function fmtClock(totalSec) {
  const s = Math.max(0, Math.floor(Math.abs(totalSec)));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}
function cdTargetEpoch(cd) {
  const [h, m] = String(cd.target || '13:00').split(':').map(Number);
  const d = new Date();
  d.setHours(Number.isFinite(h) ? h : 0, Number.isFinite(m) ? m : 0, 0, 0);
  return d.getTime();
}
function cdRemaining(cd, startTs) {
  if (cd.timerMode === 'current') return null;
  if (cd.timerMode === 'target') return (cdTargetEpoch(cd) - Date.now()) / 1000;
  return (Number(cd.duration) || 0) - (Date.now() - (startTs || Date.now())) / 1000;
}
function cdTimeText(cd, startTs) {
  if (cd.timerMode === 'current') {
    return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const rem = cdRemaining(cd, startTs);
  if (rem < 0) return cd.overtime ? '+' + fmtClock(-rem) : '0:00';
  return fmtClock(rem);
}
function cdLineCss(line, size) {
  let css = `font-family:'${line.fontFamily}',sans-serif;font-size:${size}px;letter-spacing:${line.spacing}em;margin-top:${line.top}em;margin-bottom:${line.bottom}em;color:${line.color};text-align:${line.align};transform:translate(${line.x}%, ${line.y}%);`;
  if (line.glow) css += `text-shadow:0 0 ${CD_GLOW_BLUR[line.strength] || 20}px ${hexA(line.glowColor, 0.85)};`;
  return css;
}
function countdownHTML(cd, live = false) {
  const design = cd.design || {};
  const line = (k) => ({ ...makeCdLine(), ...(design[k] || {}) });
  const fs = { title: 67, time: 267, subtitle: 42, ...(cd.fontSizes || {}) };
  const start = Date.now();
  const rem = cdRemaining(cd, start);
  const over = rem !== null && rem < 0 && cd.overtime;
  const timeText = cd.timerMode === 'duration' && !live ? fmtClock(Number(cd.duration) || 0) : cdTimeText(cd, start);
  const bg = (cd.background && cd.background.value) || 'transparent';
  return `<div class="countdown-face" data-mode="${cd.timerMode}" data-duration="${Number(cd.duration) || 0}" data-target="${esc(cd.target || '')}" data-overtime="${cd.overtime ? 1 : 0}" data-live="${live ? 1 : 0}" data-start="${start}" style="background:${bg}">
    ${cd.title ? `<div class="cd-face-title" style="${cdLineCss(line('title'), fs.title)}">${esc(cd.title)}</div>` : ''}
    <div class="cd-face-time ${over ? 'over' : ''}" style="${cdLineCss(line('time'), fs.time)}">${esc(timeText)}</div>
    ${cd.subtitle ? `<div class="cd-face-sub" style="${cdLineCss(line('subtitle'), fs.subtitle)}">${esc(cd.subtitle)}</div>` : ''}
  </div>`;
}
function tickCountdowns() {
  $$('.countdown-face').forEach((face) => {
    const mode = face.dataset.mode;
    if (mode === 'duration' && face.dataset.live !== '1') return;
    const timeEl = face.querySelector('.cd-face-time');
    if (!timeEl) return;
    const cd = {
      timerMode: mode,
      duration: Number(face.dataset.duration) || 0,
      target: face.dataset.target,
      overtime: face.dataset.overtime === '1'
    };
    const start = Number(face.dataset.start) || Date.now();
    const rem = cdRemaining(cd, start);
    timeEl.textContent = cdTimeText(cd, start);
    timeEl.classList.toggle('over', rem !== null && rem < 0 && cd.overtime);
  });
}
setInterval(tickCountdowns, 250);

function createObjectEl(obj, index) {
  const el = document.createElement('div');
  el.className = 'object ' + (obj.type === 'text' ? 'text-object' : obj.type === 'countdown' ? 'countdown-object' : 'image-object');
  el.dataset.id = obj.id;
  el.style.left = obj.x + 'px';
  el.style.top = obj.y + 'px';
  el.style.width = obj.w + 'px';
  el.style.height = obj.h + 'px';
  el.style.zIndex = index + 1;

  if (obj.type === 'text') {
    const st = obj.style;
    el.style.alignItems = hAlign(st.textAlign);
    el.style.justifyContent = vJustify(st.vAlign);
    const c = document.createElement('div');
    c.className = 'text-content' + (hasVisibleText(obj.html) ? '' : ' is-empty');
    c.dataset.placeholder = 'Type slide text...';
    c.innerHTML = obj.html;
    c.style.cssText = textStyleCss(st);
    c.contentEditable = 'false';
    el.appendChild(c);
  } else if (obj.type === 'countdown') {
    el.innerHTML = countdownHTML(obj, false);
  } else {
    const media = document.createElement(obj.isVideo ? 'video' : 'img');
    media.src = obj.src;
    if (obj.isVideo) { media.muted = true; media.playsInline = true; }
    media.draggable = false;
    el.appendChild(media);
  }

  const handle = document.createElement('div');
  handle.className = 'resize-handle';
  el.appendChild(handle);

  if (ed.selId === obj.id) el.classList.add('selected');
  if (ed.editId === obj.id) {
    el.classList.add('editing');
    const c = el.querySelector('.text-content');
    if (c) c.contentEditable = 'true';
  }
  return el;
}

function textStyleCss(st) {
  /* quoted: multi-word families ("Times New Roman") are invalid unquoted
     and the whole declaration would be dropped */
  const fam = String(st.fontFamily || 'Inter').replace(/['\\]/g, '');
  let css = `font-family:'${fam}',sans-serif;font-size:${st.fontSize}px;line-height:${st.lineHeight};letter-spacing:${st.letterSpacing}px;color:${st.color};text-align:${st.textAlign};text-transform:${st.textTransform};font-weight:${st.fontWeight};font-style:${st.fontStyle};`;
  if (st.textDecoration && st.textDecoration !== 'none') css += `text-decoration:${st.textDecoration};`;
  const shadows = [];
  if (st.shadow) {
    const s = st.shadow;
    const preset = s.strength ? (FX_STRENGTH.shadow[s.strength] || null) : null;
    const blur = preset ? preset.blur : (s.blur ?? 12);
    const opacity = preset ? preset.opacity : (s.opacity ?? 100);
    shadows.push(`${s.x ?? 0}px ${s.y ?? 4}px ${blur}px ${hexA(s.color, opacity / 100)}`);
  }
  if (st.glow) {
    const g = st.glow;
    const preset = g.strength ? (FX_STRENGTH.glow[g.strength] || null) : null;
    const blur = preset ? preset.blur : (g.blur ?? 12);
    const opacity = preset ? preset.opacity : (g.opacity ?? 100);
    shadows.push(`0 0 ${blur}px ${hexA(g.color, opacity / 100)}`);
  }
  if (shadows.length) css += `text-shadow:${shadows.join(',')};`;
  if (st.outline) css += `-webkit-text-stroke:${st.outline.width}px ${st.outline.color};`;
  if (st.background) css += `background:${st.background.color};padding:${st.background.padding}px 18px;border-radius:${st.background.radius}px;`;
  return css;
}

function objHTML(obj, live = false) {
  const pos = `left:${obj.x}px;top:${obj.y}px;width:${obj.w}px;height:${obj.h}px;`;
  if (obj.type === 'text') {
    const st = obj.style;
    return `<div class="object text-object" data-id="${obj.id}" style="${pos}align-items:${hAlign(st.textAlign)};justify-content:${vJustify(st.vAlign)};">
      <div class="text-content" style="${textStyleCss(st)}">${obj.html}</div>
    </div>`;
  }
  if (obj.type === 'countdown') {
    return `<div class="object countdown-object" data-id="${obj.id}" style="${pos}">${countdownHTML(obj, live)}</div>`;
  }
  const media = obj.isVideo
    ? `<video src="${obj.src}" controls muted playsinline></video>`
    : `<img src="${obj.src}" alt="">`;
  return `<div class="object image-object" data-id="${obj.id}" style="${pos}">${media}</div>`;
}

function renderInspector() {
  const obj = targetTextObj();
  const st = obj ? obj.style : DEFAULT_TEXT_STYLE;

  const fontSel = $('#fontSelect');
  if (document.activeElement !== fontSel) fontSel.value = st.fontFamily;
  const tc = $('#textColor');
  if (document.activeElement !== tc) tc.value = /^#[0-9a-f]{6}$/i.test(st.color) ? st.color : '#1a1f36';
  $('#textColorHex').textContent = (tc.value || '').toUpperCase();
  const fs = $('#fontSize');
  if (document.activeElement !== fs) fs.value = st.fontSize;
  const lh = $('#lineHeight');
  if (document.activeElement !== lh) lh.value = st.lineHeight;
  const ls = $('#letterSpacing');
  if (document.activeElement !== ls) ls.value = st.letterSpacing;

  setCaseActive(st.textTransform);
  updateAlignButtons();
  updateInlineButtons();
  renderAccordions();
  renderMotion();
  renderNotes();
}

function updateAlignButtons() {
  const obj = targetTextObj();
  const st = obj ? obj.style : DEFAULT_TEXT_STYLE;
  $$('.align-row [data-align]').forEach((b) => b.classList.toggle('active', b.dataset.align === st.textAlign));
  $$('.align-row [data-valign]').forEach((b) => b.classList.toggle('active', b.dataset.valign === st.vAlign));
}

function updateInlineButtons() {
  let bold = false, italic = false, underline = false;
  const obj = targetTextObj();
  const el = getEditingEl();
  if (el) {
    try {
      bold = document.queryCommandState('bold');
      italic = document.queryCommandState('italic');
      underline = document.queryCommandState('underline');
    } catch { /* ignore */ }
  } else if (obj) {
    bold = Number(obj.style.fontWeight) >= 600;
    italic = obj.style.fontStyle === 'italic';
    underline = obj.style.textDecoration === 'underline';
  }
  $('#styleBold').classList.toggle('active', bold);
  $('#styleItalic').classList.toggle('active', italic);
  $('#styleUnderline').classList.toggle('active', underline);
}

function setCaseActive(v) {
  const val = ['uppercase', 'capitalize', 'lowercase'].includes(v) ? v : 'none';
  $$('#caseBtns .case').forEach((b) => b.classList.toggle('active', b.dataset.case === val));
}

function renderAccordions() {
  if (!ed) return;
  const obj = targetTextObj();
  $$('.acc').forEach((acc) => {
    const fx = acc.dataset.fx;
    const active = !!(obj && obj.style[fx]);
    const open = ed.openFx.has(fx);
    acc.classList.toggle('open', open);
    acc.querySelector('.acc-body').classList.toggle('hidden', !open);
    acc.querySelector('.acc-toggle').textContent = open ? '−' : '+';
    const data = (obj && obj.style[fx]) || FX_DEFAULTS[fx];
    acc.querySelectorAll('[data-k]').forEach((inp) => {
      if (document.activeElement === inp) return;
      const v = data[inp.dataset.k];
      inp.value = v === undefined ? '' : v;
    });
    acc.querySelectorAll('[data-fx-strength] button').forEach((b) => {
      b.classList.toggle('active', b.dataset.strength === (data.strength || 'soft'));
    });
    acc.querySelectorAll('[data-fx-color]').forEach((b) => {
      b.classList.toggle('active', String(b.dataset.fxColor).toLowerCase() === String(data.color || '').toLowerCase());
    });
    let clear = acc.querySelector('.fx-clear');
    if (active) {
      if (!clear) {
        clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'fx-clear';
        clear.dataset.fxClear = fx;
        clear.textContent = 'Remove effect';
        acc.querySelector('.acc-body').appendChild(clear);
      }
    } else if (clear) clear.remove();
  });
}

function renderMotion() {
  if (!ed) return;
  const slide = currentSlide();
  const anim = slide.animation;
  const cfg = anim[anim.mode];
  $$('#animDirection button').forEach((b) => b.classList.toggle('active', b.dataset.dir === anim.mode));
  $('#animChips').innerHTML = ANIM_EFFECTS.map(([v, label]) =>
    `<button class="chip ${cfg.effect === v ? 'active' : ''}" data-effect="${v}" type="button">${label}</button>`
  ).join('');
  $('#animSpeed').value = cfg.speed || 'medium';
  if (document.activeElement !== $('#animCustom')) $('#animCustom').value = cfg.custom || '';
  $('#animPlay').value = cfg.play || 'once';
  if (document.activeElement !== $('#animAutoNext')) $('#animAutoNext').value = anim.autoNext || 0;
}

function renderNotes() {
  const n = $('#notesInput');
  if (document.activeElement === n) return;
  n.value = currentSlide()?.notes || '';
}

/* ============================================================
   Background & transition bar
   ============================================================ */
function effectiveTransition(slide) {
  const t = slide.transition || {};
  const type = t.type === 'inherit' ? (ed.deck.transition?.type || 'off') : (t.type || 'off');
  const duration = t.duration == null ? (ed.deck.transition?.duration || 180) : t.duration;
  return { type, duration, inherited: t.type === 'inherit' || t.duration == null };
}

/* ---- background presets -------------------------------------------------- */
const BG_SOLIDS = ['#ffffff', '#000000', '#9ca3af', '#facc15', '#fb923c', '#ef4444', '#4ade80', '#22d3ee', '#3b82f6', '#a855f7'];
const BG_GRADIENTS = [
  { name: 'Golden Sanctuary', css: 'linear-gradient(140deg, #f7c873 0%, #b4642f 32%, #5c2144 66%, #180a1c 100%)' },
  { name: 'Ember Dusk', css: 'linear-gradient(135deg, #f59e4c 0%, #b83b52 48%, #2a1230 100%)' },
  { name: 'Cobalt Night', css: 'linear-gradient(135deg, #1b2a6b 0%, #23407e 42%, #0a0f24 100%)' },
  { name: 'Deep Lagoon', css: 'linear-gradient(135deg, #0e7490 0%, #0f766e 48%, #06282c 100%)' },
  { name: 'Rosewood', css: 'linear-gradient(135deg, #e05b8a 0%, #8f2d5e 48%, #2a0c22 100%)' },
  { name: 'Forest Vigil', css: 'linear-gradient(135deg, #4d7c0f 0%, #1f5c3a 48%, #06160f 100%)' },
  { name: 'Amber Haze', css: 'linear-gradient(135deg, #f59e0b 0%, #92400e 55%, #1c0d04 100%)' },
  { name: 'Violet Hour', css: 'linear-gradient(135deg, #7c3aed 0%, #4c1d95 55%, #12061f 100%)' },
  { name: 'Harbor Mist', css: 'linear-gradient(135deg, #94a3b8 0%, #475569 55%, #0f172a 100%)' },
  { name: 'Sanctuary Blue', css: 'linear-gradient(135deg, #3b82f6 0%, #1e3a8a 55%, #050b1f 100%)' },
  { name: 'Crimson Veil', css: 'linear-gradient(135deg, #ef4444 0%, #7f1d1d 55%, #1a0404 100%)' },
  { name: 'Aurora Teal', css: 'linear-gradient(135deg, #22d3ee 0%, #0d9488 48%, #04201f 100%)' },
  { name: 'Midnight Gold', css: 'radial-gradient(120% 120% at 50% 30%, #f6c667 0%, #6b3f1d 34%, #1e1226 70%, #090611 100%)' },
  { name: 'Still Waters', css: 'linear-gradient(160deg, #0b1026, #102a43 45%, #0f4c4c)' },
  { name: 'Dawn Promise', css: 'linear-gradient(140deg, #fde68a 0%, #fb923c 35%, #9d174d 72%, #1f0a1e 100%)' },
  { name: 'Olive Grove', css: 'linear-gradient(135deg, #a3a03a 0%, #4d5a1f 48%, #0d1408 100%)' },
  { name: 'Slate Quiet', css: 'linear-gradient(135deg, #64748b 0%, #334155 55%, #0b1120 100%)' },
  { name: 'Royal Plum', css: 'linear-gradient(135deg, #a855f7 0%, #6d28d9 45%, #1e0a33 100%)' }
];
const BG_FITS = [['inherit', 'Inherit'], ['fit', 'Fit'], ['cover', 'Cover'], ['stretch', 'Stretch']];
const BG_ADJUST = { brightness: 100, contrast: 100, saturation: 100, hue: 0 };
const BG_TABS = [['solid', 'Solid Color'], ['gradient', 'Gradient Background'], ['image', 'Image'], ['video', 'Video'], ['loops', 'Loops']];

let bgTab = 'solid';
let bgBrowsing = null;    /* which media grid is open inside the popover */
let bgMediaCache = null;  /* /api/backgrounds rows, fetched once */
let bgAdjustLive = false; /* an undo snapshot is pending for this slider drag */

function bgAdjustOf(slide) { return { ...BG_ADJUST, ...((slide && slide.bgAdjust) || {}) }; }
function bgAdjustOn(slide) {
  const a = bgAdjustOf(slide);
  return Number(a.brightness) !== 100 || Number(a.contrast) !== 100 ||
    Number(a.saturation) !== 100 || Number(a.hue) !== 0;
}
function bgFilterOf(slide) {
  const a = bgAdjustOf(slide);
  const parts = [];
  if (Number(a.brightness) !== 100) parts.push(`brightness(${a.brightness}%)`);
  if (Number(a.contrast) !== 100) parts.push(`contrast(${a.contrast}%)`);
  if (Number(a.saturation) !== 100) parts.push(`saturate(${a.saturation}%)`);
  if (Number(a.hue)) parts.push(`hue-rotate(${a.hue}deg)`);
  return parts.length ? parts.join(' ') : 'none';
}
function bgFitOf(slide) { return (slide && slide.bgFit) || 'inherit'; }
function bgFitCss(fit) {
  if (fit === 'fit') return 'contain';
  if (fit === 'stretch') return '100% 100%';
  return 'cover';
}
function bgMediaOf(slide) { return (slide && slide.bgMedia) || null; }

function bgShortLabel(slide) {
  const media = bgMediaOf(slide);
  if (media) return media.kind === 'image' ? 'Image' : 'Video';
  const value = String((slide && slide.background) || '');
  if (value.startsWith('#')) return value.toUpperCase();
  if (value.includes('gradient')) return 'Gradient';
  if (value.includes('url(')) return 'Image';
  return 'None';
}

function bgValueLabel(slide) {
  let label = bgShortLabel(slide);
  if (bgPop === 'bg' && bgTab === 'image' && !bgMediaOf(slide)) label = 'No image chosen';
  if (bgPop === 'bg' && bgTab === 'video' && !bgMediaOf(slide)) label = 'No video chosen';
  return label;
}

function renderBgBar() {
  if (!ed) return;
  const slide = currentSlide();
  const t = slide.transition || {};
  const eff = effectiveTransition(slide);
  bgBar.classList.toggle('collapsed', ed.bgCollapsed);
  $('#bgSwatch').style.background = slide.background;
  $('#bgValue').textContent = bgValueLabel(slide);
  $('#adjustValue').textContent = bgAdjustOn(slide) ? 'On' : 'Off';
  const typeLabel = t.type === undefined || t.type === 'inherit' ? 'Inherit' : transitionLabel(eff.type);
  $('#durationValue').textContent = `${typeLabel}, ${eff.duration} ms`;
  $('#applyValue').textContent = bgDestLabel();
  if (!bgPopover.classList.contains('hidden') && bgPop && !bgPopover.contains(document.activeElement)) renderBgPopover();
}

function transitionLabel(type) {
  if (!type || type === 'off') return 'Off';
  if (type === 'inherit') return 'Inherit';
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function renderBgPopover() {
  if (!ed) return;
  const slide = currentSlide();
  if (!slide) return;
  if (bgPop === 'bg') renderBgEditor(slide);
  else if (bgPop === 'adjust') renderAdjustPopover(slide);
  else if (bgPop === 'transition' || bgPop === 'duration') renderTransitionEditor(slide);
  else if (bgPop === 'apply') renderApplyPopover();
}

/* The sliders chip: grayscale / colour filters for an image or video
   background. With nothing to adjust the sliders stay disabled. */
function renderAdjustPopover(slide) {
  bgPopover.className = 'bg-popover bg-adjust';
  const hasMedia = !!bgMediaOf(slide);
  const adjust = bgAdjustOf(slide);
  const rows = [
    ['brightness', 'Brightness', 0, 200, '%'],
    ['contrast', 'Contrast', 0, 200, '%'],
    ['saturation', 'Saturation', 0, 200, '%'],
    ['hue', 'Hue', 0, 360, '°']
  ];
  bgPopover.innerHTML = `
    <div class="bgp-adjust-title">Adjust the background</div>
    ${hasMedia ? '' : '<p class="bgp-adjust-hint">Choose a video or image background to adjust it.</p>'}
    ${rows.map(([key, label, min, max, unit]) => `
      <label class="bgp-slider${hasMedia ? '' : ' disabled'}"><span>${label}</span>
        <input type="range" data-bgp-adjust="${key}" min="${min}" max="${max}" value="${adjust[key]}"${hasMedia ? '' : ' disabled'}>
        <output id="bgpVal-${key}">${adjust[key]}${unit}</output>
      </label>`).join('')}
    <button type="button" class="bgp-reset" data-bgp-reset${hasMedia ? '' : ' disabled'}><svg><use href="#i-reset"/></svg>Reset</button>`;
}

function renderApplyPopover() {
  bgPopover.className = 'bg-popover';
  bgPopover.innerHTML = `<div class="pop-title">APPLIES TO</div><div class="pop-seg">
    <button data-apply-all="this" class="${ed.bgDest === 'this' ? 'active' : ''}" type="button">This slide</button>
    <button data-apply-all="selected" class="${ed.bgDest === 'selected' ? 'active' : ''}" type="button">Selected</button>
    <button data-apply-all="all" class="${ed.bgDest === 'all' ? 'active' : ''}" type="button">All slides</button></div>`;
}

function renderTransitionEditor(slide) {
  const t = slide.transition || {};
  const eff = effectiveTransition(slide);
  bgPopover.className = 'bg-popover bg-transition';
  const options = [
    ['inherit', 'Inherit (Global)'],
    ['off', 'None'],
    ['fade', 'Fade (through black)'],
    ['dissolve', 'Dissolve (crossfade)']
  ];
  const known = t.type === undefined ? 'inherit' : (options.some(([v]) => v === t.type) ? t.type : 'fade');
  bgPopover.innerHTML = `
    <div class="bgp-title">How the background arrives</div>
    ${options.map(([v, label]) => `<label class="bgp-radio"><input type="radio" name="bgTrans" value="${v}"${known === v ? ' checked' : ''}><span>${label}</span></label>`).join('')}
    <div class="bgp-speed"><span>Speed</span>
      <div class="num"><input id="transSpeed" type="number" min="0" step="10" value="${t.duration == null ? '' : eff.duration}" placeholder="Inherit (${eff.duration})"><span>ms</span></div>
    </div>`;
}

function mediaGridHTML(kind) {
  if (!bgMediaCache) return '<div class="bgp-empty">Loading media…</div>';
  const rows = bgMediaCache.filter((bg) => {
    if (kind === 'loops') return !!bg.loop;
    if (kind === 'image') return bg.media_type === 'image';
    return bg.media_type === 'video';
  });
  if (!rows.length) {
    const what = kind === 'loops' ? 'loops' : kind === 'image' ? 'images' : 'videos';
    return `<div class="bgp-empty">No ${what} in the media library yet.</div>`;
  }
  return `<div class="bgp-media-grid">${rows.map((bg) => `
    <button type="button" class="bgp-media-tile" data-bgp-pick="${bg.id}" title="${esc(bg.name || 'Media')}">
      ${bg.media_type === 'video'
        ? `<video src="${esc(bg.url)}" muted preload="metadata" aria-hidden="true"></video><span class="bgp-media-play"><svg><use href="#i-play"/></svg></span>`
        : `<img src="${esc(bg.url)}" alt="" loading="lazy">`}
    </button>`).join('')}</div>`;
}

function renderBgEditor(slide) {
  bgPopover.className = 'bg-popover bg-editor';
  const media = bgMediaOf(slide);
  const fit = bgFitOf(slide);
  const hex = /^#[0-9a-f]{6}$/i.test(String(slide.background || '')) ? slide.background : '#ffffff';
  let body = '';
  if (bgTab === 'solid') {
    body = `
      <div class="bgp-swatch-row">
        <span class="bgp-swatch" id="bgpSwatch" style="background:${esc(slide.background)}"></span>
        <input id="bgpHex" class="bgp-hex" value="${esc(hex)}" spellcheck="false" autocomplete="off" aria-label="Background colour">
        <input id="bgpColor" type="color" value="${esc(hex)}" class="hidden">
      </div>
      <div class="bgp-colors">
        ${BG_SOLIDS.map((c) => `<button type="button" class="bgp-color${String(slide.background).toLowerCase() === c ? ' active' : ''}" data-bgp-color="${c}" style="background:${c}" title="${c}"></button>`).join('')}
        <button type="button" class="bgp-color add" data-bgp-custom title="Custom colour">+</button>
      </div>`;
  } else if (bgTab === 'gradient') {
    const at = BG_GRADIENTS.findIndex((g) => g.css === slide.background);
    body = `
      <div class="bgp-gradients">
        ${BG_GRADIENTS.map((g, i) => `<button type="button" class="bgp-gradient${i === at ? ' active' : ''}" data-bgp-gradient="${i}" style="background:${g.css}" title="${esc(g.name)}"></button>`).join('')}
      </div>
      <div class="bgp-selected">Selected: <b>${at >= 0 ? esc(BG_GRADIENTS[at].name) : 'Custom'}</b></div>`;
  } else if (bgTab === 'image' || bgTab === 'video') {
    const kind = bgTab;
    const picked = media && (media.kind === kind || (kind === 'video' && media.kind === 'loop')) ? media : null;
    body = `
      <div class="bgp-media-actions">
        <button type="button" class="btn${bgBrowsing === kind ? ' active' : ''}" data-bgp-browse="${kind}"><svg><use href="#i-${kind === 'image' ? 'media' : 'video'}"/></svg> Browse Media</button>
        <button type="button" class="btn" data-bgp-local="${kind}"><svg><use href="#i-folder"/></svg> Local Media</button>
      </div>
      <button type="button" class="bgp-clear" data-bgp-clear><svg><use href="#i-x"/></svg> Clear</button>
      <div class="bgp-fit"><span>Fit</span><div class="segmented">
        ${BG_FITS.map(([v, l]) => `<button type="button" data-bgp-fit="${v}" class="${fit === v ? 'active' : ''}">${l}</button>`).join('')}
      </div></div>
      <div class="bgp-picked">${picked ? esc(picked.name || 'Selected media') : ''}</div>
      ${bgBrowsing === kind ? mediaGridHTML(kind) : ''}`;
  } else {
    const loopName = media && media.kind === 'loop' ? media.name : '';
    body = `<div class="bgp-loops"><button type="button" class="btn primary" data-bgp-browse="loops"><svg><use href="#i-infinity"/></svg>Browse Loops</button></div>
      ${loopName ? `<div class="bgp-picked">Selected loop: ${esc(loopName)}</div>` : ''}`;
  }

  bgPopover.innerHTML = `
    <div class="bgp-tabs">${BG_TABS.map(([v, l]) => `<button type="button" class="${bgTab === v ? 'active' : ''}" data-bgp-tab="${v}">${l}</button>`).join('')}</div>
    <div class="bgp-body">${body}</div>
    <div class="bgp-dest">
      <div class="bgp-dest-title">Background changes go to</div>
      <div class="segmented">
        <button type="button" data-bgp-dest="this" class="${ed.bgDest === 'this' ? 'active' : ''}">This Slide</button>
        <button type="button" data-bgp-dest="selected" class="${ed.bgDest === 'selected' ? 'active' : ''}">Selected</button>
        <button type="button" data-bgp-dest="all" class="${ed.bgDest === 'all' ? 'active' : ''}">All Slides</button>
      </div>
      <p class="bgp-dest-hint">Selected uses the marked slides (Ctrl+click to mark).</p>
      <div class="bgp-apply-row">
        <span>Ready to apply to ${bgDestLabel()}</span>
        <button type="button" class="btn primary" data-bgp-apply><svg><use href="#i-check"/></svg>Apply Background</button>
      </div>
    </div>`;
}

function toggleBgPop(kind) {
  if (kind === 'duration') kind = 'transition';
  if (bgPop === kind && !bgPopover.classList.contains('hidden')) {
    bgPop = null;
    bgPopover.className = 'bg-popover hidden';
  } else {
    bgPop = kind;
    bgPopover.className = 'bg-popover';
    renderBgPopover();
  }
}

/* Where background changes go: this slide, the ticked (marked) slides, or
   every slide. "Selected" with nothing ticked falls back to this slide. */
function bgDestLabel() {
  if (!ed) return 'This slide';
  if (ed.bgDest === 'all') return 'All slides';
  if (ed.bgDest === 'selected') {
    const n = bgTargetSlides().length;
    return `Selected (${n})`;
  }
  return 'This slide';
}

function bgTargetSlides() {
  if (!ed) return [];
  if (ed.bgDest === 'all') return ed.deck.slides;
  if (ed.bgDest === 'selected' && ed.markedSlides && ed.markedSlides.size) {
    const picked = ed.deck.slides.filter((s) => ed.markedSlides.has(s.id));
    if (picked.length) return picked;
  }
  const slide = currentSlide();
  return slide ? [slide] : [];
}

function setBgDest(dest) {
  if (!ed) return;
  ed.bgDest = ['this', 'selected', 'all'].includes(dest) ? dest : 'this';
  ed.applyAll = ed.bgDest === 'all'; /* the transition editor still reads this */
  renderBgBar();
  renderSlideList();
  if (bgPop) renderBgPopover();
}

function toggleSlideMark(id) {
  if (!ed) return;
  if (ed.markedSlides.has(id)) ed.markedSlides.delete(id);
  else ed.markedSlides.add(id);
  renderSlideList();
  renderBgBar();
  if (bgPop === 'bg') renderBgPopover();
}

function eachTargetSlide(fn) {
  if (!ed) return;
  bgTargetSlides().forEach(fn);
}

function applyBackgroundValue(css, media) {
  if (!ed) return;
  pushUndo();
  eachTargetSlide((s) => {
    s.background = css;
    if (media !== undefined) s.bgMedia = media ? { ...media } : null;
  });
  renderBgBar(); renderCanvas(); renderSlideList();
  markDirty();
}

function setBackground(color) { applyBackgroundValue(color, null); }

function setBgMedia(media) {
  if (!ed) return;
  pushUndo();
  eachTargetSlide((s) => { s.bgMedia = media ? { ...media } : null; });
  bgBrowsing = null;
  renderBgBar(); renderCanvas(); renderSlideList(); markDirty(); renderBgPopover();
}

function setBgFit(fit) {
  if (!ed) return;
  pushUndo();
  eachTargetSlide((s) => { s.bgFit = fit; });
  renderCanvas(); renderBgPopover(); renderSlideList(); markDirty();
}

function setBgAdjust(key, value, commit) {
  if (!ed) return;
  if (!bgAdjustLive) { pushUndo(); bgAdjustLive = true; }
  eachTargetSlide((s) => { s.bgAdjust = { ...bgAdjustOf(s), [key]: Number(value) }; });
  renderCanvas();
  if (commit) {
    bgAdjustLive = false;
    markDirty();
    renderSlideList();
    paintAdjustChip();
  }
}

function paintAdjustChip() {
  const chip = $('#adjustValue');
  if (chip && ed) chip.textContent = bgAdjustOn(currentSlide()) ? 'On' : 'Off';
}

function resetBgAdjust() {
  if (!ed) return;
  pushUndo();
  eachTargetSlide((s) => { s.bgAdjust = { ...BG_ADJUST }; });
  renderCanvas(); renderBgPopover(); renderSlideList(); markDirty(); paintAdjustChip();
}

function pickLocalBgMedia(kind) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = kind === 'image' ? 'image/*' : 'video/*';
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setBgMedia({ kind, url: reader.result, name: file.name });
    reader.readAsDataURL(file);
  });
  input.click();
}

/* The loops library as a floating overlay panel ("Select Loop from
   Library"): the shipped built-in loops as cards with an ∞ badge, click to
   select, then "Use Selected Media" adopts it on the target slides. */
let loopModalEl = null;
let loopPickId = null;
let loopSortNewest = true;

function closeLoopsModal() {
  if (loopModalEl) loopModalEl.remove();
  loopModalEl = null;
  document.removeEventListener('keydown', onLoopModalKey, true);
}

function onLoopModalKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLoopsModal(); }
}

function paintLoopsModal() {
  if (!loopModalEl) return;
  const rows = (bgMediaCache || []).filter((bg) => bg.builtin || bg.loop);
  const byDate = (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''));
  rows.sort(loopSortNewest ? (a, b) => byDate(b, a) : byDate);
  const grid = loopModalEl.querySelector('.loop-grid');
  grid.innerHTML = rows.length ? rows.map((bg) => `
    <button type="button" class="loop-card${loopPickId === bg.id ? ' on' : ''}" data-loop-pick="${bg.id}">
      <span class="loop-thumb">
        ${bg.media_type === 'video'
          ? `<video src="${esc(bg.url)}" muted preload="metadata"></video>`
          : `<img src="${esc(bg.url)}" alt="" loading="lazy">`}
        <span class="loop-badge"><svg><use href="#i-infinity"/></svg></span>
      </span>
      <span class="loop-name">${esc(bg.name || 'Loop')}</span>
      <span class="loop-label">${bg.builtin ? 'BUILT-IN' : 'LOOP'}</span>
    </button>`).join('')
    : '<div class="bgp-empty">No loops in the library yet.</div>';
  const found = rows.find((bg) => bg.id === loopPickId);
  loopModalEl.querySelector('.loop-picked').textContent = found ? (found.name || '') : '';
  loopModalEl.querySelector('[data-loop-use]').disabled = loopPickId == null;
}

async function openLoopsModal() {
  if (loopModalEl) { closeLoopsModal(); return; }
  if (!bgMediaCache) {
    try {
      const res = await fetch('/api/backgrounds');
      const data = await res.json();
      bgMediaCache = (data.backgrounds || []).filter((bg) => bg && bg.url);
    } catch {
      bgMediaCache = [];
    }
  }
  loopPickId = null;
  loopModalEl = document.createElement('div');
  loopModalEl.className = 'loop-modal';
  loopModalEl.innerHTML = `
    <div class="loop-card-panel" role="dialog" aria-modal="true" aria-label="Select Loop from Library">
      <header class="loop-head">
        <h3>Select Loop from Library</h3>
        <button type="button" class="icon-btn" data-loop-close aria-label="Close"><svg><use href="#i-x"/></svg></button>
      </header>
      <div class="loop-tools">
        <button type="button" class="loop-sort" data-loop-sort><svg><use href="#i-clock"/></svg><span>Newest</span></button>
      </div>
      <div class="loop-grid"></div>
      <footer class="loop-foot">
        <span class="loop-picked"></span>
        <button type="button" class="btn btn-ghost" data-loop-close>Cancel</button>
        <button type="button" class="btn btn-primary" data-loop-use disabled>Use Selected Media</button>
      </footer>
    </div>`;
  document.body.appendChild(loopModalEl);
  document.addEventListener('keydown', onLoopModalKey, true);
  paintLoopsModal();
  loopModalEl.addEventListener('click', (e) => {
    if (e.target === loopModalEl || e.target.closest('[data-loop-close]')) { closeLoopsModal(); return; }
    if (e.target.closest('[data-loop-sort]')) {
      loopSortNewest = !loopSortNewest;
      loopModalEl.querySelector('[data-loop-sort] span').textContent = loopSortNewest ? 'Newest' : 'Oldest';
      paintLoopsModal();
      return;
    }
    const card = e.target.closest('[data-loop-pick]');
    if (card) { loopPickId = Number(card.dataset.loopPick); paintLoopsModal(); return; }
    if (e.target.closest('[data-loop-use]') && loopPickId != null) {
      const bg = (bgMediaCache || []).find((row) => row.id === loopPickId);
      closeLoopsModal();
      if (bg) {
        setBgMedia({
          kind: bg.media_type === 'image' ? 'image' : 'loop',
          url: bg.url,
          name: bg.name
        });
      }
    }
  });
}

async function loadBgMedia() {
  if (bgMediaCache) { renderBgPopover(); return; }
  try {
    const res = await fetch('/api/backgrounds');
    const data = await res.json();
    bgMediaCache = (data.backgrounds || []).filter((bg) => bg && bg.url);
  } catch {
    bgMediaCache = [];
  }
  renderBgPopover();
}

/* The visual background of the editing stage and of present mode. */
function renderStageBg(slide) {
  const layer = $('#stageBg');
  if (!layer) return;
  layer.innerHTML = '';
  layer.style.background = slide.background;
  layer.style.filter = bgFilterOf(slide);
  const media = bgMediaOf(slide);
  if (!media) return;
  if (media.kind === 'image') {
    layer.style.background = `url('${media.url}') center / ${bgFitCss(bgFitOf(slide))} no-repeat`;
    return;
  }
  layer.style.background = '#000';
  const video = document.createElement('video');
  video.src = media.url;
  video.muted = true; video.loop = true; video.autoplay = true; video.playsInline = true;
  video.style.objectFit = bgFitCss(bgFitOf(slide));
  layer.appendChild(video);
}

function bgMediaHTML(slide) {
  const media = bgMediaOf(slide);
  const filter = bgFilterOf(slide);
  if (!media && filter === 'none') return '';
  if (media && media.kind === 'image') {
    return `<div class="present-bg" style="filter:${filter};background:url('${esc(media.url)}') center / ${bgFitCss(bgFitOf(slide))} no-repeat"></div>`;
  }
  if (media) {
    return `<div class="present-bg" style="filter:${filter};background:#000"><video src="${esc(media.url)}" autoplay muted loop playsinline style="object-fit:${bgFitCss(bgFitOf(slide))}"></video></div>`;
  }
  return `<div class="present-bg" style="filter:${filter};background:${esc(slide.background)}"></div>`;
}

function setTransitionType(type) {
  pushUndo();
  const slides = ed.applyAll ? ed.deck.slides : [currentSlide()];
  slides.forEach((s) => { s.transition = { ...(s.transition || {}), type }; });
  if (ed.applyAll) ed.deck.transition.type = type === 'inherit' ? ed.deck.transition.type : type;
  renderBgBar(); markDirty();
}

function setTransitionDuration(ms, inherit) {
  pushUndo();
  const slides = ed.applyAll ? ed.deck.slides : [currentSlide()];
  slides.forEach((s) => { s.transition = { ...(s.transition || {}), duration: inherit ? null : ms }; });
  if (ed.applyAll && !inherit) ed.deck.transition.duration = ms;
  renderBgBar(); markDirty();
}


/* ============================================================
   Stage fitting
   ============================================================ */
function fitStage() {
  if (!ed || editorEl.classList.contains('hidden')) return;
  const availW = Math.max(80, canvasScroll.clientWidth - 48);
  const availH = Math.max(60, canvasScroll.clientHeight - 76);
  const scale = Math.min(availW / 1280, availH / 720, 1);
  stageEl.style.transform = `scale(${scale})`;
  stageWrapEl.style.width = (1280 * scale) + 'px';
  stageWrapEl.style.height = (720 * scale) + 'px';
  ed.scale = scale;
}

/* ============================================================
   Text editing
   ============================================================ */
function getEditingEl() {
  if (!ed || !ed.editId) return null;
  return objectsLayer.querySelector(`.object[data-id="${ed.editId}"] .text-content`);
}
function hasTextSelection() {
  const el = getEditingEl();
  const sel = getSelection();
  return !!(el && sel && sel.rangeCount && !sel.isCollapsed && el.contains(sel.anchorNode));
}
function restoreRange() {
  if (!savedRange) return;
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(savedRange);
}
function startEditing(id, caretRange) {
  if (!ed) return;
  const obj = findObject(id);
  if (!obj || obj.type !== 'text') return;
  if (ed.editId && ed.editId !== id) endEditing();
  ed.selId = id;
  ed.editId = id;
  ed.editSnapshot = { deck: clone(ed.deck), curId: ed.curId };
  ed.editPushed = false;

  $$('.object', objectsLayer).forEach((el) => {
    el.classList.toggle('selected', el.dataset.id === id);
    el.classList.toggle('editing', el.dataset.id === id);
    const c = el.querySelector('.text-content');
    if (c) c.contentEditable = el.dataset.id === id ? 'true' : 'false';
  });
  const el = getEditingEl();
  if (!el) return;
  el.focus();
  const sel = getSelection();
  sel.removeAllRanges();
  if (caretRange) sel.addRange(caretRange);
  else {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    sel.addRange(r);
  }
  savedRange = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  renderInspector();
  updateToolbarStates();
}

function endEditing() {
  if (!ed || !ed.editId) return;
  const el = getEditingEl();
  if (el) {
    const obj = findObject(ed.editId);
    if (obj) obj.html = el.innerHTML;
    el.contentEditable = 'false';
    el.closest('.object')?.classList.remove('editing');
  }
  ed.editId = null;
  savedRange = null;
  ed.editSnapshot = null;
  ed.editPushed = false;
}

function setSelection(id) {
  if (!ed) return;
  if (ed.editId && ed.editId !== id) endEditing();
  ed.selId = id;
  $$('.object', objectsLayer).forEach((el) => el.classList.toggle('selected', el.dataset.id === id));
  renderInspector();
  updateToolbarStates();
}

function onObjectMouseDown(e) {
  if (!ed || e.button !== 0) return;
  const objEl = e.target.closest('.object');
  if (!objEl) {
    if (e.target === objectsLayer || e.target === stageEl) {
      endEditing();
      setSelection(null);
    }
    return;
  }
  const obj = findObject(objEl.dataset.id);
  if (!obj) return;

  if (e.target.closest('.resize-handle')) {
    startResize(e, objEl, obj);
    return;
  }
  // Already editing this object: let the caret behave normally.
  if (ed.editId === obj.id && e.target.closest('.text-content')) return;

  setSelection(obj.id);
  startDrag(e, objEl, obj);
}

function onObjectDblClick(e) {
  if (!ed) return;
  const objEl = e.target.closest('.object');
  if (!objEl) return;
  const obj = findObject(objEl.dataset.id);
  if (!obj) return;
  if (obj.type === 'countdown') { openCountdown(obj.id); return; }
  if (obj.type !== 'text') return;
  let range = null;
  if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(e.clientX, e.clientY);
  startEditing(obj.id, range);
}

function startDrag(e, objEl, obj) {
  e.preventDefault();
  const scale = ed.scale || 1;
  const sx = e.clientX, sy = e.clientY, ox = obj.x, oy = obj.y;
  pushUndo();
  let moved = false;
  const move = (ev) => {
    const dx = (ev.clientX - sx) / scale;
    const dy = (ev.clientY - sy) / scale;
    if (!moved && Math.abs(dx) + Math.abs(dy) > 2) moved = true;
    obj.x = Math.round(clamp(ox + dx, -obj.w + 48, 1280 - 48));
    obj.y = Math.round(clamp(oy + dy, -obj.h + 48, 720 - 48));
    objEl.style.left = obj.x + 'px';
    objEl.style.top = obj.y + 'px';
  };
  const up = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    if (!moved) ed.undo.pop();
    else { markDirty(); refreshThumbs(); }
    updateToolbarStates();
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
}

function startResize(e, objEl, obj) {
  e.preventDefault();
  e.stopPropagation();
  const scale = ed.scale || 1;
  const sx = e.clientX, sy = e.clientY, ow = obj.w, oh = obj.h;
  const ratio = ow / oh;
  pushUndo();
  const move = (ev) => {
    let w = Math.max(60, ow + (ev.clientX - sx) / scale);
    let h = Math.max(36, oh + (ev.clientY - sy) / scale);
    if (obj.type === 'image') h = w / ratio;
    obj.w = Math.round(w);
    obj.h = Math.round(h);
    objEl.style.width = obj.w + 'px';
    objEl.style.height = obj.h + 'px';
  };
  const up = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    markDirty();
    refreshThumbs();
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
}

function onObjectInput(e) {
  const content = e.target.closest('.text-content');
  if (!content || !ed) return;
  const obj = findObject(content.closest('.object').dataset.id);
  if (!obj) return;
  if (!ed.editPushed && ed.editSnapshot) {
    pushSnapshot(ed.editSnapshot);
    ed.editSnapshot = null;
    ed.editPushed = true;
  }
  obj.html = content.innerHTML;
  content.classList.toggle('is-empty', !content.textContent.trim());
  markDirty();
  refreshThumbs();
}

const refreshThumbs = debounce(() => { if (ed) renderSlideList(); }, 450);

/* ============================================================
   Text styling
   ============================================================ */
function applyObjectVisual(obj) {
  const el = objectEl(obj.id);
  if (!el) return;
  const c = el.querySelector('.text-content');
  if (c) c.style.cssText = textStyleCss(obj.style);
  el.style.alignItems = hAlign(obj.style.textAlign);
  el.style.justifyContent = vJustify(obj.style.vAlign);
}

function cssPropName(prop) {
  return prop.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
}

/* Legacy <font> tags carry the same settings as attributes. */
const FONT_TAG_ATTRS = { 'font-size': 'size', 'font-family': 'face', 'color': 'color' };

/* Remove inline style properties from every descendant, unwrapping spans
   left with nothing. Styling a selection wraps it in a span with an inline
   size; without this, that span keeps winning over the box's own font-size
   forever and later Size edits look like they do nothing. */
function stripInlineProps(root, cssProps) {
  const props = [].concat(cssProps);
  root.querySelectorAll('*').forEach((el) => {
    props.forEach((p) => {
      if (el.style) el.style.removeProperty(p);
      const attr = FONT_TAG_ATTRS[p];
      if (attr && el.tagName === 'FONT') el.removeAttribute(attr);
    });
  });
  const all = root.querySelectorAll('*');
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const el = all[i];
    /* a span left with no attributes but an emptied style="" still goes */
    const otherAttrs = [...el.attributes].filter((attr) => attr.name !== 'style');
    if (el.tagName === 'SPAN' && !el.getAttribute('style') && otherAttrs.length === 0 && el.parentNode) {
      el.replaceWith(...el.childNodes);
    }
  }
}

/* Caret/selection position as plain text offsets, so it can be restored
   after the editing element's HTML is rebuilt (whole-box styling). */
function saveSelectionOffsets(root) {
  const sel = getSelection();
  if (!root || !sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.startContainer) || !root.contains(r.endContainer)) return null;
  const offsetOf = (node, offset) => {
    let total = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (n === node) return total + offset;
      total += n.nodeValue.length;
    }
    return total;
  };
  return { start: offsetOf(r.startContainer, r.startOffset), end: offsetOf(r.endContainer, r.endOffset) };
}
function restoreSelectionOffsets(root, saved) {
  if (!root || !saved) return;
  const locate = (target) => {
    let remaining = target;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    let last = null;
    while ((n = walker.nextNode())) {
      last = n;
      if (remaining <= n.nodeValue.length) return { node: n, offset: remaining };
      remaining -= n.nodeValue.length;
    }
    return last ? { node: last, offset: last.nodeValue.length } : null;
  };
  const s = locate(saved.start);
  const e = locate(saved.end);
  if (!s || !e) return;
  const r = document.createRange();
  r.setStart(s.node, s.offset);
  r.setEnd(e.node, e.offset);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  savedRange = r.cloneRange();
}

function selectionCoversAllText(el) {
  let text = '';
  const sel = getSelection();
  if (sel && sel.rangeCount && !sel.isCollapsed && el.contains(sel.anchorNode)) text = sel.getRangeAt(0).toString();
  else if (savedRange && !savedRange.collapsed) text = savedRange.toString();
  else return false;
  return !!el.textContent && text.length >= el.textContent.length;
}

function wrapSelection(cssProp, cssValue) {
  restoreRange();
  const sel = getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  const frag = range.extractContents();
  /* re-styling the same words replaces the old inline value instead of
     nesting a new span around it (which the old one would still override) */
  stripInlineProps(frag, cssProp);
  const span = document.createElement('span');
  span.style.setProperty(cssProp, cssValue);
  span.appendChild(frag);
  range.insertNode(span);
  /* the selection may have sat inside an older span for this same property:
     unwrap it when it only held this text (plus the empty text nodes the
     extraction leaves behind), instead of nesting forever */
  while (span.parentNode && span.parentNode.tagName === 'SPAN'
    && span.parentNode.style.length === 1
    && span.parentNode.style[0] === cssProp
    && [...span.parentNode.childNodes].every((n) => n === span || (n.nodeType === 3 && !n.nodeValue))) {
    span.parentNode.replaceWith(span);
  }
  sel.removeAllRanges();
  const r = document.createRange();
  r.selectNodeContents(span);
  sel.addRange(r);
  savedRange = r.cloneRange();
  return true;
}

/* Whole-box styling: the box style carries the new value and any inline
   copies inside the words are dropped, so the change always shows. */
function applyWholeTextStyle(obj, prop, modelValue) {
  const editingThis = ed.editId === obj.id;
  const el = editingThis ? getEditingEl() : null;
  const saved = el ? saveSelectionOffsets(el) : null;
  const holder = document.createElement('div');
  holder.innerHTML = el ? el.innerHTML : obj.html;
  stripInlineProps(holder, cssPropName(prop));
  obj.style[prop] = modelValue;
  obj.html = holder.innerHTML;
  const live = objectEl(obj.id)?.querySelector('.text-content');
  if (live) live.innerHTML = obj.html;
  applyObjectVisual(obj);
  if (el && saved) restoreSelectionOffsets(getEditingEl(), saved);
}

function applyText(prop, modelValue, cssValue) {
  if (!ed) return;
  const obj = targetTextObj();
  if (!obj) return;
  const el = getEditingEl();
  const editingThis = !!(el && ed.editId === obj.id);
  /* a partial selection keeps the at-caret behaviour; selecting the whole
     box (or just parking the caret in it) styles the box as a whole */
  const partialSelection = editingThis && !selectionCoversAllText(el)
    && (hasTextSelection() || (savedRange && !savedRange.collapsed));
  if (partialSelection) {
    if (!hasTextSelection()) restoreRange();
    if (wrapSelection(cssPropName(prop), cssValue)) obj.html = el.innerHTML;
    else applyWholeTextStyle(obj, prop, modelValue);
  } else {
    applyWholeTextStyle(obj, prop, modelValue);
  }
  markDirty();
  refreshThumbs();
}

function setFontFamily(v) { applyText('fontFamily', v, v); }
function setFontSize(v) { const n = clamp(Number(v) || 64, 8, 240); applyText('fontSize', n, n + 'px'); return n; }
function setLineHeight(v) { const n = clamp(Number(v) || 1.35, 0.5, 4); applyText('lineHeight', n, String(n)); return n; }
function setLetterSpacing(v) { const n = clamp(Number(v) || 0, -10, 40); applyText('letterSpacing', n, n + 'px'); return n; }
function setColor(v) { applyText('color', v, v); $('#textColorHex').textContent = v.toUpperCase(); }
function setCase(v) { applyText('textTransform', v, v); setCaseActive(v); }

/* ------------------------------------------------ installed fonts */
const DECK_FONT_FALLBACK = ['Inter', 'Montserrat', 'Arial', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana', 'Trebuchet MS', 'Segoe UI'];
let deckFontsPromise = null;
function loadDeckFonts() {
  if (!deckFontsPromise) {
    deckFontsPromise = (async () => {
      let families = [];
      try {
        const res = await fetch('/api/fonts/system');
        if (res.ok) families = ((await res.json()).fonts || []).filter(Boolean);
      } catch { /* offline: the fallback list stands */ }
      if (!families.length) families = [...DECK_FONT_FALLBACK];
      try {
        const res = await fetch('/api/fonts');
        if (res.ok) {
          for (const font of (await res.json()).fonts || []) {
            if (font.family && !families.includes(font.family)) families.push(font.family);
          }
        }
      } catch { /* installed fonts only */ }
      return families;
    })();
  }
  return deckFontsPromise;
}

function fillFontSelect(select, families) {
  if (!select) return;
  const current = select.value;
  const all = current && !families.includes(current) ? [current, ...families] : families;
  select.innerHTML = '';
  all.forEach((family) => {
    const opt = document.createElement('option');
    opt.value = family;
    opt.textContent = family;
    opt.style.fontFamily = `'${String(family).replace(/'/g, '')}', sans-serif`;
    select.appendChild(opt);
  });
  if (current) select.value = current;
}

function populateDeckFonts() {
  return loadDeckFonts().then((families) => {
    fillFontSelect($('#fontSelect'), families);
    fillFontSelect($('#cdFontFamily'), families);
    if (ed) {
      renderInspector();
      if (!countdownModal.classList.contains('hidden')) renderCountdownPanel();
    }
  }).catch(() => { /* the selects keep their built-in options */ });
}

function applyAlign(kind, value) {
  const obj = targetTextObj();
  if (!obj) return;
  pushUndo();
  if (kind === 'align') obj.style.textAlign = value;
  else obj.style.vAlign = value;
  applyObjectVisual(obj);
  updateAlignButtons();
  markDirty();
  refreshThumbs();
}

function selectAllInEl(el) {
  const r = document.createRange();
  r.selectNodeContents(el);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

function ensureEditing(obj) {
  if (!obj) return null;
  if (ed.editId !== obj.id) startEditing(obj.id);
  const el = getEditingEl();
  if (el) el.focus();
  return el;
}

function toggleInline(cmd) {
  if (!ed) return;
  const obj = targetTextObj();
  if (!obj) return;
  const el = ensureEditing(obj);
  if (!el) return;
  pushUndo();
  if (!hasTextSelection()) {
    restoreRange();
    selectAllInEl(el);
  }
  document.execCommand(cmd, false, null);
  obj.html = el.innerHTML;
  el.classList.toggle('is-empty', !el.textContent.trim());
  updateInlineButtons();
  markDirty();
  refreshThumbs();
}

/* ============================================================
   Object operations
   ============================================================ */
function selectedObject() {
  return ed && ed.selId ? findObject(ed.selId) : null;
}
function requireObject() {
  const obj = selectedObject();
  if (!obj) { toast('Select an element first'); return null; }
  return obj;
}

function addTextbox() {
  if (!ed) return;
  pushUndo();
  const obj = makeTextObject({
    x: 340, y: 280, w: 600, h: 160,
    style: { fontSize: 40, textAlign: 'left', vAlign: 'top' }
  });
  currentSlide().objects.push(obj);
  ed.selId = obj.id;
  renderCanvas();
  renderInspector();
  startEditing(obj.id);
  markDirty();
  refreshThumbs();
  updateToolbarStates();
}

function duplicateObject() {
  const obj = requireObject();
  if (!obj) return;
  pushUndo();
  const copy = clone(obj);
  copy.id = uid('obj');
  copy.x = clamp(copy.x + 24, 0, 1180);
  copy.y = clamp(copy.y + 24, 0, 660);
  currentSlide().objects.push(copy);
  ed.selId = copy.id;
  ed.editId = null;
  renderCanvas(); renderInspector(); markDirty(); refreshThumbs(); updateToolbarStates();
}

function deleteObject() {
  const obj = requireObject();
  if (!obj) return;
  pushUndo();
  endEditing();
  const slide = currentSlide();
  slide.objects = slide.objects.filter((o) => o.id !== obj.id);
  ed.selId = null;
  renderCanvas(); renderInspector(); markDirty(); refreshThumbs(); updateToolbarStates();
}

function moveObjectZ(dir) {
  const obj = requireObject();
  if (!obj) return;
  const arr = currentSlide().objects;
  const i = arr.findIndex((o) => o.id === obj.id);
  const j = clamp(i + dir, 0, arr.length - 1);
  if (i === j) return;
  pushUndo();
  arr.splice(i, 1);
  arr.splice(j, 0, obj);
  renderCanvas(); markDirty(); refreshThumbs();
}

function bringToFront(back = false) {
  const obj = requireObject();
  if (!obj) return;
  const arr = currentSlide().objects;
  const i = arr.findIndex((o) => o.id === obj.id);
  pushUndo();
  arr.splice(i, 1);
  if (back) arr.unshift(obj); else arr.push(obj);
  renderCanvas(); markDirty(); refreshThumbs();
}

function alignObject(where) {
  const obj = requireObject();
  if (!obj) return;
  pushUndo();
  if (where === 'left') obj.x = 0;
  if (where === 'center') obj.x = Math.round((1280 - obj.w) / 2);
  if (where === 'right') obj.x = 1280 - obj.w;
  if (where === 'top') obj.y = 0;
  if (where === 'middle') obj.y = Math.round((720 - obj.h) / 2);
  if (where === 'bottom') obj.y = 720 - obj.h;
  const el = objectEl(obj.id);
  if (el) { el.style.left = obj.x + 'px'; el.style.top = obj.y + 'px'; }
  markDirty(); refreshThumbs();
}

/* ============================================================
   Slide operations
   ============================================================ */
function selectSlide(id) {
  if (!ed || ed.curId === id) return;
  endEditing();
  ed.curId = id;
  ed.selId = null;
  renderSlideList(); renderCanvas(); renderInspector(); renderBgBar(); updatePager(); updateToolbarStates();
}

function addSlide() {
  if (!ed) return;
  pushUndo();
  endEditing();
  const s = makeSlide();
  const i = currentIndex();
  ed.deck.slides.splice(i + 1, 0, s);
  ed.curId = s.id;
  ed.selId = null;
  renderAll();
  markDirty();
}

function duplicateSlide(id) {
  if (!ed) return;
  const slide = ed.deck.slides.find((s) => s.id === id);
  if (!slide) return;
  pushUndo();
  endEditing();
  const copy = clone(slide);
  copy.id = uid('slide');
  copy.objects.forEach((o) => { o.id = uid('obj'); });
  const i = ed.deck.slides.findIndex((s) => s.id === id);
  ed.deck.slides.splice(i + 1, 0, copy);
  ed.curId = copy.id;
  ed.selId = null;
  renderAll();
  markDirty();
}

function deleteSlide(id) {
  if (!ed) return;
  if (ed.deck.slides.length <= 1) { toast('A deck needs at least one slide'); return; }
  const i = ed.deck.slides.findIndex((s) => s.id === id);
  if (i < 0) return;
  pushUndo();
  endEditing();
  ed.deck.slides.splice(i, 1);
  ed.markedSlides.delete(id);
  if (ed.curId === id) ed.curId = ed.deck.slides[Math.min(i, ed.deck.slides.length - 1)].id;
  ed.selId = null;
  renderAll();
  markDirty();
}

function goSlide(delta) {
  if (!ed) return;
  const i = clamp(currentIndex() + delta, 0, ed.deck.slides.length - 1);
  if (i === currentIndex()) return;
  selectSlide(ed.deck.slides[i].id);
}

function updatePager() {
  if (!ed) return;
  const n = ed.deck.slides.length;
  $('#pagerLabel').textContent = `${currentIndex() + 1} / ${n}`;
  $('#prevSlide').disabled = currentIndex() === 0;
  $('#nextSlide').disabled = currentIndex() === n - 1;
}

function updateToolbarStates() {
  if (!ed) return;
  $('#undoBtn').disabled = !ed.undo.length;
  $('#redoBtn').disabled = !ed.redo.length;
  const has = !!ed.selId;
  ['dupObjBtn', 'frontObjBtn', 'backObjBtn', 'alignObjLeft', 'alignObjCenter', 'alignObjRight',
   'alignObjTop', 'alignObjMiddle', 'alignObjBottom', 'objUpBtn', 'objDownBtn', 'delObjBtn',
   'inspObjUp', 'inspObjDown'].forEach((id) => { const el = $('#' + id); if (el) el.disabled = !has; });
}

/* ============================================================
   Scripture
   ============================================================ */

const SCRIPTURE_BOOKS = [
  ['Genesis', 'GEN', 50, 'old'], ['Exodus', 'EXOD', 40, 'old'], ['Leviticus', 'LEV', 27, 'old'],
  ['Numbers', 'NUM', 36, 'old'], ['Deuteronomy', 'DEUT', 34, 'old'], ['Joshua', 'JOSH', 24, 'old'],
  ['Judges', 'JUDG', 21, 'old'], ['Ruth', 'RUTH', 4, 'old'], ['1 Samuel', '1SAM', 31, 'old'],
  ['2 Samuel', '2SAM', 24, 'old'], ['1 Kings', '1KGS', 22, 'old'], ['2 Kings', '2KGS', 25, 'old'],
  ['1 Chronicles', '1CHR', 29, 'old'], ['2 Chronicles', '2CHR', 36, 'old'], ['Ezra', 'EZRA', 10, 'old'],
  ['Nehemiah', 'NEH', 13, 'old'], ['Esther', 'ESTH', 10, 'old'], ['Job', 'JOB', 42, 'old'],
  ['Psalms', 'PS', 150, 'old'], ['Proverbs', 'PROV', 31, 'old'], ['Ecclesiastes', 'ECCL', 12, 'old'],
  ['Song of Solomon', 'SONG', 8, 'old'], ['Isaiah', 'ISA', 66, 'old'], ['Jeremiah', 'JER', 52, 'old'],
  ['Lamentations', 'LAM', 5, 'old'], ['Ezekiel', 'EZEK', 48, 'old'], ['Daniel', 'DAN', 12, 'old'],
  ['Hosea', 'HOS', 14, 'old'], ['Joel', 'JOEL', 3, 'old'], ['Amos', 'AMOS', 9, 'old'],
  ['Obadiah', 'OBAD', 1, 'old'], ['Jonah', 'JONAH', 4, 'old'], ['Micah', 'MIC', 7, 'old'],
  ['Nahum', 'NAH', 3, 'old'], ['Habakkuk', 'HAB', 3, 'old'], ['Zephaniah', 'ZEPH', 3, 'old'],
  ['Haggai', 'HAG', 2, 'old'], ['Zechariah', 'ZECH', 14, 'old'], ['Malachi', 'MAL', 4, 'old'],
  ['Matthew', 'MATT', 28, 'new'], ['Mark', 'MARK', 16, 'new'], ['Luke', 'LUKE', 24, 'new'],
  ['John', 'JOHN', 21, 'new'], ['Acts', 'ACTS', 28, 'new'], ['Romans', 'ROM', 16, 'new'],
  ['1 Corinthians', '1COR', 16, 'new'], ['2 Corinthians', '2COR', 13, 'new'], ['Galatians', 'GAL', 6, 'new'],
  ['Ephesians', 'EPH', 6, 'new'], ['Philippians', 'PHIL', 4, 'new'], ['Colossians', 'COL', 4, 'new'],
  ['1 Thessalonians', '1THESS', 5, 'new'], ['2 Thessalonians', '2THESS', 3, 'new'], ['1 Timothy', '1TIM', 6, 'new'],
  ['2 Timothy', '2TIM', 4, 'new'], ['Titus', 'TITUS', 3, 'new'], ['Philemon', 'PHILEM', 1, 'new'],
  ['Hebrews', 'HEB', 13, 'new'], ['James', 'JAS', 5, 'new'], ['1 Peter', '1PET', 5, 'new'],
  ['2 Peter', '2PET', 3, 'new'], ['1 John', '1JOHN', 5, 'new'], ['2 John', '2JOHN', 1, 'new'],
  ['3 John', '3JOHN', 1, 'new'], ['Jude', 'JUDE', 1, 'new'], ['Revelation', 'REV', 22, 'new']
];


/* Compact Insert Scripture panel: a reference, a version and two options. */
function scriptureBooks() {
  return SCRIPTURE_BOOKS.map(([name, abbr, chapters, testament]) => ({ name, abbr, chapters, testament }));
}

function findScriptureBook(token) {
  token = String(token || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!token) return null;
  const books = scriptureBooks();
  const exact = books.find((b) => b.name.toLowerCase() === token || b.abbr.toLowerCase() === token);
  if (exact) return exact;
  const starts = books.filter((b) => b.name.toLowerCase().startsWith(token));
  if (starts.length) return starts[0];
  return books.find((b) => b.name.toLowerCase().includes(token)) || null;
}

function parseScriptureReference(input) {
  const text = String(input || '').trim().replace(/\s+/g, ' ');
  if (!text) return null;
  const m = text.match(/^(.*?)\s*(\d+)\s*(?:[:.]\s*(\d+)(?:\s*-\s*(\d+))?)?$/);
  if (!m) {
    const b = findScriptureBook(text);
    return b ? { book: b.name, chapter: 1, verse: null, verseEnd: null } : null;
  }
  const b = findScriptureBook(m[1]);
  if (!b) return null;
  const chapter = clamp(Number(m[2]), 1, b.chapters);
  const verse = m[3] ? Number(m[3]) : null;
  let verseEnd = m[4] ? Number(m[4]) : verse;
  if (verse && verseEnd < verse) verseEnd = verse;
  return { book: b.name, chapter, verse, verseEnd };
}

function scriptureRefLabel(ref) {
  let label = `${ref.book} ${ref.chapter}`;
  if (ref.verse) label += `:${ref.verse}${ref.verseEnd && ref.verseEnd !== ref.verse ? `-${ref.verseEnd}` : ''}`;
  return label;
}

/* Every Bible translation comes from the app's own imported library - the
   same database the Scripture tab and the import screen use. Nothing here
   keeps its own list, so an import shows up on the next open. */
async function loadScriptureVersions() {
  const select = $('#scriptureVersion');
  if (!select) return;
  const current = select.value;
  select.disabled = true;
  try {
    const data = await apiJson('/api/bible/versions');
    const seen = new Set();
    const versions = (data.versions || []).filter((v) => {
      const code = String(v.code || '').toLowerCase();
      if (!code || seen.has(code)) return false;
      seen.add(code);
      return true;
    });
    select.innerHTML = versions.length
      ? versions.map((v) => `<option value="${esc(v.code)}">${esc(v.code)} - ${esc(v.name)}</option>`).join('')
      : '<option value="">No Bible imported yet</option>';
    if (versions.some((v) => v.code === current)) select.value = current;
  } catch (error) {
    select.innerHTML = '<option value="">Could not load Bible versions</option>';
  } finally {
    select.disabled = false;
  }
}

function openScripture() {
  scriptureModal.classList.remove('hidden');
  $('#scriptureError').classList.add('hidden');
  loadScriptureVersions(); /* the live imported library, never a cached list */
  setTimeout(() => $('#scriptureReference').focus(), 30);
}

function closeScripture() {
  scriptureModal.classList.add('hidden');
}

/* The passage comes from the selected imported translation through the
   app's own lookup API (the external bible-api.com service is gone). */
async function fetchScriptureVerses(ref, version) {
  const params = new URLSearchParams({ ref: scriptureRefLabel(ref) });
  if (version) params.set('version', version);
  const data = await apiJson(`/api/bible/lookup?${params}`);
  const verses = [];
  (data.groups || []).forEach((group) => {
    (group.verses || []).forEach((verse) => {
      verses.push({
        v: Number(verse.verse),
        t: String(verse.text || '').replace(/\s+/g, ' ').trim(),
      });
    });
  });
  return { verses, version: (data.version && data.version.code) || version || '' };
}

function scriptureSlidesFromVerses(ref, verses, versionCode) {
  const short = String(versionCode || '').toUpperCase();
  const perVerse = $('#scripturePerVerse').checked;
  const withRef = $('#scriptureIncludeRef').checked;
  const baseStyle = {
    fontSize: 46, lineHeight: 1.35, textAlign: 'center', vAlign: 'middle',
    color: '#1b2030', fontFamily: 'Inter'
  };
  if (perVerse) {
    return verses.map((v) => makeSlide({
      objects: [makeTextObject({
        x: 110, y: 150, w: 1060, h: 420,
        html: `<div class="verse">${esc(v.t)}</div>${withRef ? `<div class="verse-ref">${esc(ref.book)} ${ref.chapter}:${v.v} · ${esc(short)}</div>` : ''}`,
        style: baseStyle
      })]
    }));
  }
  const html = verses.map((v) => `<div class="verse">${esc(v.t)}</div>`).join('')
    + (withRef ? `<div class="verse-ref">${esc(scriptureRefLabel(ref))} · ${esc(short)}</div>` : '');
  return [makeSlide({
    objects: [makeTextObject({ x: 110, y: 120, w: 1060, h: 480, html, style: baseStyle })]
  })];
}

async function insertScripture() {
  if (!ed) { toast('Open a deck first'); return; }
  const errEl = $('#scriptureError');
  errEl.classList.add('hidden');
  const ref = parseScriptureReference($('#scriptureReference').value);
  if (!ref) {
    errEl.textContent = 'Enter a reference like John 3:16 or John 3:16-17.';
    errEl.classList.remove('hidden');
    return;
  }
  const btn = $('#insertScripture');
  btn.disabled = true;
  try {
    const found = await fetchScriptureVerses(ref, $('#scriptureVersion').value);
    let verses = found.verses;
    if (ref.verse) verses = verses.filter((v) => v.v >= ref.verse && v.v <= (ref.verseEnd || ref.verse));
    if (!verses.length) throw new Error('No verses found for that reference.');
    const slides = scriptureSlidesFromVerses(ref, verses, found.version);
    pushUndo();
    endEditing();
    ed.deck.slides.splice(currentIndex() + 1, 0, ...slides);
    ed.curId = slides[0].id;
    ed.selId = null;
    renderAll();
    markDirty();
    closeScripture();
    toast(`${slides.length} slide${slides.length === 1 ? '' : 's'} added`);
  } catch (e) {
    errEl.textContent = (e && e.message)
      ? `Could not load that passage: ${e.message}`
      : 'Could not load that passage. Check the reference and the selected Bible.';
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
}

function bindScriptureUI() {
  $('#closeScripture').addEventListener('click', closeScripture);
  $('#cancelScripture').addEventListener('click', closeScripture);
  $('#insertScripture').addEventListener('click', insertScripture);
  $('#scriptureReference').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); insertScripture(); }
  });
  scriptureModal.addEventListener('click', (e) => { if (e.target === scriptureModal) closeScripture(); });
}

/* ============================================================
   Countdown panel
   ============================================================ */
const CD_TEMPLATES_KEY = 'slides.countdownTemplates.v1';
let cdTemplates = loadCdTemplates();
let cdEditId = null;
let cdEditTarget = 'time';
let cdPendingSnapshot = null;
let cdTemplateSel = '';

function loadCdTemplates() {
  try {
    const raw = localStorage.getItem(CD_TEMPLATES_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function persistCdTemplates() {
  try { localStorage.setItem(CD_TEMPLATES_KEY, JSON.stringify(cdTemplates)); } catch { /* ignore */ }
}
function cdObj() {
  if (!ed || !cdEditId) return null;
  const slide = currentSlide();
  return slide ? slide.objects.find((o) => o.id === cdEditId && o.type === 'countdown') : null;
}
function openCountdown(id) {
  if (!ed) return;
  const sel = selectedObject();
  let obj = id ? findObject(id) : (sel && sel.type === 'countdown' ? sel : null);
  if (!obj) {
    pushUndo();
    obj = makeCountdown();
    currentSlide().objects.push(obj);
    ed.selId = obj.id;
    renderCanvas();
    refreshThumbs();
    markDirty();
    updateToolbarStates();
  }
  cdEditId = obj.id;
  cdEditTarget = 'time';
  cdTemplateSel = '';
  cdPendingSnapshot = null;
  buildCdSwatches();
  renderCountdownPanel();
  countdownModal.classList.remove('hidden');
}
function closeCountdown() {
  countdownModal.classList.add('hidden');
  cdEditId = null;
  cdPendingSnapshot = null;
}
function buildCdSwatches() {
  const textWrap = $('#cdTextColors');
  if (!textWrap.dataset.built) {
    textWrap.insertAdjacentHTML('beforeend', CD_TEXT_COLORS.map((c) => `<button class="cd-swatch" data-cdcolor="text" data-color="${c}" style="background:${c}" type="button"></button>`).join('') + '<button class="cd-swatch add" data-cdcolor-custom="text" type="button">+</button>');
    textWrap.dataset.built = '1';
  }
  const glowWrap = $('#cdGlowColors');
  if (!glowWrap.dataset.built) {
    glowWrap.insertAdjacentHTML('beforeend', CD_GLOW_COLORS.map((c) => `<button class="cd-swatch" data-cdcolor="glow" data-color="${c}" style="background:${c}" type="button"></button>`).join('') + '<button class="cd-swatch add" data-cdcolor-custom="glow" type="button">+</button>');
    glowWrap.dataset.built = '1';
  }
  const colorGrid = $('#cdBgColors');
  if (!colorGrid.dataset.built) {
    colorGrid.innerHTML = CD_BG_COLORS.map((c) => `<button class="cd-bg-swatch" data-cdbg="${c}" style="background:${c}" type="button"></button>`).join('');
    colorGrid.dataset.built = '1';
  }
  const gradGrid = $('#cdBgGradients');
  if (!gradGrid.dataset.built) {
    gradGrid.innerHTML = CD_BG_GRADIENTS.map((g) => `<button class="cd-bg-swatch" data-cdbg="${g}" style="background:${g}" type="button"></button>`).join('');
    gradGrid.dataset.built = '1';
  }
}
function renderCountdownPanel() {
  const obj = cdObj();
  if (!obj) return;
  $$('#cdTimerMode [data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === obj.timerMode));
  $('#cdModeInfo').textContent = CD_MODE_INFO[obj.timerMode] || '';
  $('#cdDurationBlock').classList.toggle('hidden', obj.timerMode !== 'duration');
  $('#cdTargetBlock').classList.toggle('hidden', obj.timerMode !== 'target');
  $('#cdMin').value = Math.floor((Number(obj.duration) || 0) / 60);
  $('#cdSec').value = (Number(obj.duration) || 0) % 60;
  $('#cdTargetTime').value = obj.target || '13:00';
  $('#cdOvertime').checked = !!obj.overtime;
  $$('#cdShowOn [data-show]').forEach((b) => b.classList.toggle('active', b.dataset.show === obj.showOn));
  $('#cdShowInfo').textContent = CD_SHOW_INFO[obj.showOn] || '';

  $('#cdTitleInput').value = obj.title || '';
  $('#cdSubtitleInput').value = obj.subtitle || '';
  const fs = { title: 67, time: 267, subtitle: 42, ...(obj.fontSizes || {}) };
  $('#cdTitleSize').value = fs.title;
  $('#cdTimeSize').value = fs.time;
  $('#cdSubSize').value = fs.subtitle;
  $('#cdTitleSizeVal').textContent = fs.title + 'px';
  $('#cdTimeSizeVal').textContent = fs.time + 'px';
  $('#cdSubSizeVal').textContent = fs.subtitle + 'px';

  $$('#cdEditing [data-edit]').forEach((b) => b.classList.toggle('active', b.dataset.edit === cdEditTarget));
  const line = { ...makeCdLine(), ...((obj.design || {})[cdEditTarget] || {}) };
  $('#cdEditTitle').textContent = cdEditTarget === 'subtitle' ? 'Subtext' : cdEditTarget.charAt(0).toUpperCase() + cdEditTarget.slice(1);
  $('#cdFontFamily').value = line.fontFamily;
  $('#cdSpacing').value = Math.round(line.spacing * 100);
  $('#cdTop').value = Math.round(line.top * 100);
  $('#cdBottom').value = Math.round(line.bottom * 100);
  $('#cdSpacingVal').textContent = line.spacing.toFixed(2) + 'em';
  $('#cdTopVal').textContent = line.top.toFixed(2) + 'em';
  $('#cdBottomVal').textContent = line.bottom.toFixed(2) + 'em';
  $('#cdTextColorDot').style.background = line.color;
  $('#cdTextColorHex').textContent = line.color.toLowerCase();
  $$('#cdTextColors [data-cdcolor="text"]').forEach((s) => s.classList.toggle('active', s.dataset.color.toLowerCase() === line.color.toLowerCase()));
  $('#cdGlow').checked = !!line.glow;
  $('#cdGlowOpts').classList.toggle('hidden', !line.glow);
  $$('#cdStrength [data-strength]').forEach((b) => b.classList.toggle('active', b.dataset.strength === line.strength));
  $('#cdGlowColorDot').style.background = line.glowColor;
  $('#cdGlowColorHex').textContent = line.glowColor.toLowerCase();
  $$('#cdGlowColors [data-cdcolor="glow"]').forEach((s) => s.classList.toggle('active', s.dataset.color.toLowerCase() === line.glowColor.toLowerCase()));
  $('#cdPositionVal').textContent = `${line.x}%, ${line.y >= 0 ? '+' : ''}${line.y}%`;
  $$('#cdAlign [data-align]').forEach((b) => b.classList.toggle('active', b.dataset.align === line.align));

  const sel = $('#cdTemplateSelect');
  sel.innerHTML = '<option value="">Select a template</option>' + cdTemplates.map((t, i) => `<option value="${i}">${esc(t.name)}</option>`).join('');
  sel.value = cdTemplateSel;
  $('#cdTemplateNote').textContent = cdTemplates.length
    ? `${cdTemplates.length} saved countdown template${cdTemplates.length === 1 ? '' : 's'}.`
    : 'No saved countdown templates yet.';

  const src = (obj.background && obj.background.source) || 'gradient';
  $$('#cdBgSource [data-src]').forEach((b) => b.classList.toggle('active', b.dataset.src === src));
  $('#cdBgColors').classList.toggle('hidden', src !== 'color');
  $('#cdBgGradients').classList.toggle('hidden', !(src === 'gradient' || src === 'library'));
  $('#cdBgInfo').textContent = CD_BG_INFO[src] || '';
  const bgVal = (obj.background && obj.background.value) || '';
  $$('#cdBgColors [data-cdbg], #cdBgGradients [data-cdbg]').forEach((s) => s.classList.toggle('active', s.dataset.cdbg === bgVal));
}
function applyCd(fn) {
  const obj = cdObj();
  if (!obj) return;
  if (fn) fn(obj);
  renderCanvas();
  refreshThumbs();
  markDirty();
}
function pickCdColor(kind) {
  const obj = cdObj();
  if (!obj) return;
  const line = { ...makeCdLine(), ...((obj.design || {})[cdEditTarget] || {}) };
  const inp = document.createElement('input');
  inp.type = 'color';
  inp.value = kind === 'text' ? line.color : line.glowColor;
  inp.style.cssText = 'position:fixed;left:-9999px;top:0;';
  document.body.appendChild(inp);
  let pushed = false;
  inp.addEventListener('input', () => {
    if (!pushed) { pushUndo(); pushed = true; }
    applyCd((o) => {
      if (kind === 'text') o.design[cdEditTarget].color = inp.value;
      else o.design[cdEditTarget].glowColor = inp.value;
    });
    renderCountdownPanel();
  });
  inp.addEventListener('change', () => inp.remove());
  inp.click();
}
function saveCdTemplate() {
  const obj = cdObj();
  if (!obj) return;
  const name = $('#cdTemplateName').value.trim();
  if (!name) { toast('Name the template first'); $('#cdTemplateName').focus(); return; }
  cdTemplates.push({ name, design: clone(obj.design), fontSizes: clone(obj.fontSizes) });
  persistCdTemplates();
  cdTemplateSel = String(cdTemplates.length - 1);
  $('#cdTemplateName').value = '';
  renderCountdownPanel();
  toast('Countdown template saved');
}
function deleteCdTemplate() {
  const i = Number($('#cdTemplateSelect').value);
  if ($('#cdTemplateSelect').value === '' || Number.isNaN(i) || !cdTemplates[i]) { toast('Select a template first'); return; }
  cdTemplates.splice(i, 1);
  persistCdTemplates();
  cdTemplateSel = '';
  renderCountdownPanel();
  toast('Template deleted');
}
function onCountdownClick(e) {
  const tab = e.target.closest('[data-cdtab]');
  if (tab) {
    $$('.cd-tab', countdownModal).forEach((t) => t.classList.toggle('active', t === tab));
    $$('.cd-panel', countdownModal).forEach((p) => p.classList.toggle('hidden', p.id !== 'cdPanel' + tab.dataset.cdtab.charAt(0).toUpperCase() + tab.dataset.cdtab.slice(1)));
    return;
  }
  const modeBtn = e.target.closest('#cdTimerMode [data-mode]');
  if (modeBtn) {
    pushUndo();
    applyCd((o) => { o.timerMode = modeBtn.dataset.mode; });
    renderCountdownPanel();
    return;
  }
  const quick = e.target.closest('#cdQuick [data-quick]');
  if (quick) {
    pushUndo();
    applyCd((o) => { o.duration = Number(quick.dataset.quick); });
    renderCountdownPanel();
    return;
  }
  const show = e.target.closest('#cdShowOn [data-show]');
  if (show) {
    pushUndo();
    applyCd((o) => { o.showOn = show.dataset.show; });
    renderCountdownPanel();
    return;
  }
  const edit = e.target.closest('#cdEditing [data-edit]');
  if (edit) { cdEditTarget = edit.dataset.edit; renderCountdownPanel(); return; }
  const strength = e.target.closest('#cdStrength [data-strength]');
  if (strength) {
    pushUndo();
    applyCd((o) => { o.design[cdEditTarget].strength = strength.dataset.strength; });
    renderCountdownPanel();
    return;
  }
  const align = e.target.closest('#cdAlign [data-align]');
  if (align) {
    pushUndo();
    applyCd((o) => { o.design[cdEditTarget].align = align.dataset.align; });
    renderCountdownPanel();
    return;
  }
  const swatch = e.target.closest('[data-cdcolor]');
  if (swatch) {
    pushUndo();
    const kind = swatch.dataset.cdcolor;
    applyCd((o) => {
      if (kind === 'text') o.design[cdEditTarget].color = swatch.dataset.color;
      else o.design[cdEditTarget].glowColor = swatch.dataset.color;
    });
    renderCountdownPanel();
    return;
  }
  const custom = e.target.closest('[data-cdcolor-custom]');
  if (custom) { pickCdColor(custom.dataset.cdcolorCustom); return; }
  const src = e.target.closest('#cdBgSource [data-src]');
  if (src) {
    pushUndo();
    applyCd((o) => { o.background = { ...(o.background || {}), source: src.dataset.src }; });
    renderCountdownPanel();
    return;
  }
  const bg = e.target.closest('[data-cdbg]');
  if (bg) {
    pushUndo();
    const isColor = bg.dataset.cdbg.startsWith('#');
    applyCd((o) => { o.background = { source: isColor ? 'color' : 'gradient', value: bg.dataset.cdbg }; });
    renderCountdownPanel();
    return;
  }
  if (e.target.closest('#cdResetPosition')) {
    pushUndo();
    applyCd((o) => { o.design[cdEditTarget].x = 0; o.design[cdEditTarget].y = 7; });
    renderCountdownPanel();
    return;
  }
  if (e.target.closest('#cdTemplateSave')) { saveCdTemplate(); return; }
  if (e.target.closest('#cdTemplateDelete')) { deleteCdTemplate(); }
}
function onCountdownInput(e) {
  const t = e.target;
  if (!cdObj()) return;
  switch (t.id) {
    case 'cdMin':
    case 'cdSec': {
      const min = clamp(Number($('#cdMin').value) || 0, 0, 99);
      const sec = clamp(Number($('#cdSec').value) || 0, 0, 59);
      applyCd((o) => { o.duration = min * 60 + sec; });
      break;
    }
    case 'cdTargetTime':
      applyCd((o) => { o.target = t.value || '13:00'; });
      break;
    case 'cdTitleInput':
      applyCd((o) => { o.title = t.value; });
      break;
    case 'cdSubtitleInput':
      applyCd((o) => { o.subtitle = t.value; });
      break;
    case 'cdTitleSize':
      $('#cdTitleSizeVal').textContent = t.value + 'px';
      applyCd((o) => { o.fontSizes.title = Number(t.value); });
      break;
    case 'cdTimeSize':
      $('#cdTimeSizeVal').textContent = t.value + 'px';
      applyCd((o) => { o.fontSizes.time = Number(t.value); });
      break;
    case 'cdSubSize':
      $('#cdSubSizeVal').textContent = t.value + 'px';
      applyCd((o) => { o.fontSizes.subtitle = Number(t.value); });
      break;
    case 'cdFontFamily':
      applyCd((o) => { o.design[cdEditTarget].fontFamily = t.value; });
      break;
    case 'cdSpacing':
      $('#cdSpacingVal').textContent = (Number(t.value) / 100).toFixed(2) + 'em';
      applyCd((o) => { o.design[cdEditTarget].spacing = Number(t.value) / 100; });
      break;
    case 'cdTop':
      $('#cdTopVal').textContent = (Number(t.value) / 100).toFixed(2) + 'em';
      applyCd((o) => { o.design[cdEditTarget].top = Number(t.value) / 100; });
      break;
    case 'cdBottom':
      $('#cdBottomVal').textContent = (Number(t.value) / 100).toFixed(2) + 'em';
      applyCd((o) => { o.design[cdEditTarget].bottom = Number(t.value) / 100; });
      break;
    case 'cdGlow':
      applyCd((o) => { o.design[cdEditTarget].glow = t.checked; });
      $('#cdGlowOpts').classList.toggle('hidden', !t.checked);
      break;
    case 'cdOvertime':
      applyCd((o) => { o.overtime = t.checked; });
      break;
    case 'cdTemplateSelect':
      cdTemplateSel = t.value;
      if (cdTemplateSel !== '') {
        const tmpl = cdTemplates[Number(cdTemplateSel)];
        if (tmpl) {
          applyCd((o) => {
            o.design = clone(tmpl.design);
            if (tmpl.fontSizes) o.fontSizes = clone(tmpl.fontSizes);
          });
        }
      }
      renderCountdownPanel();
      break;
    default:
      break;
  }
}

/* ============================================================
   Animations
   ============================================================ */
function animDuration(cfg) {
  const custom = parseFloat(cfg.custom);
  if (!Number.isNaN(custom) && custom > 0) return custom;
  return SPEED_SECONDS[cfg.speed] || 0.6;
}

function splitTextNodes(el, mode, cls) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  let idx = 0;
  nodes.forEach((node) => {
    const text = node.nodeValue;
    if (!text || !text.trim()) return;
    const frag = document.createDocumentFragment();
    const parts = mode === 'word' ? text.split(/(\s+)/) : Array.from(text);
    parts.forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
      const span = document.createElement('span');
      span.className = cls || (mode === 'word' ? 'anim-word' : 'anim-char');
      span.textContent = part;
      span.style.setProperty('--delay', (idx * (mode === 'word' ? 0.06 : 0.02)).toFixed(2) + 's');
      idx++;
      frag.appendChild(span);
    });
    node.parentNode.replaceChild(frag, node);
  });
}

function applyAnimation(objEl, cfg, opts = {}) {
  if (!cfg || !cfg.effect || cfg.effect === 'none') return () => {};
  const effect = cfg.effect;
  const dur = animDuration(cfg);
  const play = cfg.play || 'once';
  const target = objEl.querySelector('.text-content') || objEl;
  const split = SPLIT_EFFECTS.includes(effect);

  if (split) {
    const original = target.innerHTML;
    const mode = effect === 'type-on' || effect === 'character-cascade' ? 'char' : 'word';
    const cls = effect === 'line-reveal' ? 'anim-line' : mode === 'word' ? 'anim-word' : 'anim-char';
    splitTextNodes(target, mode, cls);
    target.classList.add('anim-' + effect);
    target.querySelectorAll('.' + cls).forEach((p) => {
      p.style.animationDuration = dur + 's';
      p.style.animationIterationCount = play === 'loop' ? 'infinite' : play === 'alternate' ? '2' : '1';
      p.style.animationDirection = play === 'alternate' ? 'alternate' : 'normal';
    });
    let done = false;
    const clean = () => {
      if (done) return;
      done = true;
      target.classList.remove('anim-' + effect);
      target.innerHTML = original;
    };
    if (!(opts.persist && play === 'loop')) setTimeout(clean, dur * 1000 + 220);
    return clean;
  }

  objEl.classList.add('anim', 'anim-' + effect);
  objEl.style.setProperty('--dur', dur + 's');
  objEl.style.animationIterationCount = play === 'loop' ? 'infinite' : play === 'alternate' ? '2' : '1';
  objEl.style.animationDirection = play === 'alternate' ? 'alternate' : 'normal';
  let done = false;
  const clean = () => {
    if (done) return;
    done = true;
    objEl.classList.remove('anim', 'anim-' + effect);
    objEl.style.animationIterationCount = '';
    objEl.style.animationDirection = '';
  };
  if (!(opts.persist && play === 'loop')) setTimeout(clean, dur * 1000 + 220);
  return clean;
}

function currentAnimCfg() {
  const slide = currentSlide();
  return slide.animation[slide.animation.mode];
}

function previewEffect(effect) {
  if (!ed) return;
  const obj = targetTextObj();
  if (!obj) return;
  const el = objectEl(obj.id);
  if (!el) return;
  if (previewCleanup) { previewCleanup(); previewCleanup = null; }
  const cfg = { ...currentAnimCfg(), effect };
  previewCleanup = applyAnimation(el, cfg, { persist: false });
}

/* ============================================================
   Present mode
   ============================================================ */
function startPresent() {
  if (!ed) return;
  presentState = { index: currentIndex(), timer: null, busy: false };
  presentOverlay.classList.remove('hidden');
  renderPresent();
  if (presentOverlay.requestFullscreen) {
    presentOverlay.requestFullscreen().catch(() => {});
  }
}

function exitPresent(fromFullscreen = false) {
  if (!presentState) return;
  clearTimeout(presentState.timer);
  presentState = null;
  presentOverlay.classList.add('hidden');
  presentStage.innerHTML = '';
  if (!fromFullscreen && document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

function presentGo(delta) {
  if (!presentState || !ed || presentState.busy) return;
  const nextIndex = presentState.index + delta;
  if (nextIndex < 0 || nextIndex >= ed.deck.slides.length) return;
  const slide = ed.deck.slides[presentState.index];
  const outCfg = slide.animation.out;
  const currentObjects = $$('.present-slide .object');
  if (outCfg && outCfg.effect !== 'none' && currentObjects.length) {
    presentState.busy = true;
    currentObjects.forEach((el) => applyAnimation(el, outCfg, { persist: false }));
    setTimeout(() => {
      if (!presentState) return;
      presentState.busy = false;
      presentState.index = nextIndex;
      renderPresent();
    }, animDuration(outCfg) * 1000 + 80);
  } else {
    presentState.index = nextIndex;
    renderPresent();
  }
}

function renderPresent(animate = true) {
  if (!presentState || !ed) return;
  clearTimeout(presentState.timer);
  const slide = ed.deck.slides[presentState.index];
  if (!slide) return;
  presentStage.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'present-wrap';
  const slideEl = document.createElement('div');
  slideEl.className = 'present-slide';
  const trans = effectiveTransition(slide);
  if (animate && trans.type && trans.type !== 'off') {
    slideEl.classList.add('trans-' + trans.type);
    slideEl.style.setProperty('--tdur', trans.duration + 'ms');
  }
  slideEl.style.background = slide.background;
  slideEl.innerHTML = bgMediaHTML(slide) + slide.objects.map((o) => (o.type === 'countdown' && o.showOn === 'stage' ? '' : objHTML(o, true))).join('');
  wrap.appendChild(slideEl);
  presentStage.appendChild(wrap);

  const w = presentStage.clientWidth || window.innerWidth;
  const h = presentStage.clientHeight || window.innerHeight;
  const scale = Math.min(w / 1280, h / 720);
  wrap.style.width = (1280 * scale) + 'px';
  wrap.style.height = (720 * scale) + 'px';
  slideEl.style.transform = `scale(${scale})`;

  $('#presentCounter').textContent = `${presentState.index + 1} / ${ed.deck.slides.length}`;

  if (animate) {
    $$('.object', slideEl).forEach((el) => applyAnimation(el, slide.animation.in, { persist: true }));
  }
  const auto = Number(slide.animation.autoNext) || 0;
  if (auto > 0) {
    presentState.timer = setTimeout(() => presentGo(1), auto * 1000);
  }
}

/* ============================================================
   Misc UI
   ============================================================ */
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2200);
}

function applyToAllSlides(kind) {
  if (kind === 'animation') {
    pushUndo();
    const anim = clone(currentSlide().animation);
    ed.deck.slides.forEach((slide) => { slide.animation = clone(anim); });
    renderCanvas(); renderInspector(); markDirty();
    toast('Animation applied to all slides');
    return;
  }
  const src = targetTextObj();
  if (!src) { toast('Add some text first'); return; }
  pushUndo();
  ed.deck.slides.forEach((slide) => {
    const obj = slide.objects.find((o) => o.type === 'text');
    if (!obj) return;
    if (kind === 'style') {
      Object.keys(src.style).forEach((k) => {
        if (['textAlign', 'vAlign', 'textTransform'].includes(k)) return;
        obj.style[k] = clone(src.style[k]);
      });
      /* drop old inline copies inside the words, or they would keep
         overriding the style just applied */
      const holder = document.createElement('div');
      holder.innerHTML = obj.html;
      stripInlineProps(holder, ['font-family', 'font-size', 'line-height', 'letter-spacing', 'color']);
      obj.html = holder.innerHTML;
    } else if (kind === 'align') {
      obj.style.textAlign = src.style.textAlign;
      obj.style.vAlign = src.style.vAlign;
    } else if (kind === 'position') {
      ['x', 'y', 'w', 'h'].forEach((k) => { obj[k] = src[k]; });
    } else if (kind === 'case') {
      obj.style.textTransform = src.style.textTransform;
    }
  });
  renderCanvas(); renderInspector(); markDirty();
  toast('Applied to all slides');
}

function exportDeck() {
  if (!ed) return;
  const blob = new Blob([JSON.stringify(ed.deck, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = (ed.deck.title || 'deck').replace(/[^\w\d-]+/g, '-').toLowerCase() + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast('Deck exported');
}

/* ============================================================
   Image / media insert
   ============================================================ */
function handleFile(file, mode) {
  if (!file || !ed) return;
  const isVideo = file.type.startsWith('video/');
  const reader = new FileReader();
  reader.onload = () => {
    const src = reader.result;
    const add = (w, h) => {
      pushUndo();
      const maxW = 620;
      const maxH = 460;
      const ratio = w / h;
      let iw = maxW, ih = maxW / ratio;
      if (ih > maxH) { ih = maxH; iw = maxH * ratio; }
      const obj = {
        id: uid('obj'), type: 'image', src, isVideo,
        x: Math.round((1280 - iw) / 2), y: Math.round((720 - ih) / 2),
        w: Math.round(iw), h: Math.round(ih)
      };
      currentSlide().objects.push(obj);
      ed.selId = obj.id;
      ed.editId = null;
      renderCanvas(); renderInspector(); markDirty(); refreshThumbs(); updateToolbarStates();
    };
    if (isVideo) {
      const v = document.createElement('video');
      v.onloadedmetadata = () => add(v.videoWidth || 640, v.videoHeight || 360);
      v.onerror = () => add(16, 9);
      v.src = src;
    } else {
      const img = new Image();
      img.onload = () => add(img.naturalWidth || 640, img.naturalHeight || 360);
      img.onerror = () => add(4, 3);
      img.src = src;
    }
    void mode;
  };
  reader.readAsDataURL(file);
}

/* ============================================================
   Keyboard
   ============================================================ */
function isEditableTarget(t) {
  if (!t) return false;
  if (t.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
}

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (presentState) {
    if (e.key === 'Escape') { e.preventDefault(); exitPresent(); }
    else if (['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter'].includes(e.key)) { e.preventDefault(); presentGo(1); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); presentGo(-1); }
    return;
  }

  if (!countdownModal.classList.contains('hidden')) {
    if (e.key === 'Escape') { e.preventDefault(); closeCountdown(); }
    return;
  }

  if (!scriptureModal.classList.contains('hidden')) {
    if (e.key === 'Escape') { e.preventDefault(); closeScripture(); }
    return;
  }

  const discardModal = $('#discardModal');
  if (discardModal && !discardModal.classList.contains('hidden')) {
    if (e.key === 'Escape') { e.preventDefault(); closeDiscard(); }
    return;
  }

  if (!ed) return;

  if (mod && key === 's') { e.preventDefault(); saveDeck(); return; }
  if (mod && e.key === 'Enter') { e.preventDefault(); addSlide(); return; }
  if (mod && key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
  if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
  if (mod && key === 'b') { e.preventDefault(); if (ed.editId || targetTextObj()) toggleInline('bold'); return; }
  if (mod && e.shiftKey && key === 'l') { e.preventDefault(); toggleInline('insertUnorderedList'); return; }
  if (mod && key === 'd') { e.preventDefault(); duplicateObject(); return; }

  if (e.key === 'Escape') { e.preventDefault(); closeEditor(); return; }

  if (isEditableTarget(document.activeElement)) return;

  if ((e.key === 'Delete' || e.key === 'Backspace') && ed.selId) { e.preventDefault(); deleteObject(); return; }

  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
    if (ed.selId) {
      const obj = selectedObject();
      if (obj) {
        e.preventDefault();
        if (!e.repeat) pushUndo();
        const step = e.shiftKey ? 10 : 1;
        if (e.key === 'ArrowLeft') obj.x -= step;
        if (e.key === 'ArrowRight') obj.x += step;
        if (e.key === 'ArrowUp') obj.y -= step;
        if (e.key === 'ArrowDown') obj.y += step;
        const el = objectEl(obj.id);
        if (el) { el.style.left = obj.x + 'px'; el.style.top = obj.y + 'px'; }
        markDirty(); refreshThumbs();
        return;
      }
    }
    if (e.key === 'ArrowLeft') { e.preventDefault(); goSlide(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); goSlide(1); }
  }
});

document.addEventListener('selectionchange', () => {
  if (!ed || !ed.editId) return;
  const sel = getSelection();
  if (!sel || !sel.rangeCount) return;
  const el = getEditingEl();
  if (!el || !el.contains(sel.anchorNode)) return;
  savedRange = sel.getRangeAt(0).cloneRange();
  const ae = document.activeElement;
  if (ae && inspector.contains(ae) && isEditableTarget(ae)) return;
  syncPanelFromSelection();
});

function syncPanelFromSelection() {
  const sel = getSelection();
  if (!sel || !sel.rangeCount) return;
  const node = sel.anchorNode;
  const host = node && node.nodeType === 1 ? node : node && node.parentElement;
  if (!host) return;
  const cs = getComputedStyle(host);
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;

  const fam = (cs.fontFamily || '').split(',')[0].replace(/["']/g, '').trim();
  if ($$('#fontSelect option').some((o) => o.value === fam)) $('#fontSelect').value = fam;
  const size = Math.round(parseFloat(cs.fontSize));
  if (size) $('#fontSize').value = size;
  const lh = parseFloat(cs.lineHeight);
  if (size && lh) $('#lineHeight').value = (lh / size).toFixed(2);
  $('#letterSpacing').value = Math.round(parseFloat(cs.letterSpacing) || 0);
  const c = rgbToHex(cs.color);
  $('#textColor').value = c;
  $('#textColorHex').textContent = c.toUpperCase();
  setCaseActive(cs.textTransform);
  updateInlineButtons();
}

/* ============================================================
   Page chrome: icon theme, service selector, health badge
   ============================================================ */
async function loadDeckTheme() {
  try {
    const res = await fetch('/api/settings');
    const data = await res.json();
    const theme = data && data.settings && data.settings.icon_theme;
    if (theme) document.documentElement.dataset.iconTheme = theme;
  } catch { /* keep the theme deck.html remembered */ }
}

async function initDeckMeta() {
  try {
    const res = await fetch('/api/health');
    const info = await res.json();
    const dot = $('#online');
    if (dot) { dot.classList.add('on'); dot.title = `${info.app} ${info.version}`; }
    const ver = $('#app-version');
    if (ver) { ver.textContent = `v${info.version}`; ver.title = `${info.app} ${info.version}`; }
  } catch { /* offline: the dot stays grey */ }
}

const SVC_ID_KEY = 'tph-service-id';
function svcSavedId() {
  try { return Number(localStorage.getItem(SVC_ID_KEY) || 0) || 0; } catch { return 0; }
}

async function apiJson(url, opts = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      message = (body && body.error && body.error.message) || (body && body.detail) || message;
    } catch { /* keep the status text */ }
    throw new Error(message);
  }
  return res.json();
}

/* The header's service dropdown: it lists the services saved in the
   Presentation library and manages the linked one. This page has no
   present.js, so the working setlist in localStorage is read directly. */
/* Styled prompt, matching the Song Editor's 560px gold dialog — the
   Deck Editor must not fall back to the browser's tiny native prompt. */
function deckPrompt(title, value = '', okText = 'OK') {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'deck-prompt-backdrop';
    backdrop.innerHTML = `
      <div class="deck-prompt" role="alertdialog" aria-modal="true">
        <div class="deck-prompt-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></div>
        <h2 class="deck-prompt-title">${title}</h2>
        <input type="text" class="deck-prompt-input" maxlength="60">
        <div class="deck-prompt-actions">
          <button type="button" class="deck-prompt-btn" data-no>Cancel</button>
          <button type="button" class="deck-prompt-btn primary" data-yes>${okText}</button>
        </div>
      </div>`;
    const input = backdrop.querySelector('input');
    input.value = value;
    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      resolve(answer);
    };
    const onKey = (evt) => {
      if (evt.key === 'Escape') {
        evt.preventDefault();
        evt.stopPropagation();
        finish(null);
      } else if (evt.key === 'Enter') {
        finish(input.value);
      }
    };
    document.addEventListener('keydown', onKey, true);
    backdrop.addEventListener('click', (evt) => {
      if (evt.target === backdrop || evt.target.closest('[data-no]')) finish(null);
      else if (evt.target.closest('[data-yes]')) finish(input.value);
    });
    document.body.appendChild(backdrop);
    input.focus();
    input.select();
  });
}

let svcWired = false;
async function initServiceBar() {
  const select = $('#svc-select');
  if (!select) return;
  let list = [];
  try { list = ((await apiJson('/api/setlists')).setlists) || []; } catch { list = []; }
  const current = svcSavedId();
  select.innerHTML =
    `<option value="">${list.length ? '— New service —' : 'No saved services yet'}</option>` +
    list.map((s) => `<option value="${s.id}"${Number(s.id) === current ? ' selected' : ''}>${esc(s.name)} (${s.item_count})</option>`).join('');
  ['#svc-rename', '#svc-dup', '#svc-del'].forEach((id) => {
    const button = $(id);
    if (button) button.disabled = !list.some((s) => Number(s.id) === current);
  });
  /* visible custom dropdown (every service, own scrollbar) driving the
     hidden native select, mirroring app.js */
  const hitSvc = list.find((s) => Number(s.id) === current);
  const labelEl = $('#svc-select-label');
  if (labelEl) labelEl.textContent = hitSvc ? `${hitSvc.name} (${hitSvc.item_count})` : (list.length ? '— New service —' : 'No saved services yet');
  const listEl = $('#svc-combo-list');
  if (listEl) {
    const opt = (value, text, on) => `<div class="svc-combo-opt${on ? ' on' : ''}" role="option" aria-selected="${on}" data-svc-value="${value}">${esc(text)}</div>`;
    listEl.innerHTML =
      opt('', list.length ? '— New service —' : 'No saved services yet', !current) +
      list.map((s) => opt(String(s.id), `${s.name} (${s.item_count})`, Number(s.id) === current)).join('');
  }
  if (svcWired) return;
  svcWired = true;
  const comboBtn = $('#svc-select-btn');
  const comboList = $('#svc-combo-list');
  const combo = $('#svc-combo');
  const setOpen = (open) => {
    if (!comboList || !comboBtn) return;
    comboList.hidden = !open;
    comboBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) comboList.querySelector('.svc-combo-opt.on')?.scrollIntoView({ block: 'nearest' });
  };
  comboBtn?.addEventListener('click', () => {
    const opening = comboList.hidden;
    if (opening) initServiceBar();
    setOpen(opening);
  });
  comboList?.addEventListener('click', (evt) => {
    const row = evt.target.closest('.svc-combo-opt');
    if (!row) return;
    setOpen(false);
    if (!row.dataset.svcValue) {
      $('#svc-new')?.click(); /* “— New service —” starts one */
      return;
    }
    select.value = row.dataset.svcValue;
    select.dispatchEvent(new Event('change'));
  });
  document.addEventListener('click', (evt) => {
    if (comboList && !comboList.hidden && combo && !combo.contains(evt.target)) setOpen(false);
  });
  document.addEventListener('keydown', (evt) => {
    if (evt.key === 'Escape' && comboList && !comboList.hidden) setOpen(false);
  }, true);

  select.addEventListener('change', () => {
    const id = Number(select.value) || 0;
    if (!id) { select.value = String(current || ''); return; }
    window.location.assign(`/present?setlist=${id}`);
  });

  $('#svc-new')?.addEventListener('click', async () => {
    const name = await deckPrompt('Presentation name', '', 'OK');
    if (name === null) return;
    const trimmed = name.trim().slice(0, 60);
    try {
      localStorage.setItem('tph-service', JSON.stringify({ date: new Date().toISOString().slice(0, 10), name: trimmed, items: [] }));
      localStorage.removeItem(SVC_ID_KEY);
    } catch { /* storage refused */ }
    if (trimmed) {
      /* the named service joins the dropdown immediately, even while empty */
      try {
        const created = await apiJson('/api/setlists', {
          method: 'POST',
          body: JSON.stringify({ name: trimmed, date: new Date().toISOString().slice(0, 10), items: [] }),
        });
        try { localStorage.setItem(SVC_ID_KEY, String(created.id)); } catch { /* storage refused */ }
      } catch { /* the working copy still carries the name */ }
    }
    window.location.assign('/present');
  });
  $('#svc-rename')?.addEventListener('click', async () => {
    const id = svcSavedId();
    if (!id) return;
    const name = await deckPrompt('Rename service', select.selectedOptions[0]?.textContent.replace(/\s*\(\d+\)$/, '') || '', 'Rename');
    if (!name || !name.trim()) return;
    try {
      const full = await apiJson(`/api/setlists/${id}`);
      await apiJson(`/api/setlists/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim(), date: full.date || '', items: full.items || [] })
      });
      /* keep the working copy's name in step, or the Present page's
         autosave would write the old name back over the rename */
      try {
        const working = JSON.parse(localStorage.getItem('tph-service') || 'null');
        if (working && svcSavedId() === id) {
          working.name = name.trim();
          localStorage.setItem('tph-service', JSON.stringify(working));
        }
      } catch { /* storage refused */ }
      toast('Service renamed');
      await initServiceBar();
    } catch (error) { toast(error.message); }
  });
  $('#svc-dup')?.addEventListener('click', async () => {
    const id = svcSavedId();
    if (!id) return;
    try {
      const full = await apiJson(`/api/setlists/${id}`);
      const items = Array.isArray(full.items) ? full.items : [];
      if (!items.length) { toast('That service is empty — nothing to duplicate'); return; }
      await apiJson('/api/setlists', {
        method: 'POST',
        body: JSON.stringify({ name: `${full.name || 'Untitled service'} (copy)`, date: full.date || '', items })
      });
      toast('Service duplicated');
      await initServiceBar();
    } catch (error) { toast(error.message); }
  });
  $('#svc-del')?.addEventListener('click', async () => {
    const id = svcSavedId();
    if (!id) return;
    if (!confirm('Delete this service? The songs and files themselves stay.')) return;
    try {
      await apiJson(`/api/setlists/${id}`, { method: 'DELETE' });
      localStorage.removeItem(SVC_ID_KEY);
      toast('Service deleted');
      await initServiceBar();
    } catch (error) { toast(error.message); }
  });
}

/* Open a deck straight from the URL: a handoff from the Present page
   (?bridge=…), a saved deck (?deck=<id>) or a fresh one (?new=1). */
function openFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const bridgeToken = params.get('bridge');
  if (bridgeToken) {
    let handoff = null;
    try { handoff = JSON.parse(localStorage.getItem(BRIDGE_KEY) || 'null'); } catch { handoff = null; }
    if (handoff && handoff.deck && (!handoff.token || handoff.token === bridgeToken)) {
      bridgeInfo = handoff;
      openEditor(handoff.deck);
      const index = Number(params.get('slide')) || 0;
      const wanted = ed.deck.slides[index];
      if (wanted) selectSlide(wanted.id);
      window.history.replaceState(null, '', window.location.pathname);
      return true;
    }
  }
  const deckId = params.get('deck');
  if (deckId) {
    const deck = savedDecks.find((d) => d.id === deckId);
    if (deck) {
      openEditor(deck);
      const index = Number(params.get('slide')) || 0;
      const wanted = ed.deck.slides[index];
      if (wanted) selectSlide(wanted.id);
      window.history.replaceState(null, '', window.location.pathname);
      return true;
    }
  }
  if (params.get('new')) {
    openEditor(makeDeck());
    window.history.replaceState(null, '', window.location.pathname);
    return true;
  }
  return false;
}

/* ============================================================
   Event wiring
   ============================================================ */
function init() {
  renderDecks();
  loadDeckTheme();
  initDeckMeta();
  initServiceBar();
  populateDeckFonts();

  /* ---- library ---- */
  renderDeckHint();
  $('#newDeckBtn').addEventListener('click', () => openEditor(makeDeck()));
  $('#newDeckTop').addEventListener('click', () => openEditor(makeDeck()));
  openFromQuery();

  const search = $('#deckSearch');
  if (search) search.addEventListener('input', (e) => { deckQuery = e.target.value; renderDecks(); });

  const sortBtn = $('#deckSortBtn');
  const filterBtn = $('#deckFilterBtn');
  const openDeckMenu = () => {
    closeDeckMenu();
    const menu = document.createElement('div');
    menu.className = 'decks-menu';
    menu.innerHTML = Object.entries(DECK_SORTS).map(([key, sort]) =>
      `<button type="button" data-sort="${key}" class="${key === deckSort ? 'active' : ''}"><span>${sort.label}</span>${key === deckSort ? '<span class="check"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 12.5 5 5L20 6.5"/></svg></span>' : ''}</button>`).join('');
    document.body.appendChild(menu);
    const anchor = (sortBtn || filterBtn).getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - 190))}px`;
    menu.style.top = `${anchor.bottom + 6}px`;
    menu.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sort]');
      if (!btn) return;
      deckSort = btn.dataset.sort;
      closeDeckMenu();
      renderDecks();
    });
    deckMenu = menu;
  };
  if (sortBtn) sortBtn.addEventListener('click', () => (deckMenu ? closeDeckMenu() : openDeckMenu()));
  if (filterBtn) filterBtn.addEventListener('click', () => (deckMenu ? closeDeckMenu() : openDeckMenu()));
  document.addEventListener('click', (e) => {
    if (deckMenu && !e.target.closest('.decks-menu') && !e.target.closest('#deckSortBtn') && !e.target.closest('#deckFilterBtn')) closeDeckMenu();
  });

  let deckClickTimer = null;
  decksGrid.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      if (confirm('Delete this deck?')) {
        savedDecks = savedDecks.filter((d) => d.id !== del.dataset.del);
        persistDecks();
        renderDecks();
      }
      return;
    }
    const add = e.target.closest('[data-add]');
    if (add) { e.stopPropagation(); addDeckToService(add.dataset.add); return; }
    const edit = e.target.closest('[data-edit]');
    if (edit) {
      e.stopPropagation();
      const d = savedDecks.find((x) => x.id === edit.dataset.edit);
      if (d) openEditor(d);
      return;
    }
    const card = e.target.closest('.deck-card');
    if (!card) return;
    /* a second click is the start of a double-click: let that handler run */
    if (deckClickTimer) { clearTimeout(deckClickTimer); deckClickTimer = null; return; }
    deckClickTimer = setTimeout(() => {
      deckClickTimer = null;
      const d = savedDecks.find((x) => x.id === card.dataset.id);
      if (d) openEditor(d);
    }, 230);
  });
  decksGrid.addEventListener('dblclick', (e) => {
    const card = e.target.closest('.deck-card');
    if (!card) return;
    if (deckClickTimer) { clearTimeout(deckClickTimer); deckClickTimer = null; }
    addDeckToService(card.dataset.id);
  });

  /* ---- discard-changes dialog ---- */
  $('#discardKeep')?.addEventListener('click', closeDiscard);
  $('#discardConfirm')?.addEventListener('click', () => { closeDiscard(); closeEditor(true); });
  $('#discardModal')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) closeDiscard(); });

  /* ---- header ---- */
  $('#deckTitle').addEventListener('input', (e) => { ed.deck.title = e.target.value; markDirty(); });
  $('#deckDesc').addEventListener('input', (e) => { ed.deck.description = e.target.value; markDirty(); });
  $('#tagInput').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = e.target.value.trim();
    if (!v) return;
    ed.deck.tags.push(v);
    e.target.value = '';
    renderHead();
    markDirty();
  });
  $('#tagList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tag]');
    if (!b) return;
    ed.deck.tags = ed.deck.tags.filter((t) => t !== b.dataset.tag);
    renderHead();
    markDirty();
  });
  $('#closeEditor').addEventListener('click', () => closeEditor());
  $('#cancelBtn').addEventListener('click', () => closeEditor());
  $('#saveBtn').addEventListener('click', saveDeck);

  /* ---- slides rail ---- */
  $('#addSlideBtn').addEventListener('click', addSlide);
  slideListEl.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    const thumb = e.target.closest('.slide-thumb');
    if (!thumb) return;
    if (act) {
      e.stopPropagation();
      if (act.dataset.act === 'dup') duplicateSlide(thumb.dataset.id);
      else deleteSlide(thumb.dataset.id);
      return;
    }
    /* while "Selected" is where backgrounds go, the checkbox (or
       Ctrl+click) marks the slide instead of just selecting it */
    const mark = e.target.closest('[data-mark]');
    if (mark) { toggleSlideMark(mark.dataset.mark); return; }
    if ((e.ctrlKey || e.metaKey) && ed.bgDest === 'selected') {
      toggleSlideMark(thumb.dataset.id);
      return;
    }
    selectSlide(thumb.dataset.id);
  });

  /* ---- pager ---- */
  $('#prevSlide').addEventListener('click', () => goSlide(-1));
  $('#nextSlide').addEventListener('click', () => goSlide(1));

  /* ---- canvas ---- */
  objectsLayer.addEventListener('mousedown', onObjectMouseDown);
  objectsLayer.addEventListener('dblclick', onObjectDblClick);
  objectsLayer.addEventListener('input', onObjectInput);

  /* ---- toolbar ---- */
  $('#addTextBtn').addEventListener('click', addTextbox);
  $('#addImageBtn').addEventListener('click', () => $('#imageInput').click());
  $('#addMediaBtn').addEventListener('click', () => $('#mediaInput').click());
  $('#imageInput').addEventListener('change', (e) => { handleFile(e.target.files[0], 'image'); e.target.value = ''; });
  $('#mediaInput').addEventListener('change', (e) => { handleFile(e.target.files[0], 'media'); e.target.value = ''; });
  $('#dupObjBtn').addEventListener('click', duplicateObject);
  $('#frontObjBtn').addEventListener('click', () => bringToFront(false));
  $('#backObjBtn').addEventListener('click', () => bringToFront(true));
  $('#objUpBtn').addEventListener('click', () => moveObjectZ(1));
  $('#objDownBtn').addEventListener('click', () => moveObjectZ(-1));
  $('#delObjBtn').addEventListener('click', deleteObject);
  $('#alignObjLeft').addEventListener('click', () => alignObject('left'));
  $('#alignObjCenter').addEventListener('click', () => alignObject('center'));
  $('#alignObjRight').addEventListener('click', () => alignObject('right'));
  $('#alignObjTop').addEventListener('click', () => alignObject('top'));
  $('#alignObjMiddle').addEventListener('click', () => alignObject('middle'));
  $('#alignObjBottom').addEventListener('click', () => alignObject('bottom'));
  $('#undoBtn').addEventListener('click', undo);
  $('#redoBtn').addEventListener('click', redo);
  $('#scriptureBtn').addEventListener('click', openScripture);
  $('#cdClose').addEventListener('click', closeCountdown);
  $('#cdDone').addEventListener('click', closeCountdown);
  countdownModal.addEventListener('click', (e) => {
    if (e.target === countdownModal) { closeCountdown(); return; }
    onCountdownClick(e);
  });
  countdownModal.addEventListener('focusin', (e) => {
    if (ed && !cdPendingSnapshot && e.target.matches('input, select, textarea')) {
      cdPendingSnapshot = { deck: clone(ed.deck), curId: ed.curId };
    }
  });
  ['input', 'change'].forEach((evt) => countdownModal.addEventListener(evt, (e) => {
    if (cdPendingSnapshot) { pushSnapshot(cdPendingSnapshot); cdPendingSnapshot = null; }
    onCountdownInput(e);
  }));
  $('#toggleInspectorBtn').addEventListener('click', toggleInspector);
  $('#collapseInspector').addEventListener('click', toggleInspector);

  /* ---- inspector tabs ----
     Scoped to the inspector's own panes: the Library page also uses
     .tab / .tab-panel for its top tab strip. */
  $$('.inspector-tabs [data-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      ed.tab = tab.dataset.tab;
      $$('.inspector-tabs [data-tab]').forEach((t) => t.classList.toggle('active', t === tab));
      $$('#tab-style, #tab-motion, #tab-notes').forEach((p) => p.classList.toggle('hidden', p.id !== 'tab-' + ed.tab));
    });
  });

  /* ---- style controls ---- */
  $('#fontSelect').addEventListener('change', (e) => setFontFamily(e.target.value));
  $('#textColor').addEventListener('input', (e) => setColor(e.target.value));
  /* Size/Line/Spacing apply as you type (input) and settle clamped on
     commit (change) — a bare change listener made the text look unresponsive
     until the field lost focus. */
  [['#fontSize', setFontSize], ['#lineHeight', setLineHeight], ['#letterSpacing', setLetterSpacing]].forEach(([sel, setter]) => {
    const input = $(sel);
    input.addEventListener('input', (e) => {
      if (e.target.value === '') return;
      const n = Number(e.target.value);
      if (Number.isFinite(n)) setter(n);
    });
    input.addEventListener('change', (e) => {
      e.target.value = setter(e.target.value);
    });
  });
  $('#styleBold').addEventListener('click', () => toggleInline('bold'));
  $('#styleItalic').addEventListener('click', () => toggleInline('italic'));
  $('#styleUnderline').addEventListener('click', () => toggleInline('underline'));
  $('#styleBullets').addEventListener('click', () => toggleInline('insertUnorderedList'));
  $('#styleNumbered').addEventListener('click', () => toggleInline('insertOrderedList'));
  $('#caseBtns').addEventListener('click', (e) => {
    const b = e.target.closest('[data-case]');
    if (b) { pushUndo(); setCase(b.dataset.case); }
  });
  $$('.align-row [data-align]').forEach((b) => b.addEventListener('click', () => applyAlign('align', b.dataset.align)));
  $$('.align-row [data-valign]').forEach((b) => b.addEventListener('click', () => applyAlign('valign', b.dataset.valign)));
  $('#inspObjUp').addEventListener('click', () => moveObjectZ(1));
  $('#inspObjDown').addEventListener('click', () => moveObjectZ(-1));

  inspector.addEventListener('mousedown', (e) => {
    if (e.target.closest('.mini-btn')) e.preventDefault();
  });

  // Undo snapshots for inspector controls: taken on focus, pushed on first edit.
  inspector.addEventListener('focusin', (e) => {
    if (e.target.matches('input, select, textarea') && ed) {
      pendingSnapshot = { deck: clone(ed.deck), curId: ed.curId };
    }
  });
  ['input', 'change'].forEach((evt) => inspector.addEventListener(evt, (e) => {
    if (pendingSnapshot && e.target.matches('input, select, textarea')) {
      pushSnapshot(pendingSnapshot);
      pendingSnapshot = null;
    }
  }, true));

  /* ---- accordions ---- */
  $$('.acc').forEach((acc) => {
    acc.querySelector('.acc-head').addEventListener('click', () => {
      const fx = acc.dataset.fx;
      if (ed.openFx.has(fx)) ed.openFx.delete(fx); else ed.openFx.add(fx);
      renderAccordions();
    });
    acc.addEventListener('input', (e) => {
      const inp = e.target.closest('[data-k]');
      if (!inp) return;
      const obj = targetTextObj();
      if (!obj) return;
      const fx = acc.dataset.fx;
      const cur = obj.style[fx] || clone(FX_DEFAULTS[fx]);
      const val = inp.type === 'number' ? Number(inp.value) : inp.value;
      cur[inp.dataset.k] = val;
      obj.style[fx] = cur;
      applyObjectVisual(obj);
      markDirty();
      refreshThumbs();
    });
    acc.addEventListener('click', (e) => {
      const fx = acc.dataset.fx;
      const clear = e.target.closest('[data-fx-clear]');
      const strength = e.target.closest('[data-fx-strength] button');
      const color = e.target.closest('[data-fx-color]');
      if (!clear && !strength && !color) return;
      const obj = targetTextObj();
      if (!obj) return;
      pushUndo();
      if (clear) {
        obj.style[clear.dataset.fxClear] = null;
      } else {
        const cur = { ...FX_DEFAULTS[fx], ...(obj.style[fx] || {}) };
        if (strength) cur.strength = strength.dataset.strength;
        if (color) cur.color = color.dataset.fxColor;
        obj.style[fx] = cur;
      }
      applyObjectVisual(obj);
      renderAccordions();
      markDirty();
      refreshThumbs();
    });
  });

  $$('[data-apply]').forEach((b) => b.addEventListener('click', () => applyToAllSlides(b.dataset.apply)));

  /* ---- motion ---- */
  $('#animDirection').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dir]');
    if (!b || !ed) return;
    pushUndo();
    currentSlide().animation.mode = b.dataset.dir;
    renderMotion();
  });
  $('#animChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip || !ed) return;
    pushUndo();
    currentAnimCfg().effect = chip.dataset.effect;
    renderMotion();
    previewEffect(chip.dataset.effect);
  });
  $('#animChips').addEventListener('mouseover', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip || chip === lastHoveredChip) return;
    lastHoveredChip = chip;
    previewEffect(chip.dataset.effect);
  });
  $('#animChips').addEventListener('mouseleave', () => { lastHoveredChip = null; });
  $('#animSpeed').addEventListener('change', (e) => { currentAnimCfg().speed = e.target.value; markDirty(); });
  $('#animCustom').addEventListener('input', (e) => { currentAnimCfg().custom = e.target.value; markDirty(); });
  $('#animPlay').addEventListener('change', (e) => { currentAnimCfg().play = e.target.value; markDirty(); });
  $('#animAutoNext').addEventListener('input', (e) => { currentSlide().animation.autoNext = Number(e.target.value) || 0; markDirty(); });

  /* ---- notes ---- */
  $('#notesInput').addEventListener('input', (e) => {
    const s = currentSlide();
    if (s) { s.notes = e.target.value; markDirty(); }
  });

  /* ---- background / transition bar ---- */
  $('#bgToggle').addEventListener('click', () => {
    ed.bgCollapsed = !ed.bgCollapsed;
    if (ed.bgCollapsed) { bgPop = null; bgPopover.className = 'bg-popover hidden'; }
    renderBgBar();
  });
  $$('.bg-chip').forEach((chip) => chip.addEventListener('click', () => toggleBgPop(chip.dataset.pop)));
  bgPopover.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-bgp-tab]');
    if (tab) {
      bgTab = tab.dataset.bgpTab;
      bgBrowsing = null;
      const slide = currentSlide();
      if (slide) $('#bgValue').textContent = bgValueLabel(slide);
      renderBgPopover();
      return;
    }
    const color = e.target.closest('[data-bgp-color]');
    if (color) { applyBackgroundValue(color.dataset.bgpColor, null); renderBgPopover(); return; }
    if (e.target.closest('[data-bgp-custom]')) { $('#bgpColor')?.click(); return; }
    const gradient = e.target.closest('[data-bgp-gradient]');
    if (gradient) {
      const g = BG_GRADIENTS[Number(gradient.dataset.bgpGradient)];
      if (g) { applyBackgroundValue(g.css, null); renderBgPopover(); }
      return;
    }
    const browse = e.target.closest('[data-bgp-browse]');
    if (browse) {
      const kind = browse.dataset.bgpBrowse;
      if (kind === 'loops') { openLoopsModal(); return; }
      bgBrowsing = bgBrowsing === kind ? null : kind;
      renderBgPopover();
      if (bgBrowsing && !bgMediaCache) loadBgMedia();
      return;
    }
    const local = e.target.closest('[data-bgp-local]');
    if (local) { pickLocalBgMedia(local.dataset.bgpLocal); return; }
    const pick = e.target.closest('[data-bgp-pick]');
    if (pick && bgMediaCache) {
      const bg = bgMediaCache.find((row) => row.id === Number(pick.dataset.bgpPick));
      if (bg) {
        setBgMedia({
          kind: bg.media_type === 'image' ? 'image' : (bg.loop ? 'loop' : 'video'),
          url: bg.url,
          name: bg.name
        });
      }
      return;
    }
    if (e.target.closest('[data-bgp-clear]')) { setBgMedia(null); return; }
    const fit = e.target.closest('[data-bgp-fit]');
    if (fit) { setBgFit(fit.dataset.bgpFit); return; }
    const dest = e.target.closest('[data-bgp-dest]');
    if (dest) { setBgDest(dest.dataset.bgpDest); return; }
    if (e.target.closest('[data-bgp-apply]')) {
      const label = bgDestLabel();
      bgPop = null;
      bgPopover.className = 'bg-popover hidden';
      toast(`Background applied to ${label.toLowerCase()}`);
      return;
    }
    if (e.target.closest('[data-bgp-reset]')) { resetBgAdjust(); return; }
    const apply = e.target.closest('[data-apply-all]');
    if (apply) { setBgDest(apply.dataset.applyAll); return; }
  });
  bgPopover.addEventListener('input', (e) => {
    const adjust = e.target.closest('[data-bgp-adjust]');
    if (adjust) {
      setBgAdjust(adjust.dataset.bgpAdjust, adjust.value, false);
      const out = $(`#bgpVal-${adjust.dataset.bgpAdjust}`);
      if (out) out.textContent = adjust.value + (adjust.dataset.bgpAdjust === 'hue' ? '°' : '%');
      paintAdjustChip();
      return;
    }
    if (e.target.id === 'bgpHex') {
      const value = e.target.value.trim();
      if (/^#[0-9a-f]{6}$/i.test(value)) applyBackgroundValue(value, null);
      return;
    }
    if (e.target.id === 'bgpColor') { applyBackgroundValue(e.target.value, null); return; }
    if (e.target.id === 'transSpeed') {
      const raw = String(e.target.value).trim();
      setTransitionDuration(raw === '' ? 0 : Number(raw) || 0, raw === '');
    }
  });
  bgPopover.addEventListener('change', (e) => {
    if (e.target.closest('[data-bgp-adjust]')) {
      bgAdjustLive = false;
      markDirty();
      renderSlideList();
      return;
    }
    if (e.target.name === 'bgTrans') { setTransitionType(e.target.value); renderBgPopover(); }
  });
  document.addEventListener('click', (e) => {
    if (!bgPop) return;
    /* A click that re-rendered the popover leaves e.target detached from the
       document; closest('.bg-bar') would then be null and close the very
       popover the click was meant to operate. */
    const inside = e.target && e.target.closest
      ? (e.target.closest('.bg-bar') || !e.target.isConnected)
      : false;
    if (!inside) {
      bgPop = null;
      bgPopover.className = 'bg-popover hidden';
    }
  });

  /* ---- scripture ---- */
  bindScriptureUI();

  /* ---- present ---- */
  $('#presentPrev').addEventListener('click', () => presentGo(-1));
  $('#presentNext').addEventListener('click', () => presentGo(1));
  $('#presentExit').addEventListener('click', () => exitPresent());
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && presentState) exitPresent(true);
  });

  /* ---- tooltips ---- */
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (!t) return;
    tipEl.textContent = t.dataset.tip;
    tipEl.classList.remove('hidden');
    const r = t.getBoundingClientRect();
    const tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    const left = clamp(r.left + r.width / 2 - tw / 2, 8, window.innerWidth - tw - 8);
    let top = r.bottom + 8;
    if (top + th > window.innerHeight - 8) top = r.top - th - 8;
    tipEl.style.left = left + 'px';
    tipEl.style.top = top + 'px';
  });
  document.addEventListener('mouseout', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (!t) return;
    if (e.relatedTarget && t.contains(e.relatedTarget)) return;
    tipEl.classList.add('hidden');
  });
  document.addEventListener('mousedown', () => tipEl.classList.add('hidden'), true);
  window.addEventListener('scroll', () => tipEl.classList.add('hidden'), true);

  /* ---- resize ---- */
  window.addEventListener('resize', debounce(() => {
    if (ed) fitStage();
    if (presentState) renderPresent(false);
    scaleDeckPreviews();
    scaleSlideThumbs();
  }, 120));
  if (window.ResizeObserver) new ResizeObserver(() => { if (ed) fitStage(); }).observe(canvasScroll);

  window.addEventListener('beforeunload', (e) => {
    if (ed?.dirty) { e.preventDefault(); e.returnValue = ''; }
  });
}

function toggleInspector() {
  inspector.classList.toggle('hidden');
  requestAnimationFrame(fitStage);
}

init();
})();
