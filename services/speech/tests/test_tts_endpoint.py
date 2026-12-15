"""Speech gateway /tts: ElevenLabs -> edge-tts -> 501 fallback chain."""

from __future__ import annotations

from fastapi.testclient import TestClient

from speech_gw.main import app

client = TestClient(app)


def test_tts_requires_text():
    r = client.post("/tts", json={"text": "  ", "language": "en"})
    assert r.status_code == 400


def test_tts_uses_elevenlabs_when_configured(monkeypatch):
    from aoep_shared import elevenlabs_tts

    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: True)
    monkeypatch.setattr(
        elevenlabs_tts, "synthesize",
        lambda text, **kw: b"\xff\xfb" + b"A" * 5000,
    )
    r = client.post("/tts", json={"text": "Welcome to the lesson", "voice_style": "warm"})
    assert r.status_code == 200
    assert r.headers["content-type"] == "audio/mpeg"
    assert r.headers["x-tts-engine"] == "elevenlabs"
    assert len(r.content) > 256


def test_tts_falls_back_to_edge_then_501(monkeypatch):
    from aoep_shared import elevenlabs_tts
    from aoep_shared.meeting import natural_tts

    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: False)
    # edge-tts not available in the offline test env -> synthesize_neural False.
    monkeypatch.setattr(natural_tts, "synthesize_neural", lambda *a, **k: False)
    r = client.post("/tts", json={"text": "hello", "language": "en"})
    assert r.status_code == 501


def test_tts_status_reports_engine(monkeypatch):
    from aoep_shared import elevenlabs_tts

    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: True)
    r = client.get("/tts/status")
    assert r.status_code == 200
    body = r.json()
    assert body["available"] is True and body["engine"] == "elevenlabs"


def test_tts_status_diagnostic_when_no_engine(monkeypatch):
    # Simulate the deployed image with no neural engine (no edge-tts, no keys):
    # status must report unavailable with a per-engine breakdown + a hint on how
    # to enable neural TTS (so "why is it robotic?" is answerable).
    import speech_gw.main as m
    from aoep_shared import cosyvoice_tts, elevenlabs_tts
    from aoep_shared.meeting import natural_tts

    monkeypatch.setattr(cosyvoice_tts, "cosyvoice_configured", lambda *a, **k: False)
    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: False)
    monkeypatch.setattr(natural_tts, "_edge_tts_available", lambda: False)
    monkeypatch.setattr(m, "_active_tts_engine", lambda: "none")
    body = client.get("/tts/status").json()
    assert body["available"] is False and body["engine"] == "none"
    assert set(body["engines"]) == {"cosyvoice", "elevenlabs", "edge_tts"}
    assert body["engines"]["edge_tts"] is False
    assert "edge-tts" in body["hint"] and "ELEVENLABS_API_KEY" in body["hint"]


def test_tts_voices_catalog():
    r = client.get("/tts/voices")
    assert r.status_code == 200
    groups = r.json()["groups"]
    langs = {g["language"] for g in groups}
    assert {"en", "es", "zh"} <= langs
    en = next(g for g in groups if g["language"] == "en")["voices"]
    accents = {v["accent"] for v in en}
    assert {"British", "Australian", "Texan (US South)"} <= accents


def test_tts_voice_selects_accented_edge_voice(monkeypatch):
    """Choosing a British voice renders with the British edge-tts voice."""
    from aoep_shared import elevenlabs_tts
    from aoep_shared.meeting import natural_tts

    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: False)
    captured = {}

    def fake_neural(text, out_path, *, language="en", voice="", rate="+0%", pitch="+0Hz"):
        captured["voice"] = voice
        captured["text"] = text
        from pathlib import Path
        Path(out_path).write_bytes(b"\xff\xfb" + b"Z" * 4000)
        return True

    monkeypatch.setattr(natural_tts, "synthesize_neural", fake_neural)
    r = client.post("/tts", json={"text": "Hello class", "voice": "en_gb_f"})
    assert r.status_code == 200
    assert r.headers["x-tts-engine"] == "edge-tts"
    assert captured["voice"] == "en-GB-SoniaNeural"


