"""Pages and static assets served by the one FastAPI process."""

from __future__ import annotations


def test_song_library_page_holds_only_songs(client):
    response = client.get("/songs")
    assert response.status_code == 200
    assert "TPH MEDIA" in response.text
    assert 'data-nav="songs"' in response.text
    # the Song Library is just the song list now
    assert 'id="tab-lyrics"' in response.text
    assert 'id="lyric-list"' in response.text
    # the old combined Library page (slides + media panels, deck editor) is gone
    assert 'id="tab-slides"' not in response.text
    assert 'id="tab-backgrounds"' not in response.text
    assert 'id="editor"' not in response.text
    # the scripts that fill the song list
    for script in ("lyrics.js", "editors.js"):
        assert f"/static/js/{script}" in response.text


def test_present_page_has_a_live_philippine_clock(client):
    page = client.get("/present").text
    assert 'id="ph-date"' in page
    assert 'id="ph-time"' in page
    assert "clock.js" in page
    assert "ph-clock-label" not in page  # the "Philippines" label was removed

    clock_js = client.get("/static/js/clock.js").text
    assert "Asia/Manila" in clock_js
    assert "hour12: true" in clock_js

    data = client.get("/api/time").json()
    assert data["timezone"] == "Asia/Manila"
    assert data["time"].endswith(("AM", "PM"))
    assert ":" in data["time"]


def test_home_page_is_the_presentation(client):
    """The app opens on the live presentation control page, not a library."""
    page = client.get("/")
    assert page.status_code == 200
    assert 'data-nav="presentation"' in page.text
    assert 'id="service-card"' in page.text
    assert 'id="lyric-list"' not in page.text


def test_workspace_nav_is_shared_and_has_the_seven_tabs(client):
    """One nav.js renders the same seven tabs, in order, on every page."""
    nav = client.get("/static/js/nav.js").text
    names = [
        "Presentation",
        "Song Library",
        "Slides",
        "Scripture",
        "Media",
        "Countdown",
        "Stage Display",
    ]
    positions = [nav.index(f'label: "{name}"') for name in names]
    assert positions == sorted(positions)  # the image's tab order

    for page in ("/", "/present", "/songs", "/slides", "/media", "/settings"):
        html = client.get(page).text
        assert "data-app-nav" in html, page
        assert "/static/js/nav.js" in html, page


def test_slides_page_is_the_deck_editor(client):
    page = client.get("/slides")
    assert page.status_code == 200
    assert 'id="decksGrid"' in page.text
    assert 'id="editor"' in page.text
    assert "/static/js/deck.js" in page.text
    # /deck stays as an alias for old links
    assert client.get("/deck").status_code == 200


def test_media_page_holds_the_background_library(client):
    """The Media workspace is ONE library: images and video clips together
    in the Backgrounds grid (split by the Images/Videos/Loops filter
    chips). The separate Videos tab and its script are gone — Present
    keeps its own background drawer on top of the same API."""
    page = client.get("/media")
    assert page.status_code == 200
    assert 'data-nav="media"' in page.text
    assert 'id="tab-backgrounds"' in page.text
    assert 'id="tab-videos"' not in page.text
    assert "/static/js/backgrounds.js" in page.text
    assert "/static/js/videos.js" not in page.text
    assert client.get("/api/backgrounds").status_code == 200
    assert client.get("/static/js/videos.js").status_code == 404

    # the shared video bits are still shipped
    api_js = client.get("/static/js/api.js").text
    assert "function readVideoDuration" in api_js


def test_settings_tab_has_its_cards(client):
    index = client.get("/settings").text
    assert "<h1>Settings</h1>" in index
    for heading in (
        "DISPLAY SETTINGS",
        "Scripture Settings",
        "Presentation Settings",
        "Google Drive Sync",
    ):
        assert heading in index
    for marker in (
        'id="display-select"',
        'id="sync-drive"',
        'id="export-drive"',
    ):
        assert marker in index
    # no Fonts Settings card any more: the editors offer the fonts
    # installed on this computer instead
    assert "Fonts Settings" not in index
    assert 'id="font-import"' not in index
    assert 'id="font-body"' not in index
    assert 'id="save-fonts"' not in index


def test_tab_headings_no_longer_carry_hint_text(client):
    """The one-liners under the tab headings were removed on request."""
    index = client.get("/songs").text
    gone = (
        "Sermon slides — build the talk slide by slide",
        "Write or paste lyrics —",
        "Import any translation from XML",
        "Images and videos shown behind the words",
    )
    for phrase in gone:
        assert phrase not in index, f"hint still present: {phrase!r}"


def test_font_stylesheet_linked_on_every_page(client):
    for page in ("/present", "/songs", "/media", "/settings", "/slides"):
        assert 'href="/api/fonts/styles"' in client.get(page).text


def test_present_page_includes_both_modes(client):
    response = client.get("/present")
    assert response.status_code == 200
    assert "TPH MEDIA" in response.text
    # control screen parts: one Service Setlist card + the grouped slide
    # column (the old Date/Service/Save rail footer is gone)
    for element_id in (
        "service-card",
        "sl-type",
        "sl-add-btn",
        "sl-list",
        "bg-select",
        "slides-view",
        "btn-next",
    ):
        assert f'id="{element_id}"' in response.text
    # the stage display is back: the private view for the worship leader
    # (the nav's Stage Display entry opens its dialog; the panel itself lives
    # in #stage-root and only shows in ?stage=1 mode)
    for element_id in ("stage-root", "stage-words", "stage-next-body"):
        assert f'id="{element_id}"' in response.text
    assert 'id="open-stage"' not in response.text
    # output screen parts
    for element_id in ("output-root", "out-bg", "out-text", "out-body"):
        assert f'id="{element_id}"' in response.text


