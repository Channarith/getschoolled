"""Self-hosted speaker embedding and matching.

The model is ``VOICEPRINT_MODEL_PATH`` when set; otherwise a pinned WeSpeaker
ResNet34 (sherpa-onnx release, sha256-checked) is downloaded once into the
vision model cache (``VISION_MODEL_DIR``). ``VOICEPRINT_MODEL_DOWNLOAD=0``
disables the download for air-gapped hosts. Audio is decoded in a temporary
directory and deleted immediately; callers persist only the normalized
embedding in their encrypted template store.
"""

from __future__ import annotations

import math
import os
import base64
import hashlib
import json
import subprocess
import tempfile
import wave
from dataclasses import dataclass


class VoiceIdentityUnavailable(RuntimeError):
    pass


@dataclass(frozen=True)
class VoiceMatch:
    matched: bool
    score: float


def _decode_to_pcm(audio: bytes) -> tuple[list[float], int]:
    if not audio:
        raise ValueError("audio is empty")
    with tempfile.TemporaryDirectory(prefix="salareen-voice-") as directory:
        source = os.path.join(directory, "sample")
        target = os.path.join(directory, "sample.wav")
        with open(source, "wb") as stream:
            stream.write(audio)
        try:
            subprocess.run(
                [
                    "ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", source,
                    "-ac", "1", "-ar", "16000", "-f", "wav", target,
                ],
                check=True,
                timeout=20,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            raise ValueError("audio could not be decoded") from exc
        with wave.open(target, "rb") as stream:
            sample_rate = stream.getframerate()
            width = stream.getsampwidth()
            frames = stream.readframes(stream.getnframes())
    if width != 2:
        raise ValueError("decoded audio must be 16-bit PCM")
    samples = [
        int.from_bytes(frames[i : i + 2], "little", signed=True) / 32768.0
        for i in range(0, len(frames), 2)
    ]
    _validate_signal(samples, sample_rate)
    return samples, sample_rate


def _validate_signal(samples: list[float], sample_rate: int) -> None:
    duration = len(samples) / max(1, sample_rate)
    if duration < 8 or duration > 15:
        raise ValueError("voice sample must be between 8 and 15 seconds")
    rms = math.sqrt(sum(value * value for value in samples) / max(1, len(samples)))
    if rms < 0.01:
        raise ValueError("voice sample is silent or too quiet")
    clipped = sum(1 for value in samples if abs(value) >= 0.98) / max(1, len(samples))
    if clipped > 0.03:
        raise ValueError("voice sample is clipped; move farther from the microphone")


DEFAULT_MODEL_NAME = "wespeaker_en_voxceleb_resnet34.onnx"
DEFAULT_MODEL_URL = (
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
    "speaker-recongition-models/" + DEFAULT_MODEL_NAME
)
# Release asset replaced 2026-12-07; checksum.txt on speaker-recongition-models.
DEFAULT_MODEL_SHA256 = "6928c40c3b5c695352998c261cb6f2250c4e52a991e324c0f63c2e10fe7c31f8"


def _sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def resolve_model_path(model_path: str | None = None) -> str:
    explicit = model_path or os.getenv("VOICEPRINT_MODEL_PATH", "")
    if explicit:
        if not os.path.isfile(explicit):
            raise VoiceIdentityUnavailable(f"voice model not found at {explicit}")
        return explicit
    from aoep_shared.vision.models import _download, default_model_dir

    path = os.path.join(default_model_dir(), DEFAULT_MODEL_NAME)
    if os.path.isfile(path) and _sha256(path) == DEFAULT_MODEL_SHA256:
        return path
    if os.getenv("VOICEPRINT_MODEL_DOWNLOAD", "1").strip().lower() in {"0", "false", "no", "off"}:
        raise VoiceIdentityUnavailable("voice model is not installed and downloading is disabled")
    try:
        _download(DEFAULT_MODEL_URL, path)
    except Exception as exc:  # noqa: BLE001 - surface a typed, retryable error
        raise VoiceIdentityUnavailable(f"could not download the voice model: {exc}") from exc
    got = _sha256(path)
    if got != DEFAULT_MODEL_SHA256:
        os.unlink(path)
        raise VoiceIdentityUnavailable(
            f"downloaded voice model failed its checksum (got {got})"
        )
    return path


class SherpaSpeakerProvider:
    """Pinned-model speaker embeddings through sherpa-onnx."""

    _extractors: dict[str, object] = {}

    def __init__(self, model_path: str | None = None) -> None:
        self.model_path = resolve_model_path(model_path)
        cached = self._extractors.get(self.model_path)
        if cached is not None:
            self._extractor = cached
            return
        try:
            import sherpa_onnx  # type: ignore
        except ImportError as exc:
            raise VoiceIdentityUnavailable("sherpa-onnx is not installed") from exc
        config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
            model=self.model_path,
            num_threads=2,
            debug=False,
            provider="cpu",
        )
        self._extractor = sherpa_onnx.SpeakerEmbeddingExtractor(config)
        self._extractors[self.model_path] = self._extractor

    def embedding(self, audio: bytes) -> list[float]:
        samples, sample_rate = _decode_to_pcm(audio)
        stream = self._extractor.create_stream()
        stream.accept_waveform(sample_rate=sample_rate, waveform=samples)
        if not self._extractor.is_ready(stream):
            raise ValueError("voice sample is too short for speaker enrollment")
        vector = [float(value) for value in self._extractor.compute(stream)]
        norm = math.sqrt(sum(value * value for value in vector))
        if not vector or norm <= 0:
            raise ValueError("speaker model returned an invalid embedding")
        return [value / norm for value in vector]

    @staticmethod
    def compare(enrolled: list[float], probe: list[float], threshold: float = 0.65) -> VoiceMatch:
        if not enrolled or len(enrolled) != len(probe):
            return VoiceMatch(matched=False, score=0.0)
        score = sum(a * b for a, b in zip(enrolled, probe))
        return VoiceMatch(matched=score >= threshold, score=score)


