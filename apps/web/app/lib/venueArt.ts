/**
 * Night landmark art for a teaching language.
 * One scene is reused for every lesson and every 1:1 session in that language.
 * Driving and food-safety courses use the same country with that course's theme.
 * The UI must not print the place name.
 */

export type VenueTheme = "lesson" | "driving" | "food-safety";

const NIGHT = "/venues/night";

/** Locales that have a generated night plate. Tagalog is intentionally absent. */
const VENUE_LOCALES = new Set([
  "en", "en-gb", "en-au", "en-sg",
  "es", "fr", "de", "it", "pt", "nl", "pl", "ru", "uk",
  "tr", "ar", "he", "hi", "bn", "ur", "fa", "zh", "yue", "ja", "ko",
  "vi", "th", "id", "sw", "el", "cs", "km",
]);

/** Filename key for a locale. English regions and Cantonese stay distinct. */
export function venueLocaleKey(locale: string | null | undefined): string {
  const code = (locale || "").trim().toLowerCase().replace(/_/g, "-");
  if (!code) return "en";
  if (code === "en-gb" || code.startsWith("en-gb") || code === "en-uk") return "en-gb";
  if (code === "en-au" || code.startsWith("en-au")) return "en-au";
  if (code === "en-sg" || code.startsWith("en-sg") || code === "singlish") return "en-sg";
  if (
    code === "yue"
    || code.startsWith("yue-")
    || code === "cantonese"
    || code === "zh-hk"
    || code.startsWith("zh-hk")
    || code === "zh-mo"
    || code.startsWith("zh-mo")
  ) {
    return "yue";
  }
  const base = code.split("-")[0];
  if (VENUE_LOCALES.has(base)) return base;
  return "en";
}

/** Driving and food-safety courses use their themed plate; every other course uses the country scene. */
export function venueThemeForCourse(courseId: string | null | undefined): VenueTheme {
  const id = (courseId || "").trim().toLowerCase();
  if (!id) return "lesson";
  if (id.includes("food")) return "food-safety";
  if (
    id.includes("driver")
    || id.includes("driving")
    || id.includes("on-the-go")
    || id.includes("onthego")
    || id.includes("dmv")
  ) {
    return "driving";
  }
  return "lesson";
}

export function venueArt(
  locale: string | null | undefined,
  theme: VenueTheme = "lesson",
): string {
  const key = venueLocaleKey(locale);
  const suffix = theme === "driving" ? "-driving" : theme === "food-safety" ? "-food" : "";
  return `${NIGHT}/${key}${suffix}.jpg`;
}

/** CSS `background` value: the night plate under a light navy scrim. */
export function venueBackground(
  locale: string | null | undefined,
  theme: VenueTheme = "lesson",
): string {
  const src = venueArt(locale, theme);
  return `linear-gradient(180deg, rgba(10,22,40,0.28), rgba(11,16,32,0.55)), url("${src}") center / cover no-repeat`;
}
