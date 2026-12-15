"""Website enrollment recordings become a Spark voice without touching an existing one."""
import io
import json
import wave
from pathlib import Path

from tts_bakeoff.voice_clone import registry
from tts_bakeoff.voice_clone.from_enrollment import (
    clone_command,
    fetch_enrollments,
    import_record,
    is_wav,
    to_wav,
    write_recipes,
)


def _wav(seconds: float = 1.0) -> bytes:
    rate = 16000
    buf = io.BytesIO()
    with wave.open(buf, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"\x00\x10" * int(rate * seconds))
    return buf.getvalue()


def _record(**extra):
    row = {
        "id": "11111111-1111-1111-1111-111111111111",
        "name": "Ada Lovelace",
        "role": "employee",
        "signature": "Ada Lovelace",
        "agreements": ["commercial_use", "model_training", "course_narration", "may_withdraw"],
        "created_at": "2026-12-14T21:00:00Z",
        "language": "km",
        "readings": [
            {"id": "km-1", "text": "សួស្តី", "bytes": 8},
            {"id": "en-1", "text": "Good morning.", "bytes": 8},
        ],
    }
    row.update(extra)
    return row


class _Bucket:
    def __init__(self, objects):
        self.objects = objects

    def list_objects_v2(self, **kwargs):
        prefix = kwargs["Prefix"]
        return {"Contents": [{"Key": key} for key in self.objects if key.startswith(prefix)], "IsTruncated": False}

    def get_object(self, Bucket, Key):
        if Key not in self.objects:
            raise KeyError(Key)
        return {"Body": io.BytesIO(self.objects[Key])}


def test_a_signed_enrollment_becomes_a_spark_voice(tmp_path):
    wav = _wav()
    result = import_record(tmp_path, _record(), {"km-1": wav, "en-1": wav})
    assert result["speaker"] == "ada-lovelace"
    assert result["languages"] == ["en", "km"]
    saved = registry.load_consent("ada-lovelace", tmp_path)
    assert saved["evidence"]["enrollment_id"] == _record()["id"]
    assert "model_training" in saved["scopes"]
    sample = saved["samples"]["samples/km-1.wav"]
    assert sample["transcript"] == "សួស្តី"
    assert sample["transcript_exact"] is True
    assert (tmp_path / "ada-lovelace" / "raw" / "km" / "km-1.wav").is_file()
    registry.require_consent("ada-lovelace", "model_training", tmp_path)


def test_an_existing_company_voice_is_not_replaced(tmp_path):
    form = tmp_path / "signed.txt"
    form.write_text("signed consent form " * 8, encoding="utf-8")
    registry.record_consent("channarith", "Channarith", "owner", form, base=tmp_path)
    result = import_record(tmp_path, _record(name="Channarith", signature="Channarith", role="owner"), {"km-1": _wav()})
    assert result["speaker"] != "channarith"
    assert registry.load_consent("channarith", tmp_path)["samples"] == {}
    assert (tmp_path / result["speaker"] / "consent.json").is_file()


def test_import_again_keeps_the_readings_already_stored(tmp_path):
    wav = _wav()
    first = import_record(tmp_path, _record(), {"km-1": wav})
    second = import_record(tmp_path, _record(), {"km-1": wav, "en-1": wav})
    assert first["speaker"] == second["speaker"]
    saved = registry.load_consent(second["speaker"], tmp_path)
    assert set(saved["samples"]) == {"samples/km-1.wav", "samples/en-1.wav"}


def test_training_consent_is_required(tmp_path):
    result = import_record(tmp_path, _record(agreements=["course_narration"]), {"km-1": _wav()})
    assert result["speaker"] == ""
    assert list(tmp_path.glob("*/consent.json")) == []


def test_fetch_reads_the_reading_audio_and_skips_the_transcript_file():
    item = _record()["id"]
    wav = _wav()
    objects = {
        f"voice-consent/{item}/record.json": json.dumps(_record()).encode(),
        f"voice-consent/{item}/takes/km-1.txt": b"language: km\n\nhello\n",
        f"voice-consent/{item}/takes/km-1.webm": b"not-a-wav",
        f"voice-consent/{item}/takes/en-1.webm": wav,
    }
    found = fetch_enrollments(_Bucket(objects), "salareen-prod")
    assert found[0]["takes"]["km-1"] == b"not-a-wav"
    assert is_wav(found[0]["takes"]["en-1"])
    assert b"language:" not in found[0]["takes"]["km-1"]


def test_webm_is_converted_with_ffmpeg(tmp_path):
    wav = _wav()

    def run(cmd, capture_output=True):
        Path(cmd[-1]).write_bytes(wav)

        class Proc:
            returncode = 0

        return Proc()

    assert to_wav(b"\x1aE\xdf\xa3webm", ".webm", run=run) == wav


def test_recipe_lists_each_reading_and_the_voice_command_names_that_speaker(tmp_path):
    result = import_record(tmp_path / "voices", _record(), {"km-1": _wav(), "en-1": _wav()})
    recipes = write_recipes(tmp_path / "voices", [result["speaker"]], tmp_path / "recipe")
    km = next(path for path in recipes if path.parent.parent.name == "km")
    text = (km / "text").read_text(encoding="utf-8")
    assert "សួស្តី" in text
    assert "ada-lovelace" in (km / "utt2spk").read_text(encoding="utf-8")
    cmd = clone_command(Path("/repo"), Path("/repo/runs/out"), [result["speaker"]])
    assert cmd[0].endswith("scripts/run_voice_clone.sh")
    assert "--speakers" in cmd and "ada-lovelace" in cmd
    assert "cosyvoice-khmer" not in " ".join(cmd)
