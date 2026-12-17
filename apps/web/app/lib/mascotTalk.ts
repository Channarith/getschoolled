/**
 * Mouth sprites for the sandstone Sala mascot.
 *
 * Twenty-eight pronunciations cover the 27 platform alphabets. Letters that
 * share a sound share a sprite. A syllable letter (kana, or a Hindi consonant
 * with its inherent vowel) expands into more than one sprite. Each sprite is a
 * 12-frame strip, and the timeline steps one frame every 1/30s so the jaw
 * opens and closes instead of popping between poses.
 *
 * Chinese uses pinyin and Japanese uses kana, because those are the alphabets
 * those languages teach.
 *
 * Mouth box on the 386×900 rest pose (also the overlay in SalaTalkingMascot):
 * x 142, y 328, w 110, h 118.
 */

export const TALK_FPS = 30;
export const TALK_FRAME_COUNT = 12;
export const TALK_FRAME_PEAK = TALK_FRAME_COUNT - 1;

export const TALK_MOUTH_BOX = { x: 142, y: 328, w: 110, h: 118, canvasW: 386, canvasH: 900 } as const;

export const TALK_SPRITE_IDS = [
  "rest", "sil",
  "aa", "ae", "eh", "ee", "ih",
  "oo", "oh", "uu", "uh", "eu",
  "mbp", "fv", "th",
  "l", "td", "nn", "rr", "tr",
  "ss", "sh", "ch",
  "kk", "kh", "ng",
  "wy", "yy",
] as const;

export type TalkSpriteId = (typeof TALK_SPRITE_IDS)[number];

export type TalkFrame = { sprite: TalkSpriteId; frame: number };

export const TALK_LANGUAGES = [
  "en", "es", "fr", "de", "it", "pt", "nl", "pl", "ru", "uk",
  "tr", "ar", "he", "hi", "bn", "ur", "fa", "zh", "ja", "ko",
  "vi", "th", "id", "sw", "el", "cs", "km",
] as const;

export type TalkLanguage = (typeof TALK_LANGUAGES)[number];

const OPEN = new Set<TalkSpriteId>(["aa", "ae", "eh", "ee", "ih", "oo", "oh", "uu", "uh", "eu"]);

const BASE: Record<string, TalkSpriteId> = {};

function assign(chars: string, sprite: TalkSpriteId): void {
  for (const ch of chars) BASE[ch] = sprite;
}

assign("aáàâăãåɑāąä", "aa");
assign("æ", "ae");
assign("eéèêëěęē", "eh");
assign("iíìîïıīyýỳÿ", "ee");
assign("oóòôõőōơ", "oo");
assign("uúùûůűūư", "uu");
assign("üöœø", "eu");
assign("w", "wy");
assign("mbp", "mbp");
assign("fv", "fv");
assign("lł", "l");
assign("nñńň", "nn");
assign("dtďťđ", "td");
assign("szcçxß", "ss");
assign("šžśźżşș", "sh");
assign("čćj", "ch");
assign("kgq", "kk");
assign("hğ", "uh");
assign("rř", "rr");

assign("ая", "aa");
assign("эе", "eh");
assign("иыйії", "ee");
assign("є", "eh");
assign("оё", "oo");
assign("ую", "uu");
assign("бмп", "mbp");
assign("вф", "fv");
assign("дт", "td");
assign("лн", "l");
assign("н", "nn");
assign("жшщ", "sh");
assign("зс", "ss");
assign("цч", "ch");
assign("гкґ", "kk");
assign("х", "kh");
assign("р", "tr");
assign("ъь", "rest");

assign("α", "aa");
assign("εη", "eh");
assign("ιυ", "ee");
assign("οω", "oo");
assign("βφ", "fv");
assign("μπ", "mbp");
assign("δτ", "td");
assign("ν", "nn");
assign("λ", "l");
assign("θ", "th");
assign("ζσς", "ss");
assign("ξψ", "ss");
assign("γκ", "kk");
assign("χ", "kh");
assign("ρ", "tr");

