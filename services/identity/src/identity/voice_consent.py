"""Private company-voice consent recordings stored on Vultr object storage.

The public narrator list is separate. A person can sign and record at
/pvt/enrollment. An operator admin can listen and mark a recording for the
website. Marking does not publish clips.
"""

from __future__ import annotations

import base64
import binascii
import json
import logging
import os
import re
import time
import uuid
from typing import Any, Protocol

logger = logging.getLogger("aoep.voice_consent")

from fastapi import Depends, HTTPException, Request
from fastapi.responses import Response

AGREEMENTS = ("commercial_use", "model_training", "course_narration", "may_withdraw")
ROLES = ("owner", "employee")
MAX_AUDIO = 6_000_000
MAX_TAKE = 3_000_000
MAX_TAKES = 12
MAX_TOTAL = 16_000_000
PREFIX = "voice-consent"
_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_TAKE = re.compile(r"^[a-z]{2,4}-\d{1,2}$")
_HITS: dict[str, list[float]] = {}


class ConsentStore(Protocol):
    def save(self, record: dict, audio: bytes, takes: dict[str, bytes] | None = None) -> dict: ...
    def add_take(self, item_id: str, take_id: str, text: str, audio: bytes, content_type: str) -> dict | None: ...
    def list_records(self) -> list[dict]: ...
    def audio_of(self, item_id: str) -> tuple[bytes, str] | None: ...
    def take_of(self, item_id: str, take_id: str) -> tuple[bytes, str] | None: ...
    def decide(self, item_id: str, use_on_website: bool) -> dict | None: ...


class MemoryStore:
    def __init__(self) -> None:
        self.records: dict[str, dict] = {}
        self.audio: dict[str, tuple[bytes, str]] = {}
        self.takes: dict[str, dict[str, tuple[bytes, str]]] = {}

    def save(self, record: dict, audio: bytes, takes: dict[str, bytes] | None = None) -> dict:
        self.records[record["id"]] = dict(record)
        self.audio[record["id"]] = (audio, record["content_type"])
        if takes:
            self.takes[record["id"]] = {key: (blob, record["content_type"]) for key, blob in takes.items()}
        return dict(record)

    def add_take(self, item_id: str, take_id: str, text: str, audio: bytes, content_type: str) -> dict | None:
        row = self.records.get(item_id)
        if row is None:
            return None
        readings = [item for item in (row.get("readings") or []) if isinstance(item, dict) and item.get("id") != take_id]
        readings.append({"id": take_id, "text": text, "bytes": len(audio)})
        row["readings"] = readings
        row["bytes"] = sum(int(item.get("bytes") or 0) for item in readings)
        row["content_type"] = content_type or row.get("content_type") or "audio/webm"
        self.takes.setdefault(item_id, {})[take_id] = (audio, row["content_type"])
        if item_id not in self.audio:
            self.audio[item_id] = (audio, row["content_type"])
        return dict(row)

    def list_records(self) -> list[dict]:
        return sorted(self.records.values(), key=lambda row: row.get("created_at", ""), reverse=True)

    def audio_of(self, item_id: str) -> tuple[bytes, str] | None:
        return self.audio.get(item_id)

    def take_of(self, item_id: str, take_id: str) -> tuple[bytes, str] | None:
        return self.takes.get(item_id, {}).get(take_id)

    def decide(self, item_id: str, use_on_website: bool) -> dict | None:
        row = self.records.get(item_id)
        if row is None:
            return None
        row["use_on_website"] = bool(use_on_website)
        return dict(row)


def vultr_client_config() -> dict:
    """boto3 1.43 checksums make Vultr drop the upload. Turn them off."""
    from aoep_shared.translation_store import s3_client_config

    cfg = s3_client_config()
    cfg["connect_timeout"] = 10
    cfg["read_timeout"] = 60
    return cfg


