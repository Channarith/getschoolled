"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import {
  getAdPlan,
  getAudioCourse,
  getMe,
  getToken,
  listAudioCourses,
  listStudents,
  searchAudioCourses,
  SPEECH_URL,
  type AdBreak,
  type AudioCourse,
  type AudioCourseRow,
} from "../lib/api";
import OnTheGoPresence from "./OnTheGoPresence";
import SalaSynapseBrain from "./SalaSynapseBrain";
import SalaTalkingMascot from "./SalaTalkingMascot";
import OnTheGoCourseSearch from "./OnTheGoCourseSearch";
import OnTheGoAvatar, { type AvatarState } from "./OnTheGoAvatar";
import OnTheGoConsent, { type ConsentChoice } from "./OnTheGoConsent";
import OnTheGoTrialEnd from "./OnTheGoTrialEnd";
import { CAMERA_PREF_KEY } from "../lib/facePresence";
import SignInToUse from "./SignInToUse";
import VideoAdBreak from "./VideoAdBreak";
import { effectiveAdTier } from "../lib/useCourseAds";
import { useDemoOnlyAnonymous, useFlag } from "../lib/flags";
import { friendlyError } from "../lib/errors";
import { useT } from "../lib/i18n";
import { getVoicePrefs } from "../lib/voicePrefs";
import { applyVoicePrefsToTts, accentFromPrefs, loadVoiceCatalog } from "../lib/narrationTts";
import { cancelSpeech, configureServerTts, ensureVoices, localeToBcp47, setServerInstructor, speakNaturally } from "../lib/tts";
import { venueArt } from "../lib/venueArt";
import { clampPlaybackRate, hasWakeWord, heardPlaybackCommand, isLikelyEcho, isQuestion, normalizeVoicePauseSubmitMs, parsePlaybackCommand, stripWakeWords } from "../lib/voiceCommands";
import {
  WAKE_CUE_WAIT_MS,
  WAKE_QUESTION_WAIT_MS,
  initialDriveEar,
  pickWakeAcknowledgement,
  stepDriveEar,
  type DriveEarEffect,
  type DriveEarEvent,
} from "../lib/driveWake";
import { startDriveVoice, type DriveVoiceSession } from "../lib/driveVoiceAgent";
import { getLiveVoiceEngine } from "../lib/liveVoiceEngine";
import { askLesson } from "../lib/voiceAsk";
import { flexPrompt, flexSlowsDown, findTopicIndex, loadPace, PACE_STEP, routeUtterance, savePace } from "../lib/voiceControl";
import {
  setTrainingLocale,
  TRAINING_LOCALE_LABELS,
  trainingLocaleFromUi,
  type TrainingLocale,
} from "../lib/trainingLocale";
import {
  prosodyForStyle, resolveEffectiveVoiceStyle,
  type NarrationVoiceStyle,
} from "../lib/voiceProfiles";
import {
  DEMO_COURSE_ID,
  DEMO_COURSE_TITLE_FALLBACK,
  onTheGoExperience,
  sampleCourses,
  timerLabel,
  type OnTheGoMode,
} from "../lib/onTheGoMode";
import {
  DEMO_COURSE_IDS, DEMO_FULL_SEARCH_FLAG, DEMO_PICKER_FLAG, INCLUDE_ENGLISH_KEY, QuestionLimiter, cleanTitle, curatedRows, neighbourCourse,
  parseCourseCommand, readProgress, resumeSegment, saveProgress, type CourseCommand, type Progress,
} from "../lib/onTheGoCatalog";
import { parseSearchCommand, rankCourses, type SearchCommand, type SearchRow } from "../lib/onTheGoSearch";
import { languageFamily } from "../lib/voiceLanguage";

// Hands-free "Drive Mode": big controls, no required visuals, on-device TTS
// narration with an autoplay queue so learners keep their eyes on the road.
const CONSENT_KEY = "salareen.onTheGo.consent.v1";

export default function OnTheGo({ mode = "full", voiceSlot }: { mode?: OnTheGoMode; voiceSlot?: ReactNode }) {
  const { t } = useT();
  return (
    <Suspense fallback={<main className="container"><p className="muted">{t("drive.loading")}</p></main>}>
      <OnTheGoInner mode={mode} voiceSlot={voiceSlot} />
    </Suspense>
  );
}

function audibleCourse<T extends { segments: { text?: string }[] }>(course: T): T {
  const segments = course.segments.filter((segment) => /[^\W\d_]/u.test(segment.text || ""));
  if (!segments.length || segments.length === course.segments.length) return course;
  return { ...course, segments };
}

