"""Private /pvt/voice-consent recordings stay off the public narrator list."""

from __future__ import annotations

import base64
from pathlib import Path

from fastapi.testclient import TestClient

from identity.main import app
from identity.store import AccountStore
from identity.voice_consent import (
    BucketStore,
    MemoryStore,
    UnconfiguredStore,
    reset_rate_limit,
    store_for_environment,
    vultr_client_config,
)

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


def test_every_reading_and_its_transcript_are_written_to_the_bucket():
    puts = {}

    class Fake:
        def put_object(self, **kwargs):
            puts[kwargs["Key"]] = (kwargs["Body"], kwargs["ContentType"])

    item = "11111111-1111-1111-1111-111111111111"
    store = BucketStore(client=Fake(), bucket="salareen-prod")
    store.save(
        {
            "id": item,
            "name": "Ada",
            "language": "km",
            "content_type": "audio/webm",
            "readings": [
                {"id": "km-1", "text": "សួស្តី", "bytes": 3},
                {"id": "km-2", "text": "អរគុណ", "bytes": 3},
            ],
        },
        b"one",
        {"km-1": b"one", "km-2": b"two"},
    )
    assert puts[f"voice-consent/{item}/takes/km-1"][0] == b"one"
    assert puts[f"voice-consent/{item}/takes/km-2.webm"][0] == b"two"
    transcript = puts[f"voice-consent/{item}/takes/km-1.txt"][0].decode("utf-8")
    assert "language: km" in transcript and "សួស្តី" in transcript
    assert puts[f"voice-consent/{item}/record.json"][1] == "application/json"


def test_a_vultr_upload_does_not_send_the_default_checksum():
    cfg = vultr_client_config()
    assert cfg["request_checksum_calculation"] == "when_required"
    assert cfg["response_checksum_validation"] == "when_required"
    assert cfg["s3"]["addressing_style"] == "path"


def test_cloud_without_a_bucket_does_not_report_a_saved_recording(monkeypatch):
    for name in (
        "OBJECT_STORE_ENDPOINT",
        "OBJECT_STORE_BUCKET",
        "OBJECT_STORE_ACCESS_KEY",
        "OBJECT_STORE_SECRET_KEY",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("DEPLOY_MODE", "cloud")
    store = store_for_environment()
    assert isinstance(store, UnconfiguredStore)
    try:
        store.save({"id": "x"}, b"abc")
    except RuntimeError as exc:
        assert "not configured" in str(exc)
    else:
        raise AssertionError("an unconfigured cloud save must fail")


def test_each_line_is_saved_on_its_own_request():
    admin, admin_headers, _, _ = setup()
    first = client.post("/pvt/voice-consent", json=_body(
        language="en",
        takes=[{"id": "en-1", "text": "Good morning.", "audio_b64": AUDIO}],
    ))
    assert first.status_code == 200, first.text
    item_id = first.json()["id"]
    second = client.post(
        f"/pvt/voice-consent/{item_id}/takes",
        json={"id": "en-2", "text": "A second line of the reading.", "audio_b64": AUDIO, "content_type": "audio/webm"},
    )
    assert second.status_code == 200, second.text
    listed = admin.get("/pvt/voice-consent", headers=admin_headers)
    readings = {row["id"] for row in listed.json()["people"][0]["readings"]}
    assert readings == {"en-1", "en-2"}
    heard = admin.get(f"/pvt/voice-consent/{item_id}/takes/en-2", headers=admin_headers)
    assert heard.status_code == 200
    assert heard.content.startswith(b"RIFF")


def test_the_identity_image_pins_boto3():
    text = Path(__file__).resolve().parents[1].joinpath("requirements.txt").read_text(encoding="utf-8")
    assert "boto3==1.43.108" in text


def test_a_storage_failure_says_why():
    setup()

    class Boom:
        def save(self, *args, **kwargs):
            raise RuntimeError("AccessDenied")

    app.state.voice_consent_store = Boom()
    saved = client.post("/pvt/voice-consent", json=_body())
    assert saved.status_code == 500
    assert "AccessDenied" in saved.json()["detail"]
    assert "could not be saved" in saved.json()["detail"]


def test_a_signature_that_does_not_match_the_name_is_refused():
    setup()
    resp = client.post("/pvt/voice-consent", json=_body(signature="Someone Else"))
    assert resp.status_code == 422


def test_the_save_path_imports_the_vultr_helper_and_region():
    from aoep_shared.providers.object_store import _s3_region
    from aoep_shared.translation_store import s3_client_config

    assert _s3_region("https://sjc1.vultrobjects.com") == "sjc1"
    cfg = s3_client_config()
    built = vultr_client_config()
    assert built["request_checksum_calculation"] == cfg["request_checksum_calculation"] == "when_required"
    assert built["response_checksum_validation"] == "when_required"
    assert built["s3"]["addressing_style"] == "path"
    assert built["read_timeout"] == 60
    try:
        from botocore.config import Config
    except ImportError:
        return
    Config(**built)


def test_a_bucket_read_failure_is_not_reported_as_a_missing_recording():
    admin, admin_headers, _member, _member_headers = setup()

    class Broken:
        def get_object(self, **kwargs):
            raise RuntimeError("FlexibleChecksumError")

        def list_objects_v2(self, **kwargs):
            raise RuntimeError("FlexibleChecksumError")

    app.state.voice_consent_store = BucketStore(client=Broken(), bucket="salareen-prod")
    item_id = "11111111-1111-1111-1111-111111111111"
    second = client.post(
        f"/pvt/voice-consent/{item_id}/takes",
        json={"id": "en-2", "text": "A second line of the reading.", "audio_b64": AUDIO, "content_type": "audio/webm"},
    )
    assert second.status_code == 500, second.text
    assert "FlexibleChecksumError" in second.json()["detail"]
    assert "no such recording" not in second.json()["detail"]
    listed = admin.get("/pvt/voice-consent", headers=admin_headers)
    assert listed.status_code == 500, listed.text
    assert "could not be listed" in listed.json()["detail"]
    assert "FlexibleChecksumError" in listed.json()["detail"]


def test_a_missing_bucket_object_stays_a_not_found():
    setup()

    class Missing(Exception):
        response = {"Error": {"Code": "NoSuchKey"}, "ResponseMetadata": {"HTTPStatusCode": 404}}

    class Gone:
        def get_object(self, **kwargs):
            raise Missing()

    app.state.voice_consent_store = BucketStore(client=Gone(), bucket="salareen-prod")
    item_id = "11111111-1111-1111-1111-111111111111"
    second = client.post(
        f"/pvt/voice-consent/{item_id}/takes",
        json={"id": "en-2", "text": "A second line of the reading.", "audio_b64": AUDIO, "content_type": "audio/webm"},
    )
    assert second.status_code == 404, second.text