assign("ءاأإآع", "aa");
assign("بت", "td");
assign("ب", "mbp");
assign("ثذظ", "th");
assign("ج", "ch");
assign("حخغ", "kh");
assign("دطض", "td");
assign("رز", "ss");
assign("ر", "tr");
assign("سص", "ss");
assign("ش", "sh");
assign("ف", "fv");
assign("قك", "kk");
assign("ل", "l");
assign("م", "mbp");
assign("ن", "nn");
assign("هة", "uh");
assign("و", "uu");
assign("يى", "ee");
assign("پ", "mbp");
assign("چ", "ch");
assign("ژ", "sh");
assign("گ", "kk");
assign("ٹڈ", "td");
assign("ڑ", "tr");
assign("ہ", "uh");
assign("ے", "eh");
assign("ًَ", "aa");
assign("ٍِ", "ee");
assign("ٌُ", "uu");
assign("ْ", "sil");

assign("אע", "aa");
assign("במםפ", "mbp");
assign("גדק", "kk");
assign("הו", "uh");
assign("ו", "uu");
assign("זס", "ss");
assign("חככך", "kh");
assign("טי", "ee");
assign("ט", "td");
assign("ל", "l");
assign("נן", "nn");
assign("צץ", "ch");
assign("ר", "tr");
assign("ש", "sh");
assign("ת", "td");
assign("ף", "fv");

assign("अ", "uh");
assign("आ", "aa");
assign("इई", "ee");
assign("उऊ", "uu");
assign("ए", "eh");
assign("ऐ", "ae");
assign("ओ", "oo");
assign("औ", "oh");
assign("कखगघ", "kk");
assign("ङ", "ng");
assign("चछजझ", "ch");
assign("ञ", "nn");
assign("टठडढ", "td");
assign("णन", "nn");
assign("तथदध", "td");
assign("पबभम", "mbp");
assign("फ", "fv");
assign("य", "yy");
assign("र", "tr");
assign("ल", "l");
assign("व", "wy");
assign("शष", "sh");
assign("स", "ss");
assign("ह", "uh");

assign("অ", "uh");
assign("আ", "aa");
assign("ইঈ", "ee");
assign("উঊ", "uu");
assign("এ", "eh");
assign("ঐ", "ae");
assign("ও", "oo");
assign("ঔ", "oh");
assign("কখগঘ", "kk");
assign("ঙ", "ng");
assign("চছজঝ", "ch");
assign("ঞ", "nn");
assign("টঠডঢ", "td");
assign("ণন", "nn");
assign("তথদধ", "td");
assign("পবভম", "mbp");
assign("ফ", "fv");
assign("য", "yy");
assign("র", "tr");
assign("ল", "l");
assign("শষ", "sh");
assign("স", "ss");
assign("হ", "uh");

assign("กขคฆฃฅ", "kk");
assign("ง", "ng");
assign("จฉชฌ", "ch");
assign("ซศษส", "ss");
assign("ญณน", "nn");
assign("ฎฏฐฑฒดตถทธ", "td");
assign("บปพภม", "mbp");
assign("ฝฟ", "fv");
assign("ย", "yy");
assign("ร", "tr");
assign("ลฬ", "l");
assign("ว", "wy");
assign("อ", "aa");
assign("ฮ", "uh");
assign("ะัาำ", "aa");
assign("ิี", "ee");
assign("ึื", "ih");
assign("ุู", "uu");
assign("เ", "eh");
assign("แ", "ae");
assign("โ", "oo");
assign("ใไ", "ae");

assign("កខគឃ", "kk");
assign("ង", "ng");
assign("ចឆជឈ", "ch");
assign("ញ", "nn");
assign("ដឋឌឍតថទធ", "td");
assign("ណន", "nn");
assign("បផពភម", "mbp");
assign("យ", "yy");
assign("រ", "tr");
assign("លឡ", "l");
assign("វ", "wy");
assign("សឝឞ", "ss");
assign("ហ", "uh");
assign("អ", "aa");
assign("ាឥឦ", "ee");
assign("ា", "aa");
assign("ឧឩឪូុួ", "uu");
assign("ឫឬឭឮ", "uh");
assign("ឯេ", "eh");
assign("ឰៃ", "ae");
assign("ឱឲឳោ", "oo");
assign("ិី", "ee");
assign("ឹឺ", "ih");
assign("ំ", "nn");

assign("ä", "eh");
assign("ą", "oh");
assign("ơư", "uh");
assign("ı", "ih");
assign("ř", "tr");
assign("ł", "wy");
assign("ة", "aa");
assign("ผ", "mbp");
assign("ห", "uh");