def test_tts_instructors_catalog():
    r = client.get("/tts/instructors")
    assert r.status_code == 200
    ids = {i["id"] for i in r.json()["instructors"]}
    assert {"kind", "strict", "professional", "child", "cartoon"} <= ids


def test_tts_instructor_shapes_prosody(monkeypatch):
    """A 'child' instructor renders with higher pitch + faster rate on edge-tts."""
    from aoep_shared import elevenlabs_tts
    from aoep_shared.meeting import natural_tts

    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: False)
    captured = {}

    def fake_neural(text, out_path, *, language="en", voice="", rate="+0%", pitch="+0Hz"):
        captured["rate"] = rate
        captured["pitch"] = pitch
        from pathlib import Path
        Path(out_path).write_bytes(b"\xff\xfb" + b"Z" * 4000)
        return True

    monkeypatch.setattr(natural_tts, "synthesize_neural", fake_neural)
    r = client.post("/tts", json={"text": "Let's learn shapes", "instructor": "child"})
    assert r.status_code == 200
    assert captured["pitch"].startswith("+") and captured["pitch"].endswith("Hz")
    assert int(captured["pitch"].rstrip("Hz")) >= 20     # young/bubbly
    assert captured["rate"].startswith("+")              # faster


def test_tts_prefers_cosyvoice_when_configured(monkeypatch):
    """CosyVoice 2 is preferred over ElevenLabs/edge when COSYVOICE_URL is set."""
    from aoep_shared import cosyvoice_tts, elevenlabs_tts

    monkeypatch.setattr(cosyvoice_tts, "cosyvoice_configured", lambda *a, **k: True)
    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: True)
    captured = {}

    def fake_cosy(text, **kw):
        captured.update(kw)
        captured["text"] = text
        return b"RIFF" + b"C" * 5000, "audio/wav"

    monkeypatch.setattr(cosyvoice_tts, "synthesize", fake_cosy)
    r = client.post("/tts", json={"text": "Welcome to the lesson", "language": "en", "instructor": "child"})
    assert r.status_code == 200
    assert r.headers["x-tts-engine"] == "cosyvoice"
    assert r.headers["content-type"] == "audio/wav"
    # instructor tone hint is forwarded as the natural-language instruction.
    assert captured.get("language") == "en"
    assert captured.get("instruct", "").strip()


def test_tts_named_voice_skips_salane_cosyvoice(monkeypatch):
    """A picked catalog voice must not be replaced by Salane's CosyVoice."""
    from aoep_shared import cosyvoice_tts, elevenlabs_tts
    from aoep_shared.meeting import natural_tts

    monkeypatch.setattr(cosyvoice_tts, "cosyvoice_configured", lambda *a, **k: True)
    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: False)
    called = {"cosy": 0, "voice": ""}

    def fake_cosy(text, **kw):
        called["cosy"] += 1
        return b"RIFF" + b"C" * 5000, "audio/wav"

    def fake_neural(text, out_path, *, language="en", voice="", rate="+0%", pitch="+0Hz", **extra):
        called["voice"] = voice
        from pathlib import Path
        Path(out_path).write_bytes(b"\xff\xfb" + b"Z" * 4000)
        return True

    monkeypatch.setattr(cosyvoice_tts, "synthesize", fake_cosy)
    monkeypatch.setattr(natural_tts, "synthesize_neural", fake_neural)
    r = client.post("/tts", json={"text": "Welcome to the lesson", "language": "en", "voice": "en_us_f"})
    assert r.status_code == 200
    assert r.headers["x-tts-engine"] == "edge-tts"
    assert called["cosy"] == 0
    assert called["voice"] == "en-US-AriaNeural"


def test_tts_status_reports_cosyvoice(monkeypatch):
    from aoep_shared import cosyvoice_tts

    monkeypatch.setattr(cosyvoice_tts, "cosyvoice_configured", lambda *a, **k: True)
    body = client.get("/tts/status").json()
    assert body["available"] is True and body["engine"] == "cosyvoice"


