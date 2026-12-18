// Pure parsing for Drive Mode hands-free voice.
//
// Drive Mode keeps the mic ALWAYS listening (no button). To avoid the spoken
// narration (which the mic also hears) triggering false questions, we act only
// on utterances that contain the wake word ("Hey Sala" / "Salareen" / "Sala").
// Once activated we treat the rest of the utterance — or the next one — as a
// command or a question. This module is pure so it can be unit-tested.

export type DriveCommand =
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "repeat" }
  | { kind: "question"; text: string }
  | { kind: "none" };

// Wake word: "hey sala", "hey salareen", "salareen", or bare "sala".
const WAKE_RE = /\b(hey\s+sala(?:reen)?|salareen|sala)\b/i;

export function hasWakeWord(text: string): boolean {
  return WAKE_RE.test(text || "");
}

export function stripWakeWords(text: string): string {
  return (text || "")
    .replace(/\bhey\s+sala(?:reen)?\b/gi, "")
    .replace(/\bsalareen\b/gi, "")
    .replace(/\bsala\b/gi, "")
    .trim();
}

/** Default silence before auto-submit; overridden by ``ux.voice_pause_submit_ms``. */
export const DEFAULT_VOICE_PAUSE_SUBMIT_MS = 4500;

/** Clamp the admin-tunable pause-to-submit delay (ms). */
export function normalizeVoicePauseSubmitMs(
  value: unknown,
  fallback = DEFAULT_VOICE_PAUSE_SUBMIT_MS,
): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(500, Math.min(15000, Math.round(n)));
}

export type VoicePauseSubmitter = {
  /** Reset for a new mic session. */
  reset: () => void;
  /** Cancel a pending auto-submit without submitting. */
  cancelPending: () => void;
  /** Schedule auto-submit after the learner pauses (updates debounce). */
  updateTranscript: (text: string) => void;
  /** Submit immediately when recognition ends with captured text. */
  flush: () => void;
};

/** Debounced submit after the learner stops speaking for ``delayMs``. */
export function createVoicePauseSubmitter(
  delayMs: number,
  onSubmit: (text: string) => void,
): VoicePauseSubmitter {
  let pending = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let submitted = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const doSubmit = () => {
    if (submitted) return;
    const text = pending.trim();
    if (!text) return;
    submitted = true;
    clearTimer();
    onSubmit(text);
  };

  return {
    reset() {
      pending = "";
      submitted = false;
      clearTimer();
    },
    cancelPending() {
      clearTimer();
    },
    updateTranscript(text: string) {
      pending = (text || "").trim();
      if (!pending || submitted) return;
      clearTimer();
      timer = setTimeout(doSubmit, delayMs);
    },
    flush() {
      doSubmit();
    },
  };
}

/**
 * If `text` contains the wake word, return the content AFTER it (may be empty
 * when the caller just said the wake word). Returns null when no wake word.
 */
export function extractAfterWake(text: string): string | null {
  const t = text || "";
  const m = WAKE_RE.exec(t);
  if (!m) return null;
  return t.slice(m.index + m[0].length).replace(/^[\s,.:;!?-]+/, "").trim();
}

// Interrogatives that start a real question.
const QUESTION_STARTERS =
  /^(what'?s?|why|how|when|where|who|whom|whose|which|can|could|would|will|do|does|did|is|are|am|should|shall|may|might|have|has|had|explain|define|describe|tell me|help me|i (?:don'?t|do not) (?:understand|get))\b/i;

/**
 * Is this utterance an actual QUESTION (vs a statement, filler, or noise)?
 * Used by always-listen mode to pause the course ONLY for questions.
 */
export function isQuestion(text: string): boolean {
  const t = (text || "").trim();
  if (!t) return false;
  if (t.endsWith("?")) return true;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;                       // single-word blips = noise
  if (QUESTION_STARTERS.test(t)) return true;
  return /\b(what|why|how|explain|meaning of|difference between|what does|how do|how does)\b/i.test(t);
}

function normalizeWords(text: string): string[] {
  return (text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Is the heard text most likely the spoken narration the mic picked up (echo),
 * rather than the user? True when the heard words overlap heavily with the
 * currently-narrated text — so the narration's own rhetorical questions don't
 * pause the course.
 */
export function isLikelyEcho(heard: string, narration: string): boolean {
  const h = normalizeWords(heard);
  if (h.length < 2) return false;
  const narrationSet = new Set(normalizeWords(narration));
  if (narrationSet.size === 0) return false;
  const overlap = h.filter((w) => narrationSet.has(w)).length / h.length;
  return overlap >= 0.6;
}

/** Classify a (wake-word-stripped) utterance into a command or a question. */
export function classifyCommand(text: string): DriveCommand {
  const lower = (text || "").toLowerCase().trim();
  if (!lower) return { kind: "none" };
  if (/\b(pause|stop|hold on|be quiet|quiet|shush|wait)\b/.test(lower)) return { kind: "pause" };
  if (/\b(resume|continue|carry on|keep going|unpause|play)\b/.test(lower)) return { kind: "resume" };
  if (/\b(next|skip(?:\s+ahead)?|move on|forward)\b/.test(lower)) return { kind: "next" };
  if (/\b(previous|go back|back up|last one|rewind)\b/.test(lower)) return { kind: "previous" };
  if (/\b(repeat|say that again|again|come again|one more time)\b/.test(lower)) return { kind: "repeat" };
  return { kind: "question", text: (text || "").trim() };
}

export type WakeParse = {
  /** The wake word was heard in this utterance. */
  activated: boolean;
  /** A command/question was present after the wake word (else await the next utterance). */
  command: DriveCommand;
};

/**
 * Parse an ambient final transcript while WAITING for the wake word.
 * - No wake word -> ignored (activated=false).
 * - Wake word only -> activated, command "none" (caller should await the question).
 * - Wake word + content -> activated, classified command/question.
 */
export function parseWakeUtterance(text: string): WakeParse {
  const after = extractAfterWake(text);
  if (after === null) return { activated: false, command: { kind: "none" } };
  if (!after) return { activated: true, command: { kind: "none" } };
  return { activated: true, command: classifyCommand(after) };
}

/**
 * Parse an utterance when we are ALREADY activated and awaiting the question
 * (wake word optional; strip it if the user repeated it).
 */
export function parseFollowUp(text: string): DriveCommand {
  const stripped = hasWakeWord(text) ? stripWakeWords(text) : (text || "").trim();
  return classifyCommand(stripped);
}

export type PlaybackCommand =
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "repeat" }
  | { kind: "restart" }
  | { kind: "faster" }
  | { kind: "slower" }
  | { kind: "speed"; rate: number };

export const MIN_PLAYBACK_RATE = 0.75;
export const MAX_PLAYBACK_RATE = 2;

export function clampPlaybackRate(rate: number): number {
  return Math.round(Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, rate)) * 100) / 100;
}

