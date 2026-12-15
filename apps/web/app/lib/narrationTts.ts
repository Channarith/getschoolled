// Apply unified voice/instructor prefs before any narration (Drive, live room,
// lessons, class). Ensures neural TTS is configured and speak options match
// Settings / Drive voice pickers everywhere.

import { getTtsVoices, listStudents, SPEECH_URL, type StudentProfile, type VoiceGroup } from "./api";
import { DEFAULT_VOICE_ID, resolveSelectedVoice, selectedCloneGender } from "./cloneVoice";
import {
  configureServerTts, fallbackCatalogVoice, setServerInstructor, setServerTone, setServerVoice, type SpeakOptions,
} from "./tts";
import { getTone } from "./voiceTone";
import { getVoicePrefs, type VoiceGenderPref, type VoicePrefs } from "./voicePrefs";
import { prosodyForStyle, resolveEffectiveVoiceStyle } from "./voiceProfiles";

let voiceGroupsCache: VoiceGroup[] | null = null;

export async function loadVoiceCatalog(): Promise<VoiceGroup[]> {
  if (voiceGroupsCache !== null) return voiceGroupsCache;
  try {
    voiceGroupsCache = (await getTtsVoices()).groups;
  } catch {
    // Leave cache as null so the next call retries; setting it to [] (truthy)
    // would permanently suppress future retries even if the endpoint recovers.
    return [];
  }
  return voiceGroupsCache;
}

export function applyVoicePrefsToTts(prefs: VoicePrefs = getVoicePrefs()): void {
  configureServerTts(SPEECH_URL);
  setServerVoice(prefs.voiceId);
  setServerInstructor(prefs.instructorId);
  setServerTone(getTone());
}

export function accentFromPrefs(
  prefs: VoicePrefs,
  groups: VoiceGroup[],
): { voiceLocale: string; voiceGender: string } {
  const v = groups.flatMap((g) => g.voices).find((x) => x.id === prefs.voiceId);
  const voiceGender =
    prefs.voiceGender === "male" || prefs.voiceGender === "female"
      ? prefs.voiceGender
      : (v?.gender || "female");
  return { voiceLocale: v?.locale || "", voiceGender };
}

export type NarrationSpeakBase = Pick<
  SpeakOptions,
  "locale" | "voiceStyle" | "voiceLocale" | "voiceGender" | "persona" | "catalogVoice"
>;

/** Build speak options from saved voice/instructor prefs (+ optional student). */
export async function buildNarrationSpeakOptions(
  locale: string,
  student?: Partial<StudentProfile> | null,
): Promise<NarrationSpeakBase> {
  const prefs = getVoicePrefs();
  applyVoicePrefsToTts(prefs);
  const groups = await loadVoiceCatalog();
  const accent = accentFromPrefs(prefs, groups);
  let voiceGender = accent.voiceGender;
  let catalogVoice: string | undefined;
  const cloneId = await resolveSelectedVoice();
  if (cloneId && cloneId !== DEFAULT_VOICE_ID) {
    const g = await selectedCloneGender();
    if (g) {
      voiceGender = g;
      catalogVoice = fallbackCatalogVoice(locale, g) || undefined;
    }
  }
  const voiceStyle = resolveEffectiveVoiceStyle(prefs.instructorId, student);
  return {
    locale,
    voiceStyle,
    voiceLocale: accent.voiceLocale || undefined,
    voiceGender: voiceGender || undefined,
    persona: prefs.instructorId || undefined,
    catalogVoice,
  };
}

/** Fetch the signed-in learner profile for internal auto prosody (best-effort). */
export async function fetchStudentForVoice(): Promise<StudentProfile | null> {
  try {
    return (await listStudents()).students[0] ?? null;
  } catch {
    return null;
  }
}

export function prosodyRateMultiplier(voiceStyle: ReturnType<typeof resolveEffectiveVoiceStyle>): number {
  return prosodyForStyle(voiceStyle).rate;
}

export type { VoiceGenderPref, VoicePrefs };