def test_static_assets_are_served(client):
    for asset in (
        "/static/css/app.css",
        "/static/js/api.js",
        "/static/js/app.js",
        "/static/js/lyrics.js",
        "/static/js/editors.js",
        "/static/js/autocomplete.js",
        "/static/js/bible.js",
        "/static/js/backgrounds.js",
        "/static/js/settings.js",
        "/static/js/countdown-template.js",
        "/static/js/present.js",
    ):
        response = client.get(asset)
        assert response.status_code == 200, asset


def test_scripture_row_in_service_list_can_be_replaced(client):
    """A Scripture row in the Service List carries Show verses / Rename
    slide / Replace passage / Remove. Replace (not Rename, which only
    relabels) swaps the passage itself in place through the passage
    dialog, validating the new reference before the row is touched."""
    present_js = client.get("/static/js/present.js").text
    for needle in (
        '"Rename slide"',
        '"Replace passage"',
        'action("rename"',
        'action("replace"',
        "function replaceScriptureItem",
        "Replace passage",
        "Replaced",
    ):
        assert needle in present_js, needle
    # the dialog is shared with "+ Add": a replace must not append a new
    # item (picked verses included) but swap this row's own slot
    assert "replaceItem(index, item" in present_js


def test_custom_scripture_item_gets_the_scripture_row(client):
    """Regression: a verse-selection item ("Genesis 1", two slides) is a
    custom deck whose slides carry verses, not a ``scripture`` item. It
    used to fall through to the generic service-list row — no Show
    verses, no Rename, no Replace — because every Scripture behaviour
    was gated on ``item.type === "scripture"``. The gates now key on
    itemIsScripture, its verses come from its own slides, and Replace
    reads its starting reference from the slides' reference line."""
    present_js = client.get("/static/js/present.js").text
    for needle in (
        "else if (itemIsScripture(item))",
        "function customScriptureRef",
        "function scriptureRefOf",
        "slVerseCache.delete(slItemKey(item))",
    ):
        assert needle in present_js, needle
    # the type-only gates are gone
    assert 'item.type === "scripture" && slOpenKeys' not in present_js
    assert 'if (!item || item.type !== "scripture") return;\n  addScriptureDialog' not in present_js


def test_column_lines_can_be_drag_resized_and_verses_truncate(client):
    """The vertical lines between the columns (Service List | Slides |
    Preview) are draggable splitters: dragging one resizes the columns
    beside it (double-click restores the default width, remembered via
    localStorage), while long verses in the Service List are cut off
    with an ellipsis on one line ("Verse 1 - Thus the heavens …")."""
    present_js = client.get("/static/js/present.js").text
    page = client.get("/present").text
    for needle in (
        "col-split-setlist",
        "col-split-rail",
        "Drag to resize the preview (double-click for the default)",
        "tph-col-setlist-w",
        "tph-col-rail-w",
        "col-resizing",
        "--setlist-w",
    ):
        assert needle in present_js or needle in page, needle
    # the earlier attempt — a handle under the preview resizing its
    # HEIGHT — is gone: the resize lines are the column dividers
    assert "rail-preview-resize" not in present_js
    assert "rail-preview-resize" not in page

    css = client.get("/static/css/app.css").text
    assert ".col-split" in css
    assert ".rail-preview-resize" not in css
    verses = css[css.index("#sl-list .sl-verse-text"):]
    verses = verses[: verses.index("}")]
    for needle in ("text-overflow: ellipsis", "white-space: nowrap", "min-width: 0"):
        assert needle in verses, needle


def test_song_slide_cards_use_the_reference_grid_style(client):
    """Song slide cards in the grid read like the reference board: the
    slide number plain in the top-left, the section (VERSE 1…) as a pill
    in its section colour at the top-right instead of a bottom bar, the
    live slide marked by a strip along the bottom edge, the next slide
    by a red strip, and a slide staged off the live deck ringed cyan."""
    present_js = client.get("/static/js/present.js").text
    assert 'classList.toggle("next"' in present_js
    assert 'title="Press ${info.key} to jump here"' in present_js
    # song cards carry both corner icons like the reference board: the
    # pencil opens the Song Editor at that slide, the image icon sets
    # the slide background; in the grid they are always visible
    assert 'data-chip-act="song"' in present_js
    assert 'data-chip-act="bg"' in present_js
    # applying a background lands instantly: the picker takes the PATCH
    # response as the new state, and backgrounds are part of the grid
    # signature so the cards rebuild instead of serving cached thumbs
    assert "if (updated && updated.deck) takeState(updated)" in present_js
    assert "s.background ? s.background.url" in present_js

    css = client.get("/static/css/app.css").text
    assert "#slides-view:not([data-layout=\"list\"]) .chip-acts { opacity: 1" in css
    head = css[css.index(".chip-head {"):]
    head = head[: head.index(".chip-del {")]
    assert "inset: 0" in head  # overlay, not the old bottom bar
    assert "background: rgba(0,0,0,0.82)" not in head
    # and it must SAY transparent: the layered projector rules paint
    # .chip-head with a near-opaque black bar, which (undeclared here)
    # would dim the whole card once the head became a full overlay
    assert "background: transparent" in head
    assert "inset 0 -4px 0 var(--live)" in css
    assert "inset 0 -4px 0 var(--danger" in css
    assert "#22c8e5" in css


