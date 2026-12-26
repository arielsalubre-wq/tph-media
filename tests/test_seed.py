"""The demo seeder — used by ``python seed.py`` and ``exe --seed``."""

from __future__ import annotations

import importlib.util
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.demo import seed
from app.main import create_app


def _settings(tmp_path: Path) -> Settings:
    return Settings(
        database_url=f"sqlite:///{tmp_path / 'seed.db'}",
        media_dir=str(tmp_path / "media"),
        default_bible_version="",
        # count only the demo backgrounds, not the shipped gradient pack
        builtin_backgrounds=False,
    )


def test_seed_loads_demo_data(tmp_path: Path):
    settings = _settings(tmp_path)
    summary = seed(settings, reset=True)
    assert any("Bible: KJV" in line for line in summary)
    assert "Lyrics: 3 added" in summary
    assert "Sermons: 1 added" in summary
    assert "Backgrounds: 2 added" in summary

    with TestClient(create_app(settings)) as client:
        assert len(client.get("/api/lyrics").json()["lyrics"]) == 3
        sermons = client.get("/api/sermons").json()["sermons"]
        assert len(sermons) == 1
        assert sermons[0]["slide_count"] == 5
        versions = client.get("/api/bible/versions").json()["versions"]
        assert len(versions) == 1
        assert versions[0]["verse_count"] == 27
        backgrounds = client.get("/api/backgrounds").json()["backgrounds"]
        assert len(backgrounds) == 2
        # the SVG files really exist on disk and are served
        for bg in backgrounds:
            assert client.get(bg["url"]).status_code == 200


def test_installer_seed_uses_the_current_appdata_library(tmp_path: Path, monkeypatch):
    """pack_seed must ship what the INSTALLED app actually uses — the copy
    under %APPDATA%\\TPH MEDIA — and fall back to the repo for source runs."""
    appdata = tmp_path / "appdata"
    live = appdata / "TPH MEDIA"
    (live / "media").mkdir(parents=True)
    (live / "tphmedia.db").write_bytes(b"live database")
    monkeypatch.setenv("APPDATA", str(appdata))

    script = Path(__file__).resolve().parent.parent / "assets" / "pack_seed.py"
    spec = importlib.util.spec_from_file_location("pack_seed_live", script)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    assert module.SOURCE_DB == live / "tphmedia.db"
    assert module.SOURCE_MEDIA == live / "media"

    # with no installed copy it goes back to the repository
    (live / "tphmedia.db").unlink()
    (live / "media").rmdir()
    spec = importlib.util.spec_from_file_location("pack_seed_repo", script)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    assert module.SOURCE_DB == module.ROOT / "tphmedia.db"
    assert module.SOURCE_MEDIA == module.ROOT / "media"


def test_seed_is_idempotent(tmp_path: Path):
    settings = _settings(tmp_path)
    seed(settings, reset=True)
    second = seed(settings)  # no reset: must not duplicate anything
    assert "Lyrics: 0 added" in second
    assert "Sermons: 0 added" in second
    assert "Backgrounds: 0 added" in second

    with TestClient(create_app(settings)) as client:
        assert len(client.get("/api/bible/versions").json()["versions"]) == 1
        assert len(client.get("/api/lyrics").json()["lyrics"]) == 3
        assert len(client.get("/api/sermons").json()["sermons"]) == 1