assign("ㄱㄲㅋ", "kk");
assign("ㅎ", "uh");
assign("ㄴ", "nn");
assign("ㄷㄸㅌ", "td");
assign("ㄹ", "l");
assign("ㅁㅂㅃㅍ", "mbp");
assign("ㅅㅆ", "ss");
assign("ㅈㅉㅊ", "ch");
assign("ㅇ", "ng");
assign("ㅏㅑ", "aa");
assign("ㅓㅕ", "uh");
assign("ㅐㅔㅒㅖ", "eh");
assign("ㅣ", "ee");
assign("ㅗㅛ", "oo");
assign("ㅜㅠ", "uu");
assign("ㅡ", "ih");
assign("ㅢ", "ee");

const KANA: Record<string, readonly TalkSpriteId[]> = {};
const KANA_VOWELS: TalkSpriteId[] = ["aa", "ee", "uu", "eh", "oo"];

function kanaRow(onset: TalkSpriteId | null, hira: string, kata: string): void {
  const hs = [...hira];
  const ks = [...kata];
  for (let i = 0; i < hs.length; i += 1) {
    const seq: TalkSpriteId[] = onset ? [onset, KANA_VOWELS[i]] : [KANA_VOWELS[i]];
    KANA[hs[i]] = seq;
    KANA[ks[i]] = seq;
  }
}

function kanaSet(chars: string, phones: readonly TalkSpriteId[]): void {
  for (const ch of chars) KANA[ch] = phones;
}

kanaRow(null, "あいうえお", "アイウエオ");
kanaRow("kk", "かきくけこ", "カキクケコ");
kanaRow("ss", "さしすせそ", "サシスセソ");
kanaRow("td", "たちつてと", "タチツテト");
kanaRow("nn", "なにぬねの", "ナニヌネノ");
kanaRow("uh", "はひふへほ", "ハヒフヘホ");
kanaRow("mbp", "まみむめも", "マミムメモ");
kanaRow("l", "らりるれろ", "ラリルレロ");
kanaRow("kk", "がぎぐげご", "ガギグゲゴ");
kanaRow("ss", "ざじずぜぞ", "ザジズゼゾ");
kanaRow("td", "だぢづでど", "ダヂヅデド");
kanaRow("mbp", "ばびぶべぼ", "バビブベボ");
kanaRow("mbp", "ぱぴぷぺぽ", "パピプペポ");
kanaSet("しシ", ["sh", "ee"]);
kanaSet("ちチ", ["ch", "ee"]);
kanaSet("つツ", ["ss", "uu"]);
kanaSet("ふフ", ["fv", "uu"]);
kanaSet("じジぢヂ", ["sh", "ee"]);
kanaSet("づヅ", ["ss", "uu"]);
kanaSet("やャゃヤ", ["aa"]);
kanaSet("ゆュゅユ", ["uu"]);
kanaSet("よョょヨ", ["oo"]);
kanaSet("わワゎヮ", ["wy", "aa"]);
kanaSet("をヲ", ["oo"]);
kanaSet("んン", ["nn"]);
kanaSet("っッ", ["sil", "sil"]);
kanaSet("ぁァ", ["aa"]);
kanaSet("ぃィ", ["ee"]);
kanaSet("ぅゥ", ["uu"]);
kanaSet("ぇェ", ["eh"]);
kanaSet("ぉォ", ["oo"]);

const JAMO: Record<string, readonly TalkSpriteId[]> = {
  "ㅘ": ["wy", "aa"],
  "ㅙ": ["wy", "eh"],
  "ㅚ": ["wy", "eh"],
  "ㅝ": ["wy", "uh"],
  "ㅞ": ["wy", "eh"],
  "ㅟ": ["wy", "ee"],
};

const INDIC_CONSONANT = new Set([
  ..."कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषस",
  ..."কখগঘঙচছজঝঞটঠডঢণতথদধনপফবভমযরলশষস",
]);

const VIRAMA = new Set(["्", "্"]);

const VOWEL_SIGN: Record<string, TalkSpriteId> = {
  "ा": "aa", "ि": "ee", "ी": "ee", "ु": "uu", "ू": "uu", "ृ": "ih",
  "े": "eh", "ै": "ae", "ो": "oo", "ौ": "oh", "ं": "nn", "ः": "uh", "ँ": "nn",
  "া": "aa", "ি": "ee", "ী": "ee", "ু": "uu", "ূ": "uu",
  "ে": "eh", "ৈ": "ae", "ো": "oo", "ৌ": "oh", "ং": "nn", "ঃ": "uh", "ঁ": "nn",
};