def test_media_cards_have_add_background_delete_and_fullscreen_preview(client):
    """Media cards carry the reference corner icons — + adds the item to
    the presentation, the palette applies it as a song's background, the
    trash deletes it — and clicking a card opens the fullscreen preview
    (‹ › walk the list, Esc/✕ leaves). The old right-click popup card
    (details/loop/speed/apply/rename) is gone from the Media page code."""
    backgrounds_js = client.get("/static/js/backgrounds.js").text
    for needle in (
        'title="Add to presentation"',
        'title="Use as background"',
        "function openMediaLightbox",
        "function mediaAddToService",
        "openMediaLightbox(visibleBackgrounds()",
    ):
        assert needle in backgrounds_js, needle
    # video backgrounds can be sped up from the preview lightbox: the
    # slider re-speeds the playing clip live and saves on release
    assert 'data-lb="speed"' in backgrounds_js
    assert "vid.playbackRate = rate" in backgrounds_js
    assert "openBgMenu" not in backgrounds_js
    assert "closeBgMenu" not in backgrounds_js
    # cards carry no duration·speed·loops subtitle line any more — just
    # the name and the LOCAL/BUILT-IN origin under the thumb
    assert '<div class="sub">' not in backgrounds_js

    css = client.get("/static/css/app.css").text
    assert ".media-card-acts" in css
    assert ".media-lightbox" in css
    # the preview fills the screen even for a small clip: the stage box is
    # sized by the window and the media fills it (never intrinsic size)
    assert "calc((100vh - 48px) * 16 / 9)" in css


def test_media_items_get_the_scripture_style_stage_panel(client):
    """A media item (picture/clip) cued from the service list swaps the
    slide board for one large preview with a PREVIEW badge and a Go Live
    button underneath, exactly like Scripture — a clip plays muted in
    the panel at its saved speed. Media "+" joins clips as video items
    so they cue into that panel instead of failing as pictures."""
    present_js = client.get("/static/js/present.js").text
    assert "function mediaStageHTML" in present_js
    assert 't.source_kind === "image" || t.source_kind === "video"' in present_js
    assert "mediaStageHTML(slides[vIndex()]" in present_js

    backgrounds_js = client.get("/static/js/backgrounds.js").text
    assert "function mediaServiceItem" in backgrounds_js

    css = client.get("/static/css/app.css").text
    assert ".media-preview img" in css
    assert ".slides-card.media-mode .slides-toolbar" in css


def test_new_service_asks_for_a_name_and_the_rail_footer_is_gone(client):
    """Clicking New Service prompts "Presentation name" (OK starts the
    named blank service, Cancel leaves everything alone) instead of the
    old confirm-and-clear dialog; and the Service List rail no longer
    carries the Date/Service inputs, Blank-first checkbox, Save or
    Clear footer."""
    app_js = client.get("/static/js/app.js").text
    assert 'promptBox("Presentation name"' in app_js
    assert "svcClearWorking(name)" in app_js
    assert "Start a new service?" not in app_js

    deck_js = client.get("/static/js/deck.js").text
    assert "deckPrompt('Presentation name'" in deck_js

    present = client.get("/present").text
    for gone in ('id="sl-date"', 'id="sl-name"', 'id="sl-save"', 'id="sl-clear"', 'id="blank-first"'):
        assert gone not in present, gone
    # the hidden add controls the source toolbar drives still exist
    assert 'id="sl-add-btn"' in present
    assert 'id="sl-type"' in present

    present_js = client.get("/static/js/present.js").text
    assert "Add songs or media to build your service flow" in present_js


def test_adding_to_service_list_requires_a_presentation_name(client):
    """Items must not land in an unnamed working presentation: the first
    add asks for the presentation name (blank/cancel adds nothing), and
    every add path funnels through the gated addItem."""
    present_js = client.get("/static/js/present.js").text
    assert "async function ensureServiceNamed()" in present_js
    assert 'promptBox("Presentation name"' in present_js
    assert "A presentation needs a name before items can be added." in present_js
    assert "async function addItem(item)" in present_js
    assert "await ensureServiceNamed()" in present_js
    # the PowerPoint import waits for the name before closing its dialog
    assert "await addItem({" in present_js


def test_named_working_service_autosaves_into_the_presentations_dropdown(client):
    """Every named, non-empty working service is parked in Presentations
    automatically (debounced, silent), so the header dropdown lists all
    services — not just ones saved by hand in some earlier version."""
    present_js = client.get("/static/js/present.js").text
    assert "function slAutosave()" in present_js
    assert "slSaveToLibrary({ silent: true })" in present_js
    assert "slAutosave();" in present_js  # scheduled by slSave
    # a rename in the header must not be overwritten by the next autosave
    app_js = client.get("/static/js/app.js").text
    assert "working.name = saved.name" in app_js
    deck_js = client.get("/static/js/deck.js").text
    assert "working.name = name.trim()" in deck_js


