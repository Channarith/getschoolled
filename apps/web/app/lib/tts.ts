// Natural-sounding Web Speech API narration for Drive Mode.
//
// The browser's default voice is usually the robotic one and ignores the
// content language. These helpers (1) map the UI locale to a BCP-47 tag so the
// engine uses the right-accent voice, and (2) pick the best *natural / neural*
// voice the device exposes (Google/Microsoft "Natural"/"Online", Apple
// "Siri"/"Enhanced", etc.) instead of the legacy formant voice. For fully
// human-grade audio, route narration through a neural TTS backend (XTTS / cloud
// TTS via the speech service) — see speakNaturally's `audioUrl` hook.

import { DEFAULT_VOICE_ID, cloneClipUrl, resolveSelectedVoice, selectedCloneGender } from "./cloneVoice";
import {
  prosodyForStyle, type NarrationVoiceStyle, voiceNameStyleBonus,
} from "./voiceProfiles";
import { englishBcp47, englishSpokenCode } from "./englishVariety";
import { catalogVoiceForLanguage, languageFamily } from "./voiceLanguage";

// BCP-47 tag for every platform-supported language, so TTS uses a
// right-accent voice for the spoken (training) locale.
const LOCALE_TO_BCP47: Record<string, string> = {
  en: "en-US", es: "es-ES", fr: "fr-FR", de: "de-DE", it: "it-IT",
  pt: "pt-BR", nl: "nl-NL", pl: "pl-PL", ru: "ru-RU", uk: "uk-UA",
  tr: "tr-TR", ar: "ar-SA", he: "he-IL", hi: "hi-IN", bn: "bn-BD",
  ur: "ur-PK", fa: "fa-IR", zh: "zh-CN", yue: "zh-HK", ja: "ja-JP", ko: "ko-KR",
  vi: "vi-VN", th: "th-TH", id: "id-ID", sw: "sw-KE", el: "el-GR",
  cs: "cs-CZ", km: "km-KH",
};

export function localeToBcp47(locale: string): string {
  const raw = (locale || "").trim().toLowerCase().replace(/_/g, "-");
  if (
    raw === "yue" || raw.startsWith("yue-") ||
    raw === "zh-hk" || raw.startsWith("zh-hk") ||
    raw === "zh-mo" || raw.startsWith("zh-mo")
  ) return "zh-HK";
  if (raw === "km" || raw.startsWith("km-")) return "km-KH";
  if (raw === "zh" || raw.startsWith("zh-cn")) return "zh-CN";
  const english = englishBcp47(raw);
  if (english) return english;
  return LOCALE_TO_BCP47[raw] || LOCALE_TO_BCP47[raw.split("-")[0]] || locale || "en-US";
}

/** Catalog voice for the lesson language. A saved voice is kept only when it speaks that language. */
export function narrationVoiceId(
  locale: string | undefined, gender: string | undefined, saved: string,
): string {
  return catalogVoiceForLanguage(locale || "en", saved, (gender || "").toLowerCase() === "male");
}

/**
 * Catalog voice for a company-voice line that has no clip. An empty saved id
 * would make the speech service play the prerendered Salane recording.
 */
export function fallbackCatalogVoice(locale: string | undefined, gender: string | undefined): string {
  if (gender !== "male" && gender !== "female") return "";
  return catalogVoiceForLanguage(locale || "en", "_", gender === "male");
}

/** On-device voice tag. A saved accent is used only when it is the lesson language. */
export function narrationDeviceLang(locale: string | undefined, voiceLocale: string | undefined): string {
  const spoken = localeToBcp47(locale || "en");
  if (!voiceLocale) return spoken;
  if (languageFamily(voiceLocale) !== languageFamily(spokenLanguageCode(locale))) return spoken;
  return voiceLocale;
}

/** Code the speech gateway should render. Cantonese stays yue, not Mandarin zh. */
export function spokenLanguageCode(locale: string | undefined): string {
  const raw = (locale || "en").trim().toLowerCase().replace(/_/g, "-");
  if (
    raw === "yue" || raw.startsWith("yue-") ||
    raw === "zh-hk" || raw.startsWith("zh-hk") ||
    raw === "zh-mo" || raw.startsWith("zh-mo")
  ) return "yue";
  if (raw === "km" || raw.startsWith("km-")) return "km";
  const english = englishSpokenCode(raw);
  if (english) return english;
  return raw.split("-")[0] || "en";
}