def _object_missing(exc: Exception) -> bool:
    """True only for a missing key. A checksum or permission error must stay visible."""
    response = getattr(exc, "response", None)
    if not isinstance(response, dict):
        return False
    code = str((response.get("Error") or {}).get("Code") or "")
    status = (response.get("ResponseMetadata") or {}).get("HTTPStatusCode")
    return code in {"NoSuchKey", "404", "NotFound"} or status == 404


def _audio_ext(content_type: str) -> str:
    ctype = (content_type or "").lower()
    if "webm" in ctype:
        return "webm"
    if "wav" in ctype:
        return "wav"
    if "mpeg" in ctype or "mp3" in ctype:
        return "mp3"
    if "mp4" in ctype or "m4a" in ctype or "aac" in ctype:
        return "m4a"
    if "ogg" in ctype:
        return "ogg"
    return "bin"


class BucketStore:
    """Private prefix voice-consent/ on the cluster bucket. No public ACL."""

    def __init__(self, client: Any = None, bucket: str = "") -> None:
        self._injected = client
        self._injected_bucket = bucket

    def _client(self):
        if self._injected is not None:
            return self._injected
        # boto3 1.43 sends a checksum Vultr answers empty. Set this before the
        # client is built; a new image is not required for the flag to apply.
        os.environ["AWS_REQUEST_CHECKSUM_CALCULATION"] = "when_required"
        os.environ["AWS_RESPONSE_CHECKSUM_VALIDATION"] = "when_required"
        import boto3
        from botocore.config import Config

        from aoep_shared.providers.object_store import _s3_region

        endpoint = os.environ["OBJECT_STORE_ENDPOINT"].strip()
        cfg = vultr_client_config()
        try:
            config = Config(**cfg)
        except TypeError:
            cfg.pop("request_checksum_calculation", None)
            cfg.pop("response_checksum_validation", None)
            config = Config(**cfg)
        region = os.environ.get("OBJECT_STORE_REGION", "").strip() or _s3_region(endpoint)
        return boto3.client(
            "s3",
            endpoint_url=endpoint,
            aws_access_key_id=os.environ["OBJECT_STORE_ACCESS_KEY"].strip(),
            aws_secret_access_key=os.environ["OBJECT_STORE_SECRET_KEY"].strip(),
            region_name=region,
            config=config,
        )

    def _bucket(self) -> str:
        if self._injected_bucket:
            return self._injected_bucket
        return os.environ["OBJECT_STORE_BUCKET"].strip()

    def _put(self, client, bucket: str, key: str, body: bytes, content_type: str) -> None:
        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=body,
            ContentLength=len(body),
            ContentType=content_type,
        )

    def _read(self, client, bucket: str, key: str):
        """Return the object, or None when that key is absent. Any other storage error is raised."""
        try:
            return client.get_object(Bucket=bucket, Key=key)
        except Exception as exc:
            if _object_missing(exc):
                return None
            raise

    def save(self, record: dict, audio: bytes, takes: dict[str, bytes] | None = None) -> dict:
        client = self._client()
        bucket = self._bucket()
        item_id = record["id"]
        ext = _audio_ext(record["content_type"])
        self._put(client, bucket, f"{PREFIX}/{item_id}/audio", audio, record["content_type"])
        self._put(client, bucket, f"{PREFIX}/{item_id}/audio.{ext}", audio, record["content_type"])
        texts = {
            str(item.get("id")): str(item.get("text") or "")
            for item in (record.get("readings") or [])
            if isinstance(item, dict)
        }
        for take_id, blob in (takes or {}).items():
            self._put(client, bucket, f"{PREFIX}/{item_id}/takes/{take_id}", blob, record["content_type"])
            self._put(client, bucket, f"{PREFIX}/{item_id}/takes/{take_id}.{ext}", blob, record["content_type"])
            transcript = (
                f"language: {record.get('language') or ''}\n"
                f"id: {take_id}\n"
                f"name: {record.get('name') or ''}\n\n"
                f"{texts.get(take_id, '')}\n"
            ).encode("utf-8")
            self._put(client, bucket, f"{PREFIX}/{item_id}/takes/{take_id}.txt", transcript, "text/plain; charset=utf-8")
        self._put(
            client, bucket, f"{PREFIX}/{item_id}/record.json",
            json.dumps(record).encode("utf-8"), "application/json",
        )
        return dict(record)

    def _load(self, client, bucket: str, item_id: str) -> dict | None:
        obj = self._read(client, bucket, f"{PREFIX}/{item_id}/record.json")
        if obj is None:
            return None
        row = json.loads(obj["Body"].read().decode("utf-8"))
        return row if isinstance(row, dict) else None

    def add_take(self, item_id: str, take_id: str, text: str, audio: bytes, content_type: str) -> dict | None:
        if not _ID.match(item_id) or not _TAKE.match(take_id):
            return None
        client = self._client()
        bucket = self._bucket()
        row = self._load(client, bucket, item_id)
        if row is None:
            return None
        ext = _audio_ext(content_type)
        self._put(client, bucket, f"{PREFIX}/{item_id}/takes/{take_id}", audio, content_type)
        self._put(client, bucket, f"{PREFIX}/{item_id}/takes/{take_id}.{ext}", audio, content_type)
        transcript = (
            f"language: {row.get('language') or ''}\n"
            f"id: {take_id}\n"
            f"name: {row.get('name') or ''}\n\n"
            f"{text}\n"
        ).encode("utf-8")
        self._put(client, bucket, f"{PREFIX}/{item_id}/takes/{take_id}.txt", transcript, "text/plain; charset=utf-8")
        readings = [item for item in (row.get("readings") or []) if isinstance(item, dict) and item.get("id") != take_id]
        readings.append({"id": take_id, "text": text, "bytes": len(audio)})
        row["readings"] = readings
        row["bytes"] = sum(int(item.get("bytes") or 0) for item in readings)
        row["content_type"] = content_type
        self._put(client, bucket, f"{PREFIX}/{item_id}/record.json", json.dumps(row).encode("utf-8"), "application/json")
        return row

    def list_records(self) -> list[dict]:
        client = self._client()
        bucket = self._bucket()
        rows: list[dict] = []
        token = None
        while True:
            kwargs: dict[str, Any] = {"Bucket": bucket, "Prefix": f"{PREFIX}/"}
            if token:
                kwargs["ContinuationToken"] = token
            page = client.list_objects_v2(**kwargs)
            for item in page.get("Contents") or []:
                key = item.get("Key") or ""
                if not key.endswith("/record.json"):
                    continue
                obj = self._read(client, bucket, key)
                if obj is None:
                    continue
                body = obj["Body"].read()
                try:
                    row = json.loads(body.decode("utf-8"))
                except (UnicodeError, json.JSONDecodeError):
                    continue
                if isinstance(row, dict) and row.get("id"):
                    rows.append(row)
            if not page.get("IsTruncated"):
                break
            token = page.get("NextContinuationToken")
        rows.sort(key=lambda row: row.get("created_at", ""), reverse=True)
        return rows

    def audio_of(self, item_id: str) -> tuple[bytes, str] | None:
        if not _ID.match(item_id):
            return None
        client = self._client()
        bucket = self._bucket()
        obj = None
        for key in (f"{PREFIX}/{item_id}/audio", *(f"{PREFIX}/{item_id}/audio.{ext}" for ext in ("webm", "wav", "mp3", "m4a", "ogg", "bin"))):
            obj = self._read(client, bucket, key)
            if obj is not None:
                break
        if obj is None:
            return None
        data = obj["Body"].read()
        ctype = obj.get("ContentType") or "application/octet-stream"
        return data, ctype

    def take_of(self, item_id: str, take_id: str) -> tuple[bytes, str] | None:
        if not _ID.match(item_id) or not _TAKE.match(take_id):
            return None
        client = self._client()
        bucket = self._bucket()
        obj = None
        keys = [f"{PREFIX}/{item_id}/takes/{take_id}"]
        keys.extend(f"{PREFIX}/{item_id}/takes/{take_id}.{ext}" for ext in ("webm", "wav", "mp3", "m4a", "ogg", "bin"))
        for key in keys:
            obj = self._read(client, bucket, key)
            if obj is not None:
                break
        if obj is None:
            return None
        data = obj["Body"].read()
        ctype = obj.get("ContentType") or "application/octet-stream"
        return data, ctype

    def decide(self, item_id: str, use_on_website: bool) -> dict | None:
        if not _ID.match(item_id):
            return None
        client = self._client()
        bucket = self._bucket()
        key = f"{PREFIX}/{item_id}/record.json"
        obj = self._read(client, bucket, key)
        if obj is None:
            return None
        row = json.loads(obj["Body"].read().decode("utf-8"))
        if not isinstance(row, dict):
            return None
        row["use_on_website"] = bool(use_on_website)
        payload = json.dumps(row).encode("utf-8")
        self._put(client, bucket, key, payload, "application/json")
        return row