def test_scripture_verse_number_toggle_saves_immediately(client):
    """The verse-number (and hide-version) toggles affect only the live
    output, so flipping one saves it at once — the switch looking "on"
    while the output kept the old setting (until Apply) was the bug.
    The control screen's mini prefs must track the same two settings."""
    panels_js = client.get("/static/js/panels.js").text
    assert 'TPH.patch("/api/settings", { scripture_show_verse_numbers: scrFmtDraft.showNumbers })' in panels_js
    assert 'TPH.patch("/api/settings", { scripture_hide_version: scrFmtDraft.hideVersion })' in panels_js

    present_js = client.get("/static/js/present.js").text
    assert "prefsScriptureShowVerseNumbers = prefs.scripture_show_verse_numbers !== false;" in present_js
    assert present_js.count("prefsScriptureShowVerseNumbers = prefs.scripture_show_verse_numbers !== false;") == 2


def test_output_settings_apply_cannot_latch_stale_and_block_rebuilds(client):
    """Verse numbers reached the Preview but not the Audience: the output
    windows latched the settings signature BEFORE applying, so one failed
    apply stuck that window on the old settings forever (every later poll
    saw "unchanged"). The signature now latches only after a successful
    apply, a settings rebuild cancels any in-flight fade swap that could
    swallow it, and API GETs are no-store so WebView2 can never serve a
    cached settings snapshot to a poll."""
    present_js = client.get("/static/js/present.js").text
    fetch_fn = present_js[present_js.index("async function fetchOutputSettings") : present_js.index("function applyOutputSettings")]
    assert fetch_fn.index("applyOutputSettings(data.settings)") < fetch_fn.index("lastPrefsSig = sig")
    refresh_fn = present_js[present_js.index("async function refreshMiniPrefs") : present_js.index("/* ---- a Deck Editor slide")]
    assert refresh_fn.index("takeMiniPrefs(data.settings)") < refresh_fn.index("lastMiniSig = sig")
    apply_fn = present_js[present_js.index("function applyOutputSettings") : present_js.index("async function startOutput")]
    assert "pendingKey = null;" in apply_fn
    assert "clearTimeout(fadeTimer);" in apply_fn

    api_js = client.get("/static/js/api.js").text
    assert 'cache: "no-store"' in api_js


def test_service_list_has_no_row_cap_and_fills_the_rail(client):
    """The setlist used to be clamped to seven rows by an inline
    max-height, leaving dead space in the rail (and slicing the next row
    under an expanded Scripture item). The list now flex-fills the whole
    rail body down to its foot, scrolling inside itself."""
    present_js = client.get("/static/js/present.js").text
    assert "7 * firstRow.getBoundingClientRect().height" not in present_js
    assert "No row-count cap" in present_js

    css = client.get("/static/css/app.css").text
    assert "#sl-list {\n  /* No height limit:" in css


def test_stage_countdown_is_minimized_in_a_fixed_corner(client):
    """On the Stage Display the countdown shrinks into a small fixed pill
    in the corner (its own size/position, not the audience output's);
    the projector keeps the operator's full-size countdown."""
    present_js = client.get("/static/js/present.js").text
    assert "const stageScale = IS_STAGE ? 0.32 : 1;" in present_js
    assert "stageUnits(pxEff / 10.8)" in present_js

    css = client.get("/static/css/app.css").text
    assert "body.stage-page #out-countdown {\n  inset: auto;" in css
    assert "body.stage-page #out-countdown.on { background: rgba(0, 0, 0, 0.55) !important; }" in css


def test_bg_menu_long_name_ellipsises_inside_the_menu(client):
    """The background card menu is a fixed 224px box; its title row needs
    min-width: 0 on the name or a long name ("Ethereal Hues - CMG -
    Church Motion Graphics") forces the flex row past the menu edge and
    prints over the neighbouring card instead of ellipsising."""
    css = client.get("/static/css/app.css").text
    assert ".bg-menu-head b { flex: 1 1 auto; min-width: 0;" in css
    assert ".bg-menu-head .badge { flex: none; }" in css
    assert "grid-template-columns: minmax(0, 1fr);" in css  # the grid row itself must not blow out either
    assert ".bg-menu-head { display: flex; align-items: center; justify-content: space-between; gap: 7px; min-width: 0; }" in css
    present_js = client.get("/static/js/present.js").text
    assert '<b title="${esc(bg.name)}">${esc(bg.name)}</b>' in present_js


def test_countdown_design_settings_are_per_text(client):
    """Title/Time/Subtext each carry their OWN design settings in the
    countdown studio: the design card writes only the picked text's keys
    (font, size, spacing, colour, glow, alignment), the shared legacy
    settings are just fallbacks, and the font selector is populated with
    every font installed on this computer plus imported library fonts —
    not the old short hardcoded list, and one font no longer forces the
    whole clock."""
    present_js = client.get("/static/js/present.js").text
    assert "const CD_LINE_KEYS = {" in present_js
    assert "function cdResolvedFont(s, key)" in present_js
    assert "function cdResolvedColor(s, key)" in present_js
    assert "function cdResolvedGlow(s, key)" in present_js
    assert "draft[lineKeys().font] = evt.target.value" in present_js
    assert "draft[lineKeys().color] = evt.target.value" in present_js
    assert "draft[lineKeys().align] = b.dataset.cdAlign" in present_js
    # the old one-font-for-the-whole-clock handler is gone
    assert "draft.title_font = value;\n      draft.sub_font = value;" not in present_js
    # untouched texts no longer FOLLOW the Time's shared settings: the
    # studio snapshots each text's resolved look into its own fields on
    # open (and a cued setlist timer does the same), so a Time edit after
    # that cannot drag Title/Subtext along
    assert "function cdMaterializeLines(s)" in present_js
    assert "cdMaterializeLines(draft)" in present_js
    assert "cdMaterializeLines(s)" in present_js
    assert "return own === null || own === undefined ? (s.font || \"\") : own;" in present_js
    # per-text fields persist with saved items/templates
    assert "title_char_spacing: numOrNull(draft.title_char_spacing)" in present_js
    assert "sub_glow_strength: numOrNull(draft.sub_glow_strength)" in present_js
    # fonts come from this computer + the library, not a hardcoded list
    assert "async function loadCdFonts" in present_js or "const loadCdFonts" in present_js
    assert "loadSystemFonts" in present_js
    assert '"/api/fonts"' in present_js

    template = client.get("/static/js/countdown-template.js").text
    assert 'id="cd-design-size"' in template  # per-text size slider in the design card
    assert "Arial Black, Arial, sans-serif" not in template  # hardcoded list gone


