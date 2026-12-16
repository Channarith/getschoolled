"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";

import { SPEECH_URL } from "../../../lib/api";
import { loadHearClip, type HearClip } from "../hearClip";
import { TRY_LANGS } from "../readings";

export default function HearVoice() {
  const [clip, setClip] = useState<HearClip | null>(null);
  const [ready, setReady] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [speakLang, setSpeakLang] = useState("en");
  const [spoken, setSpoken] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    const saved = loadHearClip();
    setClip(saved);
    if (saved && TRY_LANGS.some((item) => item.id === saved.language)) setSpeakLang(saved.language);
    setReady(true);
  }, []);

  async function hearVoice() {
    if (!clip) return;
    const sentence = prompt.trim();
    if (!sentence) {
      setStatus("Type a sentence in English.");
      return;
    }
    setSpeaking(true);
    setSpoken("");
    setStatus("Translating and speaking in your voice.");
    try {
      const response = await fetch(`${SPEECH_URL}/tts/own-voice`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: sentence,
          language: speakLang,
          reference_audio_b64: clip.reference_audio_b64,
          prompt_text: clip.prompt_text,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || typeof body.audio_b64 !== "string") {
        setStatus(typeof body.detail === "string" ? body.detail : "Your voice could not be spoken.");
        return;
      }
      setSpoken(typeof body.text === "string" ? body.text : "");
      setStatus("");
      const bytes = Uint8Array.from(atob(body.audio_b64), (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: body.content_type || "audio/wav" }));
      const player = new Audio(url);
      player.onended = () => URL.revokeObjectURL(url);
      try {
        await player.play();
      } catch {
        setStatus("The recording was spoken, but this browser did not play the audio.");
      }
    } catch {
      setStatus("Your voice could not be spoken.");
    } finally {
      setSpeaking(false);
    }
  }

  if (!ready) return null;

  return (
    <main style={{ maxWidth: 720, margin: "2rem auto", padding: "0 1.25rem 4rem", fontFamily: "Georgia, serif", color: "#2a2118" }}>
      <p style={{ letterSpacing: "0.08em", textTransform: "uppercase", fontSize: 12, fontFamily: "system-ui, sans-serif" }}>Private · not listed on the site</p>
      <h1 style={{ fontWeight: 500, fontSize: "2rem" }}>Hear your voice</h1>
      {!clip ? (
        <>
          <p>Save your readings first. This page opens after they are stored.</p>
          <Link href="/pvt/enrollment" style={{ ...button, display: "inline-block", textDecoration: "none" }}>Back to enrollment</Link>
        </>
      ) : (
        <>
          <p>Your readings are saved. Type a sentence in English and pick a language. Your recording speaks the translation.</p>
          <label style={{ display: "block", marginTop: "0.8rem" }}>Sentence
            <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={3} style={field} />
          </label>
          <label style={{ display: "block", marginTop: "0.8rem" }}>Language
            <select value={speakLang} onChange={(event) => setSpeakLang(event.target.value)} style={field}>
              {TRY_LANGS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <button type="button" disabled={speaking} onClick={() => { void hearVoice(); }} style={{ ...button, marginTop: "0.8rem" }}>
            {speaking ? "Speaking…" : "Hear my voice"}
          </button>
          {spoken && <p>Spoken: {spoken}</p>}
          <p style={{ marginTop: "1.5rem" }}>
            <Link href="/pvt/enrollment">Back to enrollment</Link>
          </p>
        </>
      )}
      {status && <p role="status">{status}</p>}
    </main>
  );
}

const field: CSSProperties = { display: "block", width: "100%", marginTop: 6, padding: "0.55rem 0.7rem", font: "inherit", border: "1px solid #e4d8c8", borderRadius: 8, boxSizing: "border-box" };
const button: CSSProperties = { font: "inherit", padding: "0.45rem 0.8rem", borderRadius: 999, border: "1px solid #8c3a2f", background: "#fffaf3", cursor: "pointer" };
