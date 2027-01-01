"""Employee review of machine-translated course text.

A review unit is one distinct English segment (heading + text), keyed by a hash,
so one review covers every course page that repeats that segment. The first
submission for a unit and language is final (HSETNX), so two employees never do
the same work. A short claim keeps two people from opening the same unit at once.

When that submission is ``small_fix`` or ``better``, the final heading and text
are written into every played translation of the English unit. ``correct``
leaves the machine text in the file, and ``source_wrong`` does not overwrite it.

Storage is a small key-value client: Redis in production (shared by every
identity replica), :class:`MemoryKV` in tests and local runs.
"""

from __future__ import annotations

import functools
import hashlib
import json
import re
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .course_translation_library import TARGET_LANGUAGES, library_dir, safe_course_id, save_translation

VERDICTS = ("correct", "small_fix", "source_wrong", "better")
CLAIM_SECONDS = 600
_PREFIX = "aoep:tr:v1"
_FILE_LOCK = threading.Lock()
_SAVED_FIELDS = ("course_id", "title", "category", "source_language", "language", "source")


def _norm(text: str) -> str:
    return re.sub(r"\W+", " ", (text or "").lower()).strip()


def unit_key(heading: str, text: str) -> str:
    return hashlib.sha1(f"{_norm(heading)}|{_norm(text)}".encode()).hexdigest()[:16]


class MemoryKV:
    """The few Redis calls the store needs, in process."""

    def __init__(self) -> None:
        self._h: Dict[str, Dict[str, str]] = {}
        self._claims: Dict[str, Tuple[str, float]] = {}
        self._lock = threading.Lock()

    def hget(self, name: str, field: str) -> Optional[str]:
        return self._h.get(name, {}).get(field)

    def hsetnx(self, name: str, field: str, value: str) -> bool:
        with self._lock:
            bucket = self._h.setdefault(name, {})
            if field in bucket:
                return False
            bucket[field] = value
            return True

    def hgetall(self, name: str) -> Dict[str, str]:
        return dict(self._h.get(name, {}))

    def claim(self, name: str, owner: str, seconds: int) -> Optional[str]:
        """Take the claim, or return the current owner."""
        with self._lock:
            held = self._claims.get(name)
            if held and held[1] > time.time() and held[0] != owner:
                return held[0]
            self._claims[name] = (owner, time.time() + seconds)
            return None

    def claimed(self, name: str) -> Optional[str]:
        held = self._claims.get(name)
        return held[0] if held and held[1] > time.time() else None


class RedisKV:
    def __init__(self, client: Any) -> None:
        self._r = client

    @staticmethod
    def _s(value: Any) -> Optional[str]:
        if value is None:
            return None
        return value.decode() if isinstance(value, bytes) else str(value)

    def hget(self, name: str, field: str) -> Optional[str]:
        return self._s(self._r.hget(name, field))

    def hsetnx(self, name: str, field: str, value: str) -> bool:
        return bool(self._r.hsetnx(name, field, value))

    def hgetall(self, name: str) -> Dict[str, str]:
        return {self._s(k): self._s(v) for k, v in self._r.hgetall(name).items()}

    def claim(self, name: str, owner: str, seconds: int) -> Optional[str]:
        if self._r.set(name, owner, nx=True, ex=seconds):
            return None
        held = self._s(self._r.get(name))
        if held == owner:
            self._r.expire(name, seconds)
            return None
        return held

    def claimed(self, name: str) -> Optional[str]:
        return self._s(self._r.get(name))


# ---- Units from the catalog ---------------------------------------------------

@functools.lru_cache(maxsize=1)
def _catalog_units() -> Dict[str, Dict[str, Any]]:
    """key -> {heading, text, pages, courses[(id, index)...]} over audio courses."""
    from .audio_courses import build_catalog

    units: Dict[str, Dict[str, Any]] = {}
    for course in build_catalog("en", "en"):
        if course.id.startswith("lang-"):
            continue
        for index, seg in enumerate(course.segments):
            if not (seg.heading and seg.text):
                continue
            key = unit_key(seg.heading, seg.text)
            unit = units.setdefault(
                key, {"heading": seg.heading, "text": seg.text, "pages": 0, "titles": [], "where": []}
            )
            unit["pages"] += 1
            if len(unit["titles"]) < 4:
                unit["titles"].append(course.title.replace(" (audio)", "").strip())
            unit["where"].append((course.id, index))
    return units