// Only short, command-shaped utterances count, so a question like "why does the
// brake pause the car?" is still a question for Sala.
export function parsePlaybackCommand(text: string): PlaybackCommand | null {
  const lower = (text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\.(?!\d)/g, " ").replace(/[^a-z0-9.\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!lower) return null;
  const words = lower.split(" ");
  if (words.length > 6 || /^(what|why|how|who|when|where|which|can|could|does|do|is|are)\b/.test(lower) && !/^(can|could) you\b/.test(lower)) return null;
  if (/^(que|por que|como|quien|quienes|cuando|donde|cual|cuales|cuanto|cuantos)\b/.test(lower)) return null;
  const body = lower.replace(/^(please |can you |could you |por favor )/, "").replace(/ (please|por favor)$/, "");
  const speed = body.match(/^(?:set )?(?:the )?(?:speed|playback)(?: to)? (\d(?:\.\d+)?)(?: ?x)?$/) || body.match(/^(\d(?:\.\d+)?) ?x$/);
  if (speed) return { kind: "speed", rate: clampPlaybackRate(Number(speed[1])) };
  if (/^(normal|regular|default) (speed|pace)$|^(speed|pace) (reset|normal)$/.test(body)) return { kind: "speed", rate: 1 };
  if (/^(speed up|faster|go faster|play faster|talk faster|speak faster)$/.test(body)) return { kind: "faster" };
  if (/^(slow down|slower|go slower|play slower|talk slower|speak slower)$/.test(body)) return { kind: "slower" };
  if (/^(pause|stop|hold on|hold up|wait|be quiet|quiet|shush)( the)?( course| lesson| audio)?$/.test(body)) return { kind: "pause" };
  if (/^(resume|continue|carry on|keep going|unpause|play|go on|start)( the)?( course| lesson| audio)?$/.test(body)) return { kind: "resume" };
  if (/^(start over|restart|from the top|from the beginning|begin again)( the)?( course| lesson)?$/.test(body)) return { kind: "restart" };
  if (/^(next|skip|skip ahead|skip this|next part|next section|next lesson|move on|go forward)$/.test(body)) return { kind: "next" };
  if (/^(previous|go back|back up|last part|previous part|rewind|go to the previous( part)?)$/.test(body)) return { kind: "previous" };
  if (/^(repeat|repeat that|say that again|again|come again|one more time|replay|replay that)$/.test(body)) return { kind: "repeat" };
  const esSpeed = body.match(/^(?:velocidad|ritmo)(?: a)? (\d(?:\.\d+)?)(?: ?x)?$/);
  if (esSpeed) return { kind: "speed", rate: clampPlaybackRate(Number(esSpeed[1])) };
  if (/^(velocidad|ritmo) normal$/.test(body)) return { kind: "speed", rate: 1 };
  if (/^(mas rapido|mas rapida|acelera|acelerar|habla mas rapido)$/.test(body)) return { kind: "faster" };
  if (/^(mas lento|mas lenta|mas despacio|despacio|habla mas despacio|baja la velocidad)$/.test(body)) return { kind: "slower" };
  if (/^(pausa|pausar|para|detente|alto|espera|silencio|callate)( el curso| la leccion| el audio)?$/.test(body)) return { kind: "pause" };
  if (/^(continua|continuar|sigue|seguir|reanuda|reanudar|reproduce)( el curso| la leccion| el audio)?$/.test(body)) return { kind: "resume" };
  if (/^(empieza de nuevo|empezar de nuevo|comienza de nuevo|desde el principio|reinicia|reiniciar|vuelve a empezar)( el curso| la leccion)?$/.test(body)) return { kind: "restart" };
  if (/^(siguiente|proximo|salta|saltar|avanza|siguiente parte|siguiente leccion)$/.test(body)) return { kind: "next" };
  if (/^(atras|anterior|vuelve|retrocede|retroceder|parte anterior)$/.test(body)) return { kind: "previous" };
  if (/^(repite|repetir|repite eso|repitelo|otra vez|de nuevo|dilo otra vez)$/.test(body)) return { kind: "repeat" };
  return null;
}

/** A playback command, with an optional "Sala" in front. Questions stay null. */
export function heardPlaybackCommand(text: string): PlaybackCommand | null {
  const raw = (text || "").trim();
  if (!raw) return null;
  const stripped = hasWakeWord(raw) ? stripWakeWords(raw) : raw;
  return parsePlaybackCommand(stripped) || parsePlaybackCommand(raw);
}
