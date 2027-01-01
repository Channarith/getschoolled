"""Learned slang enters the tutor lexicon only after two agreeing events."""

import pytest

from aoep_shared.slang_feedback import FeedbackStore


def test_one_confirm_is_absent(tmp_path):
    store = FeedbackStore(tmp_path / "one.json")
    store.record(phrase="spill the beans", meaning="reveal a secret", action="confirm", ts=1)
    store.record(phrase="easy peasy", meaning="very easy", action="correct", ts=1)
    assert store.learned_entries() == []


def test_two_confirms_with_the_same_meaning_appear(tmp_path):
    store = FeedbackStore(tmp_path / "two.json")
    store.record(phrase="spill the beans", meaning="Reveal a Secret", action="confirm", ts=1)
    store.record(phrase="spill the beans", meaning=" reveal a secret ", action="confirm", ts=2)
    entries = store.learned_entries()
    assert len(entries) == 1
    assert entries[0].phrase == "spill the beans"
    assert entries[0].meaning == "reveal a secret"
    assert entries[0].register == "learned"

    reloaded = FeedbackStore(store.path)
    again = reloaded.learned_entries()
    assert len(again) == 1
    assert again[0].meaning == "reveal a secret"


def test_confirm_and_correct_same_meaning_appear(tmp_path):
    store = FeedbackStore(tmp_path / "mix.json")
    store.record(phrase="cut corners", meaning="skip steps", action="confirm", ts=1)
    store.record(phrase="cut corners", meaning="Skip Steps", action="correct", ts=2)
    entries = store.learned_entries()
    assert len(entries) == 1
    assert entries[0].meaning == "Skip Steps"


def test_reject_then_two_corrects_of_new_meaning_appears(tmp_path):
    store = FeedbackStore(tmp_path / "reject-then.json")
    store.record(phrase="on the ball", meaning="alert and competent", action="confirm", ts=1)
    store.record(phrase="on the ball", meaning="alert and competent", action="confirm", ts=2)
    store.record(phrase="on the ball", meaning="not this gloss", action="reject", ts=3)
    store.record(phrase="on the ball", meaning="paying close attention", action="correct", ts=4)
    store.record(phrase="on the ball", meaning="paying close attention", action="correct", ts=5)
    entries = store.learned_entries()
    assert len(entries) == 1
    assert entries[0].phrase == "on the ball"
    assert entries[0].meaning == "paying close attention"


def test_reject_with_no_later_pair_stays_absent(tmp_path):
    store = FeedbackStore(tmp_path / "reject-only.json")
    store.record(phrase="bite the bullet", meaning="do the hard thing", action="confirm", ts=1)
    store.record(phrase="bite the bullet", meaning="do the hard thing", action="confirm", ts=2)
    store.record(phrase="bite the bullet", meaning="do the hard thing", action="reject", ts=3)
    assert store.learned_entries() == []
    store.record(phrase="bite the bullet", meaning="face it", action="correct", ts=4)
    assert store.learned_entries() == []


def test_different_meanings_do_not_agree(tmp_path):
    store = FeedbackStore(tmp_path / "split.json")
    store.record(phrase="salty", meaning="bitter", action="confirm", ts=1)
    store.record(phrase="salty", meaning="flavored with salt", action="confirm", ts=2)
    assert store.learned_entries() == []


def test_newer_agreed_meaning_wins(tmp_path):
    store = FeedbackStore(tmp_path / "newer.json")
    # Three votes for an older gloss, two for a newer one, then a lone later gloss.
    store.record(phrase="level up", meaning="improve", action="confirm", ts=1)
    store.record(phrase="level up", meaning="improve", action="confirm", ts=2)
    store.record(phrase="level up", meaning="improve", action="confirm", ts=3)
    store.record(phrase="level up", meaning="advance", action="correct", ts=4)
    store.record(phrase="level up", meaning="advance", action="correct", ts=8)
    store.record(phrase="level up", meaning="a lone later gloss", action="confirm", ts=20)
    # The other phrase's second agreement is newer than the competing pair.
    store.record(phrase="break the ice", meaning="ease tension", action="correct", ts=3)
    store.record(phrase="break the ice", meaning="ease tension", action="correct", ts=4)
    store.record(phrase="break the ice", meaning="start a conversation", action="confirm", ts=1)
    store.record(phrase="break the ice", meaning="start a conversation", action="confirm", ts=9)

    by_phrase = {entry.phrase: entry.meaning for entry in store.learned_entries()}
    assert by_phrase["level up"] == "advance"
    assert by_phrase["break the ice"] == "start a conversation"


def test_phrase_and_meaning_still_required(tmp_path):
    store = FeedbackStore(tmp_path / "required.json")
    with pytest.raises(ValueError, match="phrase and meaning"):
        store.record(phrase="   ", meaning="a gloss", action="confirm")
    with pytest.raises(ValueError, match="phrase and meaning"):
        store.record(phrase="a phrase", meaning="  ", action="reject")
    assert store.learned_entries() == []
    assert store.stats()["events"] == 0
