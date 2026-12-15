// Helpers for the single voice list (home footer and Settings). Mirrors apps/web/app/lib/voicePicker.ts so the app and the site list the same voices.
import type { VoiceGroup } from "./api";

/** The name in the voice menu. Wei Miao is shown as Wei. */
function menuName(id: string, label: string): string {
  if (id === "wei" || id === "wei-miao") return "Wei";
  return label;
}

/** Voice name without the accent prefix, e.g. "New York — Guy (M)" -> "Guy (M)". */
function voiceName(label: string): string {
  const parts = label.split("—");
  return (parts[parts.length - 1] || label).trim();
}

/** "Ava (F)" stays; "Channarith (English)" drops the language parenthesis. Then the language is added once. */
function withLanguage(name: string, language: string): string {
  const bare = name.replace(/\s*\((?!F\)|M\))[^)]*\)\s*$/i, "").trim();
  return `${bare || name} · ${language}`;
}

/**
 * One option per real audio voice. The catalog lists some voices several times under regional labels
 * ("New York — Guy" and "American — Guy" are the same neural voice). The first row for each locale + voice name is kept,
 * plus whichever voice is already saved so a saved choice never vanishes.
 */
export function distinctVoiceGroups(groups: VoiceGroup[], savedId = ""): VoiceGroup[] {
  const seen = new Set<string>();
  const out: VoiceGroup[] = [];
  for (const g of groups) {
    const voices = g.voices.filter((v) => {
      const key = `${v.locale}|${voiceName(v.label)}`;
      if (v.id === savedId) {
        seen.add(key);
        return true;
      }
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (voices.length) out.push({ ...g, voices });
  }
  return out;
}

/** Language code the clips are stored under for a UI locale (Cantonese is "yue", everything else its primary subtag). */
export function clipLangForLocale(locale: string): string {
  const l = (locale || "en").toLowerCase().replace("_", "-");
  if (l === "yue" || l.startsWith("yue-") || l.startsWith("zh-hk") || l.startsWith("zh-mo")) return "yue";
  return l.split("-")[0];
}

export function customVoiceLabel(name: string, lang: string, uiLocale: string): string {
  let language = lang;
  try {
    language = new Intl.DisplayNames([uiLocale || "en"], { type: "language" }).of(lang) || lang;
  } catch { /* unknown code or no Intl.DisplayNames on this engine: show the code */ }
  return `${name} (${language}) · AI-generated voice`;
}

export const CUSTOM_PREFIX = "clone:";

/** Option keys: "clone:<id>" (a company or designed voice), "auto:<language>" (the Salane Voice for that language), else a catalog voice id. */
export const AUTO_PREFIX = "auto:";

export type VoiceOption = { key: string; label: string; header?: boolean; locale?: string };
/** One language of the picker: its header, the English name (for search) and its options (never includes the header row). */
export type VoiceOptionGroup = { key: string; label: string; english: string; options: VoiceOption[] };
export type PickerClone = {
  id: string; label: string; name?: string; primary_lang?: string; langs?: string[];
  default?: boolean; active?: boolean; kind?: string;
};

/** Languages Channarith and Wei are offered in. Same list as the website picker. */
export const COMPANY_VOICE_LANGS = [
  "en", "zh", "es", "fr", "km", "yue", "nl", "de", "ja", "tl",
  "it", "pt", "ru", "ar", "hi", "ko", "vi", "pl", "uk", "tr",
  "he", "bn", "ur", "fa", "th", "id", "sw", "el", "cs",
] as const;

const COMPANY_VOICE_IDS = new Set(["channarith", "wei", "wei-miao"]);

/** Group keys this voice appears in. The recorded language is first. */
export function voiceListingLangs(c: PickerClone, extra: readonly string[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (lang: string) => {
    const key = groupKeyForVoice(lang);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(key);
  };
  push(c.primary_lang || "en");
  const more = COMPANY_VOICE_IDS.has(c.id) ? [...COMPANY_VOICE_LANGS, ...(c.langs || []), ...extra] : [...(c.langs || []), ...extra];
  for (const lang of more) push(lang);
  return out;
}

/** "clone:wei" for the voice's own language, "clone:wei@zh" when the same voice is listed under another. */
export function cloneOptionKey(id: string, lang: string, home: string): string {
  return lang === home ? `${CUSTOM_PREFIX}${id}` : `${CUSTOM_PREFIX}${id}@${lang}`;
}

/** Split a picker key into the voice id and the language group it was chosen from. */
export function parseCloneOption(value: string): { id: string; lang: string } {
  if (!value.startsWith(CUSTOM_PREFIX)) return { id: "", lang: "" };
  const raw = value.slice(CUSTOM_PREFIX.length);
  const at = raw.lastIndexOf("@");
  if (at <= 0) return { id: raw, lang: "" };
  return { id: raw.slice(0, at), lang: raw.slice(at + 1) };
}

/** Same rule as languageFamily() in voiceLanguage.ts (a test keeps the two equal): "zh-HK" and "yue" are Cantonese, else the primary subtag. */
export function groupKeyForVoice(locale: string): string {
  const l = (locale || "").toLowerCase().replace(/_/g, "-");
  if (l === "yue" || l.startsWith("yue-") || l === "zh-hk" || l.startsWith("zh-hk") || l === "zh-mo" || l.startsWith("zh-mo")) return "yue";
  if (l === "singlish") return "en";
  return l.split("-")[0];
}

function displayName(code: string, inLocale: string): string {
  try {
    const n = new Intl.DisplayNames([inLocale], { type: "language" }).of(code);
    if (n && n !== code) return n;
  } catch { /* unknown code or no Intl.DisplayNames on this engine */ }
  return "";
}

export function englishLanguageName(code: string): string {
  return displayName(code, "en") || code;
}

function stripMarks(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Every voice in one list, grouped by the language that voice speaks. English opens with Sage (or the Salane Voice).
 * Every other row is a named voice labeled with its language. There is no language-only choice.
 */
export function buildVoiceGroups(args: {
  groups: VoiceGroup[]; clones: PickerClone[]; savedVoiceId?: string; salaneLabel?: string; hasDefault?: boolean; nativeNames?: Record<string, string>;
}): VoiceOptionGroup[] {
  const { groups, clones, savedVoiceId = "", salaneLabel = "Salane Voice", hasDefault = false, nativeNames = {} } = args;
  const by = new Map<string, VoiceOptionGroup>();
  const group = (key: string): VoiceOptionGroup => {
    let g = by.get(key);
    if (!g) {
      const english = englishLanguageName(key);
      g = { key, label: nativeNames[key] || displayName(key, key) || english, english, options: [] };
      by.set(key, g);
    }
    return g;
  };
  for (const v of distinctVoiceGroups(groups, savedVoiceId).flatMap((g) => g.voices)) {
    const g = group(groupKeyForVoice(v.locale || v.language));
    g.options.push({ key: v.id, label: withLanguage(voiceName(v.label), g.label), locale: v.locale });
  }
  const catalogKeys = [...by.keys()];
  const weiListed = clones.some((c) => c.id === "wei" && c.active !== false);
  for (const c of clones) {
    if (c.active === false || (c.default && hasDefault)) continue;   // Sage is the English group's first entry, not a second copy
    if (c.id === "wei-miao" && weiListed) continue;   // one Wei row; English clips still resolve through wei-miao
    const name = c.kind === "stock" ? (c.name || c.label) : menuName(c.id, c.label);
    const langs = voiceListingLangs(c, catalogKeys);
    const home = langs[0] || "en";
    for (const key of langs) {
      const g = group(key);
      const option = { key: cloneOptionKey(c.id, key, home), label: withLanguage(name, g.label), locale: key };
      if (key === home) g.options.unshift(option);
      else g.options.push(option);
    }
  }
  const english = group("en");   // English always exists: it carries Sage even when the catalog is offline
  english.options.unshift({
    key: `${AUTO_PREFIX}en`,
    label: withLanguage(hasDefault && /sage/i.test(salaneLabel) ? "Sage" : salaneLabel, english.label),
    locale: "en",
  });
  return [...by.values()].sort((a, b) => (a.key === "en" ? -1 : b.key === "en" ? 1 : a.english.localeCompare(b.english)));
}

/** Narrow the list by a search box (option text, the language's own and English names, the locale code); the selected option always stays. */
export function filterVoiceGroups(groups: VoiceOptionGroup[], query: string, keepKey = ""): VoiceOptionGroup[] {
  const q = stripMarks(query.trim());
  if (!q) return groups;
  const out: VoiceOptionGroup[] = [];
  for (const g of groups) {
    const headMatch = [g.label, g.english, g.key].some((x) => stripMarks(x).includes(q));
    const options = g.options.filter((o) => o.key === keepKey || headMatch || stripMarks(`${o.label} ${o.locale || ""}`).includes(q));
    if (options.length) out.push({ ...g, options });
  }
  return out;
}

/** The rows the dropdown shows: each language's header, then its options. */
export function flattenVoiceGroups(groups: VoiceOptionGroup[]): VoiceOption[] {
  return groups.flatMap((g) => [{ key: `hdr:${g.key}`, label: g.label, header: true }, ...g.options]);
}

/** The option that is selected: the picked voice, else the first voice that speaks the current language, else Sage. */
export function selectedVoiceKey(args: { cloneId: string; cloneListed: boolean; savedVoiceId: string; locale: string; groups: VoiceOptionGroup[] }): string {
  const { cloneId, cloneListed, savedVoiceId, locale, groups } = args;
  if (cloneId && cloneListed) {
    const listed = cloneId === "wei-miao" && groups.some((g) => g.options.some((o) => o.key === `${CUSTOM_PREFIX}wei` || o.key.startsWith(`${CUSTOM_PREFIX}wei@`)))
      ? "wei"
      : cloneId;
    const family = groupKeyForVoice(locale);
    const suffixed = `${CUSTOM_PREFIX}${listed}@${family}`;
    if (groups.some((g) => g.options.some((o) => o.key === suffixed))) return suffixed;
    return `${CUSTOM_PREFIX}${listed}`;
  }
  if (savedVoiceId) return savedVoiceId;
  const match = groups.find((g) => g.key === groupKeyForVoice(locale));
  if (match?.options[0]) return match.options[0].key;
  return groups.find((g) => g.key === "en")?.options[0]?.key || `${AUTO_PREFIX}en`;
}