type VoiceLike = {
  name?: string;
  lang?: string;
  localService?: boolean;
  default?: boolean;
};

// Legacy "formant" voices that sound robotic - demote hard so we never pick them
// when anything better exists (mostly macOS novelty/compact voices + a few others).
const ROBOTIC_VOICES =
  /\b(albert|fred|junior|kathy|ralph|zarvox|bahh|bells|boing|bubbles|cellos|deranged|hysterical|organ|pipe|trinoids|whisper|wobble|jester|superstar|bad news|good news|grandma|grandpa|rocko|sandy|shelley|eddy|flo|reed|rishi|sinji|grandpa|novelty)\b/;
// Known high-quality, human-grade voice families.
const PREMIUM_VOICES = /\b(natural|neural|wavenet|journey|studio|premium|enhanced)\b/;
const GOOD_VOICES = /(google|online|siri|samantha|aria|jenny|guy|libby|sonia)/;
// Heuristic gendered voice-name tokens so the male/female voice choice biases
// the on-device voice too (browsers rarely expose a structured gender field).
const FEMALE_VOICES = /\b(female|woman|aria|jenny|sonia|natasha|clara|leah|luna|samantha|susan|zira|hazel|catherine|fiona|moira|tessa|karen|serena|allison|ava|joanna|emma|amy|libby|michelle|nova|elvira|dalia|elena|paloma|denise|sylvie|katja|elsa|francisca|raquel|nanami|sunhi|swara|xiaoxiao|hsiaochen|hiumaan|neerja|emily)\b/;
const MALE_VOICES = /\b(male|man|guy|ryan|william|davis|wayne|george|mark|daniel|alex|fred|tom|oliver|james|brian|arthur|eric|conrad|alvaro|jorge|prabhat|yunxi)\b/;

// Higher = more natural. Pure function so it can be unit-tested.
export function scoreVoice(
  v: VoiceLike, lang: string, style: NarrationVoiceStyle = "standard", gender = "",
): number {
  const name = (v.name || "").toLowerCase();
  const vlang = (v.lang || "").toLowerCase();
  let s = 0;
  if (vlang === lang.toLowerCase()) s += 3;               // exact locale (accent) match
  else if (vlang.split("-")[0] === lang.split("-")[0].toLowerCase()) s += 1;
  if (PREMIUM_VOICES.test(name)) s += 8;                  // best modern (neural) voices
  else if (GOOD_VOICES.test(name)) s += 5;                // good cloud/system voices
  else if (/(microsoft|nuance)/.test(name)) s += 2;
  if (ROBOTIC_VOICES.test(name)) s -= 10;                 // never pick formant voices
  if (v.localService === false) s += 2;                   // cloud voices are higher quality
  if (v.default) s += 1;
  const g = gender.toLowerCase();
  // The tutor default is a professional female voice. "any" and an empty
  // preference used to keep the OS default, which is often a choppy male voice.
  if (g.startsWith("m")) { if (MALE_VOICES.test(name)) s += 4; else if (FEMALE_VOICES.test(name)) s -= 3; }
  else { if (FEMALE_VOICES.test(name)) s += 4; else if (MALE_VOICES.test(name)) s -= 6; }
  s += voiceNameStyleBonus(style, v.name || "");
  return s;
}

// Pick the best voice matching the target language's primary subtag (and gender
// when requested, so a male/female pick actually changes the on-device voice).
export function pickVoice<T extends VoiceLike>(
  voices: T[], lang: string, style: NarrationVoiceStyle = "standard", gender = "",
): T | undefined {
  if (!voices || !voices.length) return undefined;
  const primary = lang.split("-")[0].toLowerCase();
  const matches = voices.filter(
    (v) => (v.lang || "").toLowerCase().split("-")[0] === primary,
  );
  const pool = matches.length ? matches : voices;
  return [...pool].sort((a, b) => scoreVoice(b, lang, style, gender) - scoreVoice(a, lang, style, gender))[0];
}