const PHONE_OVERRIDE: Partial<Record<TalkLanguage, Record<string, readonly TalkSpriteId[]>>> = {
  en: { e: ["ee"] },
  es: { j: ["kh"], r: ["tr"], h: ["uh"] },
  fr: { u: ["eu"], j: ["sh"], é: ["ee"] },
  de: { w: ["fv"], j: ["yy"], z: ["td", "ss"], v: ["fv"] },
  it: { r: ["tr"] },
  pt: { j: ["sh"] },
  pl: { ó: ["uu"] },
  nl: { j: ["yy"] },
  tr: { c: ["ch"], j: ["sh"] },
  zh: { x: ["sh"], q: ["ch"], j: ["ch"], ü: ["eu"] },
};

const DIGRAPHS: Partial<Record<TalkLanguage, ReadonlyArray<readonly [string, readonly TalkSpriteId[]]>>> = {
  en: [
    ["th", ["th"]], ["sh", ["sh"]], ["ch", ["ch"]], ["ng", ["ng"]],
    ["ph", ["fv"]], ["oo", ["uu"]], ["ee", ["ee"]], ["ea", ["ee"]],
    ["ou", ["uu"]], ["ow", ["oh"]], ["ay", ["eh"]], ["ai", ["eh"]],
    ["qu", ["kk", "wy"]],
  ],
  fr: [
    ["ou", ["uu"]], ["ch", ["sh"]], ["eu", ["eu"]], ["oi", ["wy", "aa"]],
    ["ai", ["eh"]], ["ei", ["eh"]], ["an", ["aa"]], ["en", ["aa"]], ["on", ["oo"]],
  ],
  de: [
    ["sch", ["sh"]], ["ch", ["kh"]], ["ei", ["ae"]], ["ie", ["ee"]],
    ["eu", ["oh"]], ["äu", ["oh"]],
  ],
  es: [
    ["ll", ["yy"]], ["ch", ["ch"]], ["rr", ["tr"]], ["qu", ["kk"]],
  ],
  zh: [
    ["zh", ["ch"]], ["ch", ["ch"]], ["sh", ["sh"]], ["ng", ["ng"]],
  ],
  nl: [["ij", ["eh"]]],
};

const LATIN = "abcdefghijklmnopqrstuvwxyz";

function kanaAlphabet(): string {
  return [
    "あいうえお", "アイウエオ",
    "かきくけこ", "カキクケコ",
    "さしすせそ", "サシスセソ",
    "たちつてと", "タチツテト",
    "なにぬねの", "ナニヌネノ",
    "はひふへほ", "ハヒフヘホ",
    "まみむめも", "マミムメモ",
    "らりるれろ", "ラリルレロ",
    "がぎぐげご", "ガギグゲゴ",
    "ざじずぜぞ", "ザジズゼゾ",
    "だぢづでど", "ダヂヅデド",
    "ばびぶべぼ", "バビブベボ",
    "ぱぴぷぺぽ", "パピプペポ",
    "やゆよヤユヨわをワヲんンぁぃぅぇぉァィゥェォゃゅょャュョっッゎヮ",
  ].join("");
}

