"""Bring website enrollment recordings onto the Spark and start the voice job from them.

The site stores each signed reading under voice-consent/ on Vultr. The Spark voice
job only reads ~/voices. This copies a consented recording into that folder, keeps
the words that were spoken beside the audio, and writes a CosyVoice recipe from
the same files. It does not publish anything onto the public narrator list.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import subprocess
import tempfile
import unicodedata
import wave
from pathlib import Path

from . import registry

PREFIX = "voice-consent"
_AUDIO_EXTS = ("wav", "webm", "mp3", "m4a", "ogg", "bin")
_TAKE = re.compile(r"^[a-z]{2,8}-\d{1,2}$")


def slugify(name: str) -> str:
    ascii_name = unicodedata.normalize("NFKD", " ".join((name or "").split())).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")[:40].strip("-")
    if not registry.SLUG_RE.fullmatch(slug or ""):
        slug = "speaker-" + hashlib.sha1(" ".join((name or "").split()).encode("utf-8")).hexdigest()[:6]
    return slug


def _wav_seconds(data: bytes) -> float:
    try:
        with wave.open(io.BytesIO(data), "rb") as handle:
            rate = handle.getframerate() or 1
            return handle.getnframes() / rate
    except (wave.Error, EOFError):
        return 0.0


def is_wav(data: bytes) -> bool:
    return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WAVE"


def to_wav(data: bytes, suffix: str = ".webm", run=None) -> bytes:
    """Browser recordings arrive as webm. The voice job reads wav."""
    if is_wav(data):
        return data
    runner = run or subprocess.run
    with tempfile.TemporaryDirectory() as folder:
        src = Path(folder) / f"in{suffix}"
        dest = Path(folder) / "out.wav"
        src.write_bytes(data)
        proc = runner(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-ac", "1", "-ar", "24000", "-sample_fmt", "s16", str(dest)],
            capture_output=True,
        )
        if getattr(proc, "returncode", 1) != 0 or not dest.is_file():
            raise RuntimeError("ffmpeg could not read the recording")
        return dest.read_bytes()


def _read_body(client, bucket: str, key: str) -> bytes | None:
    try:
        return client.get_object(Bucket=bucket, Key=key)["Body"].read()
    except Exception:
        return None


def _first_bytes(client, bucket: str, keys: list[str]) -> bytes | None:
    for key in keys:
        found = _read_body(client, bucket, key)
        if found:
            return found
    return None


def _take_bytes(client, bucket: str, item_id: str, take_id: str) -> bytes | None:
    base = f"{PREFIX}/{item_id}/takes/{take_id}"
    keys = [f"{base}.{ext}" for ext in _AUDIO_EXTS]
    keys.append(base)
    return _first_bytes(client, bucket, keys)


def _clip_bytes(client, bucket: str, item_id: str) -> bytes | None:
    base = f"{PREFIX}/{item_id}/audio"
    keys = [f"{base}.{ext}" for ext in _AUDIO_EXTS]
    keys.append(base)
    return _first_bytes(client, bucket, keys)


def fetch_enrollments(client, bucket: str) -> list[dict]:
    """Every signed enrollment in the bucket, with the audio for each reading."""
    found: list[dict] = []
    token = None
    while True:
        kwargs: dict = {"Bucket": bucket, "Prefix": f"{PREFIX}/"}
        if token:
            kwargs["ContinuationToken"] = token
        page = client.list_objects_v2(**kwargs)
        for item in page.get("Contents") or []:
            key = str(item.get("Key") or "")
            if not key.endswith("/record.json"):
                continue
            raw = _read_body(client, bucket, key)
            if not raw:
                continue
            try:
                record = json.loads(raw.decode("utf-8"))
            except (UnicodeError, json.JSONDecodeError):
                continue
            if not isinstance(record, dict) or not record.get("id"):
                continue
            takes: dict[str, bytes] = {}
            for reading in record.get("readings") or []:
                if not isinstance(reading, dict):
                    continue
                take_id = str(reading.get("id") or "")
                if not _TAKE.fullmatch(take_id):
                    continue
                blob = _take_bytes(client, bucket, record["id"], take_id)
                if blob:
                    takes[take_id] = blob
            if not takes:
                blob = _clip_bytes(client, bucket, record["id"])
                if blob:
                    takes["session"] = blob
            found.append({"record": record, "takes": takes})
        if not page.get("IsTruncated"):
            break
        token = page.get("NextContinuationToken")
    return found


def _speaker_for(base: Path, record: dict) -> str:
    enrollment_id = str(record.get("id") or "")
    if base.is_dir():
        for folder in sorted(base.iterdir()):
            path = folder / "consent.json"
            if not path.is_file():
                continue
            try:
                saved = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            if (saved.get("evidence") or {}).get("enrollment_id") == enrollment_id:
                return folder.name
    slug = slugify(str(record.get("name") or ""))
    taken = base / slug / "consent.json"
    if taken.is_file():
        slug = f"{slug[:31].strip('-')}-{enrollment_id.replace('-', '')[:8]}"
    return slug


def _form_text(record: dict) -> str:
    agreed = ", ".join(str(item) for item in (record.get("agreements") or []))
    readings = record.get("readings") or []
    lines = [
        "ELECTRONIC CONSENT RECORD (www.salareen.com/pvt/enrollment)",
        f"Name: {record.get('name')}",
        f"Role: {record.get('role')}",
        f"Time: {record.get('created_at')}",
        f"Typed signature: {record.get('signature')}",
        f"Enrollment id: {record.get('id')}",
        f"Agreed: {agreed}",
        "The person agreed to commercial use, model training, and course narration, and that they may withdraw.",
        f"Readings stored with this consent: {len(readings)}",
    ]
    return "\n".join(lines) + "\n"


def _lang_of(take_id: str, record: dict) -> str:
    if _TAKE.fullmatch(take_id):
        return take_id.split("-", 1)[0]
    return str(record.get("language") or "en").strip().lower() or "en"


def _text_of(record: dict, take_id: str) -> str:
    for item in record.get("readings") or []:
        if isinstance(item, dict) and str(item.get("id") or "") == take_id:
            return " ".join(str(item.get("text") or "").split())
    return ""


def import_record(base: Path, record: dict, takes: dict[str, bytes]) -> dict:
    """Write one consented person into the Spark voices folder. An existing company voice is left alone."""
    name = " ".join(str(record.get("name") or "").split())
    role = str(record.get("role") or "")
    agreed = set(record.get("agreements") or [])
    if len(name) < 2 or role not in registry.ROLES:
        return {"speaker": "", "skipped": "the enrollment is missing a name or a role"}
    missing = [scope for scope in registry.REQUIRED_SCOPES if scope not in agreed]
    if missing:
        return {"speaker": "", "skipped": "consent does not cover model training"}
    if not takes:
        return {"speaker": "", "skipped": "the enrollment has no recording"}
    speaker = _speaker_for(base, record)
    folder = registry.speaker_dir(speaker, base)
    consent_path = folder / "consent.json"
    if not consent_path.is_file():
        with tempfile.TemporaryDirectory() as tmp:
            form = Path(tmp) / "enrollment-consent.txt"
            form.write_text(_form_text(record), encoding="utf-8")
            registry.record_consent(
                speaker, name, role, form, base=base,
                date=(str(record.get("created_at") or "")[:10] or None),
                evidence={
                    "method": "salareen-enrollment",
                    "enrollment_id": record.get("id"),
                    "timestamp": record.get("created_at"),
                    "typed_name": record.get("signature") or name,
                    "agreements": {scope: True for scope in registry.REQUIRED_SCOPES},
                    "source": PREFIX,
                },
            )
    saved = registry.load_consent(speaker, base)
    if saved.get("revoked"):
        return {"speaker": "", "skipped": "consent was withdrawn"}
    written: list[str] = []
    languages: set[str] = set()
    for take_id, blob in sorted(takes.items()):
        if not is_wav(blob):
            continue
        text = _text_of(record, take_id)
        if not text:
            continue
        lang = _lang_of(take_id, record)
        rel = f"samples/{take_id}.wav"
        dest = folder / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        raw = folder / "raw" / lang / f"{take_id}.wav"
        raw.parent.mkdir(parents=True, exist_ok=True)
        current = saved.get("samples", {}).get(rel)
        if current and dest.is_file() and registry.sha256_file(dest) == current.get("sha256"):
            written.append(take_id)
            languages.add(lang)
            continue
        if current:
            registry.remove_sample(speaker, rel, base)
        dest.write_bytes(blob)
        raw.write_bytes(blob)
        registry.add_sample(
            speaker, dest, text, lang, base,
            extra={
                "seconds": round(_wav_seconds(blob), 2),
                "role": "session",
                "transcript_exact": True,
                "source_take": take_id,
                "enrollment_id": record.get("id"),
            },
        )
        written.append(take_id)
        languages.add(lang)
    registry.tighten(folder)
    if not written:
        return {"speaker": speaker, "skipped": "none of the recordings could be read as speech with a transcript", "takes": [], "languages": []}
    return {"speaker": speaker, "enrollment_id": record.get("id"), "takes": written, "languages": sorted(languages), "skipped": ""}


def write_recipes(base: Path, speakers: list[str], out: Path) -> list[Path]:
    """Kaldi lists the CosyVoice checkout can train from. One folder per language."""
    by_lang: dict[str, list[tuple[str, str, str, str]]] = {}
    for speaker in speakers:
        saved = registry.load_consent(speaker, base)
        folder = registry.speaker_dir(speaker, base)
        for rel, info in saved.get("samples", {}).items():
            text = " ".join(str(info.get("transcript") or "").split())
            path = folder / rel
            if not text or not path.is_file():
                continue
            lang = str(info.get("lang") or "en")
            utt = f"{speaker}-{Path(rel).stem}"
            by_lang.setdefault(lang, []).append((utt, str(path.resolve()), text, speaker))
    written: list[Path] = []
    for lang, rows in sorted(by_lang.items()):
        recipe = out / lang / "04_cosyvoice" / "train"
        recipe.mkdir(parents=True, exist_ok=True)
        rows.sort()
        (recipe / "wav.scp").write_text("".join(f"{utt} {wav}\n" for utt, wav, _text, _spk in rows), encoding="utf-8")
        (recipe / "text").write_text("".join(f"{utt} {text}\n" for utt, _wav, text, _spk in rows), encoding="utf-8")
        (recipe / "utt2spk").write_text("".join(f"{utt} {spk}\n" for utt, _wav, _text, spk in rows), encoding="utf-8")
        speakers_here = sorted({spk for _utt, _wav, _text, spk in rows})
        (recipe / "TRAIN_HANDOFF.txt").write_text(
            "\n".join([
                f"Enrollment recordings for {lang}. {len(rows)} reading(s), speakers: {', '.join(speakers_here)}.",
                "These files are the consented readings from www.salareen.com/pvt/enrollment.",
                "Train with scripts/spark_enrollment_voice_train.sh --start on the Spark.",
                "Point a CosyVoice recipe at this folder when a language has enough clean minutes to fine-tune.",
                "",
            ]),
            encoding="utf-8",
        )
        written.append(recipe)
    return written


def clone_command(root: Path, out: Path, speakers: list[str]) -> list[str]:
    """The Spark voice job. run_voice_clone.sh holds the GPU lock."""
    cmd = [str(root / "scripts" / "run_voice_clone.sh"), str(out)]
    if speakers:
        cmd += ["--speakers", ",".join(speakers)]
    return cmd