@functools.lru_cache(maxsize=1)
def _course_lengths() -> Dict[str, int]:
    from .audio_courses import build_catalog

    return {c.id: len(c.segments) for c in build_catalog("en", "en")}


@functools.lru_cache(maxsize=1)
def _course_index() -> Dict[str, Dict[str, Any]]:
    """course id -> {title, order, keys (unit key per segment, in order)}."""
    from .audio_courses import build_catalog

    out: Dict[str, Dict[str, Any]] = {}
    for order, course in enumerate(build_catalog("en", "en")):
        if course.id.startswith("lang-"):
            continue
        keys = [unit_key(s.heading, s.text) for s in course.segments if s.heading and s.text]
        out[course.id] = {
            "title": course.title.replace(" (audio)", "").strip(),
            "order": order,
            "segments": len(course.segments),
            "keys": keys,
        }
    return out


@functools.lru_cache(maxsize=1)
def _unit_courses() -> Dict[str, List[str]]:
    """unit key -> the course ids that use it."""
    out: Dict[str, List[str]] = {}
    for course_id, info in _course_index().items():
        for key in info["keys"]:
            out.setdefault(key, [])
            if course_id not in out[key]:
                out[key].append(course_id)
    return out


def _library_record(course_id: str, lang: str) -> Optional[dict]:
    path = library_dir() / safe_course_id(course_id) / f"{lang}.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


@functools.lru_cache(maxsize=64)
def _machine_for_language(lang: str, signature: int) -> Dict[str, Dict[str, str]]:
    """key -> machine {heading, text} from the stored translation files."""
    out: Dict[str, Dict[str, str]] = {}
    seen_courses: Dict[str, Optional[dict]] = {}
    for key, unit in _catalog_units().items():
        for course_id, index in unit["where"]:
            if course_id not in seen_courses:
                seen_courses[course_id] = _library_record(course_id, lang)
            record = seen_courses[course_id]
            if not record:
                continue
            rows = record.get("segments") or []
            # Only a file shaped like the current course (older padded files are not).
            if len(rows) == _course_lengths().get(course_id) and index < len(rows):
                heading = str(rows[index].get("heading") or "").strip()
                text = str(rows[index].get("text") or "").strip()
                if heading and text:
                    out[key] = {"heading": heading, "text": text}
                    break
    return out


def _library_signature(lang: str) -> int:
    """Changes when translation files for ``lang`` are added or rewritten."""
    root = library_dir()
    total = 0
    try:
        for entry in root.iterdir():
            path = entry / f"{lang}.json"
            if path.is_file():
                total += int(path.stat().st_mtime)
    except OSError:
        return 0
    return total


def reviewable_languages() -> List[str]:
    root = library_dir()
    langs = set()
    try:
        for entry in root.iterdir():
            if entry.is_dir():
                langs.update(p.stem for p in entry.glob("*.json") if p.stem in TARGET_LANGUAGES)
    except OSError:
        pass
    return sorted(langs)


def _content_positions(rows: List[Any]) -> List[int]:
    """Indexes of segments that have a heading and text.

    ``_course_index`` keeps one key per such English segment, in that same
    order. Position ``i`` in the key list is position ``i`` here.
    """
    return [
        index
        for index, row in enumerate(rows)
        if isinstance(row, dict) and row.get("heading") and row.get("text")
    ]


def _atomic_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary.replace(path)


def _save_played_record(course_id: str, lang: str, record: dict, segments: List[Any]) -> None:
    """Save a full course, then put back segment fields the saver does not store.

    ``save_translation`` writes heading, text, and kind only, and drops a row
    with no heading or text. The played file keeps every segment, provenance,
    and a review marker on the row that changed.
    """
    payload: Dict[str, Any] = {
        "course_id": course_id,
        "title": str(record.get("title") or ""),
        "category": str(record.get("category") or ""),
        "language": lang,
        "segments": segments,
    }
    if record.get("source"):
        payload["source"] = str(record["source"])
    provenance = record.get("provenance")
    if isinstance(provenance, dict) and provenance:
        payload["provenance"] = provenance
    path = save_translation(payload, library_dir())
    saved = json.loads(path.read_text(encoding="utf-8"))
    merged = dict(record)
    for field in _SAVED_FIELDS:
        if field in saved:
            merged[field] = saved[field]
    if isinstance(saved.get("provenance"), dict):
        merged["provenance"] = saved["provenance"]
    merged["segments"] = segments
    if merged != saved:
        _atomic_json(path, merged)