def test_no_duplicate_songs_in_the_service_list(client):
    """A song already in the service list cannot be added again — from
    the Add Song picker (row ticked, click explains), the generic picker
    / addItem backstop, or the Song Library's own add button."""
    present_js = client.get("/static/js/present.js").text
    assert "function slHasLyric(id, exceptIndex = -1)" in present_js
    assert "is already in the service list." in present_js
    assert 'class="song-pick-row${inService ? " in-list" : ""}"' in present_js

    lyrics_js = client.get("/static/js/lyrics.js").text
    assert "slHasLyric(id)" in lyrics_js

    css = client.get("/static/css/app.css").text
    assert ".song-pick-row.in-list" in css


def test_service_dropdown_lists_every_service_with_a_scrollbar(client):
    """The header service picker is a custom scrollable list holding every
    saved service (the native popup hid rows below the fold behind an
    invisible scrollbar); the separate Presentations library page code
    is gone — the dropdown is the one place services are listed."""
    app_js = client.get("/static/js/app.js").text
    assert "function svcRenderCombo(rows, selectedId)" in app_js
    assert "svc-combo-opt" in app_js
    assert "svcComboInit();" in app_js

    css = client.get("/static/css/app.css").text
    assert ".svc-combo-list {" in css
    assert "overflow-y: auto" in css
    assert ".svc-combo-list::-webkit-scrollbar" in css

    present = client.get("/present").text
    assert 'id="svc-combo-list"' in present
    assert client.get("/static/js/presentations.js").status_code == 404


def test_songs_are_not_autofitted_on_the_audience_output(client):
    """Song (lyric) slides render at their saved size everywhere — the
    projector's auto-fit shrink-to-margins used to make the audience
    output disagree with the Lyrics Editor and the slide cards."""
    present_js = client.get("/static/js/present.js").text
    assert "if (!isSlideDeck && !isScripture && !isSong) return;" not in present_js
    assert "if (!isSlideDeck && !isScripture) return;" in present_js
    assert "Songs are deliberately NOT auto-fitted" in present_js


def test_alignment_case_and_textbox_live_inside_the_style_button(client):
    """APPLY TO ALL SLIDES has one button (Style): Alignment and Text Box
    are tickable parts of its menu, Case is a section inside it — the
    three standalone buttons are gone."""
    js = client.get("/static/js/song-editor.js").text
    assert 'id="se-apply-style"' in js
    assert 'id="se-apply-case"' not in js
    assert 'data-applyall="alignment"' not in js
    assert 'data-applyall="textbox"' not in js
    assert "openCaseAllMenu" not in js
    assert '"alignment", "Alignment"' in js
    assert 'picked.has("alignment")' in js
    assert "Case for every slide" in js
    assert "data-case-all=" in js


def test_audience_text_sizes_ride_on_stage_width(client):
    """Audience/mini parity: song text sizes are width-based
    (19.2 units per px, like the fixed 1920-wide mini stages),
    not height-based — on a 4:3 stage the old height units rendered
    120px where the minis showed 90px, wrapping earlier."""
    present_js = client.get("/static/js/present.js").text
    assert "function widthUnits(n)" in present_js
    assert "widthUnits(size / 19.2)" in present_js
    assert "stageUnits(size / 10.8)" not in present_js


def test_lyrics_editor_sizes_text_like_the_projector(client):
    """The Lyrics Editor canvas must draw songs at the projector's size:
    width-based (the old height units read 33% larger on a 4:3 stage),
    never shrunk to fit (the projector does not fit songs either), with
    the projector's inherited default font, and its line spacing saved
    into the slide look instead of falling back to the Presentation
    preference on the projector."""
    editor_js = client.get("/static/js/song-editor.js").text
    assert "/ 19.2 * 1cqw" in editor_js
    assert "/ 10.8 * 1cqh" not in editor_js
    assert "font-family:var(--font-body, inherit)" in editor_js
    assert "var(--font-body, sans-serif)" not in editor_js
    assert "let lo = Math.min(1, 20 / size)" not in editor_js  # no shrink-to-fit
    assert "look.lh = Math.min(5, Math.max(0.6, lh))" in editor_js


def test_named_service_appears_in_the_dropdown_immediately(client):
    """Naming a service (New button, the dropdown's “— New service —”
    row, or the first-add name prompt) creates its library entry at
    once — even empty — so it shows in the list right away instead of
    only after its first autosaved item."""
    present_js = client.get("/static/js/present.js").text
    assert "slSaveToLibrary({ silent: true, allowEmpty: true })" in present_js
    assert "opts.allowEmpty" in present_js

    app_js = client.get("/static/js/app.js").text
    assert "svcNew().catch(fail)" in app_js  # placeholder row starts a new service
    assert 'TPH.post("/api/setlists"' in app_js

    css = client.get("/static/css/app.css").text
    assert "max-height: min(340px, 60vh)" in css


