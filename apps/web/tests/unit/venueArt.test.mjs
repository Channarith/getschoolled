import test from "node:test";
import assert from "node:assert/strict";

import { venueArt, venueLocaleKey } from "../../app/lib/venueArt.ts";

const KEYS = [
  "en", "en-gb", "en-au", "en-sg",
  "es", "fr", "de", "it", "pt", "nl", "pl", "ru", "uk",
  "tr", "ar", "he", "hi", "bn", "ur", "fa", "zh", "yue", "ja", "ko",
  "vi", "th", "id", "sw", "el", "cs", "km",
];

test("each class language has its own night location plate", () => {
  const paths = KEYS.map((key) => venueArt(key));
  assert.deepEqual(paths, KEYS.map((key) => `/venues/night/${key}.jpg`));
  assert.equal(new Set(paths).size, KEYS.length);
  assert.equal(venueArt("zh-HK"), "/venues/night/yue.jpg");
  assert.equal(venueArt("en-AU"), "/venues/night/en-au.jpg");
  assert.equal(venueArt("en-GB"), "/venues/night/en-gb.jpg");
  assert.equal(venueArt("km", "driving"), "/venues/night/km-driving.jpg");
  assert.equal(venueArt("es", "food-safety"), "/venues/night/es-food.jpg");
});

test("tagalog is not given its own plate", () => {
  assert.equal(venueLocaleKey("tl"), "en");
  assert.equal(venueArt("tl"), "/venues/night/en.jpg");
});
