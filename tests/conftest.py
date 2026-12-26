"""Shared fixtures: an isolated app per test, plus helpers to build data."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

SAMPLE_DIR = Path(__file__).resolve().parent.parent / "sample_data"

# One real pixel of a 1x1 PNG — enough for the servers, which just store bytes.
TINY_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)
TINY_MP4 = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64


@pytest.fixture()
def settings(tmp_path: Path) -> Settings:
    return Settings(
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        media_dir=str(tmp_path / "media"),
        default_bible_version="",
        # the shipped gradient pack has its own test; every other test starts
        # with an empty library so its counts stay exact
        builtin_backgrounds=False,
    )


@pytest.fixture()
def app(settings: Settings):
    return create_app(settings)


@pytest.fixture()
def client(app) -> TestClient:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def sample_file() -> Path:
    return SAMPLE_DIR / "tph_sample.xml"


@pytest.fixture()
def import_bible(client: TestClient, sample_file: Path):
    """POST the sample XML and return the import summary."""

    def _import(*, code: str = "KJV", replace: bool = False, expect: int = 201) -> dict:
        query = f"filename={sample_file.name}&code={code}"
        if replace:
            query += "&replace=true"
        response = client.post(
            f"/api/bible/import?{query}",
            content=sample_file.read_bytes(),
        )
        assert response.status_code == expect, response.text
        return response.json()

    return _import


@pytest.fixture()
def make_lyric(client: TestClient):
    """Create a lyric through the API and return its dict."""

    def _make(
        title: str = "Test Song",
        lyrics: str = "[Verse 1]\nLine one\nLine two\n\n[Chorus]\nSing along",
        author: str | None = "Author",
        **extra,
    ) -> dict:
        response = client.post(
            "/api/lyrics",
            json={"title": title, "author": author, "lyrics": lyrics, **extra},
        )
        assert response.status_code == 201, response.text
        return response.json()

    return _make


@pytest.fixture()
def make_sermon(client: TestClient):
    """Create a sermon through the API and return its dict."""

    def _make(
        title: str = "Test Sermon",
        speaker: str | None = "Pastor Test",
        slides: list[dict] | None = None,
        **extra,
    ) -> dict:
        if slides is None:
            slides = [
                {
                    "heading": "Introduction",
                    "body": "Line one\nLine two",
                    "notes": "Say hello",
                },
                {"heading": "Point 1", "body": "Big idea", "notes": ""},
            ]
        response = client.post(
            "/api/sermons",
            json={"title": title, "speaker": speaker, "slides": slides, **extra},
        )
        assert response.status_code == 201, response.text
        return response.json()

    return _make


@pytest.fixture()
def upload_background(client: TestClient):
    """Upload a background through the raw-bytes endpoint."""

    def _upload(
        filename: str = "demo.png",
        content: bytes = TINY_PNG,
        *,
        name: str | None = None,
        loop: bool | None = None,
        speed: float | None = None,
        duration: float | None = None,
        source: str | None = None,
    ) -> dict:
        query = f"?filename={filename}"
        if name:
            query += f"&name={name}"
        if loop is not None:
            query += f"&loop={'true' if loop else 'false'}"
        if speed is not None:
            query += f"&speed={speed}"
        if duration is not None:
            query += f"&duration={duration}"
        if source:
            query += f"&source={source}"
        response = client.post(
            query.replace("?", "/api/backgrounds?", 1), content=content
        )
        assert response.status_code == 201, response.text
        return response.json()

    return _upload