def bucket_ready() -> bool:
    needed = ("OBJECT_STORE_ENDPOINT", "OBJECT_STORE_BUCKET", "OBJECT_STORE_ACCESS_KEY", "OBJECT_STORE_SECRET_KEY")
    return all(os.environ.get(name, "").strip() for name in needed)


class UnconfiguredStore:
    """Cloud identity has several pods. An in-memory save would report success and then vanish."""

    def save(self, record: dict, audio: bytes, takes: dict[str, bytes] | None = None) -> dict:
        raise RuntimeError("object storage is not configured")

    def add_take(self, item_id: str, take_id: str, text: str, audio: bytes, content_type: str) -> dict | None:
        raise RuntimeError("object storage is not configured")

    def list_records(self) -> list[dict]:
        raise RuntimeError("object storage is not configured")

    def audio_of(self, item_id: str) -> tuple[bytes, str] | None:
        raise RuntimeError("object storage is not configured")

    def take_of(self, item_id: str, take_id: str) -> tuple[bytes, str] | None:
        raise RuntimeError("object storage is not configured")

    def decide(self, item_id: str, use_on_website: bool) -> dict | None:
        raise RuntimeError("object storage is not configured")


def _production() -> bool:
    return os.environ.get("DEPLOY_MODE", "local").strip().lower() in {"cloud", "prod", "production"}


