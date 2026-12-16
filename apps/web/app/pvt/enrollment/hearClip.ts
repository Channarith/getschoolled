/** Saved clip for the page that opens after enrollment. It stays in this tab only. */

export type HearClip = {
  reference_audio_b64: string;
  prompt_text: string;
  language: string;
};

const KEY = "salareen.hearVoice";

export function storeHearClip(clip: HearClip): void {
  sessionStorage.setItem(KEY, JSON.stringify(clip));
}

export function loadHearClip(): HearClip | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HearClip>;
    if (!parsed.reference_audio_b64 || !parsed.prompt_text) return null;
    return {
      reference_audio_b64: parsed.reference_audio_b64,
      prompt_text: parsed.prompt_text,
      language: parsed.language || "en",
    };
  } catch {
    return null;
  }
}

/** 16 kHz mono WAV, at most 12 seconds, which is what CosyVoice accepts as a reference. */
export async function clipToWavB64(blob: Blob): Promise<string> {
  const audio = new AudioContext();
  try {
    const decoded = await audio.decodeAudioData(await blob.arrayBuffer());
    const channel = decoded.getChannelData(0);
    const rate = 16000;
    const count = Math.min(Math.floor(channel.length * rate / decoded.sampleRate), rate * 12);
    const pcm = new Int16Array(count);
    const step = decoded.sampleRate / rate;
    for (let i = 0; i < count; i += 1) {
      const sample = channel[Math.min(channel.length - 1, Math.floor(i * step))] || 0;
      const clamped = Math.max(-1, Math.min(1, sample));
      pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    const header = new ArrayBuffer(44);
    const view = new DataView(header);
    const mark = (offset: number, text: string) => {
      for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    };
    mark(0, "RIFF");
    view.setUint32(4, 36 + pcm.length * 2, true);
    mark(8, "WAVE");
    mark(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    mark(36, "data");
    view.setUint32(40, pcm.length * 2, true);
    const body = new Uint8Array(44 + pcm.byteLength);
    body.set(new Uint8Array(header), 0);
    body.set(new Uint8Array(pcm.buffer), 44);
    let binary = "";
    for (let i = 0; i < body.length; i += 0x8000) {
      binary += String.fromCharCode(...body.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  } finally {
    await audio.close();
  }
}