def _write_played_reviews(
    lang: str, key: str, verdict: str, final: Dict[str, str], reviewer: str,
) -> None:
    """Write ``final`` into every played translation that uses this English unit.

    A file is played only when it already exists and its segment count equals
    the English course. The row replaced is the one at the same index among
    segments that have a heading and text. Missing files are left missing.
    """
    courses = _course_index()
    lengths = _course_lengths()
    wrote = False
    with _FILE_LOCK:
        for course_id in _unit_courses().get(key, ()):
            info = courses.get(course_id) or {}
            slots = [i for i, item in enumerate(info.get("keys") or []) if item == key]
            if not slots:
                continue
            record = _library_record(course_id, lang)
            if not isinstance(record, dict):
                continue
            rows = record.get("segments")
            if not isinstance(rows, list) or len(rows) != lengths.get(course_id):
                continue
            content = _content_positions(rows)
            targets = {content[slot] for slot in slots if slot < len(content)}
            if not targets:
                continue
            updated: List[Any] = []
            for index, row in enumerate(rows):
                if index not in targets or not isinstance(row, dict):
                    updated.append(row)
                    continue
                changed = dict(row)
                changed["heading"] = final["heading"]
                changed["text"] = final["text"]
                changed["reviewed"] = True
                changed["verdict"] = verdict
                changed["reviewer"] = reviewer
                if not changed.get("kind"):
                    changed["kind"] = "narration"
                updated.append(changed)
            _save_played_record(course_id, lang, record, updated)
            wrote = True
    if wrote:
        clear = getattr(_machine_for_language, "cache_clear", None)
        if clear is not None:
            clear()


# ---- The store ------------------------------------------------------------------

