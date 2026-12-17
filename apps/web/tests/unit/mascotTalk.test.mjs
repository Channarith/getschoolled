import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LANGUAGE_ALPHABETS,
  TALK_LANGUAGES,
  TALK_FPS,
  TALK_FRAME_COUNT,
  TALK_FRAME_PEAK,
  TALK_SPRITE_IDS,
  alphabetFor,
  phonesForLetter,
  spriteForLetter,
  talkPhones,
  talkSheetSrc,
  talkSpriteSrc,
  talkSpritesFor,
  talkTimeline,
} from "../../app/lib/mascotTalk.ts";

const PLATFORM_LANGUAGES = [
  "en", "es", "fr", "de", "it", "pt", "nl", "pl", "ru", "uk",
  "tr", "ar", "he", "hi", "bn", "ur", "fa", "zh", "ja", "ko",
  "vi", "th", "id", "sw", "el", "cs", "km",
];

test("every supported language has an alphabet of talking letters", () => {
  assert.deepEqual([...TALK_LANGUAGES], PLATFORM_LANGUAGES);
  for (const code of TALK_LANGUAGES) {
    const letters = LANGUAGE_ALPHABETS[code];
    assert.ok(letters && letters.length > 0, `${code} alphabet is empty`);
    const seen = new Set();
    for (const ch of letters) {
      assert.equal(seen.has(ch), false, `${code} repeats ${ch}`);
      seen.add(ch);
      const sprite = spriteForLetter(code, ch);
      assert.ok(TALK_SPRITE_IDS.includes(sprite), `${code} ${ch} -> ${sprite}`);
      if (sprite === "rest" && ch !== "ъ" && ch !== "ь") {
        assert.fail(`${code} ${ch} has no mouth`);
      }
    }
  }
});

test("latin mouths match the letter being spoken", () => {
  assert.equal(spriteForLetter("en", "A"), "aa");
  assert.equal(spriteForLetter("en", "e"), "ee");
  assert.equal(spriteForLetter("en", "o"), "oo");
  assert.equal(spriteForLetter("en", "u"), "uu");
  assert.equal(spriteForLetter("en", "m"), "mbp");
  assert.equal(spriteForLetter("en", "f"), "fv");
  assert.equal(spriteForLetter("en", "l"), "l");
  assert.equal(spriteForLetter("en", "s"), "ss");
  assert.equal(spriteForLetter("en", "z"), "ss");
  assert.equal(talkSpritesFor("en", "Sala!").join(","), "ss,aa,l,aa");
});

test("kana, hangul, and pinyin pick a mouth", () => {
  assert.equal(spriteForLetter("ja", "あ"), "aa");
  assert.equal(spriteForLetter("ja", "い"), "ee");
  assert.equal(spriteForLetter("ja", "う"), "uu");
  assert.equal(spriteForLetter("ja", "え"), "eh");
  assert.equal(spriteForLetter("ja", "お"), "oo");
  assert.equal(spriteForLetter("ja", "よ"), "oo");
  assert.equal(spriteForLetter("ko", "ㅁ"), "mbp");
  assert.equal(spriteForLetter("zh", "ü"), "eu");
  assert.equal(spriteForLetter("zh", "s"), "ss");
  assert.equal(spriteForLetter("el", "θ"), "th");
  assert.equal(spriteForLetter("ar", "ث"), "th");
  assert.equal(spriteForLetter("ru", "ш"), "sh");
  assert.equal(spriteForLetter("ko", "ㅅ"), "ss");
  assert.equal(talkSpriteSrc("aa"), "/mascots/talk/aa.png");
  assert.equal(talkSpriteSrc("ss"), "/mascots/talk/ss.png");
  assert.equal(talkSpriteSrc("th"), "/mascots/talk/th.png");
  assert.equal(alphabetFor("km").includes("ក"), true);
  const dir = join(dirname(fileURLToPath(import.meta.url)), "../../public/mascots/talk");
  for (const id of TALK_SPRITE_IDS) {
    assert.equal(existsSync(join(dir, `${id}.png`)), true, `${id}.png`);
    assert.equal(existsSync(join(dir, "mouths", `${id}.webp`)), true, talkSheetSrc(id));
  }
});

test("syllables and digraphs expand, and speech is a 30fps timeline", () => {
  assert.deepEqual(phonesForLetter("ja", "か"), ["kk", "aa"]);
  assert.deepEqual(phonesForLetter("ja", "し"), ["sh", "ee"]);
  assert.deepEqual(phonesForLetter("hi", "क"), ["kk", "uh"]);
  assert.deepEqual(talkPhones("en", "ship"), ["sh", "ee", "mbp"]);
  assert.deepEqual(talkPhones("en", "Sala"), ["ss", "aa", "l", "aa"]);
  assert.equal(spriteForLetter("es", "j"), "kh");
  assert.equal(spriteForLetter("fr", "u"), "eu");
  assert.equal(spriteForLetter("de", "w"), "fv");
  assert.equal(spriteForLetter("en", "r"), "rr");
  assert.equal(spriteForLetter("es", "r"), "tr");
  const frames = talkTimeline("en", "Sala");
  assert.equal(TALK_FPS, 30);
  assert.equal(TALK_FRAME_COUNT, 12);
  assert.ok(frames.length >= 24, `Sala timeline ${frames.length}`);
  for (const frame of frames) {
    assert.ok(frame.frame >= 0 && frame.frame <= TALK_FRAME_PEAK, `${frame.sprite} ${frame.frame}`);
    assert.ok(TALK_SPRITE_IDS.includes(frame.sprite));
  }
  assert.equal(frames.some((frame) => frame.sprite === "ss" && frame.frame === TALK_FRAME_PEAK), true);
  assert.equal(frames.some((frame) => frame.sprite === "aa" && frame.frame === TALK_FRAME_PEAK), true);
});