def test_tts_cosyvoice_failure_falls_back_to_elevenlabs(monkeypatch):
    from aoep_shared import cosyvoice_tts, elevenlabs_tts

    monkeypatch.setattr(cosyvoice_tts, "cosyvoice_configured", lambda *a, **k: True)

    def boom(text, **kw):
        raise cosyvoice_tts.CosyVoiceError("server down")

    monkeypatch.setattr(cosyvoice_tts, "synthesize", boom)
    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: True)
    monkeypatch.setattr(elevenlabs_tts, "synthesize", lambda text, **kw: b"\xff\xfb" + b"A" * 5000)
    r = client.post("/tts", json={"text": "hello", "language": "en"})
    assert r.status_code == 200
    assert r.headers["x-tts-engine"] == "elevenlabs"


def test_tts_applies_regional_slang(monkeypatch):
    """A Texan voice rewrites the narration with Texan slang before TTS."""
    from aoep_shared import elevenlabs_tts
    from aoep_shared.meeting import natural_tts

    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: False)
    captured = {}

    def fake_neural(text, out_path, *, language="en", voice="", rate="+0%", pitch="+0Hz"):
        captured["text"] = text
        from pathlib import Path
        Path(out_path).write_bytes(b"\xff\xfb" + b"Z" * 4000)
        return True

    monkeypatch.setattr(natural_tts, "synthesize_neural", fake_neural)
    r = client.post("/tts", json={"text": "Welcome! Nice work getting here.", "voice": "en_us_tx_m"})
    assert r.status_code == 200
    # Texan dialect replaces "Nice work" -> "Good on y'all", "Welcome!" -> "Howdy ..."
    assert "Good on y'all" in captured["text"] or "Howdy" in captured["text"]


def test_tts_serves_prerendered_audio_before_live_engines(monkeypatch, tmp_path):
    from aoep_shared import elevenlabs_tts, prerender_audio

    line = "Intro. Welcome to the lesson"
    (tmp_path / f"{prerender_audio.audio_key(line, 'en')}.wav").write_bytes(b"RIFF" + b"x" * 400)
    monkeypatch.setenv(prerender_audio.ENV_DIR, str(tmp_path))

    def boom(*a, **k):
        raise AssertionError("live engine used")

    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", boom)
    r = client.post("/tts", json={"text": line, "language": "en"})
    assert r.status_code == 200 and r.headers["x-tts-engine"] == "prerendered"
    assert r.headers["content-type"] == "audio/wav"


def _capture_edge(monkeypatch):
    from aoep_shared import elevenlabs_tts
    from aoep_shared.meeting import natural_tts

    seen = {}
    monkeypatch.setattr(elevenlabs_tts, "elevenlabs_configured", lambda *a, **k: False)

    def fake(text, out_path, **kw):
        seen.update(kw)
        out_path.write_bytes(b"\xff\xfb" + b"A" * 5000)
        return True

    monkeypatch.setattr(natural_tts, "synthesize_neural", fake)
    return seen


def test_tts_tone_sets_edge_rate_pitch_volume(monkeypatch):
    seen = _capture_edge(monkeypatch)
    r = client.post("/tts", json={"text": "hello there", "language": "en", "voice": "en_us_f", "tone": "anime"})
    assert r.status_code == 200 and r.headers["x-tts-engine"] == "edge-tts"
    assert (seen["rate"], seen["pitch"], seen["volume"]) == ("+18%", "+40Hz", "+10%")


def test_tts_blend_tone_and_get_variant(monkeypatch):
    seen = _capture_edge(monkeypatch)
    r = client.get("/tts", params={"text": "hello there", "voice": "en_us_f", "tone": "blend-professional50-cute50"})
    assert r.status_code == 200
    assert (seen["rate"], seen["pitch"], seen["volume"]) == ("+2%", "+15Hz", "+0%")


def test_tts_without_a_tone_is_unchanged(monkeypatch):
    for tone in ("", "neutral", "not-a-tone"):
        seen = _capture_edge(monkeypatch)
        r = client.post("/tts", json={"text": "hello there", "language": "en", "voice": "en_us_f", "tone": tone})
        assert r.status_code == 200
        assert (seen["rate"], seen["pitch"]) == ("+0%", "+0Hz") and "volume" not in seen
