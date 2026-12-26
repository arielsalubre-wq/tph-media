"""Final probes against the running packaged build (v15)."""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:64322"


def get(path: str) -> tuple[int, str]:
    try:
        with urllib.request.urlopen(BASE + path, timeout=10) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode("utf-8", "replace")


def post(path: str, body: bytes) -> tuple[int, str]:
    req = urllib.request.Request(
        BASE + path,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode("utf-8", "replace")


def main() -> int:
    fails: list[str] = []

    # pages
    for page in ("/", "/present", "/present?output=1"):
        status, body = get(page)
        print(f"GET {page}: {status} ({len(body)} bytes)")
        if status != 200:
            fails.append(f"{page} -> {status}")
        if "â€" in body:
            fails.append(f"mojibake in {page}")

    # the stage display is gone: no stage root, no stage button (?stage=1
    # now serves the plain control screen instead of a second layout)
    _, present = get("/present")
    for token in ('id="stage-root"', 'id="stage-clock"', 'class="stage-panes"',
                  'id="stage-next-body"', 'id="open-stage"'):
        if token in present:
            fails.append(f"present still carries {token}")
    status, stage_page = get("/present?stage=1")
    print(f"GET /present?stage=1: {status} (stage display removed)")
    if status != 200 or 'id="stage-root"' in stage_page:
        fails.append("stage URL should fall back to the control screen")

    # assets: v15 everywhere, old scripts gone
    for asset in ("/static/css/app.css?v=15", "/static/js/present.js?v=15",
                  "/static/js/presentations.js?v=15"):
        status, body = get(asset)
        print(f"GET {asset}: {status} ({len(body)} bytes)")
        if status != 200:
            fails.append(f"{asset} -> {status}")
        if "â€" in body:
            fails.append(f"mojibake in {asset}")

    for asset in ("/static/js/sermons.js", "/static/js/music.js",
                  "/static/js/music.js?v=15"):
        status, _ = get(asset)
        print(f"GET {asset}: {status}")
        if status != 404:
            fails.append(f"{asset} should be gone, got {status}")

    # the Presentation library lists saved setlists (and an unknown id 404s)
    status, body = get("/api/setlists")
    print(f"GET /api/setlists: {status}")
    if status != 200 or "setlists" not in json.loads(body or "{}"):
        fails.append(f"/api/setlists -> {status}")
    status, _ = get("/api/setlists/999999")
    print(f"GET /api/setlists/999999: {status}")
    if status != 404:
        fails.append(f"unknown setlist -> {status}, want 404")

    # GET /api/present/deck with each supported kind
    for query in ("kind=lyric&lyric_id=1", "kind=sermon&sermon_id=1",
                  "kind=scripture&reference=John+3:16"):
        status, body = get(f"/api/present/deck?{query}")
        try:
            data = json.loads(body)
            total = data.get("total") or len(data.get("slides") or [])
        except ValueError:
            total = 0
            data = {}
        print(f"deck {query}: {status}, {total} slides")
        if status != 200:
            fails.append(f"deck {query} -> {status}")
        elif not total:
            # an unknown id legitimately 404s; a known one must build slides
            if status == 200:
                fails.append(f"deck {query} built 0 slides")
        for field in ("source_kind", "title", "slides"):
            if status == 200 and field not in data:
                fails.append(f"deck {query} missing {field}")

    # bad kind rejected
    status, _ = get("/api/present/deck?kind=banana")
    print(f"deck bad kind: {status}")
    if status != 422:
        fails.append(f"deck bad kind -> {status}, want 422")

    # POST /api/present/picture accepts an image id and stages it
    status, body = post("/api/present/picture", b'{"background_id":1,"stage":true}')
    print(f"picture stage: {status}")
    if status not in (200, 404, 422):
        fails.append(f"picture -> {status}")

    # state shape carries everything the control screen reads
    _, state_body = get("/api/present/state")
    state = json.loads(state_body)
    for field in ("source_kind", "source_id", "title", "reference", "deck",
                  "total", "slide_index", "blank", "staged", "background"):
        if field not in state:
            fails.append(f"state missing {field}")
    print(f"state: kind={state.get('source_kind')} total={state.get('total')} "
          f"staged={'yes' if state.get('staged') else 'no'}")

    print()
    if fails:
        print("PROBES FAILED:")
        for f in fails:
            print(f"  - {f}")
        return 1
    print("PROBES OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
