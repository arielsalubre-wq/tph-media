"""Bible import: formats, versions, lookup and search."""

from __future__ import annotations

from pathlib import Path

from tests.conftest import SAMPLE_DIR


def test_import_sample_version(client, import_bible):
    summary = import_bible()
    assert summary["version"]["code"] == "KJV"
    assert summary["verses"] > 0
    assert summary["books"] == 5
    assert summary["format"] in {"zefania", "osis", "generic"}
    assert summary["version"]["is_default"] is True

    versions = client.get("/api/bible/versions").json()["versions"]
    assert len(versions) == 1
    assert versions[0]["verse_count"] == summary["verses"]


def test_import_conflict_then_replace(client, import_bible):
    import_bible()
    import_bible(expect=409)  # same code, no replace flag
    summary = import_bible(replace=True)
    assert summary["replaced"] is True
    assert len(client.get("/api/bible/versions").json()["versions"]) == 1


def test_all_three_sample_formats_import(client, sample_file: Path):
    variants = [
        ("zefania_sample.xml", "ZEF"),
        ("osis_sample.xml", "OSI"),
        ("tph_sample.xml", "GEN"),
    ]
    for filename, code in variants:
        path = SAMPLE_DIR / filename
        response = client.post(
            f"/api/bible/import?filename={filename}&code={code}",
            content=path.read_bytes(),
        )
        assert response.status_code == 201, f"{filename}: {response.text}"
        assert response.json()["verses"] > 0

    codes = {v["code"] for v in client.get("/api/bible/versions").json()["versions"]}
    assert codes == {"ZEF", "OSI", "GEN"}


def test_empty_body_is_rejected(client):
    response = client.post("/api/bible/import?filename=empty.xml", content=b"")
    assert response.status_code == 422


def test_make_default_and_delete(client, import_bible):
    first = import_bible(code="AAA")
    second = import_bible(code="BBB")

    assert second["version"]["is_default"] is False  # AAA claimed default first
    made = client.post(f"/api/bible/versions/{second['version']['id']}/default").json()
    assert made["is_default"] is True

    versions = client.get("/api/bible/versions").json()["versions"]
    defaults = [v["code"] for v in versions if v["is_default"]]
    assert defaults == ["BBB"]

    assert client.delete(f"/api/bible/versions/{first['version']['id']}").status_code == 200
    codes = {v["code"] for v in client.get("/api/bible/versions").json()["versions"]}
    assert codes == {"BBB"}


def test_lookup_returns_screen_ready_groups(client, import_bible):
    import_bible()
    found = client.get("/api/bible/lookup?ref=John 3:16-17").json()
    assert found["version"]["code"] == "KJV"
    assert found["reference"] == "John 3:16-17"
    assert found["verse_count"] == 2
    assert len(found["groups"]) == 1
    group = found["groups"][0]
    assert group["reference"] == "John 3:16-17"
    assert [v["verse"] for v in group["verses"]] == [16, 17]
    assert all(v["text"] for v in group["verses"])


def test_lookup_respects_verses_per_slide(client, import_bible):
    import_bible()
    one = client.get("/api/bible/lookup?ref=Psalm 23&verses_per_slide=1").json()
    many = client.get("/api/bible/lookup?ref=Psalm 23&verses_per_slide=6").json()
    assert len(one["groups"]) > len(many["groups"])
    assert sum(len(g["verses"]) for g in one["groups"]) == one["verse_count"]


def test_lookup_errors(client, import_bible):
    import_bible()
    assert client.get("/api/bible/lookup?ref=NotABook 1:1").status_code == 422
    assert client.get("/api/bible/lookup?ref=John 3:16&version=NOPE").status_code == 404
    # a chapter the sample does not contain
    assert client.get("/api/bible/lookup?ref=John 21:25").status_code == 404


def test_lookup_without_any_bible_is_404(client):
    response = client.get("/api/bible/lookup?ref=John 3:16")
    assert response.status_code == 404
    assert "No Bible" in response.json()["detail"]


def test_search(client, import_bible):
    import_bible()
    hits = client.get("/api/bible/search?q=world").json()
    assert hits["version"]["code"] == "KJV"
    assert hits["matches"]
    assert all("world" in m["text"].lower() for m in hits["matches"])


def test_outline_and_chapter_read(client, import_bible):
    import_bible()
    version_id = client.get("/api/bible/versions").json()["versions"][0]["id"]
    outline = client.get(f"/api/bible/versions/{version_id}/outline").json()
    names = {book["name"] for book in outline["books"]}
    assert "John" in names and "Genesis" in names

    john = next(b for b in outline["books"] if b["name"] == "John")
    chapter = client.get(
        f"/api/bible/versions/{version_id}/chapters/43/{john['chapters'][0]}"
    ).json()
    assert chapter["verses"]
    verse_numbers = [v["verse"] for v in chapter["verses"]]
    assert verse_numbers == sorted(verse_numbers)  # ascending, no gaps out of order
