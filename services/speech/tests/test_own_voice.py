"""A recorded voice speaks an English sentence after it is translated."""

from __future__ import annotations

import base64

from fastapi.testclient import TestClient

from speech_gw.main import app, reset_own_voice_limit

client = TestClient(app)
WAV = b"RIFF" + (44).to_bytes(4, "little") + b"WAVE" + b"\x00" * 32
AUDIO = base64.b64encode(WAV).decode()


def setup(monkeypatch, translated="bonjour", configured=True):
    reset_own_voice_limit()
    from aoep_shared import cosyvoice_tts

    seen = {}

    def fake_translate(text, target):
        seen["translate"] = (text, target)
        if target == "en":
            return text
        return translated

    def fake_speak(text, **kwargs):
        seen["speak"] = {"text": text, **kwargs}
        return b"RIFF" + b"x" * 400, "audio/wav"

    monkeypatch.setattr("speech_gw.main.translate_from_english", fake_translate)
    monkeypatch.setattr(cosyvoice_tts, "cosyvoice_configured", lambda *a, **k: configured)
    monkeypatch.setattr(cosyvoice_tts, "synthesize", fake_speak)
    return seen


def test_an_english_sentence_is_translated_and_spoken_in_the_recording(monkeypatch):
    seen = setup(monkeypatch)
    response = client.post("/tts/own-voice", json={
        "text": "Welcome to class.",
        "language": "fr",
        "reference_audio_b64": AUDIO,
        "prompt_text": "Good morning.",
    })
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["text"] == "bonjour"
    assert body["language"] == "fr"
    assert body["content_type"] == "audio/wav"
    assert base64.b64decode(body["audio_b64"]).startswith(b"RIFF")
    assert seen["translate"] == ("Welcome to class.", "fr")
    assert seen["speak"]["text"] == "bonjour"
    assert seen["speak"]["mode"] == "cross_lingual"
    assert seen["speak"]["language"] == "fr"
    assert seen["speak"]["reference_audio_b64"]


def test_english_is_spoken_without_a_translation(monkeypatch):
    seen = setup(monkeypatch, translated="should-not-be-used")
    response = client.post("/tts/own-voice", json={
        "text": "Welcome to class.",
        "language": "en",
        "reference_audio_b64": AUDIO,
    })
    assert response.status_code == 200, response.text
    assert seen["speak"]["text"] == "Welcome to class."


def test_a_missed_translation_is_not_spoken_as_english(monkeypatch):
    seen = setup(monkeypatch, translated="")
    response = client.post("/tts/own-voice", json={
        "text": "Welcome to class.",
        "language": "km",
        "reference_audio_b64": AUDIO,
    })
    assert response.status_code == 500, response.text
    assert "Khmer" in response.json()["detail"]
    assert "speak" not in seen


def test_the_voice_server_must_be_available(monkeypatch):
    setup(monkeypatch, configured=False)
    response = client.post("/tts/own-voice", json={
        "text": "Welcome to class.",
        "language": "en",
        "reference_audio_b64": AUDIO,
    })
    assert response.status_code == 500
    assert "voice server" in response.json()["detail"]


def test_a_clip_that_is_not_audio_is_refused(monkeypatch):
    setup(monkeypatch)
    response = client.post("/tts/own-voice", json={
        "text": "Welcome to class.",
        "language": "en",
        "reference_audio_b64": base64.b64encode(b"not-audio").decode(),
    })
    assert response.status_code == 422
