"""Library → Drive upload: text/XML generated from the DB, files copied as-is."""

from __future__ import annotations

from pathlib import Path

from app.bible.importer import parse_bible_xml
from app.errors import AppError
from app.models import Background
from app.routers import drive as drive_router
from app.services import drive_export
from app.services.settings import store_override


class FakeUploadClient:
    """Records uploads instead of talking to Google."""

    def __init__(self, existing: dict[str, dict[str, str]] | None = None) -> None:
        self.existing = existing or {}
        self.folder_names: dict[str, str] = {}
        self.folders: dict[str, str] = {}
        self.uploads: list[dict] = []

    def ensure_folder(self, parent_id: str, name: str) -> str:
        folder_id = self.folders.get(name)
        if folder_id is None:
            folder_id = f"folder-{len(self.folders) + 1}"
            self.folders[name] = folder_id
        self.folder_names[folder_id] = name
        return folder_id

    def files_in(self, folder_id: str) -> dict[str, str]:
        return dict(self.existing.get(self.folder_names.get(folder_id, ""), {}))

    def upload(
        self, folder_id: str, name: str, body: bytes | Path, existing_id: str | None
    ) -> str:
        content = body.read_bytes() if isinstance(body, Path) else body
        self.uploads.append(
            {
                "category": self.folder_names.get(folder_id, ""),
                "name": name,
                "body": content,
                "existing_id": existing_id,
            }
        )
        return "uploaded-id"


def _configure(app, folder: str = "folder_123") -> None:
    with app.state.db.session() as session:
        store_override(session, "drive_folder_id", folder)
        store_override(session, "drive_credentials", "creds.json")
        session.commit()


def _use_fake(monkeypatch, fake: FakeUploadClient) -> None:
    monkeypatch.setattr(drive_router, "build_upload_client", lambda path: fake)


def _uploaded(fake: FakeUploadClient, name: str) -> dict:
    return next(row for row in fake.uploads if row["name"] == name)


def test_export_uploads_all_library_content(
    app, client, monkeypatch, make_lyric, import_bible, upload_background
) -> None:
    _configure(app)
    make_lyric(title="Amazing Grace", lyrics="[Verse 1]\nAmazing grace, how sweet")
    import_bible(code="KJV")
    upload_background(filename="Sunset.png", name="Sunset")
    font = client.post("/api/fonts?filename=Hymn.ttf", content=b"font bytes")
    assert font.status_code == 201

    fake = FakeUploadClient()
    _use_fake(monkeypatch, fake)
    result = client.post("/api/drive/export")
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["created"] == 4, body["results"]
    assert [row["name"] for row in fake.uploads] == [
        "Amazing Grace.txt",
        "KJV.xml",
        "Sunset.png",
        "Hymn.ttf",
    ]
    assert [row["category"] for row in fake.uploads] == [
        "lyrics",
        "bible",
        "backgrounds",
        "fonts",
    ]

    assert b"Amazing grace" in _uploaded(fake, "Amazing Grace.txt")["body"]
    assert _uploaded(fake, "Hymn.ttf")["body"] == b"font bytes"

    xml = _uploaded(fake, "KJV.xml")["body"]
    parsed = parse_bible_xml(xml, code="KJV")
    assert parsed.code == "KJV"
    assert parsed.verses


def test_export_does_not_upload_powerpoint_slides(
    app, client, monkeypatch, settings
) -> None:
    _configure(app)
    root = Path(settings.media_dir) / "backgrounds"
    root.mkdir(parents=True, exist_ok=True)
    (root / "slide1.jpg").write_bytes(b"jpeg bytes")
    with app.state.db.session() as session:
        session.add(
            Background(
                name="Deck - 1 Slide one",
                filename="slide1.jpg",
                media_type="image",
                loop=False,
                source="pptx",
            )
        )
        session.commit()

    fake = FakeUploadClient()
    _use_fake(monkeypatch, fake)
    result = client.post("/api/drive/export").json()
    assert result["total"] == 0, result["results"]
    assert fake.uploads == []
    assert "slides" not in fake.folders


def test_export_updates_same_named_file_instead_of_duplicating(
    app, client, monkeypatch, make_lyric
) -> None:
    _configure(app)
    make_lyric(title="Amazing Grace", lyrics="Line")
    fake = FakeUploadClient(existing={"lyrics": {"Amazing Grace.txt": "old-id"}})
    _use_fake(monkeypatch, fake)

    result = client.post("/api/drive/export").json()
    assert result["updated"] == 1
    assert result["created"] == 0
    assert _uploaded(fake, "Amazing Grace.txt")["existing_id"] == "old-id"


def test_export_skips_media_when_the_local_file_is_missing(
    app, client, monkeypatch, settings, upload_background
) -> None:
    _configure(app)
    upload_background(filename="Gone.png", name="Gone")
    for path in (Path(settings.media_dir) / "backgrounds").iterdir():
        path.unlink()

    fake = FakeUploadClient()
    _use_fake(monkeypatch, fake)
    result = client.post("/api/drive/export").json()
    assert result["skipped"] == 1
    assert result["created"] == 0
    assert result["results"][0]["detail"] == "File is missing on this PC."


def test_export_can_skip_files_already_in_drive(app, client, monkeypatch, make_lyric) -> None:
    _configure(app)
    make_lyric(title="Already There", lyrics="Words")
    fake = FakeUploadClient(existing={"lyrics": {"Already There.txt": "existing-id"}})
    _use_fake(monkeypatch, fake)

    result = client.post("/api/drive/export?update_existing=false").json()
    assert result["unchanged"] == 1
    assert result["created"] == 0
    assert fake.uploads == []


def test_export_reports_folder_errors_instead_of_500(
    app, client, monkeypatch, make_lyric
) -> None:
    _configure(app)
    make_lyric(title="Song", lyrics="Words")

    class BrokenClient(FakeUploadClient):
        def ensure_folder(self, parent_id: str, name: str) -> str:
            raise AppError("No write permission on this folder.")

    _use_fake(monkeypatch, BrokenClient())
    response = client.post("/api/drive/export")
    assert response.status_code == 200
    assert response.json()["failed"] == 1
    assert response.json()["results"][0]["detail"] == "No write permission on this folder."


def test_export_requires_configuration(app, client, monkeypatch) -> None:
    fake = FakeUploadClient()
    _use_fake(monkeypatch, fake)
    response = client.post("/api/drive/export")
    assert response.status_code == 422
    assert "folder" in response.json()["detail"].lower()


def test_export_helpers() -> None:
    assert drive_export._safe_name('Song: "Live"/2', ".txt") == "Song Live 2.txt"
    used: set[str] = set()
    assert drive_export._unique("Song.txt", used) == "Song.txt"
    assert drive_export._unique("Song.txt", used) == "Song (2).txt"
