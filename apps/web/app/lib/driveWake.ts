// Wake-word barge-in for On the Go. Pure so a simulated "Sala" can be tested
// without a microphone. Acknowledgements follow the profile voice language
// (the same locale the class speaks). Missing lists use English, matching UI
// fallback. Tagalog is not added here.

import { languageFamily } from "./voiceLanguage";
import { extractAfterWake, hasWakeWord, isLikelyEcho, isQuestion, stripWakeWords } from "./voiceCommands";

export const WAKE_QUESTION_WAIT_MS = 8000;
export const WAKE_CUE_WAIT_MS = 12000;

const EN = [
  "I heard you call my name. Did you have a question?",
  "Did you need something answered?",
  "Do you have a question?",
  "I'm here. What would you like to know?",
  "I'm pausing so I can listen. What's on your mind?",
  "You have my attention. What do you need?",
  "Want me to go over that last point?",
  "Go ahead. I'm listening.",
  "I'm right here. Ask me anything about this lesson.",
  "Is there something you want cleared up?",
  "I stopped for you. What should we go over?",
  "Tell me what you need, and I'll answer it.",
  "I'm listening. What is your question?",
  "Need a hand with what I just said?",
] as const;

const WAKE_ACKS: Record<string, readonly string[]> = {
  en: EN,
  es: [
    "Escuché que dijiste mi nombre. ¿Tenías una pregunta?",
    "¿Necesitabas que te respondiera algo?",
    "¿Tienes una pregunta?",
    "Aquí estoy. ¿Qué te gustaría saber?",
    "Hago una pausa para escucharte. ¿Qué tienes en mente?",
    "Tienes mi atención. ¿Qué necesitas?",
    "¿Quieres que repase el punto anterior?",
    "Adelante. Te escucho.",
    "Estoy aquí. Pregúntame lo que quieras de esta lección.",
    "¿Hay algo que quieras aclarar?",
    "Me detuve por ti. ¿Qué repasamos?",
    "Dime qué necesitas y te lo respondo.",
    "Te escucho. ¿Cuál es tu pregunta?",
    "¿Necesitas ayuda con lo que acabo de decir?",
  ],
  fr: [
    "J'ai entendu que tu m'appelais. Tu avais une question ?",
    "Tu avais besoin d'une réponse ?",
    "Tu as une question ?",
    "Je suis là. Qu'est-ce que tu veux savoir ?",
    "Je m'arrête pour t'écouter. Qu'est-ce qui te préoccupe ?",
    "Tu as mon attention. De quoi as-tu besoin ?",
    "Tu veux que je reprenne le dernier point ?",
    "Vas-y. Je t'écoute.",
    "Je suis là. Demande-moi ce que tu veux sur cette leçon.",
    "Il y a quelque chose à éclaircir ?",
    "Je me suis arrêtée pour toi. On revoit quoi ?",
    "Dis-moi ce qu'il te faut, je te réponds.",
    "Je t'écoute. Quelle est ta question ?",
    "Tu veux un coup de main sur ce que je viens de dire ?",
  ],
  de: [
    "Ich habe gehört, dass du meinen Namen gesagt hast. Hattest du eine Frage?",
    "Musste etwas beantwortet werden?",
    "Hast du eine Frage?",
    "Ich bin da. Was möchtest du wissen?",
    "Ich halte an, damit ich zuhören kann. Was beschäftigt dich?",
    "Du hast meine Aufmerksamkeit. Was brauchst du?",
    "Soll ich den letzten Punkt noch einmal erklären?",
    "Nur zu. Ich höre zu.",
    "Ich bin hier. Frag mich alles zu dieser Lektion.",
    "Gibt es etwas, das du klären möchtest?",
    "Ich habe für dich angehalten. Was sollen wir durchgehen?",
    "Sag mir, was du brauchst, und ich antworte darauf.",
    "Ich höre zu. Wie lautet deine Frage?",
    "Brauchst du Hilfe zu dem, was ich gerade gesagt habe?",
  ],
  it: [
    "Ho sentito che mi hai chiamato. Avevi una domanda?",
    "Ti serviva una risposta?",
    "Hai una domanda?",
    "Sono qui. Che cosa vuoi sapere?",
    "Mi fermo ad ascoltarti. Che cosa ti passa per la testa?",
    "Hai la mia attenzione. Di che cosa hai bisogno?",
    "Vuoi che riprenda l'ultimo punto?",
    "Dimmi pure. Ti ascolto.",
    "Sono qui. Chiedimi quello che vuoi su questa lezione.",
    "C'è qualcosa che vuoi chiarire?",
    "Mi sono fermata per te. Che cosa ripassiamo?",
    "Dimmi che cosa ti serve e ti rispondo.",
    "Ti ascolto. Qual è la tua domanda?",
    "Ti serve una mano su quello che ho appena detto?",
  ],
  pt: [
    "Ouvi você chamar o meu nome. Você tinha uma pergunta?",
    "Você precisava de uma resposta?",
    "Você tem uma pergunta?",
    "Estou aqui. O que você quer saber?",
    "Vou parar para escutar. O que está na sua cabeça?",
    "Você tem a minha atenção. Do que você precisa?",
    "Quer que eu explique o último ponto?",
    "Pode falar. Estou ouvindo.",
    "Estou aqui. Pergunte o que quiser sobre esta aula.",
    "Tem algo que você quer esclarecer?",
    "Parei por você. O que vamos rever?",
    "Diga o que você precisa e eu respondo.",
    "Estou ouvindo. Qual é a sua pergunta?",
    "Precisa de ajuda com o que eu acabei de dizer?",
  ],
  ru: [
    "Я услышала, что ты назвал моё имя. У тебя был вопрос?",
    "Тебе нужно было что-то объяснить?",
    "У тебя есть вопрос?",
    "Я здесь. Что ты хочешь узнать?",
    "Я останавливаюсь, чтобы послушать. О чём ты думаешь?",
    "Я внимательно слушаю. Что тебе нужно?",
    "Разобрать ещё раз последнюю мысль?",
    "Говори. Я слушаю.",
    "Я рядом. Спроси что угодно об этом уроке.",
    "Есть что-то, что хочется прояснить?",
    "Я остановилась ради тебя. Что повторим?",
    "Скажи, что тебе нужно, и я отвечу.",
    "Я слушаю. Какой у тебя вопрос?",
    "Помочь с тем, что я только что сказала?",
  ],
  ar: [
    "سمعتك تنادي اسمي. هل كان عندك سؤال؟",
    "هل كنت تحتاج إجابة عن شيء؟",
    "هل عندك سؤال؟",
    "أنا هنا. ماذا تحب أن تعرف؟",
    "سأتوقف لأسمعك. ما الذي يدور في ذهنك؟",
    "أنا منتبِهة لك. ماذا تحتاج؟",
    "تريد أن أشرح النقطة الأخيرة؟",
    "تفضّل. أنا أسمعك.",
    "أنا هنا. اسألني أي شيء عن هذا الدرس.",
    "هل هناك شيء تريد توضيحه؟",
    "توقفت من أجلك. ماذا نراجع؟",
    "قل لي ماذا تحتاج وسأجيبك.",
    "أنا أسمعك. ما سؤالك؟",
    "تحتاج مساعدة فيما قلته الآن؟",
  ],
  hi: [
    "मैंने सुना कि तुमने मेरा नाम लिया। क्या तुम्हारा कोई सवाल था?",
    "क्या तुम्हें किसी बात का जवाब चाहिए था?",
    "क्या तुम्हारा कोई सवाल है?",
    "मैं यहाँ हूँ। तुम क्या जानना चाहते हो?",
    "मैं सुनने के लिए रुक रही हूँ। तुम्हारे मन में क्या है?",
    "मेरा ध्यान तुम पर है। तुम्हें क्या चाहिए?",
    "क्या मैं पिछली बात फिर से समझाऊँ?",
    "बोलो। मैं सुन रही हूँ।",
    "मैं यहीं हूँ। इस पाठ के बारे में जो चाहो पूछो।",
    "क्या कोई बात साफ़ करनी है?",
    "मैं तुम्हारे लिए रुकी हूँ। क्या दोहराएँ?",
    "बताओ क्या चाहिए, मैं जवाब दूँगी।",
    "मैं सुन रही हूँ। तुम्हारा सवाल क्या है?",
    "जो मैंने अभी कहा, उसमें मदद चाहिए?",
  ],
  zh: [
    "我听到你叫我的名字了。你有问题要问吗？",
    "你是不是有事情想让我回答？",
    "你有问题吗？",
    "我在。你想知道什么？",
    "我先停下来听你说。你在想什么？",
    "我在听。你需要什么？",
    "要我把刚才那一点再讲一遍吗？",
    "说吧。我听着。",
    "我就在这儿。这一课你想问什么都可以。",
    "有什么想弄清楚的吗？",
    "我为你停下来了。我们看哪一部分？",
    "告诉我你需要什么，我来回答。",
    "我在听。你的问题是什么？",
    "刚才那段，需要我帮你再讲讲吗？",
  ],
  yue: [
    "我聽到你叫我個名。你係咪有問題想問？",
    "你係咪有嘢想我答？",
    "你有問題嗎？",
    "我喺度。你想知啲咩？",
    "我停低聽你講。你心裡面想問咩？",
    "我聽緊。你需要咩？",
    "要我將頭先嗰點再講一次嗎？",
    "講啦。我聽緊。",
    "我就喺度。呢堂你想問咩都得。",
    "有冇嘢想搞清楚？",
    "我為你停低咗。我哋睇邊一部分？",
    "話我知你需要咩，我答你。",
    "我聽緊。你個問題係咩？",
    "頭先嗰段，要我再幫你講講嗎？",
  ],
  ja: [
    "名前を呼ばれたのが聞こえました。質問がありましたか？",
    "何か答えてほしいことがありましたか？",
    "質問はありますか？",
    "ここにいます。何を知りたいですか？",
    "聞くために一度止めます。何を考えていますか？",
    "聞いています。何が必要ですか？",
    "さっきのポイントをもう一度説明しましょうか？",
    "どうぞ。聞いています。",
    "ここにいます。この授業について何でも聞いてください。",
    "はっきりさせたいことはありますか？",
    "あなたのために止めました。どこを見直しますか？",
    "必要なことを言ってください。答えます。",
    "聞いています。質問は何ですか？",
    "今言ったところ、手伝いましょうか？",
  ],
  ko: [
    "이름을 부른 소리가 들렸어요. 질문이 있었나요?",
    "대답이 필요한 일이 있었나요?",
    "질문이 있나요?",
    "여기 있어요. 무엇을 알고 싶나요?",
    "들을 수 있게 잠깐 멈출게요. 무엇이 궁금한가요?",
    "듣고 있어요. 무엇이 필요한가요?",
    "방금 그 부분을 다시 설명할까요?",
    "말해요. 듣고 있어요.",
    "여기 있어요. 이 수업에서 궁금한 것은 뭐든 물어보세요.",
    "분명히 하고 싶은 것이 있나요?",
    "당신을 위해 멈췄어요. 무엇을 다시 볼까요?",
    "필요한 것을 말해 주면 대답할게요.",
    "듣고 있어요. 질문이 무엇인가요?",
    "방금 말한 내용, 도와줄까요?",
  ],
  vi: [
    "Tôi nghe bạn gọi tên tôi. Bạn có câu hỏi không?",
    "Bạn cần được giải đáp điều gì không?",
    "Bạn có câu hỏi không?",
    "Tôi đây. Bạn muốn biết điều gì?",
    "Tôi dừng lại để nghe. Bạn đang nghĩ gì?",
    "Tôi đang chú ý. Bạn cần gì?",
    "Bạn muốn tôi giảng lại ý vừa rồi không?",
    "Cứ nói. Tôi đang nghe.",
    "Tôi ở đây. Hỏi tôi bất cứ điều gì về bài này.",
    "Có điều gì bạn muốn làm rõ không?",
    "Tôi đã dừng vì bạn. Chúng ta xem lại phần nào?",
    "Nói tôi nghe bạn cần gì, tôi sẽ trả lời.",
    "Tôi đang nghe. Câu hỏi của bạn là gì?",
    "Bạn cần giúp với điều tôi vừa nói không?",
  ],
  km: [
    "ខ្ញុំបានឮអ្នកហៅឈ្មោះខ្ញុំ។ តើអ្នកមានសំណួរទេ?",
    "តើអ្នកត្រូវការឲ្យឆ្លើយអ្វីមួយទេ?",
    "តើអ្នកមានសំណួរទេ?",
    "ខ្ញុំនៅទីនេះ។ តើអ្នកចង់ដឹងអ្វី?",
    "ខ្ញុំឈប់ដើម្បីស្តាប់។ តើអ្នកកំពុងគិតអ្វី?",
    "ខ្ញុំកំពុងយកចិត្តទុកដាក់។ តើអ្នកត្រូវការអ្វី?",
    "ចង់ឲ្យខ្ញុំពន្យល់ចំណុចមុនម្តងទៀតទេ?",
    "និយាយមក។ ខ្ញុំកំពុងស្តាប់។",
    "ខ្ញុំនៅទីនេះ។ សួរអ្វីក៏បានអំពីមេរៀននេះ។",
    "មានអ្វីដែលអ្នកចង់ឲ្យច្បាស់ទេ?",
    "ខ្ញុំបានឈប់សម្រាប់អ្នក។ តើយើងមើលផ្នែកណា?",
    "ប្រាប់ខ្ញុំពីអ្វីដែលអ្នកត្រូវការ ខ្ញុំនឹងឆ្លើយ។",
    "ខ្ញុំកំពុងស្តាប់។ តើសំណួររបស់អ្នកជាអ្វី?",
    "ត្រូវការជំនួយពីអ្វីដែលខ្ញុំទើបតែនិយាយទេ?",
  ],
};