class EncryptedVoiceGallery:
    """Small encrypted-at-rest template gallery for the perception boundary."""

    def __init__(self, path: str, secret: str) -> None:
        self.path = path
        self._key = base64.urlsafe_b64encode(hashlib.sha256(secret.encode("utf-8")).digest())

    def _fernet(self):
        try:
            from cryptography.fernet import Fernet
        except ImportError as exc:
            raise VoiceIdentityUnavailable("cryptography is not installed") from exc
        return Fernet(self._key)

    def _read(self) -> dict[str, list[float]]:
        if not os.path.isfile(self.path):
            return {}
        with open(self.path, "rb") as stream:
            raw = stream.read()
        try:
            plaintext = self._fernet().decrypt(raw)
            data = json.loads(plaintext)
            return {str(key): [float(v) for v in value] for key, value in data.items()}
        except VoiceIdentityUnavailable:
            raise
        except Exception as exc:  # wrong key after a rotation, or a damaged file
            # Never treat this as an empty gallery: the next write would erase it.
            raise VoiceIdentityUnavailable("voice gallery cannot be read with the current key") from exc

    def _write(self, data: dict[str, list[float]]) -> None:
        directory = os.path.dirname(self.path)
        if directory:
            os.makedirs(directory, exist_ok=True)
        encrypted = self._fernet().encrypt(
            json.dumps(data, separators=(",", ":")).encode("utf-8")
        )
        fd, temporary = tempfile.mkstemp(prefix=".voiceprints-", dir=directory or None)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(encrypted)
            os.replace(temporary, self.path)
        except BaseException:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise

    def enroll(self, student_id: str, embedding: list[float]) -> str:
        data = self._read()
        data[student_id] = embedding
        self._write(data)
        return hashlib.sha256(student_id.encode("utf-8")).hexdigest()[:24]

    def verify(self, student_id: str, probe: list[float], threshold: float = 0.65) -> VoiceMatch:
        enrolled = self._read().get(student_id, [])
        return SherpaSpeakerProvider.compare(enrolled, probe, threshold)

    def remove(self, student_id: str) -> None:
        data = self._read()
        if student_id in data:
            del data[student_id]
            self._write(data)
