"""Playback gate: a bad translated audio segment is replaced by English."""

from __future__ import annotations

import pytest

from aoep_shared import audio_courses as audio
from aoep_shared.course_translation_library import save_translation
from aoep_shared.training_content_i18n import set_body_translator

EN_AVOID = "A fraction splits one whole."
EN_CLEAN = "Students read a short passage."
EN_LOOP = "Plants make food from sunlight."
EN_NUM = "Add 12 and 30 to finish."
EN_URL = "See https://example.org/more today."

BAD_KM = "យើងប្រៀបធៀបភាគហ៊ុននីមួយៗនៅក្នុងមេរៀនថ្ងៃនេះ"
CLEAN_KM = "សិស្សអានអត្ថបទខ្លីមួយនៅក្នុងថ្នាក់រៀននេះដោយយកចិត្តទុកដាក់"
LOOP_KM = "ហាស ហាស ហាស ហាស ហាស ហាស"
MARKUP_KM = CLEAN_KM + " <unk>"


@pytest.fixture(autouse=True)
def _fresh(monkeypatch, tmp_path):
    monkeypatch.setenv("AOEP_COURSE_TRANSLATION_DIR", str(tmp_path))
    monkeypatch.setenv("AOEP_TRANSLATIONS_BACKEND", "local")
    monkeypatch.delenv("AOEP_ON_DEMAND_TRANSLATION", raising=False)
    audio._TRANSLATED_COURSES.clear()
    set_body_translator(None)
    yield tmp_path
    audio._TRANSLATED_COURSES.clear()
    set_body_translator(None)


def _course(course_id: str = "audio-gate-fractions", segments=None) -> audio.AudioCourse:
    if segments is None:
        segments = [
            audio.AudioSegment(heading="Fractions", text=EN_AVOID),
            audio.AudioSegment(heading="Reading", text=EN_CLEAN),
            audio.AudioSegment(heading="Plants", text=EN_LOOP),
        ]
    return audio.AudioCourse(
        id=course_id,
        title="Fractions",
        category="Math",
        body_locale="en",
        segments=segments,
    )


def _save(course: audio.AudioCourse, segments: list, title: str = "ប្រភាគ") -> None:
    save_translation(
        {
            "course_id": course.id,
            "title": title,
            "category": course.category,
            "language": "km",
            "source": "batch",
            "segments": segments,
        }
    )


def test_library_file_keeps_a_clean_segment_and_replaces_bad_ones():
    course = _course()
    _save(
        course,
        [
            {"heading": "ប្រភាគ", "text": BAD_KM, "kind": "narration"},
            {"heading": "ការអាន", "text": CLEAN_KM, "kind": "narration"},
            {"heading": "រង្វិល", "text": LOOP_KM, "kind": "narration"},
        ],
    )
    played = audio._maybe_translate(course, "km")

    assert len(played.segments) == len(course.segments)
    assert played.segments[0].heading == "Fractions"
    assert played.segments[0].text == EN_AVOID
    assert "ភាគហ៊ុន" not in played.segments[0].text
    assert played.segments[1].heading == "ការអាន"
    assert played.segments[1].text == CLEAN_KM
    assert played.segments[2].heading == "Plants"
    assert played.segments[2].text == EN_LOOP
    assert played.body_locale == "km"
    assert played.title == "ប្រភាគ"


def test_title_with_the_shares_word_keeps_the_english_title():
    course = _course()
    _save(
        course,
        [
            {"heading": "ប្រភាគ", "text": BAD_KM, "kind": "narration"},
            {"heading": "ការអាន", "text": CLEAN_KM, "kind": "narration"},
            {"heading": "រង្វិល", "text": LOOP_KM, "kind": "narration"},
        ],
        title="ភាគហ៊ុន",
    )
    played = audio._maybe_translate(course, "km")
    assert played.title == "Fractions"
    assert "ភាគហ៊ុន" not in played.title
    assert course.body_locale == "en"
    assert course.segments[0].text == EN_AVOID

    cached = audio._TRANSLATED_COURSES[(course.id, "km")]
    assert cached.segments[0].text == EN_AVOID
    assert cached.segments[1].text == CLEAN_KM
    assert cached.segments[2].text == EN_LOOP
    assert len(cached.segments) == len(course.segments)
    assert "ភាគហ៊ុន" not in cached.segments[0].text


def test_every_rejected_segment_returns_the_english_course():
    course = _course(
        "audio-gate-all-bad",
        [
            audio.AudioSegment(heading="Fractions", text=EN_AVOID),
            audio.AudioSegment(heading="Plants", text=EN_LOOP),
        ],
    )
    _save(
        course,
        [
            {"heading": "ប្រភាគ", "text": BAD_KM, "kind": "narration"},
            {"heading": "រង្វិល", "text": LOOP_KM, "kind": "narration"},
        ],
        title="ចំណងជើងខ្មែរ",
    )
    played = audio._maybe_translate(course, "km")

    assert played is course
    assert played.body_locale == "en"
    assert played.title == "Fractions"
    assert [segment.text for segment in played.segments] == [EN_AVOID, EN_LOOP]
    cached = audio._TRANSLATED_COURSES[(course.id, "km")]
    assert cached is course
    assert cached.body_locale == "en"