def test_launcher_bat_restarts_every_copy_and_verifies_present_js():
    """TPH MEDIA.bat restarts the app so the window always shows the latest
    code. That now includes closing a packaged TPH MEDIA.exe copy (it
    serves on a random free port, so the desktop.py match and the port
    kill never reached it and its window kept the old interface), and
    logging a check that the server which came up serves the current
    present.js — the file carrying the Service List Replace passage
    button (?v=189 in present.html)."""
    from pathlib import Path

    root = Path(__file__).resolve().parent.parent
    bat = (root / "TPH MEDIA.bat").read_text(encoding="utf-8", errors="ignore")
    assert "Get-Process -Name 'TPH MEDIA'" in bat
    assert "CloseMainWindow" in bat
    assert "present.js?v=189" in bat
    assert "Replace passage" in bat


def test_media_drawer_has_transparent_checkerboard_and_no_select_or_view_toggle(client):
    """The Presentation media drawer drops the select-media check button and
    the grid/strip toggle (buttons, select bar and their present.js wiring),
    always shows the grid, and gains the songs-only transparent checkerboard
    that the projector honours by painting no backdrop."""
    present = client.get("/present").text
    assert 'id="bg-transparent-btn"' in present
    assert "Make every slide of this song transparent" in present
    for gone in (
        'id="bg-select-btn"',
        'id="bg-view-toggle"',
        'id="bg-selectbar"',
        'id="bg-delete-marked"',
    ):
        assert gone not in present, gone

    present_js = client.get("/static/js/present.js").text
    assert 'qs("#bg-transparent-btn")' in present_js
    assert "state.deck.transparent" in present_js
    assert "syncBgTransparentBtn" in present_js
    for gone in (
        "bg-select-btn",
        "bg-view-toggle",
        "bgSelectMode",
        "markedBgs",
        "tph-bg-view",
    ):
        assert gone not in present_js, gone
    # the drawer is pinned to the grid view
    assert 'card.dataset.view = "grid"' in present_js


def test_css_keeps_the_hidden_attribute_working(client):
    """`.row { display: flex }` must not beat `[hidden]` — the source radio
    toggles rely on hiding whole rows via the hidden attribute."""
    css = client.get("/static/css/app.css").text
    assert "[hidden] { display: none !important; }" in css


def test_present_page_offers_live_control_and_settings(client):
    """The control screen runs the service, drives the preview transport and
    opens the output/settings windows."""
    present = client.get("/present").text
    for element_id in (
        "service-card",
        "slides-view",
        "btn-prev",
        "rail-blank",
        "rail-cc",
        "btn-next",
        "up-next-body",
        "open-output",
        "btn-golive",
        "btn-settings",
    ):
        assert f'id="{element_id}"' in present
    # shared editors + autocomplete load on both the present and song pages
    for asset in ("editors.js", "autocomplete.js"):
        assert asset in present
        assert asset in client.get("/songs").text


def test_lyric_editor_is_the_song_editor(client):
    """The Song Editor edits a song as slides: a canvas, a slide rail,
    section labels and the Paste Lyrics / Edit All sheets."""
    js = client.get("/static/js/song-editor.js").text
    assert "function openLyricEditor" in js
    assert "se-canvas-text" in js
    assert "se-slidelist" in js
    assert "SE_LABELS" in js
    assert "function openPaste" in js
    assert "function openEditAll" in js
    assert "arrange-list" not in js  # the old Arrangement panel is gone
    # Both the Songs page and Present's Edit action open the same Song
    # Editor; the Lyrics Flow drawer stays available as the quick editor.
    assert "song-editor.js" in client.get("/songs").text
    present = client.get("/present").text
    assert "song-editor.js" in present
    assert "song-editor.css" in present
    assert 'id="lyrics-flow"' in present  # the quick lyrics drawer lives here
    present_js = client.get("/static/js/present.js").text
    assert "openLyricsFlow" in present_js
    assert "openLyricEditor(song, (saved) => afterEdit(\"lyric\", saved))" in present_js


def test_delegated_handlers_read_the_clicked_element(client):
    """Regression: `on("#container", ...)` hands the handler the *container*,
    so list buttons must go through `evt.target` — reading the container's
    dataset silently did nothing (Edit/Delete/Present buttons went dead)."""
    # (settings.js had a [data-act] list too — the imported-fonts list,
    # which went away with the Fonts Settings card)
    checks = {
        "lyrics.js": 'evt.target.closest("[data-act]")',
        "bible.js": 'evt.target.closest("[data-act]")',
        "backgrounds.js": 'evt.target.closest("[data-act]")',
        "present.js": "evt.target.closest(\".slide-chip\")",
    }
    for script, needle in checks.items():
        source = client.get(f"/static/js/{script}").text
        assert needle in source, f"{script} no longer reads the clicked element"
        assert "target.dataset.act" not in source, (
            f"{script} reads dataset off the delegation root again"
        )


def test_branding_is_tph_media_everywhere(client):
    songs = client.get("/songs").text
    present = client.get("/present").text
    for page in (songs, present):
        assert "WorshipTools" not in page
        assert "TPH MEDIA" in page
    js = client.get("/static/js/api.js").text
    assert "TPH MEDIA" in js
    assert "WorshipTools" not in js


