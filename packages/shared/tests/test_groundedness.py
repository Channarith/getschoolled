"""Hallucination guard / groundedness tests."""

from aoep_shared.groundedness import GroundingReport, check_grounding, guard_answer


CONTEXT = [
    "Photosynthesis: plants convert light energy into chemical energy stored in sugars.",
    "Oxygen is a byproduct of photosynthesis released into the air.",
]


def test_grounded_answer_passes():
    report = check_grounding("Plants release oxygen as a byproduct of photosynthesis.", CONTEXT)
    assert report.checked is True
    assert report.grounded is True
    assert report.hallucination_risk < 0.3
    assert report.unsupported == []


def test_ungrounded_answer_flagged():
    report = check_grounding(
        "The mitochondria powers muscle cells through anaerobic fermentation only.",
        CONTEXT,
    )
    assert report.checked is True
    assert report.grounded is False
    assert report.hallucination_risk > 0.5
    assert report.unsupported


def test_guard_replaces_ungrounded_answer():
    bad = "Photosynthesis happens in the stomach and produces nitrogen."
    safe, report = guard_answer(bad, CONTEXT, question="where does photosynthesis happen?")
    assert report.checked is True
    assert report.grounded is False
    # Served text is the grounded fallback, not the hallucinated claim.
    assert safe != bad
    assert "lesson" in safe.lower()


def test_guard_keeps_grounded_answer():
    good = "Oxygen is released as a byproduct of photosynthesis."
    safe, report = guard_answer(good, CONTEXT)
    assert report.checked is True
    assert report.grounded is True and safe == good


def test_no_context_is_high_risk():
    report = check_grounding("anything at all here", [])
    assert report.checked is True
    assert report.grounded is False
    assert report.hallucination_risk == 1.0


def test_report_checked_defaults_true():
    report = GroundingReport(1.0, 0.0, True)
    assert report.checked is True


def test_guard_keeps_unscored_khmer_answer():
    khmer = "តើប្រភាគជាអ្វី"
    safe, report = guard_answer(khmer, CONTEXT, question="what is a fraction?")
    assert safe == khmer
    assert report.checked is False
    assert report.grounded is False
    assert report.groundedness == 0.0
    assert report.hallucination_risk == 0.0


def test_short_non_latin_answer_is_still_replaced():
    # Seven Khmer letters: under the eight-letter unscored threshold.
    short = "\u1780\u1781\u1782\u1783\u1784\u1785\u1786"
    safe, report = guard_answer(short, CONTEXT)
    assert report.checked is True
    assert report.grounded is False
    assert safe != short
    assert "lesson" in safe.lower()


def test_mixed_khmer_and_english_still_uses_overlap():
    kept = "តើប្រភាគជាអ្វី Oxygen is released as a byproduct of photosynthesis."
    safe, report = guard_answer(kept, CONTEXT)
    assert report.checked is True
    assert report.grounded is True
    assert safe == kept

    replaced = "តើប្រភាគជាអ្វី Photosynthesis happens in the stomach and produces nitrogen."
    safe, report = guard_answer(replaced, CONTEXT, question="where does photosynthesis happen?")
    assert report.checked is True
    assert report.grounded is False
    assert safe != replaced
    assert "lesson" in safe.lower()