export const LANGUAGE_ALPHABETS: Record<TalkLanguage, string> = {
  en: LATIN,
  id: LATIN,
  sw: LATIN,
  es: `${LATIN}ñáéíóúü`,
  fr: `${LATIN}àâæçéèêëîïôœùûüÿ`,
  de: `${LATIN}äöüß`,
  it: `${LATIN}àèéìòù`,
  pt: `${LATIN}áâãàçéêíóôõú`,
  nl: `${LATIN}áäéëíïóöúü`,
  pl: "aąbcćdeęfghijklłmnńoóprsśtuwyzźż",
  cs: "aábcčdďeéěfghiíjklmnňoópqrřsštťuúůvyýzž",
  tr: "abcçdefgğhıijklmnoöprsştuüvyz",
  vi: "aăâbcdđeêghiklmnoôơpqrstuưvxy",
  ru: "абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
  uk: "абвгґдеєжзиіїйклмнопрстуфхцчшщьюя",
  el: "αβγδεζηθικλμνξοπρσςτυφχψω",
  ar: "ءاأإآبتثجحخدذرزسشصضطظعغفقكلمنهويىة",
  fa: "ءاأبتثجحخدذرزسشصضطظعغفقكلمنهويپچژگ",
  ur: "ءاأبتثجحخدذرزسشصضطظعغفقكلمنهويٹڈڑپچژگہے",
  he: "אבגדהוזחטיכךלמםנןסעפףצץקרשת",
  hi: "अआइईउऊएऐओऔकखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह",
  bn: "অআইঈউঊএঐওঔকখগঘঙচছজঝঞটঠডঢণতথদধনপফবভমযরলশষসহ",
  th: "กขฃคฅฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮะัาำิีึืุูเแโใไ",
  km: "កខគឃងចឆជឈញដឋឌឍណតថទធនបផពភមយរលវឝឞសហឡអាឥឦឧឩឪឫឬឭឮឯឰឱឲឳិីឹឺុូួេៃោំ",
  ko: "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ",
  ja: kanaAlphabet(),
  zh: "abcdefghijklmnopqrstuvwxyzü",
};

export function talkSpriteSrc(id: TalkSpriteId): string {
  return `/mascots/talk/${id}.png`;
}

export function talkSheetSrc(id: TalkSpriteId): string {
  return `/mascots/talk/mouths/${id}.webp`;
}

export function talkCode(language: string): TalkLanguage {
  const code = (language || "en").toLowerCase().split("-")[0] as TalkLanguage;
  return LANGUAGE_ALPHABETS[code] ? code : "en";
}

function expandChar(language: string, ch: string, next?: string): { phones: TalkSpriteId[]; consume: number } {
  const kana = KANA[ch];
  if (kana) return { phones: [...kana], consume: 1 };
  const jamo = JAMO[ch];
  if (jamo) return { phones: [...jamo], consume: 1 };
  const code = talkCode(language);
  const folded = ch.toLowerCase();
  const over = PHONE_OVERRIDE[code]?.[ch] ?? PHONE_OVERRIDE[code]?.[folded];
  if (over) return { phones: [...over], consume: 1 };
  const sprite = BASE[ch] ?? BASE[folded] ?? "rest";
  if (INDIC_CONSONANT.has(ch)) {
    if (next && VIRAMA.has(next)) return { phones: [sprite], consume: 2 };
    const vow = next ? VOWEL_SIGN[next] : undefined;
    if (vow) return { phones: [sprite, vow], consume: 2 };
    if (sprite === "uh") return { phones: ["uh"], consume: 1 };
    return { phones: [sprite, "uh"], consume: 1 };
  }
  return { phones: [sprite], consume: 1 };
}

export function phonesForLetter(language: string, letter: string): TalkSpriteId[] {
  const raw = [...(letter || "")][0] ?? "";
  if (!raw) return ["rest"];
  const phones = expandChar(language, raw).phones;
  return phones.length ? phones : ["rest"];
}

export function spriteForLetter(language: string, letter: string): TalkSpriteId {
  const phones = phonesForLetter(language, letter);
  return phones[phones.length - 1] ?? "rest";
}

