"""Staff translation review: access, no duplicate work, progress."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from aoep_shared import translation_review as tr
from aoep_shared.course_translation_library import load_translation
from fastapi.testclient import TestClient
from identity.main import app
from identity.store import AccountStore

client = TestClient(app)


def _write_library(root: Path) -> None:
    """Fake fr and es files, shaped like the current catalog, for a few courses."""
    from aoep_shared.audio_courses import build_catalog

    for course in [c for c in build_catalog("en", "en") if not c.id.startswith("lang-")][:6]:
        for lang in ("fr", "es"):
            folder = root / course.id
            folder.mkdir(parents=True, exist_ok=True)
            rows = [{"heading": f"{lang} {s.heading}", "text": f"{lang} {s.text}", "kind": "narration"}
                    for s in course.segments]
            (folder / f"{lang}.json").write_text(json.dumps({"course_id": course.id, "segments": rows}))


@pytest.fixture(autouse=True)
def _library(monkeypatch, tmp_path):
    _write_library(tmp_path)
    monkeypatch.setenv("AOEP_COURSE_TRANSLATION_DIR", str(tmp_path))
    monkeypatch.setenv("TRANSLATION_REVIEWER_EMAILS", "reviewer@example.com")
    tr._machine_for_language.cache_clear()
    tr._course_lengths.cache_clear()
    tr._course_index.cache_clear()
    tr._unit_courses.cache_clear()
    app.state.review_store = tr.ReviewStore(tr.MemoryKV())
    app.state.accounts = AccountStore()
    app.state.accounts.seed_admin("admin@salareen.com", "88888888", username="admin")


def _token(email: str, password: str) -> dict:
    r = client.post("/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _member(email: str) -> dict:
    app.state.accounts.create(email, "Passw0rd!x")
    return _token(email, "Passw0rd!x")


def test_hidden_from_ordinary_members_and_anonymous():
    assert client.get("/admin/translation-review/overview").status_code in (401, 403)
    member = _member("someone@example.com")
    assert client.get("/admin/translation-review/overview", headers=member).status_code == 403


def test_listed_reviewer_and_admin_can_open_it():
    admin = _token("admin@salareen.com", "88888888")
    assert client.get("/admin/translation-review/overview", headers=admin).status_code == 200
    rev = _member("reviewer@example.com")
    assert client.get("/admin/translation-review/overview", headers=rev).status_code == 200


def test_two_reviewers_never_get_the_same_unit_and_a_saved_review_is_final():
    admin = _token("admin@salareen.com", "88888888")
    rev = _member("reviewer@example.com")
    # Login sets an HttpOnly session cookie, and the service copies that cookie
    # over Authorization. Drop it so these two bearer tokens stay two people.
    client.cookies.clear()
    first = client.get("/admin/translation-review/next", params={"lang": "fr"}, headers=admin).json()["unit"]
    second = client.get("/admin/translation-review/next", params={"lang": "fr"}, headers=rev).json()["unit"]
    assert first and second and first["key"] != second["key"]
    assert first["pages"] >= second["pages"]  # most-reused first

    body = {"lang": "fr", "key": first["key"], "verdict": "correct"}
    assert client.post("/admin/translation-review/submit", json=body, headers=admin).status_code == 200
    again = client.post("/admin/translation-review/submit", json=body, headers=rev)
    assert again.status_code == 409 and "admin@salareen.com" in again.json()["detail"]


def test_submitted_units_leave_the_queue_and_progress_counts_pages():
    admin = _token("admin@salareen.com", "88888888")
    before = client.get("/admin/translation-review/next", params={"lang": "fr"}, headers=admin).json()
    unit = before["unit"]
    done = client.post(
        "/admin/translation-review/submit",
        json={"lang": "fr", "key": unit["key"], "verdict": "better", "text": "Texte meilleur."},
        headers=admin,
    ).json()["stats"]
    assert done["units_reviewed"] == 1
    assert done["pages_covered"] == unit["pages"] > 0
    assert done["units_remaining"] == before["stats"]["units_total"] - 1
    nxt = client.get("/admin/translation-review/next", params={"lang": "fr"}, headers=admin).json()["unit"]
    assert nxt["key"] != unit["key"]


def test_a_fix_needs_text_and_a_wrong_source_is_flagged_without_training_text():
    admin = _token("admin@salareen.com", "88888888")
    unit = client.get("/admin/translation-review/next", params={"lang": "fr"}, headers=admin).json()["unit"]
    bad = client.post("/admin/translation-review/submit",
                      json={"lang": "fr", "key": unit["key"], "verdict": "small_fix"}, headers=admin)
    assert bad.status_code == 400
    ok = client.post("/admin/translation-review/submit",
                     json={"lang": "fr", "key": unit["key"], "verdict": "source_wrong", "note": "off topic"},
                     headers=admin)
    assert ok.status_code == 200
    assert client.get("/admin/translation-review/export", params={"lang": "fr"}, headers=admin).json()["pairs"] == []


def test_export_has_the_final_text_for_correct_and_typed_reviews():
    admin = _token("admin@salareen.com", "88888888")
    a = client.get("/admin/translation-review/next", params={"lang": "es"}, headers=admin).json()["unit"]
    client.post("/admin/translation-review/submit", json={"lang": "es", "key": a["key"], "verdict": "correct"}, headers=admin)
    b = client.get("/admin/translation-review/next", params={"lang": "es"}, headers=admin).json()["unit"]
    client.post("/admin/translation-review/submit",
                json={"lang": "es", "key": b["key"], "verdict": "better", "text": "Mejor texto."}, headers=admin)
    pairs = client.get("/admin/translation-review/export", params={"lang": "es"}, headers=admin).json()["pairs"]
    assert {p["verdict"] for p in pairs} == {"correct", "better"}
    assert next(p for p in pairs if p["verdict"] == "better")["target"]["text"] == "Mejor texto."


def test_overview_lists_every_language_even_those_not_translated_yet():
    admin = _token("admin@salareen.com", "88888888")
    langs = client.get("/admin/translation-review/overview", headers=admin).json()["languages"]
    assert len(langs) == 26
    by = {row["lang"]: row for row in langs}
    assert by["fr"]["translated"] and by["fr"]["units_total"] > 0
    assert by["km"]["translated"] is False and by["km"]["units_total"] == 0
    assert [r["lang"] for r in langs][:2] == sorted(r["lang"] for r in langs if r["translated"])[:2] or langs[0]["translated"]


def test_courses_are_completed_only_when_every_translated_language_is_reviewed():
    admin = _token("admin@salareen.com", "88888888")
    store = app.state.review_store
    totals = client.get("/admin/translation-review/courses", headers=admin).json()["totals"]
    assert totals["courses_translated"] == 6 and totals["courses_completed"] == 0
    assert totals["courses_not_started"] == totals["courses"] - 6

    course_id = next(iter(tr._course_index()))
    keys = list(dict.fromkeys(tr._course_index()[course_id]["keys"]))
    for lang in ("fr", "es"):
        for key in keys:
            if key in tr._machine_for_language(lang, tr._library_signature(lang)):
                try:
                    store.submit(lang, key, "a@example.com", "correct")
                except LookupError:
                    pass  # a passage shared with another course was already reviewed
    body = client.get("/admin/translation-review/courses", headers=admin).json()
    done = [c for c in body["completed"] if c["id"] == course_id]
    assert done and sorted(done[0]["complete"]) == ["es", "fr"]
    assert body["totals"]["courses_completed"] >= 1
    assert all(course_id != c["id"] for c in body["in_progress"])


def test_the_queue_finishes_a_started_course_before_opening_a_new_one():
    admin = _token("admin@salareen.com", "88888888")
    first = client.get("/admin/translation-review/next", params={"lang": "fr"}, headers=admin).json()["unit"]
    client.post("/admin/translation-review/submit", json={"lang": "fr", "key": first["key"], "verdict": "correct"}, headers=admin)
    owners = set(tr._unit_courses()[first["key"]])
    for _ in range(3):
        unit = client.get("/admin/translation-review/next", params={"lang": "fr"}, headers=admin).json()["unit"]
        assert set(tr._unit_courses()[unit["key"]]) & owners, "stayed in the started course"
        client.post("/admin/translation-review/submit", json={"lang": "fr", "key": unit["key"], "verdict": "correct"}, headers=admin)


def test_unfinished_partial_files_are_not_listed_as_languages(tmp_path, monkeypatch):
    lib = tmp_path / "only-this"
    folder = lib / "audio-x"
    folder.mkdir(parents=True)
    (folder / "fr.json").write_text("{}")
    (folder / "de.partial.json").write_text("{}")
    monkeypatch.setenv("AOEP_COURSE_TRANSLATION_DIR", str(lib))
    assert tr.reviewable_languages() == ["fr"]


def _json_files(root: Path) -> dict:
    return {path.relative_to(root).as_posix(): path.read_bytes() for path in sorted(root.rglob("*.json"))}


def _write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def test_small_fix_and_better_write_every_played_course(monkeypatch, tmp_path):
    """Played files gain the final heading and text. Short, missing, and other languages do not."""
    key_fix, key_other, key_better = "unit-fix", "unit-other", "unit-better"
    key_ok, key_wrong = "unit-ok", "unit-wrong"
    index = {
        "course-a": {"title": "A", "order": 0, "segments": 4, "keys": [key_other, key_fix, key_better]},
        "course-b": {"title": "B", "order": 1, "segments": 2, "keys": [key_fix, key_ok]},
        "course-short": {"title": "Short", "order": 2, "segments": 3, "keys": [key_fix]},
        "course-absent": {"title": "Absent", "order": 3, "segments": 1, "keys": [key_fix]},
        "course-bad": {"title": "Bad", "order": 4, "segments": 1, "keys": [key_fix]},
        "course-wrong": {"title": "Wrong", "order": 5, "segments": 1, "keys": [key_wrong]},
    }
    owners: dict = {}
    for course_id, info in index.items():
        for key in info["keys"]:
            owners.setdefault(key, [])
            if course_id not in owners[key]:
                owners[key].append(course_id)
    machines = {
        key_fix: {"heading": "Ancien titre", "text": "ancien texte"},
        key_other: {"heading": "Autre", "text": "autre texte"},
        key_better: {"heading": "Titre machine", "text": "texte machine"},
        key_ok: {"heading": "Bon titre", "text": "bon texte"},
        key_wrong: {"heading": "Mauvais", "text": "mauvais texte"},
    }
    units = {
        key: {"heading": "English", "text": key, "pages": 1, "titles": [], "where": []}
        for key in machines
    }
    monkeypatch.setattr(tr, "_course_index", lambda: index)
    monkeypatch.setattr(tr, "_course_lengths", lambda: {cid: row["segments"] for cid, row in index.items()})
    monkeypatch.setattr(tr, "_unit_courses", lambda: owners)
    monkeypatch.setattr(tr, "_catalog_units", lambda: units)
    monkeypatch.setattr(tr, "_machine_for_language", lambda lang, signature: machines)

    provenance = {
        "pipeline": "v2.9",
        "source_sha256": "abc123",
        "engine": "nllb",
        "model": "nllb-200",
        "backfilled": False,
        "glossary_terms_applied": ["Nile"],
    }
    course_a = {
        "course_id": "course-a",
        "title": "Rivers",
        "category": "History",
        "language": "fr",
        "source": "batch-v2",
        "license": "CC BY-SA 4.0",
        "provenance": provenance,
        "segments": [
            {"heading": "Gap", "text": "", "kind": "silence", "keep": "gap"},
            {"heading": "Autre", "text": "autre texte", "kind": "narration", "keep": "other"},
            {"heading": "Ancien titre", "text": "ancien texte", "kind": "example", "keep": "fix"},
            {"heading": "Avant", "text": "avant mieux", "kind": "narration", "keep": "better"},
        ],
    }
    course_b = {
        "course_id": "course-b",
        "title": "Boats",
        "category": "History",
        "language": "fr",
        "source": "batch-v2",
        "provenance": {"pipeline": "v2.9", "source_sha256": "beef", "engine": "nllb"},
        "segments": [
            {"heading": "Ancien titre", "text": "ancien texte", "kind": "narration", "keep": "b-fix"},
            {"heading": "Bon titre", "text": "bon texte", "kind": "narration", "keep": "b-ok"},
        ],
    }
    _write_json(tmp_path / "course-a" / "fr.json", course_a)
    _write_json(tmp_path / "course-a" / "es.json", {
        "course_id": "course-a",
        "title": "Rios",
        "language": "es",
        "source": "batch-v2",
        "segments": [{"heading": "Hueco", "text": "vacio", "kind": "narration"}],
    })
    _write_json(tmp_path / "course-b" / "fr.json", course_b)
    _write_json(tmp_path / "course-short" / "fr.json", {
        "course_id": "course-short",
        "title": "Short",
        "language": "fr",
        "segments": [{"heading": "Ancien titre", "text": "ancien texte", "kind": "narration"}],
    })
    _write_json(tmp_path / "course-wrong" / "fr.json", {
        "course_id": "course-wrong",
        "title": "Wrong",
        "language": "fr",
        "segments": [{"heading": "Mauvais", "text": "mauvais texte", "kind": "narration"}],
    })
    bad = tmp_path / "course-bad" / "fr.json"
    bad.parent.mkdir(parents=True)
    bad.write_text("{", encoding="utf-8")

    store = tr.ReviewStore(tr.MemoryKV())
    before = _json_files(tmp_path)
    store.submit("fr", key_ok, "ada@example.com", "correct")
    store.submit("fr", key_wrong, "ada@example.com", "source_wrong", note="the English is off topic")
    assert _json_files(tmp_path) == before
    assert not (tmp_path / "course-absent" / "fr.json").exists()

    saved = store.submit(
        "fr", key_fix, "ada@example.com", "small_fix",
        heading=" Titre   corrigé ", text=" Texte   corrigé. ",
    )
    assert saved["final"] == {"heading": "Titre corrigé", "text": "Texte corrigé."}
    written = {
        path for path, blob in _json_files(tmp_path).items()
        if before.get(path) != blob
    }
    assert written == {"course-a/fr.json", "course-b/fr.json", "index.json"}

    data_a = _read_json(tmp_path / "course-a" / "fr.json")
    assert data_a["provenance"] == provenance
    assert data_a["license"] == "CC BY-SA 4.0"
    assert data_a["source"] == "batch-v2"
    assert data_a["source_language"] == "en"
    assert data_a["title"] == "Rivers"
    assert [row["text"] for row in data_a["segments"]] == [
        "", "autre texte", "Texte corrigé.", "avant mieux",
    ]
    assert data_a["segments"][0] == course_a["segments"][0]
    assert data_a["segments"][1] == course_a["segments"][1]
    fix = data_a["segments"][2]
    assert fix["heading"] == "Titre corrigé"
    assert fix["kind"] == "example"
    assert fix["keep"] == "fix"
    assert fix["reviewed"] is True
    assert fix["verdict"] == "small_fix"
    assert fix["reviewer"] == "ada@example.com"
    assert "reviewed" not in data_a["segments"][3]

    data_b = _read_json(tmp_path / "course-b" / "fr.json")
    assert data_b["provenance"]["source_sha256"] == "beef"
    assert data_b["segments"][1] == course_b["segments"][1]
    assert data_b["segments"][0]["text"] == "Texte corrigé."
    assert data_b["segments"][0]["reviewed"] is True
    assert data_b["segments"][0]["keep"] == "b-fix"
    assert data_b["segments"][0]["kind"] == "narration"

    after_fix = _json_files(tmp_path)
    better = store.submit("fr", key_better, "bea@example.com", "better", text="  Bien   mieux. ")
    assert better["final"] == {"heading": "Titre machine", "text": "Bien mieux."}
    changed_again = {
        path for path, blob in _json_files(tmp_path).items()
        if after_fix.get(path) != blob
    }
    assert "course-a/fr.json" in changed_again
    assert "course-b/fr.json" not in changed_again
    assert "course-a/es.json" not in changed_again
    assert "course-short/fr.json" not in changed_again
    assert "course-wrong/fr.json" not in changed_again
    data_a = _read_json(tmp_path / "course-a" / "fr.json")
    assert data_a["segments"][2]["text"] == "Texte corrigé."
    assert data_a["segments"][2]["verdict"] == "small_fix"
    better_row = data_a["segments"][3]
    assert better_row["heading"] == "Titre machine"
    assert better_row["text"] == "Bien mieux."
    assert better_row["reviewed"] is True
    assert better_row["verdict"] == "better"
    assert better_row["reviewer"] == "bea@example.com"
    assert better_row["kind"] == "narration"
    assert better_row["keep"] == "better"
    assert data_a["provenance"] == provenance
    assert len(data_a["segments"]) == 4

    index_rows = {row["course_id"]: row for row in _read_json(tmp_path / "index.json")["courses"]}
    assert "fr" in index_rows["course-a"]["languages"]
    assert "fr" in index_rows["course-b"]["languages"]
    assert "course-short" not in index_rows
    assert "course-absent" not in index_rows
    assert "course-bad" not in index_rows
    assert "course-wrong" not in index_rows
    assert bad.read_text(encoding="utf-8") == "{"
    assert not (tmp_path / "course-absent" / "fr.json").exists()

    manual = _read_json(tmp_path / "course-b" / "fr.json")
    manual["segments"][0]["text"] = "MANUAL"
    manual["segments"][0].pop("reviewed", None)
    _write_json(tmp_path / "course-b" / "fr.json", manual)
    snap = _json_files(tmp_path)
    with pytest.raises(LookupError, match="ada@example.com"):
        store.submit("fr", key_fix, "other@example.com", "small_fix", heading="X", text="nope")
    assert _json_files(tmp_path) == snap


def test_source_wrong_leaves_fixture_files_and_small_fix_updates_them():
    """The autouse library is the played course: small_fix changes that JSON, source_wrong does not."""
    store = tr.ReviewStore(tr.MemoryKV())
    root = tr.library_dir()
    keys = list(store._machine("fr"))
    assert len(keys) >= 3
    ok_key, wrong_key, fix_key = keys[0], keys[1], keys[2]
    before = _json_files(root)
    store.submit("fr", ok_key, "ada@example.com", "correct")
    store.submit("fr", wrong_key, "ada@example.com", "source_wrong", note="source")
    assert _json_files(root) == before

    provenance = {
        "pipeline": "v2.9",
        "source_sha256": "abc123",
        "engine": "nllb",
        "model": "nllb-200",
        "backfilled": False,
        "glossary_terms_applied": ["Nile"],
    }
    prepared = {}
    absent = []
    for course_id in tr._unit_courses()[fix_key]:
        path = root / course_id / "fr.json"
        if not path.is_file():
            absent.append(path)
            continue
        record = _read_json(path)
        rows = record.get("segments") or []
        if len(rows) != tr._course_lengths().get(course_id):
            continue
        record["provenance"] = provenance
        record["title"] = "Played title"
        record["category"] = "History"
        record["source"] = "batch-v2"
        record["license"] = "CC BY-SA 4.0"
        for row in rows:
            if isinstance(row, dict):
                row["keep"] = "yes"
        _write_json(path, record)
        prepared[course_id] = _read_json(path)
    assert prepared
    es_before = {path: path.read_bytes() for path in root.glob("*/es.json")}
    untouched = {
        path: path.read_bytes()
        for path in root.glob("*/fr.json")
        if path.parent.name not in prepared
    }

    store.submit(
        "fr", fix_key, "ada@example.com", "small_fix",
        heading="Titre revu", text="Texte revu.",
    )

    for path in absent:
        assert not path.exists()
    for path, blob in es_before.items():
        assert path.read_bytes() == blob
    for path, blob in untouched.items():
        assert path.read_bytes() == blob

    for course_id, original in prepared.items():
        path = root / course_id / "fr.json"
        data = _read_json(path)
        assert data["provenance"] == provenance
        assert data["license"] == "CC BY-SA 4.0"
        assert data["source"] == "batch-v2"
        assert data["source_language"] == "en"
        assert data["title"] == "Played title"
        assert len(data["segments"]) == len(original["segments"])
        slots = [i for i, key in enumerate(tr._course_index()[course_id]["keys"]) if key == fix_key]
        content = [
            i for i, row in enumerate(original["segments"])
            if isinstance(row, dict) and row.get("heading") and row.get("text")
        ]
        expected = {content[slot] for slot in slots}
        assert expected
        for index, row in enumerate(data["segments"]):
            if index not in expected:
                assert row == original["segments"][index]
                continue
            assert original["segments"][index]["text"] != "Texte revu."
            assert row["heading"] == "Titre revu"
            assert row["text"] == "Texte revu."
            assert row["kind"] == original["segments"][index]["kind"]
            assert row["keep"] == "yes"
            assert row["reviewed"] is True
            assert row["verdict"] == "small_fix"
            assert row["reviewer"] == "ada@example.com"
        loaded = load_translation(course_id, "fr", root)
        assert loaded is not None
        assert loaded["provenance"]["source_sha256"] == "abc123"
        assert any(
            row.get("text") == "Texte revu." and row.get("reviewed") is True
            for row in loaded["segments"]
        )