function OnTheGoInner({ mode, voiceSlot }: { mode: OnTheGoMode; voiceSlot?: ReactNode }) {
  const curatedFlag = useFlag<boolean>(DEMO_PICKER_FLAG, true);
  const experience = onTheGoExperience(mode, { curatedPicker: curatedFlag });
  const { t, locale } = useT();
  const searchParams = useSearchParams();
  const deepLinkCourse = searchParams.get("course");
  const cat = "";
  const [q, setQ] = useState("");
  const [searchRows, setSearchRows] = useState<SearchRow[]>([]);
  const [plannedRows, setPlannedRows] = useState<SearchRow[]>([]);   // topics the catalog defines but has no course for yet ("coming soon")
  const [aliasGroups, setAliasGroups] = useState<string[][]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [includeEnglish, setIncludeEnglish] = useState(true);
  const demoFullSearch = useFlag<boolean>(DEMO_FULL_SEARCH_FLAG, false);
  // The picked voice decides the language; courses ready in it come first.
  const searchLanguage = languageFamily(locale) || "en";
  const searchEnabled = experience.showCoursePicker || experience.curatedPicker;
  const allowedIds = experience.showTimer && !demoFullSearch ? DEMO_COURSE_IDS : undefined;
  // One-time consent before the first microphone prompt (what is heard, where it goes; the camera is optional and stays on the device).
  const [consent, setConsent] = useState<ConsentChoice | "">("");
  const [consentOpen, setConsentOpen] = useState(false);
  const consentRef = useRef<ConsentChoice | "">("");
  const [rows, setRows] = useState<AudioCourseRow[]>([]);
  const [coursesLoading, setCoursesLoading] = useState(false);
  const [course, setCourse] = useState<AudioCourse | null>(null);
  const [seg, setSeg] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(() => (typeof window === "undefined" ? 1 : loadPace()));
  const [helpOpen, setHelpOpen] = useState(false);
  const [fill, setFill] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [error, setError] = useState("");
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantStatus, setAssistantStatus] = useState("");
  const [, setAssistantTranscript] = useState("");
  const [, setAssistantAnswer] = useState("");
  const [listening, setListening] = useState(false);
  // Hands-free Drive Mode: mic stays always-on and wake-word-gated (no button).
  const [autoListen, setAutoListen] = useState(true);
  const [micDenied, setMicDenied] = useState(false);
  const [, setMicGranted] = useState(false);
  const [voiceLive, setVoiceLive] = useState(false);
  const [instructor, setInstructorState] = useState("");
  const [loggedIn, setLoggedIn] = useState(false);
  const [tier, setTier] = useState("basic");
  const [adBreak, setAdBreak] = useState<AdBreak | null>(null);
  const afterAdRef = useRef<null | (() => void)>(null);
  const prerollShown = useRef(false);
  const adsEnabled = useFlag<boolean>("monetization.video_ads", false);
  const demoOnlyAnon = useDemoOnlyAnonymous();
  const pauseSubmitMs = normalizeVoicePauseSubmitMs(
    useFlag<number>("ux.voice_pause_submit_ms", 4500),
  );
  const [trainingLang, setTrainingLang] = useState<TrainingLocale>("en");
  const [voiceLocale, setVoiceLocale] = useState("");
  const [teaching, setTeaching] = useState(false);
  const [avatarFull, setAvatarFull] = useState(false);
  const avatarRef = useRef<HTMLDivElement>(null);
  const [pickedId, setPickedId] = useState("");
  const [accountReady, setAccountReady] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(experience.sampleSeconds);
  const [demoEnded, setDemoEnded] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [progress, setProgress] = useState<Progress>({ lastCourseId: "", courses: {} });
  const [speechOk, setSpeechOk] = useState(false);
  const awayPausedRef = useRef(false);
  const limiterRef = useRef(new QuestionLimiter());
  const demoEndedRef = useRef(false);
  const queue = useRef<AudioCourseRow[]>([]);
  const recognitionRef = useRef<any>(null);
  // Sala's easter egg (scrub or say "dance"): loaded from the studio's shared module; absent means no easter egg, nothing breaks.
  const salaModRef = useRef<any>(null);
  const salaDanceRef = useRef<null | (() => void)>(null);
  const pauseSubmitTimerRef = useRef<number | null>(null);
  const pendingTranscriptRef = useRef("");
  const submittedRef = useRef(false);
  // Always-on ambient recognizer (separate from the one-shot button recognizer).
  const ambientRef = useRef<any>(null);
  const autoListenRef = useRef(true);
  const micReadyRef = useRef(false);  // true after getUserMedia grant on a user gesture
  const awaitingQuestionRef = useRef(false);   // heard wake word, waiting for the question
  const earRef = useRef(initialDriveEar());
  const lastAckRef = useRef("");
  const handleAmbientRef = useRef<(text: string) => void>(() => {});
  const onAnswerDoneRef = useRef<() => void>(() => {});
  const armQuestionWaitRef = useRef<() => void>(() => {});
  const teachingRef = useRef(false);
  const localEarRef = useRef(true);
  const oneShotActiveRef = useRef(false);      // manual (button) recognizer is running
  const currentNarrationRef = useRef("");      // text being spoken now (for echo filtering)
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceStyleRef = useRef<NarrationVoiceStyle>("standard");
  // Live mirrors of the chosen accent (BCP-47 of the selected voice) and
  // instructor persona, so the browser-voice fallback can honor them too.
  const voiceLocaleRef = useRef<string>("");
  const voiceGenderRef = useRef<string>("");
  const personaRef = useRef<string>("");
  // Live mirrors so callbacks/effects read current values without re-subscribing.
  const courseRef = useRef<AudioCourse | null>(null);
  const segRef = useRef(0);
  const playingRef = useRef(false);
  const trainingLangRef = useRef<TrainingLocale>("en");
  // Monotonic playback token. Any control that cancels speech bumps it so a
  // cancelled utterance's onend/onerror can't advance the queue (which made
  // Stop/skip appear to "keep playing"). Only the still-current generation
  // may auto-advance to the next segment.
  const playGenRef = useRef(0);
  const driveVoiceRef = useRef<DriveVoiceSession | null>(null);
  const tierRef = useRef("basic");
  const voiceGenRef = useRef(0);
  const playSegRef = useRef<(c: AudioCourse, i: number) => void>(() => {});
  const voicePausedLessonRef = useRef(false);
  courseRef.current = course;
  segRef.current = seg;
  playingRef.current = playing;
  tierRef.current = tier;
  trainingLangRef.current = trainingLang;
  autoListenRef.current = autoListen;
  teachingRef.current = teaching;

  // Remember where each course was left (only while it is actually playing, so loading the page never overwrites it).
  useEffect(() => {
    if (!course || !playing) return;
    saveProgress(course.id, seg);
    setProgress(readProgress());
  }, [course?.id, seg, playing]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setProgress(readProgress());
    setSpeechOk(supportsSpeechRecognition());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Camera starts only after the learner has tapped Start; it stays on until the course is stopped or the demo ends.
  useEffect(() => { if (playing || teaching) setCameraActive(true); }, [playing, teaching]);
  useEffect(() => { if (demoEnded) setCameraActive(false); }, [demoEnded]);

  // Always-on listening: the mic stays open for the whole lesson, including a wake-word pause.
  useEffect(() => {
    if (!course || !autoListen) return;
    if (!playing && !teaching) return;
    if ((ambientRef.current as { __running?: boolean } | null)?.__running) return;
    void startAmbientListening();
  }, [course?.id, playing, autoListen, teaching]); // eslint-disable-line react-hooks/exhaustive-deps

  // Privacy: a hidden tab, a locked screen or a phone call ends listening; it resumes when the page is visible again.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        try { ambientRef.current?.stop?.(); } catch { /* */ }
        ambientRef.current = null;
        setListening(false);
      } else if (autoListenRef.current && (playingRef.current || teachingRef.current)) {
        void startAmbientListening();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function refreshVoiceStyle() {
    const prefs = getVoicePrefs();
    let student = null;
    try {
      student = (await listStudents()).students[0] ?? null;
    } catch { /* guest */ }
    voiceStyleRef.current = resolveEffectiveVoiceStyle(prefs.instructorId, student);
    applyVoicePrefsToTts(prefs);
    const groups = await loadVoiceCatalog();
    const accent = accentFromPrefs(prefs, groups);
    voiceLocaleRef.current = accent.voiceLocale;
    setVoiceLocale(accent.voiceLocale);
    voiceGenderRef.current = accent.voiceGender;
  }

  useEffect(() => {
    setAssistantStatus(t("drive.assistantDefault"));
  }, [t]);

  // Hard-stop narration + mic when leaving Drive Mode. Bump playGen first —
  // speechSynthesis.cancel() fires utterance onend, which would otherwise
  // auto-advance into the next segment after navigation.
  useEffect(() => {
    const genRef = playGenRef;
    return () => {
      genRef.current++;
      clearResumeTimer();
      stopDriveVoice();
      stopAmbientListening();
      stopVoiceRecognition();
      try { cancelSpeech(); } catch { /* */ }
    };
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const signedIn = Boolean(getToken());
    setLoggedIn(signedIn);
    // Lesson language is the profile voice language (the UI locale), including the anonymous demo.
    const stored = trainingLocaleFromUi(locale);
    setTrainingLang(stored);
    setTrainingLocale(stored);
    if (!signedIn) {
      setAccountReady(true);
      return;
    }
    setAccountReady(false);
    getMe()
      .then((a) => setTier((a.tier || "basic").toLowerCase()))
      .catch(() => setTier("basic"))
      .finally(() => setAccountReady(true));
    ensureVoices();
    configureServerTts(SPEECH_URL);   // use ElevenLabs/edge-tts neural audio when available
    const prefs = getVoicePrefs();
    if (prefs.instructorId) {
      setInstructorState(prefs.instructorId);
      setServerInstructor(prefs.instructorId);
      personaRef.current = prefs.instructorId;
    }
    void refreshVoiceStyle();
  }, [locale]);

  useEffect(() => { personaRef.current = instructor; }, [instructor]);

  const refresh = useCallback(() => {
    // Demo-only mode (sales_demo.exclusive) lets anonymous visitors browse the
    // on-the-go catalog without signing in.
    // The public demo loads the sample without a session. The signed-in tab
    // still requires a token unless the sales demo is open to guests.
    if (!experience.showTimer && !getToken() && !demoOnlyAnon) return;
    setCoursesLoading(true);
    // Public demo: skip the search catalog and pin one curated AI course so
    // the visitor just taps Start. We still back-fill `rows` from
    // listAudioCourses so that if the pinned DEMO_COURSE_ID 404s (e.g. a
    // slug change or a locale with no translation) sampleCourses() can
    // pick a sensible AI fallback instead of leaving the demo blank.
    if (experience.mode === "demo") {
      let cancelled = false;
      (async () => {
        try {
          const pinned = await getAudioCourse(DEMO_COURSE_ID, locale, trainingLang);
          if (cancelled) return;
          const row: AudioCourseRow = {
            id: pinned.id, title: pinned.title, category: pinned.category,
            subject: pinned.subject, level: pinned.level,
            duration_min: pinned.duration_min, tags: pinned.tags,
            format: pinned.format, visual_required: pinned.visual_required,
            drive_safe: pinned.drive_safe, segments: pinned.segments.length,
          };
          setRows([row]);
          queue.current = [row];
          setPickedId(pinned.id);
          setCourse(audibleCourse(pinned));
          setSeg(0);
          if (experience.curatedPicker) {
            try {
              const all = await listAudioCourses({ limit: "300" }, locale, trainingLang);
              if (cancelled) return;
              const cur = curatedRows(all.courses);
              if (cur.length) {
                const merged = cur.some((r) => r.id === row.id) ? cur : [row, ...cur];
                setRows(merged);
                queue.current = merged;
                const last = readProgress().lastCourseId;
                if (last && last !== pinned.id && merged.some((r) => r.id === last)) setPickedId(last);
              }
            } catch { /* the pinned course alone still plays */ }
          }
        } catch {
          // Pinned course failed to load - fall back to the first AI course
          // the catalog returns (or whatever sampleCourses picks last).
          try {
            const r = await listAudioCourses({ limit: "20" }, locale, trainingLang);
            if (cancelled) return;
            const picked = sampleCourses(r.courses);
            setRows(picked);
            queue.current = picked;
            if (picked[0]) setPickedId(picked[0].id);
          } catch (e2) {
            if (!cancelled) setError(String(e2));
          }
        } finally {
          if (!cancelled) setCoursesLoading(false);
        }
      })();
      return () => { cancelled = true; };
    }
    // Signed-in tab: load the full catalog for the picker.
    listAudioCourses({ category: cat, q, limit: experience.fullCatalog ? "60" : "20" }, locale, trainingLang)
      .then((r) => {
        const courses = experience.fullCatalog ? r.courses : sampleCourses(r.courses);
        setRows(courses);
        queue.current = courses;
      })
      .catch((e) => setError(String(e)))
      .finally(() => setCoursesLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cat, q, locale, trainingLang, demoOnlyAnon, experience.showTimer, experience.fullCatalog, experience.mode, experience.curatedPicker]);
  useEffect(() => { refresh(); }, [refresh]);

  // `fresh` = the learner just chose. Restoring a saved choice on load must not overwrite a camera on/off they set later in the widget.
  function applyConsent(choice: ConsentChoice, fresh = false) {
    consentRef.current = choice;
    setConsent(choice);
    if (fresh) {
      try { localStorage.setItem(CAMERA_PREF_KEY, choice === "mic-camera" ? "on" : "off"); } catch { /* private mode */ }
    }
    if (choice === "none") {
      autoListenRef.current = false;
      setAutoListen(false);
    }
  }
  function chooseConsent(choice: ConsentChoice) {
    try { localStorage.setItem(CONSENT_KEY, choice); } catch { /* private mode: the choice lasts for this visit */ }
    applyConsent(choice, true);
    setConsentOpen(false);
    window.setTimeout(() => { void onTransport(); }, 0);   // carry on with the Start tap that asked
  }
  function reopenConsent() {
    try { localStorage.removeItem(CONSENT_KEY); } catch { /* private mode */ }
    consentRef.current = "";
    setConsent("");
    setConsentOpen(true);
  }
  useEffect(() => {
    try {
      const v = localStorage.getItem(CONSENT_KEY);
      if (v === "mic" || v === "mic-camera" || v === "none") applyConsent(v);
    } catch { /* private mode */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Search index: every course with the languages it is READY in. Courses without a shippable translation stay listed as English only.
  useEffect(() => {
    try { if (localStorage.getItem(INCLUDE_ENGLISH_KEY) === "0") setIncludeEnglish(false); } catch { /* private mode */ }
  }, []);
  useEffect(() => {
    if (!searchEnabled) return;
    if (!experience.showTimer && !getToken() && !demoOnlyAnon) return;
    let cancelled = false;
    setSearchLoading(true);
    searchAudioCourses({ language: searchLanguage, limit: 500, includePlanned: true })
      .then((r) => {
        if (cancelled) return;
        setSearchRows(r.courses);
        setPlannedRows((r.planned || []) as SearchRow[]);
        setAliasGroups(r.aliases || []);
      })
      .catch(() => { if (!cancelled) { setSearchRows([]); setPlannedRows([]); } })   // the catalog rows still list the English courses
      .finally(() => { if (!cancelled) setSearchLoading(false); });
    return () => { cancelled = true; };
  }, [searchEnabled, searchLanguage, experience.showTimer, demoOnlyAnon]);
  const searchSource: SearchRow[] = useMemo(
    () => (searchRows.length ? [...searchRows, ...plannedRows] : rows.map((r) => ({ id: r.id, title: r.title, category: r.category, duration_min: r.duration_min, level: r.level }))),
    [searchRows, plannedRows, rows],
  );
  // "next course", "play the Roman Empire course" and the list walk the same order the learner sees (ready in their language first).
  useEffect(() => {
    if (!searchEnabled || !searchRows.length) return;
    const ranked = rankCourses(searchRows, "", { language: searchLanguage, includeEnglish: true, allowedIds });
    if (ranked.length) queue.current = ranked as unknown as AudioCourseRow[];
  }, [searchEnabled, searchRows, searchLanguage, allowedIds]);

  const speak = useCallback((text: string, onEnd?: () => void, localeOverride?: string) => {
    try {
      currentNarrationRef.current = text || "";   // for echo filtering of the mic
      const style = voiceStyleRef.current;
      const base = prosodyForStyle(style).rate;
      // Narrate in the language of the actual text (body_locale), which may
      // differ from the requested training locale when it falls back to English.
      const speakLocale = localeOverride || courseRef.current?.body_locale || trainingLangRef.current;
      speakNaturally(text, {
        locale: speakLocale,
        voiceStyle: style,
        rate: base * rate,
        voiceLocale: voiceLocaleRef.current || undefined,
        voiceGender: voiceGenderRef.current || undefined,
        persona: personaRef.current || undefined,
        onend: onEnd,
      });
    } catch { onEnd?.(); }
  }, [rate]);

  const playSeg = useCallback((c: AudioCourse, i: number) => {
    const gen = ++playGenRef.current;   // new playback generation
    cancelSpeech();
    if (i >= c.segments.length) { setPlaying(false); playNextCourse(); return; }
    setSeg(i); setPlaying(true);
    const line = `${c.segments[i].heading}. ${c.segments[i].text}`;
    const voice = driveVoiceRef.current;
    if (voice?.speakLesson(line, () => {
      if (playGenRef.current === gen) playSeg(c, i + 1);
    })) return;
    speak(line, () => {
      if (playGenRef.current === gen) playSeg(c, i + 1);
    });
  }, [speak]); // eslint-disable-line react-hooks/exhaustive-deps
  playSegRef.current = playSeg;

  function stopDriveVoice() {
    voiceGenRef.current += 1;
    voicePausedLessonRef.current = false;
    driveVoiceRef.current?.stop();
    driveVoiceRef.current = null;
    setVoiceLive(false);
  }

  async function beginDriveVoice(c: AudioCourse): Promise<boolean> {
    const gen = voiceGenRef.current + 1;
    stopDriveVoice();
    voiceGenRef.current = gen;
    const excerpt = c.segments?.[0]?.text || "";
    try {
      const session = await startDriveVoice(
        {
          category: c.category || cat,
          title: c.title,
          excerpt,
          courseId: c.id,
          language: trainingLangRef.current || locale,
        },
        {
          onStatus: (text) => { if (text) setAssistantStatus(text); },
          onUser: (text) => setAssistantTranscript(text),
          onTutor: (text) => setAssistantAnswer(text),
          onSpeaking: (speaking) => {
            if (!speaking || earRef.current.phase !== "lesson") return;
            cancelSpeech();
            setPlaying(true);
          },
          onHeard: (text) => handleAmbientRef.current(text),
          onAnswerDone: () => onAnswerDoneRef.current(),
        },
      );
      if (!session || gen !== voiceGenRef.current) {
        session?.stop();
        return false;
      }
      driveVoiceRef.current = session;
      session.setLessonAudible(localEarRef.current);
      setVoiceLive(true);
      setAssistantStatus(t("drive.voiceAgentOn"));
      return true;
    } catch {
      return false;
    }
  }

  const replayCurrentSegment = useCallback(() => {
    if (!course) return;
    const gen = ++playGenRef.current;
    cancelSpeech();
    const s = course.segments[seg];
    if (!s) return;
    setPlaying(true);
    const line = `${s.heading}. ${s.text}`;
    const voice = driveVoiceRef.current;
    if (voice?.speakLesson(line, () => {
      if (playGenRef.current === gen) playSeg(course, seg + 1);
    })) return;
    speak(line, () => {
      if (playGenRef.current === gen) playSeg(course, seg + 1);
    });
  }, [course, seg, speak, playSeg]);

  // When the profile language changes, refresh the open course's spoken text
  // and continue from the same segment if audio was playing.
  useEffect(() => {
    const id = courseRef.current?.id;
    if (!id || !loggedIn) return;
    let cancelled = false;
    const wasPlaying = playingRef.current;
    const at = segRef.current;
    getAudioCourse(id, locale, trainingLang)
      .then((c) => {
        if (cancelled) return;
        setCourse(audibleCourse(c));
        setSeg(at);
        if (wasPlaying) playSeg(c, at);
        else setPlaying(false);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [locale, trainingLang, loggedIn, playSeg]);

  const prevRateRef = useRef(rate);
  const prevInstructorRef = useRef(instructor);
  useEffect(() => {
    if (
      prevRateRef.current === rate &&
      prevInstructorRef.current === instructor
    )
      return;
    prevRateRef.current = rate;
    prevInstructorRef.current = instructor;
    if (!playing || !course) return;
    replayCurrentSegment();
  }, [rate, instructor, playing, course, replayCurrentSegment]);

  async function startCourse(id: string) {
    if (demoEndedRef.current) return;
    // Full mode is the paid Sala agent. Demo mode narrates the sample only.
    if (experience.salaAgent && !getToken()) { setLoggedIn(false); return; }
    if (experience.salaAgent && tierRef.current === "free") return;
    setPickedId(id);
    setError("");
    try {
      const c = audibleCourse(await getAudioCourse(id, locale, trainingLang));
      const startAt = resumeSegment(readProgress(), id, c.segments.length);
      setCourse(c); setSeg(startAt);
      if (!experience.showTimer) setTeaching(true);
      awayPausedRef.current = false;
      // Salane is the class voice. The browser ear hears commands while that
      // audio plays. An xAI session is only opened when that engine is selected.
      if (experience.salaAgent && autoListenRef.current) {
        if (!micReadyRef.current) {
          const access = await ensureMicAccess();
          if (access !== "ok") setMicDenied(true);
        }
        if (micReadyRef.current) {
          let voiced = false;
          if (getLiveVoiceEngine() === "xai") voiced = await beginDriveVoice(c);
          if (!voiced) {
            setAssistantStatus(t("drive.listening.on"));
            void startAmbientListening();
          }
        }
      }
      playSeg(c, startAt);
    } catch (e) { setError(String(e)); }
  }

  function onAdDone() {
    const fn = afterAdRef.current;
    afterAdRef.current = null;
    setAdBreak(null);
    fn?.();
  }

  // User-initiated start: play a one-time audio pre-roll (ad-supported tiers)
  // before the first course of the session, then start playback. Auto-advance
  // (playNextCourse) still calls startCourse directly — no ad between queued courses.
  async function startCourseWithAds(id: string) {
    if (demoEndedRef.current) return;
    if (experience.showTimer) {
      await startCourse(id);
      return;
    }
    if (!getToken()) { setLoggedIn(false); return; }
    if (tierRef.current === "free") return;
    // Prime the mic on this click (user gesture) so ambient listening can run.
    if (consentRef.current !== "none") {
      autoListenRef.current = true;
      setAutoListen(true);
    }
    if (autoListenRef.current) {
      const access = await ensureMicAccess();
      if (access !== "ok") {
        setMicDenied(true);
        setAutoListen(false);
        autoListenRef.current = false;
      }
    }
    if (adsEnabled && !prerollShown.current) {
      prerollShown.current = true;
      try {
        const plan = await getAdPlan(effectiveAdTier(tier));
        const pre = plan.breaks.find((b) => b.position === "preroll");
        if (pre && !plan.ad_free) {
          cancelSpeech();
          afterAdRef.current = () => { void startCourse(id); };
          setAdBreak(pre);
          return;
        }
      } catch { /* ads best-effort; fall through to playback */ }
    }
    await startCourse(id);
  }

  useEffect(() => {
    if (!deepLinkCourse || !loggedIn) return;
    void startCourse(deepLinkCourse);
  }, [deepLinkCourse, loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  function playNextCourse() {
    if (!course) return;
    const idx = queue.current.findIndex((r) => r.id === course.id);
    const next = queue.current[idx + 1];
    if (next) { void startCourse(next.id); return; }
    setPlaying(false);
    setCameraActive(false);
    if (!experience.showTimer) setTeaching(false);
  }

  function clearResumeTimer() {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  }

  // Cancel (not just pause) so a language switch while paused can't resume a
  // stale utterance; Resume replays the current segment in the current voice.
  async function playWithXai() {
    const current = courseRef.current;
    if (!current) return;
    if (!experience.salaAgent) {
      if (playingRef.current) pause();
      else resume();
      return;
    }
    if (playingRef.current && driveVoiceRef.current) {
      pause();
      return;
    }
    if (!driveVoiceRef.current) {
      cancelSpeech();
      const voiced = await beginDriveVoice(current);
      if (voiced) {
        playSegRef.current(current, segRef.current);
        return;
      }
    }
    if (playingRef.current) pause();
    else resume();
  }

  function pause() {
    playGenRef.current++;
    driveVoiceRef.current?.hold();
    cancelSpeech();
    setPlaying(false);
  }
  function resume() { replayCurrentSegment(); }
  function stop() {
    earRef.current = initialDriveEar();
    setTeaching(false);
    stopDriveVoice();
    clearResumeTimer();
    stopVoiceRecognition();
    stopAmbientListening();
    setAutoListen(false);
    playGenRef.current++;               // stop for good: no auto-advance
    cancelSpeech();
    setPlaying(false);
    setCourse(null);
    setAssistantOpen(false);
    setCameraActive(false);
    awayPausedRef.current = false;
  }

  function pauseForAssistant(status = t("drive.listenStatus")) {
    clearResumeTimer();
    playGenRef.current++;
    cancelSpeech();
    setPlaying(false);
    setAssistantOpen(true);
    setAssistantStatus(status);
    setAssistantAnswer("");
  }

  function resumeAfterAssistant(delayMs = 0) {
    if (!courseRef.current) return;
    earRef.current = { ...earRef.current, phase: "lesson", pending: "" };
    awaitingQuestionRef.current = false;
    clearResumeTimer();
    const go = () => {
      setAssistantOpen(false);
      if (courseRef.current) playSeg(courseRef.current, segRef.current);
    };
    if (delayMs > 0) {
      setAssistantStatus(t("drive.resumingIn", { seconds: Math.round(delayMs / 1000) }));
      resumeTimerRef.current = setTimeout(go, delayMs);
    } else {
      go();
    }
  }

  function stopVoiceRecognition() {
    if (pauseSubmitTimerRef.current) {
      window.clearTimeout(pauseSubmitTimerRef.current);
      pauseSubmitTimerRef.current = null;
    }
    pendingTranscriptRef.current = "";
    submittedRef.current = false;
    try { recognitionRef.current?.stop?.(); } catch { /* ignore */ }
    recognitionRef.current = null;
    setListening(false);
  }

  // ---- Hands-free ambient listening (always on; wake-word gated) ---------- //
  function supportsSpeechRecognition(): boolean {
    if (typeof window === "undefined") return false;
    const root = window as any;
    return Boolean(root.SpeechRecognition || root.webkitSpeechRecognition);
  }

  // Browsers require a secure context + an explicit mic grant. Starting the
  // Web Speech API without getUserMedia often yields `not-allowed` with no
  // prompt — which is what showed "Microphone blocked" mid-class.
  async function ensureMicAccess(): Promise<"ok" | "insecure" | "denied" | "unavailable"> {
    if (typeof window === "undefined") return "unavailable";
    if (!window.isSecureContext) return "insecure";
    if (!supportsSpeechRecognition()) return "unavailable";
    if (micReadyRef.current) return "ok";
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
      }
      micReadyRef.current = true;
      setMicDenied(false);
      setMicGranted(true);
      return "ok";
    } catch {
      micReadyRef.current = false;
      setMicGranted(false);
      return "denied";
    }
  }

  function profileSpokenLocale(): string {
    return trainingLangRef.current || voiceLocaleRef.current || locale;
  }

  function runEarEffect(effect: DriveEarEffect) {
    if (effect.type === "stop-timeline") {
      clearResumeTimer();
      playGenRef.current += 1;
      driveVoiceRef.current?.hold();
      cancelSpeech();
      setPlaying(false);
      return;
    }
    if (effect.type === "speak-ack") {
      const gen = playGenRef.current;
      const line = effect.line;
      const ackLocale = profileSpokenLocale();
      currentNarrationRef.current = line;
      const finishCue = () => {
        if (playGenRef.current !== gen) return;
        clearResumeTimer();
        applyEar({ type: "ack-done" });
      };
      clearResumeTimer();
      resumeTimerRef.current = setTimeout(finishCue, WAKE_CUE_WAIT_MS);
      const voice = driveVoiceRef.current;
      if (!voice?.speakCue(line, finishCue)) speak(line, finishCue, ackLocale);
      return;
    }
    if (effect.type === "ask") {
      awaitingQuestionRef.current = false;
      handleAssistantQuestion(effect.question);
      return;
    }
    if (effect.type === "resume") resumeAfterAssistant(0);
  }

  // "Sala" stops the lesson at this segment, speaks one random acknowledgement,
  // then takes the question and continues from the same segment.
  // "Sala, pause" and a bare "pause" control playback immediately.
  function applyEar(event: DriveEarEvent) {
    if (event.type === "heard") {
      const raw = (event.text || "").trim();
      const body = hasWakeWord(raw) ? stripWakeWords(raw) : raw;
      if (raw && heardPlaybackCommand(raw) && !isLikelyEcho(raw, event.narration || "")) {
        handleAssistantQuestion(body || raw);
        return;
      }
    }
    const prev = earRef.current;
    const next = stepDriveEar(prev, event, () => {
      const line = pickWakeAcknowledgement(profileSpokenLocale(), Math.random, lastAckRef.current);
      lastAckRef.current = line;
      return line;
    });
    const changed = next.state.phase !== prev.phase
      || next.state.pending !== prev.pending
      || next.state.barge !== prev.barge
      || next.state.ack !== prev.ack
      || next.effects.length > 0;
    if (!changed) {
      if (event.type === "heard" && prev.phase === "lesson") handleLessonChatter(event.text);
      return;
    }
    earRef.current = next.state;
    awaitingQuestionRef.current = next.state.phase === "question";
    if (prev.phase === "question" && next.state.phase !== "question") clearResumeTimer();
    for (const effect of next.effects) runEarEffect(effect);
    if (next.state.phase === "question" && prev.phase !== "question") armQuestionWaitRef.current();
  }

  function armQuestionWait() {
    if (earRef.current.phase !== "question") return;
    clearResumeTimer();
    resumeTimerRef.current = setTimeout(() => applyEar({ type: "silence" }), WAKE_QUESTION_WAIT_MS);
  }

  // No wake word: pause only for a real question that isn't the narration echo.
  function handleLessonChatter(raw: string) {
    const text = (raw || "").trim();
    if (!text || isLikelyEcho(text, currentNarrationRef.current)) return;
    const current = courseRef.current;
    if (!isQuestion(text)) {
      const heard = routeUtterance(text, { locale: current?.body_locale || current?.locale || locale });
      if (heard.type === "none" || heard.type === "question" || heard.type === "stop_listening") return;
      handleAssistantQuestion(text);
      return;
    }
    pauseForAssistant(t("drive.listenQuestion"));
    handleAssistantQuestion(text);
  }

  async function startAmbientListening() {
    if (!autoListenRef.current) return;
    if (!supportsSpeechRecognition()) {
      localEarRef.current = false;
      driveVoiceRef.current?.setLessonAudible(false);
      return;
    }
    if (typeof document !== "undefined" && document.hidden) return;
    if (!micReadyRef.current) {
      const access = await ensureMicAccess();
      if (access !== "ok") {
        setMicDenied(true);
        setAutoListen(false);
        autoListenRef.current = false;
        setListening(false);
        return;
      }
    }
    const root = window as any;
    const SpeechRecognition = root.SpeechRecognition || root.webkitSpeechRecognition;
    try { ambientRef.current?.stop?.(); } catch { /* */ }
    const rec = new SpeechRecognition();
    rec.lang = localeToBcp47(trainingLangRef.current || locale);
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (event: any) => {
      const results = event.results || [];
      const index = typeof event.resultIndex === "number" ? event.resultIndex : Math.max(0, results.length - 1);
      let text = "";
      let final = false;
      for (let i = index; i < results.length; i += 1) {
        text += ` ${results[i][0]?.transcript || ""}`;
        if (results[i].isFinal) final = true;
      }
      text = text.trim();
      if (!text) return;
      // While waiting for the question, any partial means they are still talking.
      if (earRef.current.phase === "question") armQuestionWaitRef.current();
      // Interim "pause" / "Sala" act immediately. A half-heard question waits.
      if (!final && !hasWakeWord(text) && !heardPlaybackCommand(text)) return;
      handleAmbientRef.current(text);
    };
    rec.onerror = (event: any) => {
      const err = event?.error || "";
      // Neural lesson audio does not own the recognizer. If the browser aborts
      // it anyway, bring the ear back so "pause" is not lost for the rest of the clip.
      if (err === "aborted") {
        if (window.speechSynthesis?.speaking) return;
        window.setTimeout(() => {
          if (
            autoListenRef.current
            && !oneShotActiveRef.current
            && !driveVoiceRef.current
            && !ambientRef.current?.__running
          ) {
            void startAmbientListening();
          }
        }, 250);
        return;
      }
      if (err === "audio-capture") {
        localEarRef.current = false;
        driveVoiceRef.current?.setLessonAudible(false);
        return;
      }
      if (err === "not-allowed" || err === "service-not-allowed") {
        // Mic permission denied — stop ambient; typed Ask stays available.
        micReadyRef.current = false;
        setMicGranted(false);
        setMicDenied(true);
        setAutoListen(false);
        autoListenRef.current = false;
        setListening(false);
      }
      // "no-speech" / "aborted" / "network" are transient → onend restarts.
    };
    rec.onend = () => {
      setListening(false);
      // Browsers end the stream on silence/timeout; restart to stay always-on
      // (unless the manual one-shot recognizer is currently active).
      if (autoListenRef.current && !oneShotActiveRef.current && micReadyRef.current) {
        window.setTimeout(() => {
          if (autoListenRef.current && !oneShotActiveRef.current && !ambientRef.current?.__running) {
            void startAmbientListening();
          }
        }, 500);
      }
    };
    ambientRef.current = rec;
    (rec as any).__running = true;
    const origEnd = rec.onend;
    rec.onend = (e: any) => { (rec as any).__running = false; origEnd(e); };
    setListening(true);
    try {
      rec.start();
      localEarRef.current = true;
      driveVoiceRef.current?.setLessonAudible(true);
    } catch { /* already starting */ }
  }

  function stopAmbientListening() {
    autoListenRef.current = false;
    awaitingQuestionRef.current = false;
    try { ambientRef.current?.stop?.(); } catch { /* */ }
    ambientRef.current = null;
    setListening(false);
  }

  async function startVoiceRecognition(expectWakeWord = false) {
    if (driveVoiceRef.current) {
      pauseForAssistant(t("drive.listenQuestion"));
      driveVoiceRef.current.hold();
      driveVoiceRef.current.setLessonAudible(false);
      return;
    }
    pauseForAssistant(t("drive.listenQuestion"));
    const access = await ensureMicAccess();
    if (access === "insecure") {
      setMicDenied(true);
      setAssistantStatus(t("drive.micNeedsHttps"));
      setAssistantOpen(true);
      return;
    }
    if (access !== "ok") {
      setMicDenied(true);
      setAssistantStatus(t("drive.micBlocked"));
      setAssistantOpen(true);
      return;
    }
    const root = window as any;
    const SpeechRecognition = root.SpeechRecognition || root.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setAssistantStatus(t("drive.voiceUnavailable"));
      setAssistantOpen(true);
      return;
    }
    // Suspend ambient listening so only one recognizer is active at a time.
    oneShotActiveRef.current = true;
    try { ambientRef.current?.stop?.(); } catch { /* */ }
    stopVoiceRecognition();
    pendingTranscriptRef.current = "";
    submittedRef.current = false;
    const recognition = new SpeechRecognition();
    recognition.lang = localeToBcp47(locale);
    recognition.interimResults = true;
    recognition.continuous = true;

    const submitPending = () => {
      if (submittedRef.current) return;
      const text = pendingTranscriptRef.current.trim();
      if (!text) return;
      submittedRef.current = true;
      if (pauseSubmitTimerRef.current) {
        window.clearTimeout(pauseSubmitTimerRef.current);
        pauseSubmitTimerRef.current = null;
      }
      setAssistantTranscript(text);
      try { recognition.stop(); } catch { /* */ }
      handleSpokenInput(text, expectWakeWord);
    };

    recognition.onresult = (event: any) => {
      const text = Array.from(event.results || [])
        .map((result: any) => result?.[0]?.transcript || "")
        .join(" ")
        .trim();
      if (!text) return;
      pendingTranscriptRef.current = text;
      setAssistantTranscript(text);
      if (pauseSubmitTimerRef.current) window.clearTimeout(pauseSubmitTimerRef.current);
      pauseSubmitTimerRef.current = window.setTimeout(submitPending, pauseSubmitMs);
    };
    recognition.onerror = (event: any) => {
      const err = event?.error || "";
      if (err === "not-allowed" || err === "service-not-allowed") {
        micReadyRef.current = false;
        setMicGranted(false);
        setMicDenied(true);
        setAssistantStatus(t("drive.micBlocked"));
      } else {
        setAssistantStatus(t("drive.hearRetry"));
      }
      setListening(false);
      oneShotActiveRef.current = false;
      setAssistantOpen(true);
    };
    recognition.onend = () => {
      if (pauseSubmitTimerRef.current) {
        window.clearTimeout(pauseSubmitTimerRef.current);
        pauseSubmitTimerRef.current = null;
      }
      // Browser ended early — still auto-submit whatever we captured.
      if (!submittedRef.current && pendingTranscriptRef.current.trim()) {
        submitPending();
      }
      setListening(false);
      oneShotActiveRef.current = false;
      // Resume hands-free ambient listening after the manual one-shot.
      if (autoListenRef.current && courseRef.current && !driveVoiceRef.current && micReadyRef.current) {
        setAssistantStatus(t("drive.voiceAgentOff"));
      }
    };
    recognitionRef.current = recognition;
    setListening(true);
    setAssistantOpen(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
      oneShotActiveRef.current = false;
      setAssistantStatus(t("drive.hearRetry"));
    }
  }

  // Native apps (iOS WKWebView has no SpeechRecognition, Android WebView is inconsistent) can hand recognised text to the page:
  //   window.__salaNativeSpeech.onTranscript("please dance")
  // It goes through the same handler as the browser recognizer, so "dance" requests, course commands and questions all work.
  const spokenInputRef = useRef<(raw: string, wake: boolean) => void>(() => {});
  const canDriveRef = useRef(false);
  useEffect(() => {
    const bridge = {
      onTranscript(text: unknown) {
        if (!canDriveRef.current || demoEndedRef.current) return;
        const clean = String(text ?? "").trim().slice(0, 300);
        if (clean) spokenInputRef.current(clean, false);
      },
    };
    (window as unknown as { __salaNativeSpeech?: typeof bridge }).__salaNativeSpeech = bridge;
    return () => { delete (window as unknown as { __salaNativeSpeech?: typeof bridge }).__salaNativeSpeech; };
  }, []);

  function handleSpokenInput(raw: string, _expectWakeWord: boolean) {
    if (teachingRef.current || earRef.current.phase !== "lesson") {
      applyEar({ type: "heard", text: raw.trim(), narration: currentNarrationRef.current });
      return;
    }
    stopVoiceRecognition();
    const text = raw.trim();
    const cleaned = text
      .replace(/\bhey\s+sala\b/ig, "")
      .replace(/\bsalareen\b/ig, "")
      .replace(/\bsala\b/ig, "")
      .trim();
    if (!cleaned) {
      setAssistantStatus(t("drive.heardPrompt"));
      startVoiceRecognition(false);
      return;
    }
    // Easter egg: a short "dance" request is a playful reaction, not a question (no model call).
    if (salaModRef.current?.matchDanceIntent?.(cleaned, voiceLocaleRef.current || "en")) {
      salaDanceRef.current?.();
      startVoiceRecognition(false);
      return;
    }
    handleAssistantQuestion(cleaned);
  }

  // Say a short line in the chosen voice, then continue (used for course commands and friendly limits).
  function announceThen(text: string, then?: () => void) {
    setAssistantAnswer(text);
    setAssistantStatus(text);
    setAssistantOpen(true);
    playGenRef.current++;
    cancelSpeech();
    const gen = playGenRef.current;
    speak(text, () => {
      if (playGenRef.current !== gen) return;
      then?.();
    });
  }

  function handleCourseCommand(cmd: CourseCommand) {
    const rows = queue.current;
    const here = courseRef.current?.id || "";
    const go = (id: string, key: "drive.coursePlaying" | "drive.courseNextIs") => {
      const row = rows.find((r) => r.id === id);
      announceThen(t(key, { title: cleanTitle(row?.title || "") }), () => { setAssistantOpen(false); void startCourse(id); });
    };
    switch (cmd.kind) {
      case "play":
        go(cmd.id, "drive.coursePlaying");
        return;
      case "next":
      case "previous": {
        const n = neighbourCourse(rows, here, cmd.kind === "next" ? 1 : -1);
        if (!n || n.id === here) { resumeAfterAssistant(0); return; }
        go(n.id, "drive.courseNextIs");
        return;
      }
      case "list": {
        const titles = rows.slice(0, 5).map((r) => cleanTitle(r.title)).join(", ");
        announceThen(t("drive.courseList", { titles }), () => resumeAfterAssistant(0));
        return;
      }
      case "unknown":
        announceThen(t("drive.courseUnknown", { name: cmd.wanted }), () => resumeAfterAssistant(0));
        return;
    }
  }

  function chooseCourse(id: string) {
    setPickedId(id);
    // Choosing while a lesson plays switches straight away; otherwise Start plays the pick.
    if (courseRef.current && playingRef.current && courseRef.current.id !== id) void startCourse(id);
  }

  function toggleMic() {
    if (autoListenRef.current) {
      stopAmbientListening();            // also clears autoListenRef
      setAutoListen(false);
      setAssistantStatus(t("drive.micMuted"));
    } else {
      autoListenRef.current = true;
      setAutoListen(true);               // the effect restarts the recognizer while a lesson plays
      setAssistantStatus(t("drive.micOnAgain"));
    }
  }

  // Looking away or leaving pauses the lesson; coming back carries on. Only a pause WE made is undone.
  function handleAway() {
    if (!playingRef.current || demoEndedRef.current) return;
    awayPausedRef.current = true;
    pause();
    setAssistantOpen(true);
    setAssistantStatus(t("drive.awayPaused"));
  }
  function handleBack() {
    if (!awayPausedRef.current) return;
    awayPausedRef.current = false;
    setAssistantStatus(t("drive.backResume"));
    resumeAfterAssistant(0);
  }

  // "search for the Roman Empire": filter the list the learner sees, say so, and carry on with the lesson.
  function handleSearchCommand(cmd: SearchCommand) {
    clearResumeTimer();
    if (cmd.kind === "clear") {
      setSearchQuery("");
      announceThen(t("drive.search.cleared"), () => resumeAfterAssistant(0));
      return;
    }
    setSearchQuery(cmd.query);
    const found = rankCourses(searchSource, cmd.query, { language: searchLanguage, includeEnglish, allowedIds, aliases: aliasGroups }).filter((r) => !r.planned);
    announceThen(t(found.length ? "drive.search.spoken" : "drive.search.spokenNone", { q: cmd.query }), () => resumeAfterAssistant(0));
  }

  function handleAssistantQuestion(input: string) {
    const spokenSearch = parseSearchCommand(input.trim());
    if (spokenSearch) { setAssistantTranscript(input.trim()); handleSearchCommand(spokenSearch); return; }
    if (!course) return;
    clearResumeTimer();
    const command = input.trim();
    if (!command) return;
    setAssistantTranscript(command);
    const courseCmd = parseCourseCommand(command, queue.current, course.id);
    if (courseCmd) { handleCourseCommand(courseCmd); return; }
    const intent = routeUtterance(command, { locale: course.body_locale || course.locale || locale });
    const playback = parsePlaybackCommand(command) ?? (intent.type === "playback" ? intent.command : null);
    if (playback) {
      applyEar({ type: "reset" });
      const say = (key: string, vars?: Record<string, string | number>) => setAssistantAnswer(t(key, vars));
      switch (playback.kind) {
        case "pause":
          say("drive.pausedAnswer");
          setAssistantStatus(t("drive.pausedStatus"));
          setPlaying(false);
          playGenRef.current++;
          driveVoiceRef.current?.hold();
          cancelSpeech();
          return;
        case "resume":
          say("drive.resumingAnswer");
          resumeAfterAssistant(1000);
          return;
        case "next":
          say("drive.skipAnswer");
          playSeg(course, seg + 1);
          return;
        case "previous":
          say("drive.repeatAnswer");
          playSeg(course, Math.max(0, seg - 1));
          return;
        case "repeat":
          say("drive.repeatAnswer");
          playSeg(course, seg);
          return;
        case "restart":
          say("drive.restartAnswer");
          playSeg(course, 0);
          return;
        case "faster":
        case "slower":
        case "speed": {
          const next = savePace(
            playback.kind === "speed" ? playback.rate : rate + (playback.kind === "faster" ? PACE_STEP : -PACE_STEP),
          );
          setRate(next);
          say("drive.speedAnswer", { rate: next });
          setAssistantStatus(t("drive.speedAnswer", { rate: next }));
          return;
        }
      }
    }
    let askText = command;
    if (intent.type === "skip_section" || intent.type === "know_this") {
      setAssistantAnswer(t("drive.skipAnswer"));
      playSeg(course, seg + (intent.type === "know_this" ? intent.count : 1));
      return;
    }
    if (intent.type === "go_back_to") {
      const at = findTopicIndex(intent.topic, course.segments.map((x) => x.heading || ""), seg);
      if (at >= 0) { setAssistantAnswer(t("drive.repeatAnswer")); playSeg(course, at); return; }
    }
    if (intent.type === "volume" || intent.type === "captions") return;   // the device volume buttons and the lesson text already cover these
    if (intent.type === "fullscreen") { if (intent.on !== Boolean(document.fullscreenElement)) toggleFullscreen(); return; }
    if (intent.type === "flex") {
      if (flexSlowsDown(intent.kind)) setRate(savePace(rate - PACE_STEP));
      askText = flexPrompt(intent.kind, course.segments[seg]?.text || "");
    }
    const budget = limiterRef.current.check();
    if (!budget.ok) {
      announceThen(
        budget.reason === "session" ? t("drive.limitSession") : t("drive.limitRate", { seconds: budget.retryAfterS }),
        () => resumeAfterAssistant(0),
      );
      return;
    }
    if (driveVoiceRef.current) {
      applyEar({ type: "answering" });
      playGenRef.current++;
      cancelSpeech();
      setPlaying(false);
      driveVoiceRef.current.ask(askText);
      setAssistantStatus(t("drive.voiceAgentOn"));
      return;
    }
    const local = answerFromCourse(course, seg, command, t);
    setAssistantStatus(t("drive.answeringStatus"));
    applyEar({ type: "answering" });
    playGenRef.current++;
    cancelSpeech();
    const genSnapshot = playGenRef.current;
    // Every voice shares the lesson Q&A brain; the local keyword answer is only the offline fallback.
    void askLesson({
      question: askText,
      lessonContext: course.segments.slice(Math.max(0, seg - 1), seg + 2).map((x) => `${x.heading}. ${x.text}`).join("\n"),
      courseTitle: course.title,
      language: course.body_locale || course.locale || locale,
    }).then((out) => {
      if (playGenRef.current !== genSnapshot) return;
      const answer = out.ok ? out.answer : local;
      setAssistantAnswer(answer);
      speak(answer, () => {
        if (playGenRef.current !== genSnapshot) return;
        applyEar({ type: "answer-done" });
      });
    });
  }

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1024px)");
    setFill(mq.matches);
    setCanFullscreen(Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen));
  }, []);

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
      return;
    }
    setFill(true);
    void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  function leaveStage() {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    if (window.history.length > 1) window.history.back();
    else window.location.href = "/";
  }

  function onStageDoubleClick(event: React.MouseEvent) {
    if (teachingRef.current) return;
    if ((event.target as HTMLElement).closest("button, a, input, select, textarea")) return;
    if (canFullscreen) toggleFullscreen();
    else setFill((v) => !v);
  }

  function onLiveStageClick(event: React.MouseEvent) {
    if (!teachingRef.current || !courseRef.current) return;
    if ((event.target as HTMLElement).closest("button, a, input, select, textarea")) return;
    if (playingRef.current) pause();
    else resume();
  }

  const HELP_KEY = "salareen.onTheGo.voiceTutorial.v1";
  useEffect(() => {
    if (!helpOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeHelp(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [helpOpen]);
  function closeHelp() {
    setHelpOpen(false);
    try { localStorage.setItem(HELP_KEY, "1"); } catch { /* private mode */ }
  }
  useEffect(() => {
    if (!course || experience.salaAgent) return;
    try { if (!localStorage.getItem(HELP_KEY)) setHelpOpen(true); } catch { /* private mode */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(course), experience.salaAgent]);
  useEffect(() => { if (teaching) setHelpOpen(false); }, [teaching]);

  const paid = accountReady && loggedIn && tier !== "free";
  const canDrive = experience.showTimer || paid;
  canDriveRef.current = canDrive;
  spokenInputRef.current = handleSpokenInput;
  handleAmbientRef.current = (text: string) => {
    applyEar({ type: "heard", text, narration: currentNarrationRef.current });
  };
  onAnswerDoneRef.current = () => applyEar({ type: "answer-done" });
  armQuestionWaitRef.current = armQuestionWait;
  // Sala is always on screen; her state says what the microphone is doing.
  const avatarState: AvatarState = !canDrive ? "signin" : demoEnded ? "ended" : !speechOk ? "unsupported" : micDenied ? "blocked"
    : !autoListen ? "muted" : listening || playing ? "listening" : "idle";
  const avatarLabel = ({
    listening: t("drive.listening.on"), idle: t("drive.listening.idle"), muted: t("drive.listening.muted"),
    blocked: t("drive.listening.blocked"), unsupported: t("drive.listening.unavailable"), signin: t("drive.listening.signIn"), ended: "",
  } as Record<AvatarState, string>)[avatarState];

  useEffect(() => {
    let cancelled = false;
    let handle: { dispose: () => void; dance: (why?: string) => boolean } | null = null;
    (async () => {
      try {
        const url = "/api/studio/voice-overlay/sala_interactions.js";   // same-origin studio asset: a variable keeps the bundler out of it
        const mod: any = await import(/* webpackIgnore: true */ url);
        if (cancelled) return;
        salaModRef.current = mod;
        const node = document.querySelector<HTMLElement>("[data-sala-avatar]");
        if (!node) return;
        handle = mod.attachSalaInteractions(node, {
          ignoreSelector: "a, input, select, textarea",   // the mascot itself is a button
          isNarrating: () => Boolean(currentNarrationRef.current),
          isMicListening: () => true,                       // the always-on mic would hear the music: visual only here
          isMuted: () => false,
        });
        salaDanceRef.current = () => { handle?.dance("voice"); };
      } catch { /* the shared module is optional */ }
    })();
    return () => { cancelled = true; salaDanceRef.current = null; handle?.dispose(); };
  }, [Boolean(course), canDrive, consent]);   // the widget is re-keyed after the consent choice: attach to the new Sala node

  // After the mascot is tapped, tapping anywhere else on the page resumes the lesson.
  useEffect(() => {
    if (!assistantOpen) return;
    const onTap = (event: globalThis.MouseEvent) => {
      const el = event.target as HTMLElement | null;
      if (el?.closest("[data-testid='on-the-go-mascot'], button, a, input, select, textarea")) return;
      stopVoiceRecognition();
      resumeAfterAssistant(0);
    };
    document.addEventListener("click", onTap);
    return () => document.removeEventListener("click", onTap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assistantOpen]);

  useEffect(() => {
    const sync = () => {
      const native = document.fullscreenElement === avatarRef.current;
      if (!native && document.fullscreenElement == null) setAvatarFull(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAvatarFull(false);
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  async function toggleAvatarFull() {
    const node = avatarRef.current;
    const open = avatarFull || document.fullscreenElement === node;
    if (open) {
      if (document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch { /* layout fallback */ }
      }
      setAvatarFull(false);
      return;
    }
    setAvatarFull(true);
    if (!node?.requestFullscreen) return;
    try { await node.requestFullscreen(); }
    catch { /* the is-full layout still fills the viewport */ }
  }

  useEffect(() => {
    if (!experience.showTimer || !playing || demoEnded) return;
    if (secondsLeft <= 0) {
      demoEndedRef.current = true;
      setDemoEnded(true);
      pause();
      stopVoiceRecognition();
      stopAmbientListening();
      setAutoListen(false);
      setCameraActive(false);
      return;
    }
    const id = window.setTimeout(() => setSecondsLeft((n) => n - 1), 1000);
    return () => window.clearTimeout(id);
  }, [experience.showTimer, playing, secondsLeft, demoEnded]); // eslint-disable-line react-hooks/exhaustive-deps

  function skipSegment(delta: number) {
    const current = courseRef.current;
    if (!current) return;
    if (!playingRef.current && !consentRef.current) { setConsentOpen(true); return; }
    const next = segRef.current + delta;
    if (next < 0) return;
    playSeg(current, next);
  }

  function scrubTo(event: MouseEvent<HTMLDivElement>) {
    const current = courseRef.current;
    if (!current?.segments.length) return;
    if (!playingRef.current && !consentRef.current) { setConsentOpen(true); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = rect.width ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0;
    const index = Math.min(current.segments.length - 1, Math.floor(ratio * current.segments.length));
    playSeg(current, index);
  }

  async function onTransport() {
    awayPausedRef.current = false;
    if (demoEndedRef.current) return;
    if (!playingRef.current && !consentRef.current) { setConsentOpen(true); return; }
    if (experience.salaAgent && (!getToken() || tierRef.current === "free")) return;
    if (playingRef.current) {
      pause();
      return;
    }
    const id = pickedId || courseRef.current?.id || "";
    if (!id) return;
    if (!courseRef.current || courseRef.current.id !== id) {
      await startCourseWithAds(id);
      return;
    }
    await playWithXai();
  }

  const pickedRow = searchSource.find((row) => row.id === (pickedId || course?.id || ""));
  const deckTitle = cleanTitle(course?.title || pickedRow?.title_local || pickedRow?.title || "") || t("drive.chooseCourse");
  const deckMinutes = course?.duration_min || pickedRow?.duration_min || 0;
  const liveDrive = teaching && !experience.showTimer && Boolean(course);
  const wideStage = fill || liveDrive || (!experience.showTimer && canDrive);
  const stageClass = ["otg-stage", wideStage ? "" : "container", (fill || liveDrive || avatarFull) ? "otg-fill" : "", liveDrive ? "otg-drive-live" : ""].filter(Boolean).join(" ");

  return (
    <main
      className={stageClass}
      style={{ maxWidth: wideStage ? undefined : 720 }}
      data-presence={cameraActive && canDrive ? "on" : "off"}
      data-teaching={liveDrive ? "1" : "0"}
      onDoubleClick={onStageDoubleClick}
    >
      {/* On a phone the camera widget would sit on top of the search box: leave room for it while it is showing. */}
      <style>{`@media (max-width: 640px) { .otg-stage[data-presence=on]:not(.otg-drive-live) { padding-top: 190px !important; } }`}</style>
      <div className="otg-bar">
        {(fill || liveDrive) ? (
          <button type="button" data-testid="on-the-go-exit" aria-label={t("drive.leave")} onClick={liveDrive ? () => stop() : leaveStage}>✕</button>
        ) : null}
      </div>
      {!experience.showTimer && canDrive ? (
        <div
          ref={avatarRef}
          className={`otg-avatar-host${avatarFull ? " is-full" : ""}`}
          data-testid="on-the-go-avatar-stage"
          onClick={liveDrive ? onLiveStageClick : undefined}
        >
          <DriveStage
            language={course?.body_locale || trainingLang || locale}
            venue={venueArt(voiceLocale || trainingLang || course?.body_locale || locale)}
            speaking={playing}
          />
          <button
            type="button"
            className="otg-full-toggle"
            data-testid="on-the-go-fullscreen"
            aria-pressed={avatarFull}
            aria-label={t("drive.fullscreen")}
            onClick={() => { void toggleAvatarFull(); }}
          >
            {avatarFull
              ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
              : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>}
          </button>
          {!liveDrive && !avatarFull && (
            <div className="otg-mini-chrome">
              <h1 className="otg-mini-title">{t("drive.pageTitle")}</h1>
              {searchEnabled ? (
                <OnTheGoCourseSearch
                  rows={searchSource}
                  language={searchLanguage}
                  languageNames={TRAINING_LOCALE_LABELS as Record<string, string>}
                  query={searchQuery}
                  onQuery={setSearchQuery}
                  includeEnglish={includeEnglish}
                  onIncludeEnglish={(v) => {
                    setIncludeEnglish(v);
                    try { localStorage.setItem(INCLUDE_ENGLISH_KEY, v ? "1" : "0"); } catch { /* private mode */ }
                  }}
                  allowedIds={allowedIds}
                  aliases={aliasGroups}
                  selectedId={pickedId || course?.id || ""}
                  loading={coursesLoading || searchLoading}
                  progress={progress}
                  labels={{
                    placeholder: t("drive.search.placeholder"), includeEnglish: t("drive.search.includeEnglish"),
                    readyIn: (lang) => t("drive.search.readyIn", { lang }), otherLangs: (langs) => t("drive.search.otherLangs", { langs }),
                    englishOnly: t("drive.search.englishOnly"), emptyLang: (lang) => t("drive.search.emptyLang", { lang }),
                    noMatch: (q) => t("drive.search.noMatch", { q }), count: (n) => t("drive.search.count", { n }),
                    voiceHint: t("drive.search.voiceHint"), loading: t("drive.loadingCourses"), resume: t("drive.pickerResume"), choose: t("drive.chooseCourse"),
                    comingSoon: t("drive.search.comingSoon"), all: t("drive.all"), eyesFree: t("drive.eyesFree"),
                  }}
                  onSelect={chooseCourse}
                />
              ) : null}
              <button
                type="button"
                className="otg-mini-play"
                aria-label={playing ? t("drive.pause") : t("drive.start")}
                disabled={demoEnded || !(pickedId || course)}
                onClick={() => { void onTransport(); }}
              >
                {playing
                  ? <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg>
                  : <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg>}
              </button>
            </div>
          )}
          {liveDrive && (
            <div className="otg-live-transport">
              <button
                type="button"
                className="otg-live-pause"
                data-testid="on-the-go-pause"
                aria-label={playing ? t("drive.pause") : t("drive.resume")}
                onClick={() => { if (playing) pause(); else resume(); }}
              >
                {playing ? t("drive.pause") : t("drive.resume")}
              </button>
              <p className="otg-live-ear">
                {!playing
                  ? t("drive.pausedAnswer")
                  : voiceLive
                    ? t("drive.voiceAgentOn")
                    : micDenied
                      ? t("drive.micBlocked")
                      : autoListen
                        ? t("drive.listening.on")
                        : t("drive.voiceAgentOff")}
              </p>
            </div>
          )}
        </div>
      ) : liveDrive ? (
        <DriveStage
          language={course?.body_locale || trainingLang || locale}
          venue={venueArt(voiceLocale || trainingLang || course?.body_locale || locale)}
          speaking={playing}
        />
      ) : (
      <>
      <h1 className="otg-mini-title">{t("drive.pageTitle")}</h1>
      {experience.showTimer ? <p className="muted">{t("drive.pageIntro", { total: Math.max(searchRows.length, rows.length) || 200 })}</p> : null}
      {error && <div className="card" style={{ borderColor: "#ff6b6b" }}><div className="muted">{friendlyError(error, t("error.offline"))}</div></div>}

      {!accountReady && !experience.showTimer && <p className="muted">{t("drive.loading")}</p>}

      {!experience.showTimer && accountReady && !loggedIn && <SignInToUse body={t("drive.signInBody")} />}

      {!experience.showTimer && accountReady && loggedIn && tier === "free" && (
        <div className="card" style={{ borderColor: "#f59e0b" }}>
          <strong>{t("drive.freePlan")}</strong>
          <div className="muted" style={{ marginTop: 4 }}>{t("drive.signInBody")}</div>
          <div className="row" style={{ marginTop: 10 }}>
            <a href="/billing"><button type="button" style={{ background: "#e50914", color: "#fff" }}>{t("drive.upgrade")}</button></a>
          </div>
        </div>
      )}

      {adBreak && canDrive && (
        <VideoAdBreak
          adBreak={adBreak}
          placement={`on-the-go-${adBreak.position}`}
          tier={effectiveAdTier(tier)}
          audioOnly
          onDone={onAdDone}
        />
      )}

      {canDrive && (
        <div className="card otg-deck">
          {searchEnabled ? (
            <OnTheGoCourseSearch
              rows={searchSource}
              language={searchLanguage}
              languageNames={TRAINING_LOCALE_LABELS as Record<string, string>}
              query={searchQuery}
              onQuery={setSearchQuery}
              includeEnglish={includeEnglish}
              onIncludeEnglish={(v) => {
                setIncludeEnglish(v);
                try { localStorage.setItem(INCLUDE_ENGLISH_KEY, v ? "1" : "0"); } catch { /* private mode */ }
              }}
              allowedIds={allowedIds}
              aliases={aliasGroups}
              selectedId={pickedId || course?.id || ""}
              loading={coursesLoading || searchLoading}
              progress={progress}
              labels={{
                placeholder: t("drive.search.placeholder"), includeEnglish: t("drive.search.includeEnglish"),
                readyIn: (lang) => t("drive.search.readyIn", { lang }), otherLangs: (langs) => t("drive.search.otherLangs", { langs }),
                englishOnly: t("drive.search.englishOnly"), emptyLang: (lang) => t("drive.search.emptyLang", { lang }),
                noMatch: (q) => t("drive.search.noMatch", { q }), count: (n) => t("drive.search.count", { n }),
                voiceHint: t("drive.search.voiceHint"), loading: t("drive.loadingCourses"), resume: t("drive.pickerResume"), choose: t("drive.chooseCourse"),
                comingSoon: t("drive.search.comingSoon"), all: t("drive.all"), eyesFree: t("drive.eyesFree"),
              }}
              onSelect={chooseCourse}
            />
          ) : (
            <div
              aria-label={t("drive.courseLabel")}
              style={{ display: "flex", flexDirection: "column", gap: 4, padding: "6px 2px" }}
            >
              <span style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: 1, fontWeight: 600, color: "#9fbac2" }}>
                {t("drive.courseLabel")}
              </span>
              <span style={{ fontSize: 20, fontWeight: 700, color: "#f4fbff" }}>
                {course?.title || rows[0]?.title || DEMO_COURSE_TITLE_FALLBACK}
              </span>
              <span style={{ fontSize: 13, color: "#9fbac2" }}>
                {t("drive.demoCourseHint")}
              </span>
            </div>
          )}
          {coursesLoading && <p className="muted">{t("drive.loadingCourses")}</p>}
          {course?.attribution && (
            <p data-testid="course-attribution" style={{ margin: "6px 2px 0", fontSize: 12, lineHeight: 1.4, color: "#9fbac2" }}>
              {course.attribution}
            </p>
          )}

          {experience.showTimer ? (
            <button
              type="button"
              aria-label={playing ? t("drive.pause") : t("drive.start")}
              onClick={() => { void onTransport(); }}
              disabled={demoEnded || !(pickedId || course)}
              style={{
                display: "grid", placeItems: "center",
                width: "100%", minHeight: 280, margin: "8px 0 12px",
                border: 0, background: "transparent", cursor: "pointer",
              }}
            >
              <SalaStage
                playing={playing}
                speech={course?.segments[seg] ? `${course.segments[seg].heading}. ${course.segments[seg].text}` : ""}
                language={course?.body_locale || course?.locale || locale}
              />
            </button>
          ) : (
            <DrivePlayer
              title={deckTitle}
              heading={course?.segments[seg]?.heading || ""}
              index={course ? seg + 1 : 0}
              total={course?.segments.length || 0}
              durationMin={deckMinutes}
              playing={playing}
              speech={course?.segments[seg] ? `${course.segments[seg].heading}. ${course.segments[seg].text}` : ""}
              language={course?.body_locale || course?.locale || locale}
              playLabel={playing ? t("drive.pause") : t("drive.start")}
              prevLabel={t("drive.prevSegment")}
              nextLabel={t("drive.nextSegment")}
              roadLabel={t("drive.eyesOnRoad")}
              canPlay={!demoEnded && Boolean(pickedId || course)}
              canPrev={Boolean(course) && seg > 0}
              canNext={Boolean(course)}
              onPlay={() => { void onTransport(); }}
              onPrev={() => skipSegment(-1)}
              onNext={() => skipSegment(1)}
              onScrub={scrubTo}
            />
          )}
          {voiceLive && (
            <p className="muted" style={{ marginTop: 10, fontSize: 14 }}>{t("drive.voiceAgentOn")}</p>
          )}
        </div>
      )}

      {canDrive && helpOpen && (
        <div role="dialog" aria-modal="true" aria-label={t("drive.tutorialTitle")} data-testid="on-the-go-tutorial"
          onClick={() => closeHelp()}
          style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(5,8,20,.82)", display: "grid", placeItems: "center", padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420, width: "100%", background: "#0b1020", color: "#e8ecf6", borderRadius: 18, padding: 22, border: "2px solid #d4af37" }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 20 }}>{t("drive.tutorialTitle")}</h2>
            <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 8, fontSize: 15 }}>
              <li>{t("drive.tutorialStep1")}</li>
              <li>{t("drive.tutorialStep2")}</li>
              <li>{t("drive.tutorialStep3")}</li>
              <li>{t("drive.tutorialStep4")}</li>
              <li>{t("drive.tutorialStep5")}</li>
            </ol>
            <button type="button" autoFocus data-testid="on-the-go-tutorial-close" onClick={() => closeHelp()}
              style={{ marginTop: 16, width: "100%", padding: "10px 14px", borderRadius: 12, border: 0, background: "#d4af37", color: "#0b1020", fontWeight: 800, cursor: "pointer" }}>
              {t("drive.tutorialDone")}
            </button>
          </div>
        </div>
      )}

      </>
      )}
      {canDrive && !liveDrive && !avatarFull && assistantOpen && assistantStatus && (
        <div role="status" aria-live="polite" style={{ position: "fixed", left: 18, bottom: 18, zIndex: 50, maxWidth: 240, padding: "8px 12px", borderRadius: 12, background: "#0b1020", color: "#e8ecf6", fontSize: 14, boxShadow: "0 6px 18px rgba(0,0,0,.35)" }}>
          {assistantStatus}
        </div>
      )}
      {canDrive && consentOpen && !avatarFull && (
        <OnTheGoConsent
          labels={{
            title: t("drive.consent.title"), body: t("drive.consent.body"), headphones: t("drive.useHeadphones"),
            mic: t("drive.consent.mic"), micCamera: t("drive.consent.micCamera"), notNow: t("drive.consent.notNow"),
          }}
          onChoose={chooseConsent}
        />
      )}
      {canDrive && (
        <OnTheGoPresence
          concealed={liveDrive || avatarFull}
          key={consent || "pending"}   // re-reads the camera preference after the learner chooses
          active={cameraActive}
          micOn={autoListen}
          micAvailable={speechOk}
          listening={listening}
          onToggleMic={toggleMic}
          onAway={handleAway}
          onBack={handleBack}
          salaState={avatarState}
          salaLabel={avatarLabel}
          salaAriaLabel={t("drive.askSala")}
          signInHref="/login"
          onSalaActivate={() => {
            if (avatarState === "muted") { toggleMic(); return; }
            if (!oneShotActiveRef.current) void startVoiceRecognition(false);
          }}
          timer={experience.showTimer ? { label: timerLabel(secondsLeft), ended: demoEnded, ariaLabel: demoEnded ? t("drive.demoEnded") : t("drive.freeDemo") } : undefined}
          menu={{
            voiceSlot,
            onFullscreen: canFullscreen || !fill ? () => (canFullscreen ? toggleFullscreen() : setFill(true)) : undefined,
            onHelp: experience.showTimer ? () => setHelpOpen(true) : undefined,
            onPrivacy: consent && !consentOpen ? reopenConsent : undefined,
            headphoneHint: t("drive.useHeadphones"),
            labels: {
              menu: "Settings", minimize: "Minimise", expand: "Expand", mic: "Microphone", micOn: "On", micMuted: "Muted", camera: "Camera",
              cameraOn: "On", cameraOff: "Off", fullscreen: t("drive.fullscreen"), help: t("drive.helpButton"), privacy: t("drive.consent.reset"),
            },
          }}
        />
      )}
      {!canDrive && (
        // Signed out on the full player: no camera or microphone, just Sala as the sign-in link.
        <div style={{ position: "fixed", right: 14, top: 62, zIndex: 55 }}>
          <OnTheGoAvatar state="signin" label={avatarLabel} ariaLabel={t("drive.askSala")} signInHref="/login" onActivate={() => {}} size={56} showLabel={false} />
        </div>
      )}
      {experience.showTimer && demoEnded && <OnTheGoTrialEnd />}
    </main>
  );
}


function clockFromMinutes(fraction: number, durationMin: number): string {
  const seconds = Math.max(0, Math.round(durationMin * 60 * fraction));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function DriveStage({ language, venue, speaking }: { language: string; venue: string | null; speaking?: boolean }) {
  return (
    <div className="otg-drive-stage" data-testid="on-the-go-drive-stage">
      {venue ? (
        // eslint-disable-next-line @next/next/no-img-element -- full-bleed landmark, no caption
        <img className="otg-drive-venue" src={venue} alt="" />
      ) : null}
      <div className="otg-drive-veil" aria-hidden />
      <div className="otg-hero otg-hero-live" data-speaking={speaking ? "1" : "0"}>
        <SalaSynapseBrain speaking={speaking} />
        <SalaTalkingMascot className="otg-hero-sala" speaking={speaking} language={language} alt="" />
      </div>
    </div>
  );
}

function SalaStage({ playing, speech, language }: { playing: boolean; speech: string; language: string }) {
  return (
    <div className="otg-hero" data-speaking={playing ? "1" : "0"}>
      <SalaSynapseBrain speaking={playing} />
      <SalaTalkingMascot className="otg-hero-sala" speaking={playing} text={speech} language={language} alt="" />
    </div>
  );
}

function DrivePlayer({
  title, heading, index, total, durationMin, playing, speech, language, playLabel, prevLabel, nextLabel, roadLabel,
  canPlay, canPrev, canNext, onPlay, onPrev, onNext, onScrub,
}: {
  title: string;
  heading: string;
  index: number;
  total: number;
  durationMin: number;
  playing: boolean;
  speech: string;
  language: string;
  playLabel: string;
  prevLabel: string;
  nextLabel: string;
  roadLabel: string;
  canPlay: boolean;
  canPrev: boolean;
  canNext: boolean;
  onPlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onScrub: (event: MouseEvent<HTMLDivElement>) => void;
}) {
  const place = total > 0 ? Math.min(1, (Math.max(index, 1) - 1) / total) : 0;
  const pct = `${Math.round(place * 1000) / 10}%`;
  const part = total > 0 ? `${heading ? `${heading} ` : ""}(${index}/${total})` : "";
  return (
    <div className="otg-player">
      <SalaStage playing={playing} speech={speech} language={language} />
      <h2 className="otg-now">{title}</h2>
      {part ? <p className="otg-part">{part}</p> : null}
      <div
        className="otg-scrub"
        role="slider"
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={Math.max(total, 1)}
        aria-valuenow={total ? index : 0}
        aria-valuetext={part || title}
        onClick={onScrub}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") onNext();
          if (event.key === "ArrowLeft") onPrev();
        }}
      >
        <span className="otg-scrub-track" />
        <span className="otg-scrub-fill" style={{ width: pct }} />
        <span className="otg-scrub-thumb" style={{ left: pct }} />
      </div>
      <div className="otg-times">
        <span>{durationMin ? clockFromMinutes(place, durationMin) : (total ? String(index) : "00:00")}</span>
        <span>{durationMin ? clockFromMinutes(1, durationMin) : (total ? String(total) : "00:00")}</span>
      </div>
      <div className="otg-transport">
        <button type="button" className="otg-skip" aria-label={prevLabel} disabled={!canPrev} onClick={onPrev}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M6 6h2v12H6zM20 6v12L9 12z" /></svg>
        </button>
        <button type="button" className="otg-play" data-playing={playing ? "1" : "0"} aria-label={playLabel} disabled={!canPlay} onClick={onPlay}>
          {playing
            ? <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M6 5h4v14H6zM14 5h4v14h-4z" /></svg>
            : <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg>}
        </button>
        <button type="button" className="otg-skip" aria-label={nextLabel} disabled={!canNext} onClick={onNext}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M16 6h2v12h-2zM4 6v12l11-6z" /></svg>
        </button>
      </div>
      <p className="otg-road">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M4 15h16M6.5 15l1.2-4.2A2 2 0 0 1 9.6 9.2h4.8a2 2 0 0 1 1.9 1.6L17.5 15" stroke="#67e8f9" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="7.5" cy="16.5" r="1.4" fill="#67e8f9" />
          <circle cx="16.5" cy="16.5" r="1.4" fill="#67e8f9" />
        </svg>
        {roadLabel}
      </p>
    </div>
  );
}

function answerFromCourse(
  course: AudioCourse,
  seg: number,
  question: string,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  const words = question.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
  const candidates = course.segments.map((segment, i) => ({
    segment,
    score: scoreSegment(segment.text, words) + (i === seg ? 2 : 0),
  })).sort((a, b) => b.score - a.score);
  const best = candidates[0]?.segment || course.segments[seg] || course.segments[0];
  const source = (best.text || "").replace(/\s+/g, " ").trim();
  const snippet = source.length > 420 ? `${source.slice(0, 420)}...` : source;
  return t("drive.groundedAnswer", { snippet });
}

function scoreSegment(text: string, words: string[]): number {
  const lower = text.toLowerCase();
  return words.reduce((score, word) => score + (lower.includes(word) ? 1 : 0), 0);
}
