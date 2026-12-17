// Lightweight i18n for the AI Classroom web app.
//
// Mirrors the mobile i18n in apps/mobile/src/i18n: a `LocaleProvider`
// at the root + a `useT()` hook in screens. No i18next / react-intl;
// the dictionary lives in `i18n-strings.ts` and `t(key, vars)` does
// {placeholder} substitution with English fallback for partial
// translations.
//
// First-class locales:
//   en, es, fr, de, it, pt, ru, ar, hi, zh, ja, ko, vi, km.
//
// Why `vi` and `km` specifically: both are product requirements for families
// and language learners.
//
// Persistence: the language is stored in localStorage so a return visit lands
// in the same language without flicker. It is set by picking a VOICE (the one
// control; see voiceLanguage.ts), never by a separate language menu.

"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import {
  LANGUAGE_LIST,
  LOCALES,
  RTL_LOCALES,
  STRINGS,
  type Locale,
} from "./i18n-strings";
import { getMe, getToken, setAccountLanguage } from "./api";
import { englishVariety, englishVoiceForLocale, varyEnglish } from "./englishVariety";
import { catalogVoiceForLanguage, chooseProfileLocale, initialLocale, localeFromVoiceId, sameFamily, uiLocaleForVoiceLocale } from "./voiceLanguage";
import { setServerVoice } from "./tts";
import { setTrainingLocale, trainingLocaleFromUi } from "./trainingLocale";
import { getVoicePrefs, setVoicePrefs } from "./voicePrefs";
import { explicitEdgeVoice } from "./cloneVoice";

const DEFAULT_LOCALE: Locale = "en";
const STORAGE_KEY = "aiclassroom.locale.v1";

function isSupported(code: string): code is Locale {
  return (LOCALES as readonly string[]).includes(code);
}

/** The browser's own language as a supported locale ("" when none): zh-HK / yue is Cantonese, other zh tags stay Mandarin. */
function browserLocale(): Locale | "" {
  const tags = (navigator.languages || [navigator.language || ""]).map((c) =>
    (c || "").toLowerCase().replace(/_/g, "-"),
  );
  for (const tag of tags) {
    if (
      tag === "yue" || tag.startsWith("yue-") ||
      tag === "zh-hk" || tag.startsWith("zh-hk") ||
      tag === "zh-mo" || tag.startsWith("zh-mo")
    ) return "yue";
    const variety = englishVariety(tag);
    if (variety && isSupported(variety)) return variety;
    const base = tag.split("-")[0];
    if (isSupported(base)) return base;
  }
  return "";
}

// The language follows the VOICE (there is no separate language setting): a voice the visitor picked on purpose decides it, then a
// stored language from an older release, then the browser's language. Older keys keep being read, so nobody's language is lost.
export function detectInitialLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  let stored = "";
  let edgeVoiceId = "";
  try {
    stored = window.localStorage.getItem(STORAGE_KEY) || "";
    edgeVoiceId = explicitEdgeVoice();
  } catch {
    /* localStorage may be blocked in private mode */
  }
  return initialLocale({
    storedLocale: stored, edgeVoiceId, browserLocale: browserLocale(), supported: LOCALES, fallback: DEFAULT_LOCALE,
  }) as Locale;
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_m, k) =>
    Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : `{${k}}`,
  );
}

export function translateWith(locale: Locale, key: string,
                              vars?: Record<string, string | number>): string {
  const order: Locale[] = locale === "yue"
    ? ["yue", "zh", DEFAULT_LOCALE]
    : [locale, DEFAULT_LOCALE];
  let tpl = key;
  let used = "";
  for (const code of order) {
    const line = STRINGS[code]?.[key];
    if (line) { tpl = line; used = code; break; }
  }
  if (used !== locale) tpl = varyEnglish(tpl, locale);
  return interpolate(tpl, vars);
}

type LocaleContextValue = {
  locale: Locale;
  isRTL: boolean;
  setLocale: (next: Locale) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
  languages: typeof LANGUAGE_LIST;
};

const LocaleContext = createContext<LocaleContextValue>({
  locale: DEFAULT_LOCALE,
  isRTL: false,
  setLocale: () => {},
  t: (key, vars) => translateWith(DEFAULT_LOCALE, key, vars),
  languages: LANGUAGE_LIST,
});

function followEnglishVoice(locale: string) {
  if (typeof window === "undefined") return;
  const prefs = getVoicePrefs();
  const english = englishVoiceForLocale(locale, prefs.voiceId);
  const male = prefs.voiceGender === "male" || prefs.voiceId.endsWith("_m");
  const voiceId = english || catalogVoiceForLanguage(locale, prefs.voiceId, male);
  if (voiceId && voiceId !== prefs.voiceId) {
    setVoicePrefs({ voiceId });
    setServerVoice(voiceId);
  }
}

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  // SSR renders with the default; the effect below swaps to the user's
  // pick once we have access to localStorage / navigator.
  const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);

  useEffect(() => {
    const initial = detectInitialLocale();
    if (initial !== locale) setLocaleState(initial);
    followEnglishVoice(initial);
    // intentionally only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The profile voice's language wins over a stale browser locale. An explicit
  // saved voice (edge id) still wins over the account. Same-language accents
  // such as en-GB stay when the account only stored "en".
  const adoptedRef = useRef(false);
  const profileTicket = useRef(0);
  useEffect(() => {
    if (adoptedRef.current || typeof window === "undefined" || !getToken()) return;
    adoptedRef.current = true;
    const ticket = ++profileTicket.current;
    let alive = true;
    void getMe()
      .then((acct) => {
        if (!alive || ticket !== profileTicket.current) return;
        let stored = "";
        try { stored = window.localStorage.getItem(STORAGE_KEY) || ""; } catch { /* ignore */ }
        const edgeId = explicitEdgeVoice();
        const next = chooseProfileLocale({
          edgeLocale: edgeId ? localeFromVoiceId(edgeId) : "",
          accountLanguage: acct.preferred_language || "",
          storedLocale: stored,
          supported: LOCALES,
        });
        if (!next || !isSupported(next)) return;
        setLocaleState(next);
        followEnglishVoice(next);
        try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
        setTrainingLocale(trainingLocaleFromUi(next));
        const accountNow = uiLocaleForVoiceLocale(acct.preferred_language || "", LOCALES);
        if (edgeId && !sameFamily(accountNow, next)) {
          void setAccountLanguage(next).catch(() => { /* offline */ });
        }
      })
      .catch(() => { /* signed out / offline: keep the device locale */ });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
      document.documentElement.dir = RTL_LOCALES.has(locale) ? "rtl" : "ltr";
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    if (!isSupported(next)) return;
    profileTicket.current += 1;
    setLocaleState(next);
    try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
    // Drive Mode / audio lessons follow the same profile language — one picker.
    setTrainingLocale(trainingLocaleFromUi(next));
    followEnglishVoice(next);
    // Persist to the profile (best-effort) so the choice follows the learner to
    // their other devices and the AI teacher answers in this language.
    if (typeof window !== "undefined" && getToken()) {
      adoptedRef.current = true; // our own pick — don't let the adopt effect fight it
      void setAccountLanguage(next).catch(() => { /* offline / guest: keep local */ });
    }
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => translateWith(locale, key, vars),
    [locale],
  );

  const value = useMemo<LocaleContextValue>(() => ({
    locale, isRTL: RTL_LOCALES.has(locale), setLocale, t, languages: LANGUAGE_LIST,
  }), [locale, setLocale, t]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useT() {
  return useContext(LocaleContext);
}

export { LANGUAGE_LIST, LOCALES };
export type { Locale };