// Voice lists load asynchronously; resolve once they're available (or after a
// short timeout so we never hang).
export function ensureVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      resolve([]);
      return;
    }
    const synth = window.speechSynthesis;
    const have = synth.getVoices();
    if (have.length) {
      resolve(have);
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(synth.getVoices());
    };
    synth.addEventListener?.("voiceschanged", finish, { once: true });
    setTimeout(finish, timeoutMs);
  });
}

export type SpeakOptions = {
  locale: string;
  voiceStyle?: NarrationVoiceStyle;
  rate?: number;
  pitch?: number;
  // The chosen accent as a BCP-47 tag (e.g. "en-GB", "en-AU") — used to pick a
  // matching on-device voice so the accent picker changes the BROWSER voice too,
  // not only the neural server voice.
  voiceLocale?: string;
  // The chosen instructor personality id (kind/strict/child/energetic/…). On the
  // browser voice we approximate the persona with prosody (pitch/rate) so the
  // instructor selection is audible even without a neural engine.
  persona?: string;
  // The chosen voice's gender ("female"/"male") — biases on-device voice pick.
  voiceGender?: string;
  /** Catalog voice id to send when a company voice has no clip for this line. */
  catalogVoice?: string;
  onend?: () => void;
};

function requestVoice(opts: SpeakOptions): string {
  return opts.catalogVoice || narrationVoiceId(opts.locale, opts.voiceGender, _serverVoiceId);
}

// Approximate an instructor personality with on-device prosody multipliers, so
// picking "child"/"strict"/"energetic"/… audibly changes the browser voice.
// Matched by keyword so it's robust to the exact catalog ids from /tts/instructors.
export function personaProsody(persona?: string): { rate: number; pitch: number } {
  const p = (persona || "").toLowerCase();
  if (!p) return { rate: 1, pitch: 1 };
  if (/child|kid|cartoon|young/.test(p)) return { rate: 1.05, pitch: 1.4 };
  if (/strict|stern|drill|serious|firm/.test(p)) return { rate: 0.94, pitch: 0.82 };
  if (/energet|hype|excite|coach|lively|upbeat/.test(p)) return { rate: 1.12, pitch: 1.12 };
  if (/calm|gentle|kind|warm|sooth|friendly|patient/.test(p)) return { rate: 0.96, pitch: 1.03 };
  if (/story|narrat|deep|documentary/.test(p)) return { rate: 0.9, pitch: 0.92 };
  if (/robot|announcer|news/.test(p)) return { rate: 1.0, pitch: 0.9 };
  return { rate: 1, pitch: 1 };
}

const _clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

// --------------------------------------------------------------------------- //
// Server neural TTS (ElevenLabs -> edge-tts) with graceful browser fallback.
//
// The speech gateway renders the most natural, culturally-accented audio via
// ElevenLabs when ELEVENLABS_API_KEY is set (else edge-tts neural). We probe
// /tts/status once; when a neural engine is available we fetch + play MP3 audio,
// otherwise we use the on-device Web Speech voice (still picked for naturalness).
let _speechBaseUrl = "";
let _serverTtsReady: boolean | null = null;   // null = unprobed
let _statusProbe: Promise<boolean> | null = null;
let _currentAudio: HTMLAudioElement | null = null;
let _serverVoiceId = "";       // chosen voice_catalog id (accent/language)
let _serverInstructor = "";    // chosen instructor personality id
let _serverTone = "";          // chosen tone id (professional, cute, anime, blend-...); "" = plain voice
// Playback epoch: bumped by every cancelSpeech(). A speak() call captures the
// epoch at start; if it changes (Stop/pause/skip/replay/language switch) while
// its neural-audio fetch is still in flight, the resolved audio must NOT start.
// Without this, hitting Stop during a fetch let the *next* segment begin playing
// after the player was already closed.
let _epoch = 0;
let _inflight: AbortController | null = null;

type SalaSpeakingListener = (speaking: boolean) => void;
const _salaSpeakingListeners = new Set<SalaSpeakingListener>();
let _salaSpeaking = false;
let _salaLine = "";

function setSalaSpeaking(on: boolean): void {
  if (_salaSpeaking === on) return;
  _salaSpeaking = on;
  for (const listener of _salaSpeakingListeners) listener(on);
}