def test_text_size_defaults_and_output_scaling(client):
    """The Song Editor writes the slides' shared size (or keeps the song's
    saved size when slides differ); the output scales the deck text from
    the app-wide setting."""
    js = client.get("/static/js/song-editor.js").text
    assert "payload.text_size" in js
    assert "lyric.text_size" in js  # an untouched size is never cleared on save
    assert "slide_looks" in js  # per-slide sizes ride in the slide looks

    present = client.get("/static/js/present.js").text
    assert "deckFontSize" in present
    assert "shown.font_scale" in present
    assert "applyFontScale" in present


def test_song_editor_first_slide_box_and_popover_placement(client):
    """Two regressions: (1) grabbing the empty first-slide textbox pinned a
    ~0%-wide box, so align/position looked dead after typing — a freshly
    placed box now gets a real working size; (2) popovers were measured
    before their content painted, so the background panel opened too low
    and hid its Apply footer — content paints first, then it measures."""
    js = client.get("/static/js/song-editor.js").text
    assert "Math.max(40" in js  # placed box minimum width
    assert "Math.max(24" in js  # placed box minimum height
    pop = js[js.index("function openPop") : js.index("function openPaste")]
    assert pop.index("onReady(element)") < pop.index("element.offsetWidth")
    # exactly once: a second call double-attached every popover handler
    # (toggle buttons fired twice and cancelled themselves out)
    assert pop.count("onReady(element)") == 1


def test_song_editor_canvas_mirrors_the_output_stage(client):
    """The lyrics editor must draw its canvas exactly like the Slides minis
    and the live output: the stage takes the Settings screen ratio (--ar)
    and screen margins, the font size is px on a 1920-wide stage (width,
    not height — height read 33% larger on a 4:3 stage), the line
    background is one .ln box per line, a placed box paints at its
    dragged/resized size (legacy boxes shrink-wrap at the 62% cap), and
    songs are never shrunk to fit, exactly as the projector draws them."""
    js = client.get("/static/js/song-editor.js").text
    assert "/ 19.2 * 1cqw" in js  # projector/mini width-based font sizing
    assert "/ 10.8 * 1cqh" not in js
    assert "var(--se-fit, 1)" in js  # kept, but always reset to 1 below
    assert 'text.style.setProperty("--se-fit", "1")' in js  # no shrink-to-fit
    assert 'className = "ln"' in js  # one line box per lyric line, as live
    assert "/api/settings" in js  # the canvas reads Settings ▸ Projector screen
    assert "screen_aspect" in js
    assert "seStageRatio" in js

    css = client.get("/static/css/song-editor.css").text
    assert "aspect-ratio: var(--ar" in css  # stage shape follows Settings
    assert "var(--m-top" in css and "var(--m-left" in css  # screen margins as padding
    assert ".se-canvas-text .ln" in css
    assert "width: var(--se-ln-w, 76%);" in css  # line-box width, 76% unless placed
    assert "--se-ln-w: 100%;" in css  # a placed box fills its frame edge to edge
    assert "max-width: 62%;" in css  # legacy placed-box cap, as on the projector
    # the corner grip resizes the box, and the projector honours bw/bh —
    # the editor must only offer sizes the output paints too
    assert ".se-tb-resize" in css
    assert "se-tb-resize" in js
    assert "boxEl.style.width" in js  # painted size, not shrink-wrap only
    present_js = client.get("/static/js/present.js").text
    assert "look.bw" in present_js and "slideBox.w" in present_js
    # word motions animate word by word in the editor preview and live alike
    assert "se-word-rise" in css and "se-char" in css
    assert "se-word" in js and "SE_WORD_ANIMS" in js
    assert "ly-word" in present_js and "LYRIC_WORD_ANIMS" in present_js
    # the extended per-word set, and reappearing after blank replays motion
    for name in ("Word Blur Grow", "Word Zoom", "Word Slide", "Word Bounce", "Word Flip"):
        assert name in js, name
    assert "se-word-flip" in css
    assert "blankWasShown" in present_js and "forceReshow" in present_js
    # blanking hides the words but keeps the song's background showing
    app_css = client.get("/static/css/app.css").text
    assert "body.output.blacked #out-bg" not in app_css
    assert "body.output.blacked #out-text" in app_css
    # blank slides carry the song's background: lead blank is not the logo
    # screen, its card previews the deck backdrop, new Blank items inherit it
    assert "state.slide_index === 0 && state.source_kind" in present_js
    assert "deckBg" in present_js
    assert "background_id: backgroundId" in present_js
    # the Textbox tool adds a text box to the slide, never a new slide
    assert "function addTextBox" in js
    assert "addSlide(state.active, true)" not in js
    # the Deck Editor carries the same parity: styled prompt (no native
    # prompt()), position/animation apply-to-all, live deck auto-next
    deck_js = client.get("/static/js/deck.js").text
    assert "function deckPrompt" in deck_js
    assert "prompt('Presentation name:" not in deck_js
    assert "kind === 'position'" in deck_js and "kind === 'animation'" in deck_js
    assert 'data-apply="position"' in client.get("/slides").text
    assert "deckAutoSec" in present_js
    # Apply to all slides also carries the text box's position/size, so one
    # placement serves every slide — now as a part inside the Style menu
    assert 'data-applyall="textbox"' not in js
    assert '"textbox", "Text Box Position"' in js
    assert "slide.box = seClone(" in js