const FILLER = /^(uh|um|hmm|mm|ah|oh|eh|er|huh)$/i;

export type WakePhase = "lesson" | "ack" | "question" | "answer";

export type WakeAction =
  | { type: "ignore"; echo: boolean }
  | { type: "interrupt"; question: string }
  | { type: "question"; text: string };

export type DriveEarState = {
  phase: WakePhase;
  pending: string;
  barge: string;
  ack: string;
};

export type DriveEarEvent =
  | { type: "heard"; text: string; narration: string }
  | { type: "ack-done" }
  | { type: "answer-done" }
  | { type: "answering" }
  | { type: "silence" }
  | { type: "reset" };

export type DriveEarEffect =
  | { type: "stop-timeline" }
  | { type: "speak-ack"; line: string }
  | { type: "ask"; question: string }
  | { type: "resume" };

export function initialDriveEar(): DriveEarState {
  return { phase: "lesson", pending: "", barge: "", ack: "" };
}

export function wakeAcknowledgementLocales(): string[] {
  return Object.keys(WAKE_ACKS);
}

export function wakeAcknowledgements(locale: string): readonly string[] {
  const family = languageFamily(locale || "en") || "en";
  return WAKE_ACKS[family] || WAKE_ACKS.en;
}

/** Random index into the locale's lines. `avoid` skips one immediate repeat. */
export function pickWakeAcknowledgement(
  locale: string,
  random: () => number = Math.random,
  avoid = "",
): string {
  const lines = wakeAcknowledgements(locale);
  const n = lines.length;
  const roll = () => {
    const value = random();
    if (!Number.isFinite(value)) return 0;
    const index = Math.floor(value * n);
    if (index >= n) return n - 1;
    return index < 0 ? 0 : index;
  };
  let index = roll();
  if (avoid && lines[index] === avoid && n > 1) {
    const shift = 1 + Math.floor(random() * (n - 1));
    index = (index + (Number.isFinite(shift) ? shift : 1)) % n;
  }
  return lines[index];
}