/** Audio that does not go through speakNaturally (the drive-voice tutor). */
export function noteSalaSpeaking(on: boolean, text?: string): void {
  if (on && text != null) _salaLine = text;
  setSalaSpeaking(on);
  if (!on) _salaLine = "";
}

export type SalaMouthClock = {
  speaking: boolean;
  text: string;
  /** 0–1 across the server-audio clip once its duration is known. Null while the clock should free-run at 30fps. */
  progress: number | null;
};

/** What Sala is saying right now, plus playback progress when neural audio is on the clock. */
export function salaMouthClock(): SalaMouthClock {
  const audio = _currentAudio;
  let progress: number | null = null;
  if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
    progress = Math.min(1, Math.max(0, audio.currentTime / audio.duration));
  }
  return { speaking: _salaSpeaking, text: _salaLine, progress };
}

/** True while the current `speakNaturally` utterance is in flight. */
export function subscribeSalaSpeaking(listener: SalaSpeakingListener): () => void {
  _salaSpeakingListeners.add(listener);
  listener(_salaSpeaking);
  return () => {
    _salaSpeakingListeners.delete(listener);
  };
}

// Chrome (and some Chromium browsers) silently STOP speechSynthesis after ~15s
// of continuous speaking — even when the narration is split into many short
// queued utterances. That cuts a slide's narration off mid-sentence AND stalls
// the class, because the final utterance's `onend` never fires so the
// auto-advance to the next slide never triggers. Toggling pause()+resume() on a
// sub-15s interval resets that internal timer, so the full slide (and the whole
// class) narrates to the end. The interval self-clears once nothing is speaking.
let _speechKeepAlive: ReturnType<typeof setInterval> | null = null;

export function stopSpeechKeepAlive(): void {
  if (_speechKeepAlive != null) {
    clearInterval(_speechKeepAlive);
    _speechKeepAlive = null;
  }
}

export function startSpeechKeepAlive(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  stopSpeechKeepAlive();
  _speechKeepAlive = setInterval(() => {
    const s = window.speechSynthesis;
    if (!s.speaking && !s.pending) {
      stopSpeechKeepAlive();
      return;
    }
    // pause()+resume() is a no-op to the listener but resets Chrome's ~15s
    // auto-stop timer, keeping the utterance queue playing.
    try { s.pause(); s.resume(); } catch { /* */ }
  }, 10000);
}

export function configureServerTts(baseUrl: string): void {
  _speechBaseUrl = (baseUrl || "").replace(/\/$/, "");
}

// Select a server neural voice (accent/language) from the voice catalog.
export function setServerVoice(voiceId: string): void {
  _serverVoiceId = voiceId || "";
}

export function getServerVoice(): string {
  return _serverVoiceId;
}

// Select an instructor personality (kind/strict/child/cartoon/…).
export function setServerInstructor(instructorId: string): void {
  _serverInstructor = instructorId || "";
}

export function getServerInstructor(): string {
  return _serverInstructor;
}

// Select a delivery tone for the neural voice (aoep_shared.tone_presets ids); "" keeps the plain voice.
export function setServerTone(tone: string): void {
  _serverTone = tone || "";
}

export function getServerTone(): string {
  return _serverTone;
}

async function serverTtsAvailable(): Promise<boolean> {
  if (!_speechBaseUrl) return false;
  if (_serverTtsReady !== null) return _serverTtsReady;
  if (!_statusProbe) {
    _statusProbe = fetch(`${_speechBaseUrl}/tts/status`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { available: false }))
      .then((j) => Boolean(j?.available))
      .catch(() => false)
      .then((ok) => { _serverTtsReady = ok; return ok; });
  }
  return _statusProbe;
}

function stopServerAudio(): void {
  // Abort a fetch that hasn't produced audio yet, so it can't start playing
  // after we've been told to stop.
  if (_inflight) {
    try { _inflight.abort(); } catch { /* */ }
    _inflight = null;
  }
  if (_currentAudio) {
    try { _currentAudio.pause(); } catch { /* */ }
    // Detach handlers first so tearing down the src can't fire onended/onerror
    // (which would call the segment's done() callback).
    _currentAudio.onended = null;
    _currentAudio.onerror = null;
    // Revoke any blob URL before clearing src so it isn't leaked when onerror
    // is silenced above and the browser would otherwise never clean it up.
    const blobSrc = _currentAudio.src?.startsWith("blob:") ? _currentAudio.src : null;
    _currentAudio.src = "";
    if (blobSrc) URL.revokeObjectURL(blobSrc);
    _currentAudio = null;
  }
}