class ReviewStore:
    def __init__(self, kv: Any = None) -> None:
        self.kv = kv or MemoryKV()

    @staticmethod
    def _hash(lang: str) -> str:
        return f"{_PREFIX}:{lang}"

    @staticmethod
    def _claim(lang: str, key: str) -> str:
        return f"{_PREFIX}:claim:{lang}:{key}"

    def _machine(self, lang: str) -> Dict[str, Dict[str, str]]:
        return _machine_for_language(lang, _library_signature(lang))

    def _reviews(self, lang: str) -> Dict[str, dict]:
        out: Dict[str, dict] = {}
        for key, raw in self.kv.hgetall(self._hash(lang)).items():
            try:
                out[key] = json.loads(raw)
            except ValueError:
                continue
        return out

    def next_unit(self, lang: str, reviewer: str, skip: Optional[List[str]] = None) -> Optional[dict]:
        """The most-reused unit nobody has reviewed or is reviewing."""
        units = _catalog_units()
        machine = self._machine(lang)
        done = self._reviews(lang)
        skipped = set(skip or [])
        # Finish the courses already started before opening new ones, then the
        # most reused passages, so courses reach "complete" one at a time.
        courses = _course_index()
        owners = _unit_courses()

        def progress(key: str) -> float:
            best = 0.0
            for course_id in owners.get(key, []):
                keys = [k for k in courses[course_id]["keys"] if k in machine]
                if keys:
                    best = max(best, sum(1 for k in keys if k in done) / len(keys))
            return best

        ranked = sorted(
            (k for k in machine if k not in done and k not in skipped),
            key=lambda k: (-progress(k), -units[k]["pages"], k),
        )
        for key in ranked[:200]:
            if self.kv.claim(self._claim(lang, key), reviewer, CLAIM_SECONDS) is not None:
                continue
            unit = units[key]
            return {
                "key": key,
                "lang": lang,
                "source": {"heading": unit["heading"], "text": unit["text"]},
                "machine": machine[key],
                "pages": unit["pages"],
                "courses": unit["titles"],
                "claim_seconds": CLAIM_SECONDS,
            }
        return None

    def submit(
        self, lang: str, key: str, reviewer: str, verdict: str,
        heading: str = "", text: str = "", note: str = "",
    ) -> dict:
        """Record the review. Raises ValueError on bad input, LookupError if already reviewed.

        ``small_fix`` and ``better`` also update the played translation files.
        ``correct`` and ``source_wrong`` do not.
        """
        if verdict not in VERDICTS:
            raise ValueError(f"verdict must be one of {', '.join(VERDICTS)}")
        machine = self._machine(lang).get(key)
        if key not in _catalog_units() or machine is None:
            raise ValueError("unknown review unit")
        text = " ".join((text or "").split())
        heading = " ".join((heading or "").split())
        if verdict in ("small_fix", "better") and not text:
            raise ValueError("type the corrected text")
        if verdict == "correct":
            final = dict(machine)
        elif verdict == "source_wrong":
            final = None
        else:
            final = {"heading": heading or machine["heading"], "text": text}
        record = {
            "verdict": verdict,
            "final": final,
            "reviewer": reviewer,
            "note": (note or "")[:500],
            "at": int(time.time()),
        }
        if not self.kv.hsetnx(self._hash(lang), key, json.dumps(record, ensure_ascii=False)):
            existing = json.loads(self.kv.hget(self._hash(lang), key) or "{}")
            raise LookupError(existing.get("reviewer", "another reviewer"))
        if verdict in ("small_fix", "better") and final:
            _write_played_reviews(lang, key, verdict, final, reviewer)
        return record

    def stats(self, lang: str) -> dict:
        units = _catalog_units()
        machine = self._machine(lang)
        reviews = {k: v for k, v in self._reviews(lang).items() if k in machine}
        by_verdict = {v: 0 for v in VERDICTS}
        by_reviewer: Dict[str, int] = {}
        for rec in reviews.values():
            by_verdict[rec.get("verdict", "")] = by_verdict.get(rec.get("verdict", ""), 0) + 1
            name = rec.get("reviewer", "")
            by_reviewer[name] = by_reviewer.get(name, 0) + 1
        total_pages = sum(units[k]["pages"] for k in machine)
        done_pages = sum(units[k]["pages"] for k in reviews)
        return {
            "lang": lang,
            "units_total": len(machine),
            "units_reviewed": len(reviews),
            "units_remaining": len(machine) - len(reviews),
            "pages_total": total_pages,
            "pages_covered": done_pages,
            "by_verdict": by_verdict,
            "by_reviewer": dict(sorted(by_reviewer.items(), key=lambda kv: -kv[1])),
            "untranslated_units": len(units) - len(machine),
        }

    def overview(self) -> dict:
        """Every language we support, with its review numbers (zero when untranslated)."""
        rows = []
        for lang in TARGET_LANGUAGES:
            row = self.stats(lang)
            row["translated"] = row["units_total"] > 0
            rows.append(row)
        rows.sort(key=lambda r: (not r["translated"], -r["units_total"], r["lang"]))
        return {"languages": rows}

    def course_progress(self) -> dict:
        """Per course: which languages are translated and how far each is reviewed."""
        courses = _course_index()
        langs = list(TARGET_LANGUAGES)
        machine = {lang: self._machine(lang) for lang in langs}
        reviews = {lang: self._reviews(lang) for lang in langs}
        rows = []
        for course_id, info in courses.items():
            per_lang: Dict[str, dict] = {}
            for lang in langs:
                keys = [k for k in dict.fromkeys(info["keys"]) if k in machine[lang]]
                if not keys:
                    continue
                reviewed = sum(1 for k in keys if k in reviews[lang])
                per_lang[lang] = {
                    "units": len(keys),
                    "reviewed": reviewed,
                    "complete": reviewed == len(keys),
                }
            rows.append({
                "id": course_id,
                "title": info["title"],
                "languages": per_lang,
                "translated": sorted(per_lang),
                "complete": sorted(l for l, v in per_lang.items() if v["complete"]),
            })
        with_translation = [r for r in rows if r["translated"]]
        # A course is "completed" when every language it has is fully reviewed.
        completed = [r for r in with_translation if len(r["complete"]) == len(r["translated"])]
        in_progress = [r for r in with_translation if r not in completed]
        in_progress.sort(key=lambda r: (-(len(r["complete"]) / max(1, len(r["translated"]))), r["title"]))
        return {
            "totals": {
                "courses": len(rows),
                "languages_supported": len(langs),
                "courses_translated": len(with_translation),
                "courses_completed": len(completed),
                "courses_not_started": len(rows) - len(with_translation),
            },
            "completed": sorted(completed, key=lambda r: r["title"]),
            "in_progress": in_progress,
        }

    def gold_pairs(self, lang: str) -> List[dict]:
        """Reviewed (source, target) pairs, ready for training data."""
        units = _catalog_units()
        rows = []
        for key, rec in self._reviews(lang).items():
            final = rec.get("final")
            if key in units and final:
                rows.append({
                    "key": key, "lang": lang,
                    "source": {"heading": units[key]["heading"], "text": units[key]["text"]},
                    "target": final, "verdict": rec["verdict"], "reviewer": rec["reviewer"],
                })
        return rows