def store_for_environment() -> ConsentStore:
    if bucket_ready():
        return BucketStore()
    if _production():
        return UnconfiguredStore()
    return MemoryStore()


def get_store(app) -> ConsentStore:
    store = getattr(app.state, "voice_consent_store", None)
    if store is not None:
        return store
    store = store_for_environment()
    app.state.voice_consent_store = store
    return store


def reset_rate_limit() -> None:
    _HITS.clear()


def _limited(ip: str) -> bool:
    now = time.time()
    window = [stamp for stamp in _HITS.get(ip, []) if now - stamp < 3600]
    if len(window) >= 48:
        _HITS[ip] = window
        return True
    window.append(now)
    _HITS[ip] = window
    return False


def _norm_name(value: str) -> str:
    return " ".join((value or "").split())


def _decode_audio(raw: object, limit: int) -> bytes:
    try:
        audio = base64.b64decode(str(raw or ""), validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=422, detail="the recording could not be read") from None
    if not audio or len(audio) > limit:
        raise HTTPException(status_code=422, detail="record between a moment of speech and about a minute")
    return audio


def _readings(raw: object) -> tuple[list[dict], dict[str, bytes]]:
    """The training lines, when the page sends them. An empty list means the older single-clip body."""
    if raw is None:
        return [], {}
    if not isinstance(raw, list) or not raw or len(raw) > MAX_TAKES:
        raise HTTPException(status_code=422, detail="record each reading on the page")
    readings: list[dict] = []
    takes: dict[str, bytes] = {}
    total = 0
    for item in raw:
        if not isinstance(item, dict):
            raise HTTPException(status_code=422, detail="record each reading on the page")
        take_id = str(item.get("id") or "")
        text = " ".join(str(item.get("text") or "").split())
        if not _TAKE.match(take_id) or take_id in takes or not text or len(text) > 500:
            raise HTTPException(status_code=422, detail="record each reading on the page")
        audio = _decode_audio(item.get("audio_b64"), MAX_TAKE)
        total += len(audio)
        if total > MAX_TOTAL:
            raise HTTPException(status_code=422, detail="the readings are too long; record each line once")
        takes[take_id] = audio
        readings.append({"id": take_id, "text": text, "bytes": len(audio)})
    return readings, takes


