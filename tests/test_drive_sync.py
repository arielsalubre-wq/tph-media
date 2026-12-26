"""Google Drive sync: Drive is a file source, the library stays local."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.config import Settings
from app.errors import ValidationError
from app.routers import drive as drive_router
from app.services import drive_sync
from app.services.settings import store_override

SAMPLE_DIR = Path(__file__).parent.parent / "sample_data"
TINY_PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d494844520000000100000001080600000"
    "01f15c4890000000d49444154789c636000020000050001a5f645400000000049454e44ae426082"
)


class FakeDriveClient:
    """A Drive folder with fixed files and in-memory bytes."""

    def __init__(self, files: list[dict]) -> None:
        self.files = files
        self.by_id = {item["id"]: item for item in files}
        self.downloaded: list[str] = []

    def list_files(self, folder_id: str) -> list[dict]:
        assert folder_id == "folder_123"
        return self.files

    def download(self, file_id: str) -> bytes:
        self.downloaded.append(file_id)
        return self.by_id[file_id]["body"]


def _file(file_id: str, name: str, body: bytes, checksum: str | None = None) -> dict:
    return {
        "id": file_id,
        "name": name,
        "mimeType": "application/octet-stream",
        "md5Checksum": checksum or f"hash-{file_id}",
        "size": str(len(body)),
        "body": body,
    }


def _configure(app, credentials: str = "creds.json", folder: str = "folder_123") -> None:
    with app.state.db.session() as session:
        store_override(session, "drive_folder_id", folder)
        store_override(session, "drive_credentials", credentials)
        session.commit()


def _patch_client(monkeypatch, client: FakeDriveClient) -> None:
    monkeypatch.setattr(drive_router, "build_client", lambda path: client)


# --- pure helpers ----------------------------------------------------------


def test_classify_and_folder_link_parsing() -> None:
    assert drive_sync.classify("Amazing Grace.txt") == "lyric"
    assert drive_sync.classify("notes.md") == "lyric"
    assert drive_sync.classify("KJV.xml") == "bible"
    assert drive_sync.classify("Sunset.png") == "background"
    assert drive_sync.classify("Hymn.ttf") == "font"
    assert drive_sync.classify("notes.docx") is None

    url = "https://drive.google.com/drive/folders/1AbC-_XYZ?usp=sharing"
    assert drive_sync.normalize_folder_id(url) == "1AbC-_XYZ"
    assert drive_sync.normalize_folder_id(" plain_id ") == "plain_id"
    with pytest.raises(ValidationError):
        drive_sync.normalize_folder_id("folder' OR true--")

    assert drive_sync.display_title("01 - Amazing Grace.txt") == "Amazing Grace"
    assert drive_sync.bible_code("KJV.xml") == "KJV"


# --- endpoint tests --------------------------------------------------------


def test_sync_imports_lyrics_and_skips_unknown_files(app, client, monkeypatch) -> None:
    _configure(app)
    fake = FakeDriveClient(
        [
            _file("1", "01 - Amazing Grace.txt", b"[Verse 1]\nAmazing grace, how sweet\n"),
            _file("2", "notes.docx", b"not for this app"),
        ]
    )
    _patch_client(monkeypatch, fake)

    response = client.post("/api/drive/sync")
    assert response.status_code == 200
    body = response.json()
    assert body["imported"] == 1
    assert body["skipped"] == 1
    assert fake.downloaded == ["1"]  # never downloads what it cannot use

    songs = client.get("/api/lyrics").json()["lyrics"]
    assert [song["title"] for song in songs] == ["Amazing Grace"]
    assert "Amazing grace" in songs[0]["lyrics"]


def test_second_sync_skips_unchanged_then_updates_changed(
    app, client, monkeypatch
) -> None:
    _configure(app)
    fake = FakeDriveClient([_file("1", "Song.txt", b"[Chorus]\nOne\n")])
    _patch_client(monkeypatch, fake)

    assert client.post("/api/drive/sync").json()["imported"] == 1
    assert client.post("/api/drive/sync").json()["unchanged"] == 1

    fake.by_id["1"]["body"] = b"[Chorus]\nTwo\n"
    fake.by_id["1"]["md5Checksum"] = "hash-1-v2"
    result = client.post("/api/drive/sync").json()
    assert result["updated"] == 1
    songs = client.get("/api/lyrics").json()["lyrics"]
    assert len(songs) == 1  # same song, no duplicate
    assert "Two" in songs[0]["lyrics"]


def test_status_reports_configuration_and_last_sync(app, client) -> None:
    _configure(app)
    status = client.get("/api/drive/status").json()
    assert status["configured"] is True
    assert status["folder_id"] == "folder_123"
    assert status["last_sync"] is None


def test_one_bad_file_does_not_abort_sync(app, client, monkeypatch) -> None:
    _configure(app)
    fake = FakeDriveClient(
        [
            _file("1", "Good.txt", b"[Verse 1]\nGood words\n"),
            _file("2", "Empty.txt", b""),
        ]
    )
    _patch_client(monkeypatch, fake)

    result = client.post("/api/drive/sync").json()
    assert result["imported"] == 1
    assert result["failed"] == 1
    failed = [row for row in result["results"] if row["status"] == "failed"]
    assert failed[0]["name"] == "Empty.txt"
    assert failed[0]["detail"] == "The file is empty."


def test_sync_imports_background_font_and_bible(app, client, monkeypatch) -> None:
    _configure(app)
    bible = (SAMPLE_DIR / "tph_sample.xml").read_bytes()
    fake = FakeDriveClient(
        [
            _file("1", "Sunset.png", TINY_PNG),
            _file("2", "Hymn.ttf", b"fake font bytes"),
            _file("3", "tph_sample.xml", bible),
        ]
    )
    _patch_client(monkeypatch, fake)

    result = client.post("/api/drive/sync").json()
    assert result["imported"] == 3, result["results"]

    assert [row["name"] for row in client.get("/api/backgrounds").json()["backgrounds"]] == [
        "Sunset"
    ]
    assert [row["family"] for row in client.get("/api/fonts").json()["fonts"]] == [
        "Hymn"
    ]
    versions = client.get("/api/bible/versions").json()["versions"]
    assert [row["code"] for row in versions] == ["TPHSAMPLE"]


def test_sync_requires_folder_and_credentials(app, client, monkeypatch) -> None:
    fake = FakeDriveClient([])
    _patch_client(monkeypatch, fake)
    response = client.post("/api/drive/sync")
    assert response.status_code == 422
    assert "folder" in response.json()["detail"].lower()
    assert fake.downloaded == []


def test_missing_credentials_file_is_a_clear_error(app, client) -> None:
    _configure(app, credentials="does-not-exist.json")
    response = client.post("/api/drive/sync")
    assert response.status_code == 400
    assert "Credentials file not found" in response.json()["detail"]


def test_state_file_is_not_needed_when_nothing_was_synced(settings: Settings) -> None:
    assert drive_sync.load_state(drive_sync.state_path(settings)) == {
        "version": 1,
        "files": {},
        "last_sync": None,
    }
    assert not (Path(settings.media_dir) / ".drive-sync.json").exists()
    assert drive_sync.state_path(settings).name == ".drive-sync.json"