/** One mouth per letter. Spaces and punctuation are skipped. */
export function talkSpritesFor(language: string, text: string): TalkSpriteId[] {
  const poses: TalkSpriteId[] = [];
  for (const ch of text || "") {
    if (/\s/u.test(ch) || /[.,!?;:'"“”‘’()\-—]/u.test(ch)) continue;
    const sprite = spriteForLetter(language, ch);
    if (sprite !== "rest") poses.push(sprite);
  }
  return poses;
}

type TalkEvent = { kind: "phone"; sprite: TalkSpriteId } | { kind: "gap"; frames: number };

function gapFrames(ch: string): number | null {
  if (/['’\-–—]/u.test(ch)) return 0;
  if (/\s/u.test(ch)) return 3;
  if (/[.!?。！？؟]/u.test(ch)) return 8;
  if (/[,;:،、…]/u.test(ch)) return 4;
  return null;
}

function digraphsFor(code: TalkLanguage): ReadonlyArray<readonly [string, readonly TalkSpriteId[]]> {
  const list = DIGRAPHS[code];
  if (!list) return [];
  return [...list].sort((a, b) => [...b[0]].length - [...a[0]].length);
}

function tokenize(language: string, text: string): TalkEvent[] {
  const code = talkCode(language);
  const graphs = digraphsFor(code);
  const chars = [...(text || "")];
  const events: TalkEvent[] = [];
  for (let i = 0; i < chars.length;) {
    const ch = chars[i];
    const gap = gapFrames(ch);
    if (gap === 0) { i += 1; continue; }
    if (gap !== null) {
      events.push({ kind: "gap", frames: gap });
      i += 1;
      continue;
    }
    const rest = chars.slice(i).join("");
    const lower = rest.toLowerCase();
    let consumed = 0;
    for (const [graph, phones] of graphs) {
      if (!lower.startsWith(graph)) continue;
      for (const sprite of phones) events.push({ kind: "phone", sprite });
      consumed = [...graph].length;
      break;
    }
    if (consumed) { i += consumed; continue; }
    if (!/\p{L}/u.test(ch) && !BASE[ch] && !KANA[ch]) { i += 1; continue; }
    const expanded = expandChar(language, ch, chars[i + 1]);
    for (const sprite of expanded.phones) {
      if (sprite !== "rest") events.push({ kind: "phone", sprite });
    }
    i += Math.max(1, expanded.consume);
  }
  return events;
}

export function talkPhones(language: string, text: string): TalkSpriteId[] {
  return tokenize(language, text).flatMap((event) => event.kind === "phone" ? [event.sprite] : []);
}

function timing(sprite: TalkSpriteId): { attack: number; hold: number } {
  if (OPEN.has(sprite)) return { attack: 3, hold: 3 };
  if (sprite === "mbp" || sprite === "td" || sprite === "kk") return { attack: 2, hold: 1 };
  if (sprite === "sil" || sprite === "rest") return { attack: 2, hold: 2 };
  return { attack: 3, hold: 2 };
}

function ramp(start: number, steps: number): number[] {
  const out: number[] = [];
  const peak = TALK_FRAME_PEAK;
  const n = Math.max(1, steps);
  for (let step = 1; step <= n; step += 1) {
    out.push(Math.round(start + (peak - start) * (step / n)));
  }
  return out;
}

function pushPose(frames: TalkFrame[], sprite: TalkSpriteId, prev: TalkSpriteId | null): TalkSpriteId {
  const { attack, hold } = timing(sprite);
  const start = prev && OPEN.has(prev) && OPEN.has(sprite) ? 7 : 0;
  for (const frame of ramp(start, attack)) frames.push({ sprite, frame });
  for (let holdStep = 0; holdStep < hold; holdStep += 1) frames.push({ sprite, frame: TALK_FRAME_PEAK });
  return sprite;
}

/** One cel per 1/30s. Vowels stay open into the next vowel. Pauses close on `sil`. */
export function talkTimeline(language: string, text: string): TalkFrame[] {
  const events = tokenize(language, text);
  const frames: TalkFrame[] = [];
  let prev: TalkSpriteId | null = null;
  for (const event of events) {
    if (event.kind === "gap") {
      if (prev && prev !== "sil" && prev !== "rest") {
        frames.push({ sprite: prev, frame: 6 }, { sprite: prev, frame: 3 });
      }
      for (let n = 0; n < event.frames; n += 1) frames.push({ sprite: "sil", frame: TALK_FRAME_PEAK });
      prev = "sil";
      continue;
    }
    prev = pushPose(frames, event.sprite, prev);
  }
  if (frames.length && prev && prev !== "rest") {
    frames.push(
      { sprite: prev, frame: 6 },
      { sprite: prev, frame: 3 },
      { sprite: "sil", frame: 8 },
      { sprite: "rest", frame: 0 },
    );
  }
  return frames;
}

/** Idle talking cycle used when Sala is speaking but the line is not known yet. */
export function talkBabble(): TalkFrame[] {
  const cycle: TalkSpriteId[] = ["aa", "ee", "oh", "mbp", "aa", "ss", "uu", "eh"];
  const frames: TalkFrame[] = [];
  let prev: TalkSpriteId | null = null;
  for (const sprite of cycle) prev = pushPose(frames, sprite, prev);
  return frames;
}

export function alphabetFor(language: string): string {
  return LANGUAGE_ALPHABETS[talkCode(language)];
}