// Stop ALL narration (browser utterances AND server audio). Callers that used to
// call window.speechSynthesis.cancel() should call this so server audio also
// stops on pause / skip / replay / language switch. Bumping the epoch also
// invalidates any in-flight neural-audio fetch so it can't start after Stop.
export function cancelSpeech(): void {
  _epoch++;
  stopSpeechKeepAlive();
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    // cancel() clears the queue; resume() afterwards unsticks the engine in case
    // the keep-alive left it paused, so the NEXT slide's narration can start.
    try { window.speechSynthesis.cancel(); window.speechSynthesis.resume(); } catch { /* */ }
  }
  stopServerAudio();
  setSalaSpeaking(false);
}

// Fetch one MP3 for the whole text and play it. Resolves true if it played (or
// was cancelled — either way the caller must NOT fall back to the browser),
// false if it could not start for a real reason (then the caller uses the
// browser voice). `myEpoch` is the playback epoch at the time speak() started;
// if it no longer matches we were cancelled and must not start any audio.
async function playServerAudio(
  text: string, opts: SpeakOptions, done: () => void, myEpoch: number,
): Promise<boolean> {
  const ac = new AbortController();
  _inflight = ac;
  try {
    const resp = await fetch(`${_speechBaseUrl}/tts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text,
        language: spokenLanguageCode(opts.locale),
        voice_style: opts.voiceStyle ?? "standard",
        voice: requestVoice(opts),
        instructor: _serverInstructor,
        ...(_serverTone ? { tone: _serverTone } : {}),
      }),
      signal: ac.signal,
    });
    if (_epoch !== myEpoch) return true;    // cancelled during fetch: swallow
    if (!resp.ok) {
      // Only permanently disable on 404 (endpoint doesn't exist). Transient
      // errors (501, 5xx, network) are allowed to retry on the next utterance;
      // permanently setting _serverTtsReady=false on a 501 would prevent recovery
      // if the neural engine comes back online mid-session.
      if (resp.status === 404) _serverTtsReady = false;
      return false;                         // -> browser fallback
    }
    const blob = await resp.blob();
    _inflight = null;                       // fetch fully done; nothing to abort
    if (_epoch !== myEpoch) return true;    // cancelled while reading body
    if (!blob.size) return false;
    const url = URL.createObjectURL(blob);
    stopServerAudio();                      // stop any previous segment's audio
    if (_epoch !== myEpoch) { URL.revokeObjectURL(url); return true; }  // cancelled just now
    const audio = new Audio(url);
    _currentAudio = audio;
    const cleanup = () => { URL.revokeObjectURL(url); if (_currentAudio === audio) _currentAudio = null; };
    // Once the fetch succeeded the server engine works, so a mid-play error
    // should just end this segment (not replay the whole thing via the browser).
    audio.onended = () => { cleanup(); done(); };
    audio.onerror = () => { cleanup(); done(); };
    if (opts.rate && opts.rate > 0) audio.playbackRate = Math.max(0.5, Math.min(2, opts.rate));
    await audio.play();
    return true;
  } catch {
    // Aborted / cancelled: swallow so we don't fall back to the browser voice.
    if (ac.signal.aborted || _epoch !== myEpoch) return true;
    return false;
  } finally {
    if (_inflight === ac) _inflight = null;
  }
}

// --------------------------------------------------------------------------- //
// Chunked streaming voice: synthesize ONE small text chunk into a ready-to-play
// audio "Playable". Used by the real-time pipeline (voicePipeline.ts) so each
// LLM-token chunk is rendered + played immediately for sub-second latency.
// Prefers server neural audio (prefetches the blob now); falls back to the
// on-device voice per chunk.
type Playable = { play: () => Promise<void>; cancel: () => void };

async function _fetchServerAudio(text: string, opts: SpeakOptions): Promise<HTMLAudioElement | null> {
  try {
    const resp = await fetch(`${_speechBaseUrl}/tts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text,
        language: spokenLanguageCode(opts.locale),
        voice_style: opts.voiceStyle ?? "standard",
        voice: requestVoice(opts),
        instructor: _serverInstructor,
        ...(_serverTone ? { tone: _serverTone } : {}),
      }),
    });
    if (!resp.ok) {
      // Only permanently disable on 404 (endpoint doesn't exist). Transient
      // errors (501, 5xx) are allowed to retry on the next utterance.
      if (resp.status === 404) _serverTtsReady = false;
      return null;
    }
    const blob = await resp.blob();
    if (!blob.size) return null;
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    if (opts.rate && opts.rate > 0) audio.playbackRate = Math.max(0.5, Math.min(2, opts.rate));
    audio.addEventListener("ended", () => URL.revokeObjectURL(url), { once: true });
    audio.addEventListener("error", () => URL.revokeObjectURL(url), { once: true });
    return audio;
  } catch {
    return null;
  }
}