def test_song_editor_background_tools(client):
    """The layers chip opens the adjustment panel; the Background popover
    has Browse/Local media + Fit for Image/Video, a Loops library overlay,
    a pinned Apply footer, and rail checkboxes for the Selected target."""
    js = client.get("/static/js/song-editor.js").text
    for needle in (
        "Adjust the background",
        "data-bgbrowse",
        "Local Media",
        "data-bgfit",
        "Browse Loops",
        "Select Loop from Library",
        "Use Selected Media",
        "se-markbox",
        "se-loops-overlay",
    ):
        assert needle in js, needle
    css = client.get("/static/css/song-editor.css").text
    assert ".se-bgpop" in css and "overflow: hidden" in css  # pinned footer layout
    assert ".se-markbox" in css
    assert ".se-loops-grid" in css


def test_deck_editor_selected_destination_and_loops(client):
    """The deck editor's background destination gains "Selected" (marked
    thumbnails), Browse Loops opens the library overlay, and the Apply
    footer is pinned above the scrolling body."""
    js = client.get("/static/js/deck.js").text
    for needle in (
        "bgDestLabel",
        "toggleSlideMark",
        "thumb-mark",
        "Select Loop from Library",
        "Use Selected Media",
        "data-bgp-dest=\"selected\"",
    ):
        assert needle in js, needle
    css = client.get("/static/css/deck.css").text
    assert ".loop-modal" in css
    assert ".bgp-dest" in css


def test_per_song_style_controls_and_the_output(client):
    """The song editor carries per-song look fields, the shared font list
    feeds every editor, and the output applies the saved look."""
    js = client.get("/static/js/song-editor.js").text
    for control in (
        'id="se-color"',
        'id="se-line"',
        'id="se-trans-ms"',
        "data-paste-seg",
        'slide_mode: "stanza"',
    ):
        assert control in js

    shell = client.get("/static/js/app.js").text
    assert "const SYSTEM_FONTS" in shell  # fallback list, shared shell
    assert "loadSystemFonts" in shell  # the installed-fonts loader
    assert "/api/fonts/system" in shell

    deck = client.get("/static/js/deck.js").text
    assert "/api/fonts/system" in deck  # deck editor lists installed fonts
    assert "populateDeckFonts" in deck
    # the deck Size field applies live, not only on commit
    assert "'#fontSize', setFontSize" in deck
    assert "stripInlineProps" in deck  # stale spans cannot override the size

    present = client.get("/static/js/present.js").text
    assert "activeBackground" in present
    assert "applyFontScale" in present
    assert '"--font-px"' in present

    css = client.get("/static/css/app.css").text
    assert "scrollbar-gutter" in css  # lists never shift into the scrollbar


def test_logo_screen_is_wired_through_the_app(client):
    """Logo screen: an upload control in Settings ▸ Display, an output layer
    to show it, and the JS/CSS that drive both ends."""
    settings_page = client.get("/settings").text
    assert 'id="logo-file"' in settings_page
    assert 'id="logo-remove"' in settings_page

    settings_js = client.get("/static/js/settings.js").text
    assert "/api/settings/logo" in settings_js

    present = client.get("/present").text
    assert 'id="out-logo"' in present

    present_js = client.get("/static/js/present.js").text
    assert "logoShouldShow" in present_js
    assert "logo-on" in present_js

    css = client.get("/static/css/app.css").text
    assert "body.output.logo-on" in css


def test_opening_splash_and_windows_icon_are_shipped(client):
    """Opening the app plays the logo gif once per launch (sessionStorage
    guard), and the build carries the matching Windows icon — both generated
    from the same gif."""
    from pathlib import Path

    index = client.get("/present").text
    assert 'id="splash"' in index
    assert "/static/img/splash.gif" in index
    assert "sessionStorage" in index  # once per launch, not per visit
    assert "(output|stage)" in index  # never on the projector/stage windows

    # the workspace pages are reached by navigation, so they never replay it
    for page in ("/songs", "/media", "/settings"):
        assert 'id="splash"' not in client.get(page).text, page

    gif = client.get("/static/img/splash.gif")
    assert gif.status_code == 200
    assert gif.content[:3] == b"GIF"

    app_js = client.get("/static/js/app.js").text
    assert "revealSplash" in app_js
    assert '"fade"' in app_js

    css = client.get("/static/css/app.css").text
    assert "#splash" in css

    root = Path(__file__).resolve().parent.parent
    spec = (root / "TPH_MEDIA.spec").read_text(encoding="utf-8")
    assert 'icon="assets/tph.ico"' in spec
    icon = root / "assets" / "tph.ico"
    assert icon.is_file()
    assert icon.read_bytes()[:4] == b"\x00\x00\x01\x00"  # ICO magic


def test_health(client):
    payload = client.get("/api/health").json()
    assert payload["status"] == "ok"
    assert payload["app"] == "TPH MEDIA"
    assert payload["database"] == "sqlite"


def test_about(client):
    payload = client.get("/api/about").json()
    assert payload["app"] == "TPH MEDIA"
    assert payload["version"]
    assert payload["build"] == "Development"  # tests run from source
    assert payload["developer"] == "TPH Church"
    assert payload["storage_used"] >= 0


def test_about_storage_counts_media(client, settings):
    from pathlib import Path

    before = client.get("/api/about").json()["storage_used"]
    blob = Path(settings.media_dir) / "backgrounds" / "storage-probe.bin"
    blob.write_bytes(b"x" * 4096)
    after = client.get("/api/about").json()["storage_used"]
    assert after >= before + 4096