function compact(text: string): string {
  return (text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sameUtterance(a: string, b: string): boolean {
  const x = compact(a);
  const y = compact(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(y) || y.startsWith(x);
}

/** The mic picked up the line Sala is already saying, including a slice that contains her name. */
export function isWakeEcho(heard: string, narration: string): boolean {
  if (isLikelyEcho(heard, narration)) return true;
  const heardWords = compact(heard).split(" ").filter((word) => word && word !== "hey");
  if (heardWords.length < 2) return false;
  const narrationWords = new Set(compact(narration).split(" ").filter(Boolean));
  if (!narrationWords.size) return false;
  const overlap = heardWords.filter((word) => narrationWords.has(word)).length / heardWords.length;
  return overlap >= 0.75;
}

export function decideWakeTurn(phase: WakePhase, heard: string, narration: string): WakeAction {
  const raw = (heard || "").trim();
  if (!raw) return { type: "ignore", echo: false };
  if (phase === "ack") {
    if (isWakeEcho(raw, narration)) return { type: "ignore", echo: true };
    if (hasWakeWord(raw)) return { type: "interrupt", question: extractAfterWake(raw) || "" };
    const q = raw.trim();
    if (!q || FILLER.test(q)) return { type: "ignore", echo: false };
    if (q.split(/\s+/).length >= 2 || isQuestion(q)) return { type: "question", text: q };
    return { type: "ignore", echo: false };
  }
  if (phase === "question") {
    if (isWakeEcho(raw, narration)) return { type: "ignore", echo: true };
    const q = (hasWakeWord(raw) ? stripWakeWords(raw) : raw).trim();
    if (!q || FILLER.test(q)) return { type: "ignore", echo: false };
    return { type: "question", text: q };
  }
  if (!hasWakeWord(raw)) return { type: "ignore", echo: isWakeEcho(raw, narration) };
  if (isWakeEcho(raw, narration)) return { type: "ignore", echo: true };
  return { type: "interrupt", question: extractAfterWake(raw) || "" };
}

function unchanged(state: DriveEarState): { state: DriveEarState; effects: DriveEarEffect[] } {
  return { state, effects: [] };
}

/**
 * One ear event. A wake word stops the timeline and speaks one acknowledgement.
 * The segment index stays with the player; this machine never advances it.
 */
export function stepDriveEar(
  state: DriveEarState,
  event: DriveEarEvent,
  pickAck: () => string,
): { state: DriveEarState; effects: DriveEarEffect[] } {
  if (event.type === "reset") return { state: { ...state, phase: "lesson", pending: "" }, effects: [] };
  if (event.type === "answering") {
    if (state.phase === "answer") return unchanged(state);
    return { state: { ...state, phase: "answer", pending: "" }, effects: [] };
  }
  if (event.type === "silence") {
    if (state.phase !== "question") return unchanged(state);
    return { state: { phase: "lesson", pending: "", barge: "", ack: "" }, effects: [{ type: "resume" }] };
  }
  if (event.type === "answer-done") {
    if (state.phase !== "answer") return unchanged(state);
    return { state: { phase: "lesson", pending: "", barge: "", ack: "" }, effects: [{ type: "resume" }] };
  }
  if (event.type === "ack-done") {
    if (state.phase !== "ack") return unchanged(state);
    const q = state.pending.trim();
    if (q && !isWakeEcho(q, state.ack)) {
      return { state: { ...state, phase: "answer", pending: "" }, effects: [{ type: "ask", question: q }] };
    }
    return { state: { ...state, phase: "question", pending: "" }, effects: [] };
  }
  const raw = (event.text || "").trim();
  if (!raw) return unchanged(state);
  const action = decideWakeTurn(state.phase, raw, event.narration || "");
  if (action.type === "interrupt") {
    if (state.phase === "ack") {
      const pending = action.question.length >= state.pending.length ? action.question : state.pending;
      return { state: { ...state, pending }, effects: [] };
    }
    if (state.phase === "answer" && sameUtterance(raw, state.barge)) return unchanged(state);
    const line = pickAck();
    return {
      state: { phase: "ack", pending: action.question, barge: raw, ack: line },
      effects: [{ type: "stop-timeline" }, { type: "speak-ack", line }],
    };
  }
  if (action.type === "question") {
    if (state.phase === "ack") {
      const pending = action.text.length >= state.pending.length ? action.text : state.pending;
      return { state: { ...state, pending }, effects: [] };
    }
    if (state.phase === "question") {
      return { state: { ...state, phase: "answer", pending: "" }, effects: [{ type: "ask", question: action.text }] };
    }
  }
  return unchanged(state);
}
