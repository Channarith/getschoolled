"""Slang/idiom lexicon + normalizer tests."""

from aoep_shared.slang import LEXICON, SlangEntry, SlangLexicon, default_lexicon


def test_detect_english_idiom():
    lex = default_lexicon()
    dets = lex.detect("Honestly the exam was a piece of cake for me", language="en")
    phrases = {d.phrase for d in dets}
    assert "piece of cake" in phrases


def test_normalize_expands_meaning_for_rag():
    lex = default_lexicon()
    norm = lex.normalize("I need to hit the books tonight", language="en")
    assert "study hard" in norm.plain
    assert any("hit the books" in g for g in norm.glossed)


def test_region_filter_uk_vs_us():
    lex = default_lexicon()
    uk = lex.detect("I'm absolutely knackered", language="en", region="uk")
    assert any(d.phrase == "knackered" for d in uk)
    # A US-region scope should still see global, but not necessarily uk slang.
    us = lex.lookup("knackered", language="en", region="us")
    assert us is None


def test_spanish_and_french_entries():
    lex = default_lexicon()
    es = lex.detect("oye, que onda con la tarea", language="es")
    assert any(d.phrase == "que onda" for d in es)
    fr = lex.normalize("ce probleme c'est du gâteau", language="fr")
    assert any(d.phrase == "c'est du gâteau" for d in fr.detections)
    assert "piece of cake" in fr.plain or "very easy" in fr.plain


def test_french_gateau_accent_matches():
    lex = default_lexicon()
    cake = [
        entry for entry in LEXICON
        if entry.language == "fr" and ("gâteau" in entry.phrase or "gateau" in entry.phrase.casefold())
    ]
    assert len(cake) == 1
    assert cake[0].phrase == "c'est du gâteau"
    assert "\u00e2" in cake[0].phrase
    assert cake[0].meaning == "it's a piece of cake / very easy"

    norm = lex.normalize("pour moi, c'est du gâteau", language="fr")
    hits = [d for d in norm.detections if d.phrase == "c'est du gâteau"]
    assert len(hits) == 1
    assert "very easy" in hits[0].meaning
    assert "piece of cake" in hits[0].meaning
    looked = lex.lookup("c'est du gâteau", language="fr", region="fr")
    assert looked is not None and looked.phrase == "c'est du gâteau"
    # Detection does not fold accents, so there is no unaccented alias.
    assert lex.lookup("c'est du gateau", language="fr") is None


def test_lit_and_for_sure_are_not_seeded():
    lex = default_lexicon()
    assert all(entry.phrase.casefold() != "lit" for entry in LEXICON)
    assert all(entry.phrase.casefold() != "for sure" for entry in LEXICON)
    assert lex.lookup("lit", language="en") is None
    assert lex.lookup("for sure", language="en") is None
    plain = lex.normalize("The lamp lit the room for sure", language="en")
    assert plain.detections == []
    for phrase, language in (
        ("piece of cake", "en"),
        ("hit the books", "en"),
        ("no cap", "en"),
        ("que onda", "es"),
        ("avoir le cafard", "fr"),
        ("sok sabay", "km"),
    ):
        assert lex.lookup(phrase, language=language) is not None


def test_longest_match_wins_no_overlap():
    lex = SlangLexicon([
        SlangEntry("cake", "dessert", "en", "global", "slang"),
        SlangEntry("piece of cake", "very easy", "en", "global", "idiom"),
    ])
    dets = lex.detect("it is a piece of cake", language="en")
    assert len(dets) == 1 and dets[0].phrase == "piece of cake"


def test_no_false_positive():
    lex = default_lexicon()
    assert lex.detect("the quadratic formula solves equations", language="en") == []


def test_custom_entry_added():
    lex = SlangLexicon([])
    lex.add(SlangEntry("rizz", "charisma / charm", "en", "us", "slang"))
    assert lex.lookup("rizz", language="en") is not None