export async function synthChunk(text: string, opts: SpeakOptions): Promise<Playable> {
  const t = (text || "").trim();
  if (!t) return { play: async () => {}, cancel: () => {} };

  if (await serverTtsAvailable()) {
    const audio = await _fetchServerAudio(t, opts);   // prefetched here
    if (audio) {
      return {
        play: () => new Promise<void>((resolve) => {
          audio.onended = () => resolve();
          audio.onerror = () => resolve();
          audio.play().catch(() => resolve());
        }),
        cancel: () => { try { audio.pause(); audio.src = ""; } catch { /* */ } },
      };
    }
  }

  // On-device fallback for this chunk.
  return {
    play: () => new Promise<void>((resolve) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return resolve();
      const lang = narrationDeviceLang(opts.locale, opts.voiceLocale);
      const style = opts.voiceStyle ?? "standard";
      const persona = personaProsody(opts.persona);
      const u = new SpeechSynthesisUtterance(t);
      u.lang = lang;
      const voice = pickVoice(window.speechSynthesis.getVoices(), lang, style, opts.voiceGender);
      if (voice) u.voice = voice;
      u.rate = _clamp((opts.rate ?? prosodyForStyle(style).rate) * persona.rate, 0.5, 2);
      u.pitch = _clamp(prosodyForStyle(style).pitch * persona.pitch, 0, 2);
      const fin = () => { stopSpeechKeepAlive(); resolve(); };
      u.onend = fin;
      u.onerror = fin;
      window.speechSynthesis.speak(u);
      startSpeechKeepAlive();
    }),
    cancel: () => { try { window.speechSynthesis.cancel(); } catch { /* */ } },
  };
}

// Split narration into natural speech chunks (sentence/clause boundaries). The
// engine inserts a brief, lifelike pause between queued utterances, so chunking
// fixes the flat, run-on, "robotic" delivery you get from one giant utterance.
export function splitForSpeech(text: string): string[] {
  return (text || "")
    .replace(/\s+/g, " ")
    .trim()
    // break after sentence enders, and also after colons/semicolons for pacing.
    .split(/(?<=[.!?:;])\s+/)
    .flatMap((s) => (s.length > 180 ? s.split(/(?<=,)\s+/) : [s])) // long clauses too
    .map((s) => s.trim())
    .filter(Boolean);
}

