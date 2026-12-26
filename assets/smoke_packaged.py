"""Smoke-test the packaged app: assets, version, features, encoding."""

from __future__ import annotations

import json
import re
import sys
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:64322"


def get(path: str) -> str:
    with urllib.request.urlopen(BASE + path, timeout=10) as resp:
        return resp.read().decode("utf-8", "replace")


def post(path: str, body: bytes) -> str:
    req = urllib.request.Request(
        BASE + path,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.read().decode("utf-8", "replace")


def delete(path: str) -> int:
    req = urllib.request.Request(BASE + path, method="DELETE")
    with urllib.request.urlopen(req, timeout=10) as resp:
        resp.read()
        return resp.status


def main() -> int:
    fails: list[str] = []

    # version comes from the running build — the build script bumps it every time
    health = get("/api/health")
    print(f"health: {health}")
    match = re.search(r'"version"\s*:\s*"(\d+\.\d+\.\d+)"', health.replace(" ", ""))
    if not match:
        fails.append(f"no version in /api/health: {health}")
        version = "?"
    else:
        version = match.group(1)
        print(f"version: {version}")

    # --- present.html: the Service Setlist control screen -------------------
    present = get("/present")
    v15 = len(re.findall(r"\?v=15", present))
    print(f"present.html: v=15 x{v15}")
    if v15 < 6:  # 1 stylesheet + 5 scripts
        fails.append(f"expected >=6 v=15 refs, got {v15}")
    for stale in re.findall(r"\?v=1[01234]", present):
        fails.append(f"stale asset ref {stale} in present.html")
    for element_id in (
        "service-card",
        "sl-date",
        "sl-name",
        "sl-add-btn",
        "sl-save",
        "sl-list",
        "bg-select",
        "slides-view",
        "btn-next",
        "output-root",
        "out-text",
    ):
        if f'id="{element_id}"' not in present:
            fails.append(f"present.html missing #{element_id}")
    for gone in ("sermons.js", "music.js", 'id="filmstrip"', 'id="lyric-select"',
                 'id="stage-root"', 'id="open-stage"', "?stage=1"):
        if gone in present:
            fails.append(f"present.html still carries {gone}")
    if "Service Setlist" not in present:
        fails.append("Service Setlist heading missing")
    if "â€" in present:
        fails.append("mojibake in packaged present.html")
    if "TPH MEDIA \u2014 Present" not in present:
        fails.append("present title not a proper em dash")

    # --- present.js: setlist module, slide cards, no stage -------------------
    js = get("/static/js/present.js?v=15")
    for token, label in [
        ("function cueItem", "cueItem"),
        ("function renderGroups", "slide cards in the centre column"),
        ("function renderSetlist", "Service Setlist rows with the merged Service functions"),
        ("function itemMatches", "item matching"),
        ("KIND_BADGE", "kind badges"),
        ("tph-service", "service setlist storage"),
        ("function slSaveToLibrary", "save setlist to Presentations"),
        ("function slOpenSaved", "open a saved setlist"),
        ("previewClears", "preview-clearing"),
        ("function setText", "setText guard"),
        ("function setFace", "setFace guard"),
        ("hist-chip", "scripture history chips"),
        ("golive", "go live button"),
    ]:
        print(f"  present.js {label}: {token in js}")
        if token not in js:
            fails.append(f"present.js missing {label}")
    for gone, label in [
        ("renderLyricPicker", "old lyric picker"),
        ("syncVideoRemove", "old video picker"),
        ("tph:video-live", "music hand-off"),
        ("#filmstrip", "filmstrip selector"),
        ("IS_STAGE", "stage display mode"),
        ("function ensureDeck", "deck cache for other groups"),
        ("stage-root", "stage display root"),
        ("startStage", "stage display boot"),
    ]:
        if gone in js:
            fails.append(f"present.js still carries {label} ({gone})")

    # --- app.css: the v13 + v14 + v15 layers --------------------------------
    css = get("/static/css/app.css?v=15")
    print(f"app.css: {len(css)} bytes")
    for token, label in [
        (".sl-groups", "grouped column layout"),
        (".slg-head", "group header"),
        (".k-lyric", "kind badge colours"),
        (".sl-groups::-webkit-scrollbar", "group list scrollbar"),
        ("scrollbar-width: thin", "scrollbar sizing for Firefox"),
        (".monitors", "monitor tiles"),
        ("golive-breathe", "golive breathe animation"),
        ("--accent: #ffd165", "amber accent"),
        ("hist-chip", "history chip styling"),
        ("prefers-reduced-motion", "reduced-motion guard"),
    ]:
        print(f"  app.css {label}: {token in css}")
        if token not in css:
            fails.append(f"app.css missing {label}")
    for gone, label in [
        ("#stage-root", "stage display layout"),
        ("body.stage", "stage pane projector"),
        (".stage-panes", "stage panes"),
    ]:
        if gone in css:
            fails.append(f"app.css still carries {label} ({gone})")

    # --- the workspace pages: Song Library, Slides, Media -------------------
    songs = get("/songs")
    print(f"songs.html: {len(songs)} bytes")
    if 'id="lyric-list"' not in songs:
        fails.append("song list missing on the Song Library page")
    if 'id="editor"' in songs:
        fails.append("deck editor still embedded in the Song Library page")
    if "â€" in songs:
        fails.append("mojibake in packaged Song Library page")
    if "TPH MEDIA \u2014 Song Library" not in songs:
        fails.append("song library title not a proper em dash")

    slides = get("/slides")
    print(f"slides page: {len(slides)} bytes")
    if 'id="decksGrid"' not in slides or 'id="editor"' not in slides:
        fails.append("deck library/editor missing on the Slides page")

    media = get("/media")
    print(f"media page: {len(media)} bytes")
    for marker in (
        'id="tab-backgrounds"',
        "backgrounds.js",
    ):
        if marker not in media:
            fails.append(f"{marker} missing on the Media page")

    # --- old scripts must be gone from the package -------------------------
    for asset in ("/static/js/sermons.js", "/static/js/music.js", "/static/js/videos.js"):
        try:
            get(asset)
            fails.append(f"{asset} still served")
        except urllib.error.HTTPError as err:
            print(f"  {asset}: {err.code}")
            if err.code != 404:
                fails.append(f"{asset} returned {err.code}")

    # --- stage-first API check against the packaged build ------------------
    post("/api/present/load", b'{"kind":"lyric","lyric_id":1,"stage":true}')
    state = json.loads(get("/api/present/state"))
    staged = state.get("staged")
    print(f"after stage: live={state.get('source_kind')} staged={staged and staged.get('source_kind')}")
    if state.get("source_kind") != "none" and staged is None:
        fails.append("stage did not park the deck in preview")

    post("/api/present/go-live", b"{}")
    state2 = json.loads(get("/api/present/state"))
    print(f"after go-live: live={state2.get('source_kind')} staged={state2.get('staged')}")
    if state2.get("source_kind") != "lyric":
        fails.append("go-live did not put the deck on the projector")

    # --- GET /api/present/deck builds slides without touching state -------
    deck = json.loads(get("/api/present/deck?kind=lyric&lyric_id=1"))
    total = deck.get("total") or len(deck.get("slides") or [])
    print(f"deck: {total} slides, source_kind={deck.get('source_kind')}")
    if not total:
        fails.append("GET /api/present/deck returned no slides")
    state3 = json.loads(get("/api/present/state"))
    if state3.get("slide_index") != state2.get("slide_index"):
        fails.append("GET /api/present/deck moved the live slide")

    # --- Presentation library: save / list / open / delete a setlist -------
    created = json.loads(
        post(
            "/api/setlists",
            json.dumps(
                {
                    "name": "Smoke setlist",
                    "date": "2026-01-04",
                    "items": [{"type": "lyric", "id": 1}],
                }
            ).encode("utf-8"),
        )
    )
    setlist_id = created.get("id")
    print(f"setlist saved: id={setlist_id} items={created.get('item_count')}")
    if not setlist_id or created.get("item_count") != 1:
        fails.append("POST /api/setlists did not save the service")
    listing = json.loads(get("/api/setlists"))
    names = [row.get("name") for row in listing.get("setlists", [])]
    if "Smoke setlist" not in names:
        fails.append("saved setlist missing from GET /api/setlists")
    if setlist_id:
        opened = json.loads(get(f"/api/setlists/{setlist_id}"))
        if not opened.get("items"):
            fails.append("GET /api/setlists/{id} came back without its items")
        if delete(f"/api/setlists/{setlist_id}") != 200:
            fails.append("DELETE /api/setlists/{id} failed")

    print()
    if fails:
        print("SMOKE FAILED:")
        for f in fails:
            print(f"  - {f}")
        return 1
    print(f"SMOKE OK: version {version}, v=15 assets, setlist save + no stage display, encoding clean")
    return 0


if __name__ == "__main__":
    sys.exit(main())