def _public(row: dict) -> dict:
    return {
        "id": row.get("id", ""),
        "name": row.get("name", ""),
        "role": row.get("role", ""),
        "created_at": row.get("created_at", ""),
        "bytes": row.get("bytes", 0),
        "content_type": row.get("content_type", ""),
        "language": row.get("language", ""),
        "readings": [
            {"id": item.get("id", ""), "text": item.get("text", ""), "bytes": item.get("bytes", 0)}
            for item in (row.get("readings") or [])
            if isinstance(item, dict)
        ],
        "use_on_website": bool(row.get("use_on_website")),
    }


def _storage_error(exc: Exception, action: str = "saved") -> HTTPException:
    """500, not 503: the ingress replaces 502/503/504 with an HTML page, so the form never sees the reason."""
    logger.exception("voice enrollment storage failed (%s)", action)
    text = " ".join(str(exc).split())
    text = re.sub(r"(?i)(secret|password|token|aws_secret_access_key)[=:]\s*\S+", r"\1", text)
    text = re.sub(r"\b[A-Za-z0-9/+]{24,}\b", "[redacted]", text)
    reason = f"{type(exc).__name__}: {text[:160]}".strip()
    return HTTPException(status_code=500, detail=f"the recording could not be {action} ({reason})")


def install(app, require_admin) -> None:
    @app.post("/pvt/voice-consent")
    def submit_voice_consent(body: dict, request: Request) -> dict:
        from aoep_shared.client_ip import client_ip

        peer = request.client.host if request.client else ""
        headers = {key.lower(): value for key, value in request.headers.items()}
        if _limited(client_ip(headers, peer)):
            raise HTTPException(status_code=429, detail="too many recordings from this address; try again later")
        name = _norm_name(str(body.get("name") or ""))
        signature = _norm_name(str(body.get("signature") or ""))
        role = str(body.get("role") or "")
        agreed = body.get("agreements") or []
        if len(name) < 2 or len(name) > 80:
            raise HTTPException(status_code=422, detail="enter the person's full name")
        if signature != name:
            raise HTTPException(status_code=422, detail="the typed signature must match the name")
        if role not in ROLES:
            raise HTTPException(status_code=422, detail="role must be owner or employee")
        if not isinstance(agreed, list) or any(item not in agreed for item in AGREEMENTS):
            raise HTTPException(status_code=422, detail="all four agreements are required")
        content_type = str(body.get("content_type") or "audio/webm").split(";")[0].strip().lower()
        if not content_type.startswith("audio/"):
            raise HTTPException(status_code=422, detail="the recording must be audio")
        language = str(body.get("language") or "").strip().lower()
        readings, takes = _readings(body.get("takes"))
        if readings:
            audio = next(iter(takes.values()))
        else:
            audio = _decode_audio(body.get("audio_b64"), MAX_AUDIO)
        item_id = str(uuid.uuid4())
        record = {
            "id": item_id,
            "name": name,
            "role": role,
            "signature": signature,
            "agreements": list(AGREEMENTS),
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "content_type": content_type,
            "bytes": sum(len(blob) for blob in takes.values()) if takes else len(audio),
            "language": language,
            "readings": readings,
            "use_on_website": False,
        }
        try:
            get_store(app).save(record, audio, takes or None)
        except Exception as exc:
            raise _storage_error(exc) from exc
        return {"saved": True, "id": item_id, "name": name, "readings": len(readings)}

    @app.post("/pvt/voice-consent/{item_id}/takes")
    def add_voice_consent_take(item_id: str, body: dict, request: Request) -> dict:
        from aoep_shared.client_ip import client_ip

        if not _ID.match(item_id):
            raise HTTPException(status_code=404, detail="no such recording")
        peer = request.client.host if request.client else ""
        headers = {key.lower(): value for key, value in request.headers.items()}
        if _limited(client_ip(headers, peer)):
            raise HTTPException(status_code=429, detail="too many recordings from this address; try again later")
        take_id = str(body.get("id") or "")
        text = " ".join(str(body.get("text") or "").split())
        if not _TAKE.match(take_id) or not text or len(text) > 500:
            raise HTTPException(status_code=422, detail="record each reading on the page")
        content_type = str(body.get("content_type") or "audio/webm").split(";")[0].strip().lower()
        if not content_type.startswith("audio/"):
            raise HTTPException(status_code=422, detail="the recording must be audio")
        audio = _decode_audio(body.get("audio_b64"), MAX_TAKE)
        try:
            row = get_store(app).add_take(item_id, take_id, text, audio, content_type)
        except Exception as exc:
            raise _storage_error(exc) from exc
        if row is None:
            raise HTTPException(status_code=404, detail="no such recording")
        return {"saved": True, "id": item_id, "name": row.get("name", ""), "readings": len(row.get("readings") or [])}

    @app.get("/pvt/voice-consent")
    def list_voice_consent(_acct=Depends(require_admin)) -> dict:
        try:
            rows = get_store(app).list_records()
        except Exception as exc:
            raise _storage_error(exc, "listed") from exc
        return {"people": [_public(row) for row in rows]}

    @app.get("/pvt/voice-consent/{item_id}/audio")
    def voice_consent_audio(item_id: str, _acct=Depends(require_admin)) -> Response:
        if not _ID.match(item_id):
            raise HTTPException(status_code=404, detail="no such recording")
        try:
            found = get_store(app).audio_of(item_id)
        except Exception as exc:
            raise _storage_error(exc, "played") from exc
        if found is None:
            raise HTTPException(status_code=404, detail="no such recording")
        data, content_type = found
        return Response(content=data, media_type=content_type, headers={"Cache-Control": "private, no-store"})

    @app.get("/pvt/voice-consent/{item_id}/takes/{take_id}")
    def voice_consent_take(item_id: str, take_id: str, _acct=Depends(require_admin)) -> Response:
        if not _ID.match(item_id) or not _TAKE.match(take_id):
            raise HTTPException(status_code=404, detail="no such recording")
        try:
            found = get_store(app).take_of(item_id, take_id)
        except Exception as exc:
            raise _storage_error(exc, "played") from exc
        if found is None:
            raise HTTPException(status_code=404, detail="no such recording")
        data, content_type = found
        return Response(content=data, media_type=content_type, headers={"Cache-Control": "private, no-store"})

    @app.post("/pvt/voice-consent/{item_id}/decision")
    def voice_consent_decision(item_id: str, body: dict, _acct=Depends(require_admin)) -> dict:
        if not _ID.match(item_id):
            raise HTTPException(status_code=404, detail="no such recording")
        if "use_on_website" not in body:
            raise HTTPException(status_code=422, detail="use_on_website is required")
        try:
            row = get_store(app).decide(item_id, bool(body.get("use_on_website")))
        except Exception as exc:
            raise _storage_error(exc, "updated") from exc
        if row is None:
            raise HTTPException(status_code=404, detail="no such recording")
        return _public(row)
