"""Feedback learning for slang/idioms — corrections reinforce the lexicon.

Learners (or lab operators) can confirm, correct, or reject a phrase meaning.
Events are persisted under ``AOEP_FEEDBACK_DIR`` (default
``~/.cache/aoep/slang_feedback``). A phrase is folded into
:func:`aoep_shared.slang.default_lexicon` only after two confirm or correct
events agree on the same meaning, so regurgitation drills and Tutor
normalization mature over time.

Offline, dependency-free, and safe: corrupt files are ignored.
"""

from __future__ import annotations

import json
import os
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from .slang import SlangEntry


def _feedback_dir() -> Path:
    raw = os.environ.get("AOEP_FEEDBACK_DIR", "").strip()
    if raw:
        return Path(raw)
    return Path.home() / ".cache" / "aoep" / "slang_feedback"


def _store_path() -> Path:
    return _feedback_dir() / "learned.json"


@dataclass
class FeedbackEvent:
    """One learner/operator feedback action."""

    phrase: str
    meaning: str
    language: str = "en"
    region: str = "global"
    kind: str = "idiom"
    action: str = "confirm"  # confirm | correct | reject
    dialect: str = ""
    note: str = ""
    weight: float = 1.0
    ts: float = field(default_factory=time.time)

    def to_entry(self) -> SlangEntry:
        return SlangEntry(
            phrase=self.phrase.strip(),
            meaning=self.meaning.strip(),
            language=self.language or "en",
            region=self.region or "global",
            kind=self.kind or "idiom",
            register="learned",
        )


def _phrase_key(event: FeedbackEvent) -> tuple:
    """Phrase slot: language, region, and the casefolded phrase text."""
    return (event.language, event.region, event.phrase.strip().casefold())


def _meaning_key(text: str) -> str:
    """Agreement key: strip ends, then casefold. Internal spaces stay."""
    return text.strip().casefold()


class FeedbackStore:
    """JSON-backed store of slang feedback used to grow the dictionary."""

    def __init__(self, path: Optional[Path] = None) -> None:
        self.path = path or _store_path()
        self._events: List[FeedbackEvent] = []
        self._load()

    def _load(self) -> None:
        self._events = []
        try:
            if not self.path.is_file():
                return
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            rows = raw if isinstance(raw, list) else raw.get("events", [])
            for row in rows:
                if not isinstance(row, dict):
                    continue
                phrase = str(row.get("phrase", "")).strip()
                meaning = str(row.get("meaning", "")).strip()
                if not phrase or not meaning:
                    continue
                self._events.append(
                    FeedbackEvent(
                        phrase=phrase,
                        meaning=meaning,
                        language=str(row.get("language", "en")),
                        region=str(row.get("region", "global")),
                        kind=str(row.get("kind", "idiom")),
                        action=str(row.get("action", "confirm")),
                        dialect=str(row.get("dialect", "")),
                        note=str(row.get("note", "")),
                        weight=float(row.get("weight", 1.0) or 1.0),
                        ts=float(row.get("ts", time.time())),
                    )
                )
        except Exception:
            self._events = []

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"events": [asdict(e) for e in self._events[-5000:]]}
        self.path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def record(
        self,
        *,
        phrase: str,
        meaning: str,
        language: str = "en",
        region: str = "global",
        kind: str = "idiom",
        action: str = "confirm",
        dialect: str = "",
        note: str = "",
        weight: float = 1.0,
        ts: Optional[float] = None,
    ) -> FeedbackEvent:
        fields: Dict[str, Any] = dict(
            phrase=phrase.strip(),
            meaning=meaning.strip(),
            language=language or "en",
            region=region or "global",
            kind=kind or "idiom",
            action=action or "confirm",
            dialect=dialect or "",
            note=note or "",
            weight=max(0.1, float(weight or 1.0)),
        )
        if ts is not None:
            fields["ts"] = float(ts)
        ev = FeedbackEvent(**fields)
        if not ev.phrase or not ev.meaning:
            raise ValueError("phrase and meaning are required")
        if ev.action not in {"confirm", "correct", "reject"}:
            raise ValueError("action must be confirm|correct|reject")
        self._events.append(ev)
        self._save()
        # Invalidate slang singleton so learned entries are picked up.
        try:
            from . import slang as slang_mod

            slang_mod._default = None
            slang_mod._default_fingerprint = None
        except Exception:
            pass
        return ev

    def learned_entries(self) -> List[SlangEntry]:
        """Phrases that two confirm or correct events agree on.

        Meanings match after strip and casefold. A reject cancels earlier
        events for that phrase (same language, region, and phrase). A confirm
        or correct counts only when its timestamp is strictly newer than the
        latest reject, and two of those agreements are still required. One
        reject does not block a later correction forever. If two meanings each
        have two agreements, the meaning with the newer latest timestamp wins.
        """
        grouped: Dict[tuple, List[tuple]] = {}
        order: List[tuple] = []
        for index, event in enumerate(self._events):
            if not event.phrase.strip() or not event.meaning.strip():
                continue
            key = _phrase_key(event)
            if key not in grouped:
                order.append(key)
                grouped[key] = []
            grouped[key].append((index, event))

        chosen: List[FeedbackEvent] = []
        for key in order:
            rows = grouped[key]
            reject_stamps = [event.ts for _, event in rows if event.action == "reject"]
            cutoff = max(reject_stamps) if reject_stamps else None
            by_meaning: Dict[str, List[tuple]] = {}
            for index, event in rows:
                if event.action not in {"confirm", "correct"}:
                    continue
                # Equal to the reject is not newer, so it does not count.
                if cutoff is not None and event.ts <= cutoff:
                    continue
                meaning = _meaning_key(event.meaning)
                if not meaning:
                    continue
                by_meaning.setdefault(meaning, []).append((index, event))

            best_event: Optional[FeedbackEvent] = None
            best_rank: Optional[tuple] = None
            for bucket in by_meaning.values():
                if len(bucket) < 2:
                    continue
                index, event = max(bucket, key=lambda row: (row[1].ts, row[0]))
                rank = (event.ts, index)
                if best_rank is None or rank > best_rank:
                    best_rank = rank
                    best_event = event
            if best_event is not None:
                chosen.append(best_event)
        return [event.to_entry() for event in chosen]

    def stats(self) -> dict[str, Any]:
        by_action: Dict[str, int] = {}
        by_region: Dict[str, int] = {}
        for e in self._events:
            by_action[e.action] = by_action.get(e.action, 0) + 1
            by_region[e.region] = by_region.get(e.region, 0) + 1
        return {
            "events": len(self._events),
            "learned_entries": len(self.learned_entries()),
            "by_action": by_action,
            "by_region": by_region,
            "store": str(self.path),
        }

    def recent(self, limit: int = 25) -> List[dict[str, Any]]:
        rows = self._events[-max(1, limit) :]
        return [asdict(e) for e in reversed(rows)]


_STORE: Optional[FeedbackStore] = None


def default_feedback_store() -> FeedbackStore:
    global _STORE
    if _STORE is None:
        _STORE = FeedbackStore()
    return _STORE


def learned_slang_entries() -> List[SlangEntry]:
    return default_feedback_store().learned_entries()