// Speak `text` with the best natural voice for the locale + lifelike prosody.
// Chunks the text and queues the chunks so the engine paces sentences naturally;
// a slightly slower rate reads warmer and clearer than the default.
export function speakNaturally(text: string, opts: SpeakOptions): void {
  // Each call invalidates any concurrent/previous speakNaturally call so only
  // the most recent one proceeds. Without bumping the epoch here, two back-to-back
  // calls share the same epoch value and both pass the _epoch !== myEpoch guards.
  _epoch++;
  stopServerAudio();
  const myEpoch = _epoch;   // invalidated by any cancelSpeech() after this point
  _salaLine = text || "";
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    if (_epoch === myEpoch) setSalaSpeaking(false);
    opts.onend?.();
  };
  setSalaSpeaking(true);

  // Prefer server neural audio (ElevenLabs / edge-tts) when available; fall back
  // to the on-device voice on any failure so narration never silently stops.
  const defaultVoice = () => serverTtsAvailable().then((ok) => {
    if (finished || _epoch !== myEpoch) return;   // cancelled before we started
    if (ok) {
      playServerAudio(text, opts, done, myEpoch).then((played) => {
        if (!played && !finished && _epoch === myEpoch) speakBrowser(text, opts, done, myEpoch);
      });
    } else {
      speakBrowser(text, opts, done, myEpoch);
    }
  }).catch(() => { if (!finished && _epoch === myEpoch) speakBrowser(text, opts, done, myEpoch); });

  // The narration voice is the visitor's choice, else the published default (Sage): a pre-rendered clip for this exact text and
  // language. No clip, no consent, a slow voices.json or any playback problem means a live edge voice speaks instead, of the SAME
  // gender and language as the chosen voice (never the other gender, never silent).
  void resolveSelectedVoice().then((voice) => {
    if (finished || _epoch !== myEpoch) return;
    if (voice === DEFAULT_VOICE_ID) { void defaultVoice(); return; }
    // A missing clip still speaks as that person: the stored edge gender (often female, the Salane default) must not win.
    const fallback = () => {
      void selectedCloneGender().then((g) => {
        if (g) {
          opts.voiceGender = g;
          opts.catalogVoice = fallbackCatalogVoice(opts.locale, g);
        }
        void defaultVoice();
      }, () => { void defaultVoice(); });
    };
    cloneClipUrl(opts.locale, text, voice).then((url) => {
      if (finished || _epoch !== myEpoch) return;
      if (!url) { fallback(); return; }
      playCloneClip(url, opts, done, myEpoch).then((ok) => {
        if (!ok && !finished && _epoch === myEpoch) fallback();
      });
    }).catch(() => { if (!finished && _epoch === myEpoch) fallback(); });
  }, () => { void defaultVoice(); });
}

// Play one pre-rendered clip. Resolves true once it is playing (or was cancelled), false if it never started.
function playCloneClip(url: string, opts: SpeakOptions, done: () => void, myEpoch: number): Promise<boolean> {
  stopServerAudio();
  if (_epoch !== myEpoch) return Promise.resolve(true);
  const audio = new Audio(url);
  _currentAudio = audio;
  if (opts.rate && opts.rate > 0) audio.playbackRate = Math.max(0.5, Math.min(2, opts.rate));
  return new Promise<boolean>((resolve) => {
    let started = false;
    const release = () => { if (_currentAudio === audio) _currentAudio = null; };
    audio.onplaying = () => { started = true; resolve(true); };
    audio.onended = () => { release(); done(); };
    audio.onerror = () => { release(); if (started) done(); else resolve(false); };
    audio.play().catch(() => { release(); if (!started) resolve(false); });
  });
}

// On-device Web Speech narration (the natural-voice fallback).
function speakBrowser(text: string, opts: SpeakOptions, done: () => void, myEpoch: number): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    done();
    return;
  }
  if (_epoch !== myEpoch) return;   // cancelled between fetch fallback and here
  const synth = window.speechSynthesis;
  // Prefer the picked accent (voiceLocale) so the accent selector changes the
  // on-device voice too; fall back to the content locale.
  const lang = narrationDeviceLang(opts.locale, opts.voiceLocale);
  const style = opts.voiceStyle ?? "standard";
  const prosody = prosodyForStyle(style);
  const persona = personaProsody(opts.persona);
  const voice = pickVoice(synth.getVoices(), lang, style, opts.voiceGender);
  const chunks = splitForSpeech(text);

  if (!chunks.length) {
    done();
    return;
  }
  // Persona shapes the delivery on top of the narration style's base prosody.
  const rate = _clamp((opts.rate ?? prosody.rate) * persona.rate, 0.5, 2);
  const pitch = _clamp((opts.pitch ?? prosody.pitch) * persona.pitch, 0, 2);
  const finish = () => { stopSpeechKeepAlive(); done(); };
  chunks.forEach((chunk, i) => {
    const u = new SpeechSynthesisUtterance(chunk);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = rate;
    u.pitch = pitch;
    if (i === chunks.length - 1) u.onend = finish; // resolve after the last chunk
    u.onerror = finish;                            // and on cancel/error (once)
    synth.speak(u);
  });
  // Keep the engine alive past Chrome's ~15s auto-stop for the full queue.
  startSpeechKeepAlive();
}