def test_ondemand_and_record_gate_markup_and_empty(monkeypatch):
    course = _course(
        "audio-gate-markup",
        [
            audio.AudioSegment(heading="Mark", text=EN_CLEAN),
            audio.AudioSegment(heading="Blank", text=EN_AVOID),
            audio.AudioSegment(heading="Reading", text=EN_LOOP),
        ],
    )
    rows = [
        {"heading": "សញ្ញា", "text": MARKUP_KM, "kind": "narration"},
        {"heading": "", "text": "", "kind": "narration"},
        {"heading": "ការអាន", "text": CLEAN_KM, "kind": "narration"},
    ]
    monkeypatch.setenv("AOEP_ON_DEMAND_TRANSLATION", "1")
    monkeypatch.setattr(
        "aoep_shared.course_translation_ondemand.get_cached",
        lambda course_id, lang, expected: {"segments": rows},
    )
    played = audio._course_from_ondemand(course, "km")

    assert played is not None
    assert len(played.segments) == len(course.segments)
    assert played.body_locale == "km"
    assert played.segments[0].text == EN_CLEAN
    assert "<unk>" not in played.segments[0].text
    assert played.segments[1].heading == "Blank"
    assert played.segments[1].text == EN_AVOID
    assert played.segments[2].text == CLEAN_KM

    record = audio._localized_from_record(
        course, "km", {"title": "ចំណង", "segments": rows}
    )
    assert record is not None
    assert len(record.segments) == len(course.segments)
    assert record.body_locale == "km"
    assert record.title == "ចំណង"
    assert record.segments[0].text == EN_CLEAN
    assert record.segments[1].text == EN_AVOID
    assert record.segments[2].heading == "ការអាន"
    assert record.segments[2].text == CLEAN_KM


def test_number_and_url_mismatch_fall_back():
    course = _course(
        "audio-gate-numbers",
        [
            audio.AudioSegment(heading="Numbers", text=EN_NUM),
            audio.AudioSegment(heading="Link", text=EN_URL),
            audio.AudioSegment(heading="Reading", text=EN_CLEAN),
        ],
    )
    played = audio._localized_from_record(
        course,
        "km",
        {
            "title": "លេខ",
            "segments": [
                {"heading": "លេខ", "text": CLEAN_KM, "kind": "narration"},
                {"heading": "តំណ", "text": CLEAN_KM, "kind": "narration"},
                {"heading": "ការអាន", "text": CLEAN_KM, "kind": "narration"},
            ],
        },
    )

    assert played is not None
    assert len(played.segments) == len(course.segments)
    assert played.body_locale == "km"
    assert played.segments[0].heading == "Numbers"
    assert played.segments[0].text == EN_NUM
    assert played.segments[1].heading == "Link"
    assert played.segments[1].text == EN_URL
    assert played.segments[2].text == CLEAN_KM
    assert played.title == "លេខ"


def test_translate_body_loop_gates_each_segment():
    course = _course("audio-gate-live")

    def translate(text, source, target):
        assert target == "km" and source == "en"
        if text == EN_AVOID:
            return BAD_KM
        if text == EN_CLEAN:
            return CLEAN_KM
        return LOOP_KM

    set_body_translator(translate)
    played = audio._maybe_translate(course, "km")

    assert len(played.segments) == len(course.segments)
    assert played.body_locale == "km"
    assert played.segments[0].text == EN_AVOID
    assert "ភាគហ៊ុន" not in played.segments[0].text
    assert played.segments[1].heading == "Reading"
    assert played.segments[1].text == CLEAN_KM
    assert played.segments[2].text == EN_LOOP
    cached = audio._TRANSLATED_COURSES[(course.id, "km")]
    assert cached.segments[0].text == EN_AVOID
    assert cached.segments[1].text == CLEAN_KM
    assert len(cached.segments) == len(course.segments)


def test_translate_body_all_rejected_stays_english():
    course = _course(
        "audio-gate-live-bad",
        [audio.AudioSegment(heading="Plants", text=EN_LOOP)],
    )
    set_body_translator(lambda text, source, target: LOOP_KM)
    played = audio._maybe_translate(course, "km")

    assert played is course
    assert played.body_locale == "en"
    assert played.segments[0].text == EN_LOOP
    assert (course.id, "km") not in audio._TRANSLATED_COURSES


def test_listen_and_repeat_courses_are_not_translated():
    course = _course("lang-km-greetings")
    _save(
        course,
        [
            {"heading": "ប្រភាគ", "text": BAD_KM, "kind": "narration"},
            {"heading": "ការអាន", "text": CLEAN_KM, "kind": "narration"},
            {"heading": "រង្វិល", "text": LOOP_KM, "kind": "narration"},
        ],
    )
    set_body_translator(lambda text, source, target: CLEAN_KM)
    played = audio._maybe_translate(course, "km")

    assert played is course
    assert played.body_locale == "en"
    assert [segment.text for segment in played.segments] == [EN_AVOID, EN_CLEAN, EN_LOOP]


def test_different_length_library_file_is_not_served():
    course = _course()
    _save(course, [{"heading": "ការអាន", "text": CLEAN_KM, "kind": "narration"}])
    assert audio._course_from_library(course, "km") is None
