"""Private /pvt/voice-consent recordings stay off the public narrator list."""

from __future__ import annotations

import base64

from fastapi.testclient import TestClient

from identity.main import app
from identity.store import AccountStore
from identity.voice_consent import MemoryStore, reset_rate_limit

client = TestClient(app)
AUDIO = base64.b64encode(b"RIFF" + b"\x00" * 32).decode()


def setup():
    reset_rate_limit()
    app.state.voice_consent_store = MemoryStore()
    app.state.accounts = AccountStore()
    app.state.accounts.seed_admin("admin@salareen.com", "88888888", username="admin")
    admin = TestClient(app)
    member = TestClient(app)
    token = admin.post("/auth/login", json={"email": "admin@salareen.com", "password": "88888888"}).json()["token"]
    signed = member.post("/auth/signup", json={"email": "member-voice@example.com", "password": "S3cretpass"}).json()["token"]
    return admin, {"Authorization": f"Bearer {token}"}, member, {"Authorization": f"Bearer {signed}"}


def _body(**extra):
    payload = {
        "name": "Ada Lovelace",
        "signature": "Ada Lovelace",
        "role": "employee",
        "agreements": ["commercial_use", "model_training", "course_narration", "may_withdraw"],
        "content_type": "audio/webm",
        "audio_b64": AUDIO,
    }
    payload.update(extra)
    return payload


def test_a_person_can_record_and_only_an_admin_can_hear_it():
    admin, admin_headers, member, member_headers = setup()
    saved = TestClient(app).post("/pvt/voice-consent", json=_body())
    assert saved.status_code == 200, saved.text
    item_id = saved.json()["id"]

    assert TestClient(app).get("/pvt/voice-consent").status_code == 401
    assert member.get("/pvt/voice-consent", headers=member_headers).status_code == 403
    assert member.get(f"/pvt/voice-consent/{item_id}/audio", headers=member_headers).status_code == 403

    listed = admin.get("/pvt/voice-consent", headers=admin_headers)
    assert listed.status_code == 200, listed.text
    row = listed.json()["people"][0]
    assert row["name"] == "Ada Lovelace" and row["use_on_website"] is False
    assert "audio" not in row

    audio = admin.get(f"/pvt/voice-consent/{item_id}/audio", headers=admin_headers)
    assert audio.status_code == 200
    assert audio.content.startswith(b"RIFF")

    marked = admin.post(f"/pvt/voice-consent/{item_id}/decision", headers=admin_headers, json={"use_on_website": True})
    assert marked.status_code == 200, marked.text
    assert marked.json()["use_on_website"] is True


def test_each_reading_is_stored_and_an_admin_can_play_it():
    admin, admin_headers, _member, _member_headers = setup()
    saved = TestClient(app).post("/pvt/voice-consent", json=_body(
        language="en",
        takes=[
            {"id": "en-1", "text": "Good morning.", "audio_b64": AUDIO},
            {"id": "en-2", "text": "Read the next line.", "audio_b64": base64.b64encode(b"RIFF" + b"\x01" * 16).decode()},
        ],
    ))
    assert saved.status_code == 200, saved.text
    item_id = saved.json()["id"]
    assert saved.json()["readings"] == 2
    listed = admin.get("/pvt/voice-consent", headers=admin_headers)
    readings = listed.json()["people"][0]["readings"]
    assert [row["id"] for row in readings] == ["en-1", "en-2"]
    second = admin.get(f"/pvt/voice-consent/{item_id}/takes/en-2", headers=admin_headers)
    assert second.status_code == 200
    assert second.content.startswith(b"RIFF")


def test_a_signature_that_does_not_match_the_name_is_refused():
    setup()
    resp = client.post("/pvt/voice-consent", json=_body(signature="Someone Else"))
    assert resp.status_code == 422
