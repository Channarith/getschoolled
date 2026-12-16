"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { IDENTITY_URL, SPEECH_URL, getMe } from "../../lib/api";
import { READING_LANGS, TRY_LANGS, readingsFor, type ReadingLang } from "./readings";

const AGREEMENTS = [
  ["commercial_use", "The company may use a synthetic version of my voice in courses and products, including commercially."],
  ["model_training", "The company may train and improve its voice models with this recording."],
  ["course_narration", "The synthetic voice may narrate lessons, including words I did not personally speak."],
  ["may_withdraw", "I can withdraw consent later. New audio stops, and recordings are deleted within 30 days. Audio already published is not recalled."],
] as const;

type ReadingRow = { id: string; text: string; bytes: number };
type Person = {
  id: string;
  name: string;
  role: string;
  created_at: string;
  bytes: number;
  content_type: string;
  language?: string;
  readings?: ReadingRow[];
  use_on_website: boolean;
};

async function consentFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${IDENTITY_URL}${path}`, { credentials: "include", ...init });
}

async function clipToWavB64(blob: Blob): Promise<string> {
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

function fileToB64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("read"));
    reader.readAsDataURL(blob);
  });
}

export default function EnrollmentForm() {
  const [phase, setPhase] = useState<"disclosure" | "readings" | "done">("disclosure");
  const [name, setName] = useState("");
  const [role, setRole] = useState("employee");
  const [lang, setLang] = useState<ReadingLang>("en");
  const [signature, setSignature] = useState("");
  const [agreed, setAgreed] = useState<Record<string, boolean>>({});
  const [takes, setTakes] = useState<Record<string, Blob>>({});
  const [active, setActive] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [speakLang, setSpeakLang] = useState<string>(lang);
  const [spoken, setSpoken] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [people, setPeople] = useState<Person[] | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const savedId = useRef("");
  const savedLines = useRef<Set<string>>(new Set());
  const lines = readingsFor(lang);
  const recorded = lines.filter((line) => takes[line.id]).length;

  useEffect(() => { setSpeakLang(lang); }, [lang]);

  async function hearVoice() {
    const sentence = prompt.trim();
    if (!sentence) {
      setStatus("Type a sentence in English.");
      return;
    }
    let reference: Blob | null = null;
    let referenceText = "";
    for (const line of lines) {
      const blob = takes[line.id];
      if (blob && (!reference || blob.size > reference.size)) {
        reference = blob;
        referenceText = line.text;
      }
    }
    if (!reference) {
      setStatus("Record a line first.");
      return;
    }
    setSpeaking(true);
    setSpoken("");
    setStatus("Translating and speaking in your voice.");
    try {
      const reference_audio_b64 = await clipToWavB64(reference);
      const response = await fetch(`${SPEECH_URL}/tts/own-voice`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: sentence,
          language: speakLang,
          reference_audio_b64,
          prompt_text: referenceText,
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
      await player.play();
    } catch {
      setStatus("Your voice could not be spoken.");
    } finally {
      setSpeaking(false);
    }
  }

  async function loadPeople() {
    const response = await consentFetch("/pvt/voice-consent");
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      setPeople(null);
      if (typeof body.detail === "string") setStatus(body.detail);
      return;
    }
    setPeople(Array.isArray(body.people) ? body.people : []);
  }

  useEffect(() => {
    let alive = true;
    getMe()
      .then((me) => {
        if (!alive) return;
        setAdmin(Boolean(me.is_admin));
        if (me.is_admin) void loadPeople();
      })
      .catch(() => { if (alive) setAdmin(false); });
    return () => { alive = false; };
  }, []);

  function toggle(id: string) {
    setAgreed((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function continueToReadings() {
    const signed = signature.trim().replace(/\s+/g, " ");
    const full = name.trim().replace(/\s+/g, " ");
    if (full.length < 2) {
      setStatus("Enter your full name.");
      return;
    }
    if (!AGREEMENTS.every(([id]) => agreed[id])) {
      setStatus("Check every part of the disclosure.");
      return;
    }
    if (signed !== full) {
      setStatus("Type your full name again, exactly as you entered it.");
      return;
    }
    setStatus("");
    setTakes({});
    savedId.current = "";
    savedLines.current = new Set();
    setPhase("readings");
  }

  async function start(id: string) {
    setStatus("");
    if (rec.current && rec.current.state === "recording") rec.current.stop();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    chunks.current = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.current.push(event.data); };
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      const blob = new Blob(chunks.current, { type: recorder.mimeType || "audio/webm" });
      setTakes((prev) => ({ ...prev, [id]: blob }));
      setActive("");
    };
    recorder.start();
    rec.current = recorder;
    setActive(id);
    window.setTimeout(() => { if (rec.current === recorder && recorder.state === "recording") recorder.stop(); }, 45000);
  }

  function stop() {
    if (rec.current && rec.current.state === "recording") rec.current.stop();
  }

  async function submit() {
    if (recorded < lines.length) {
      setStatus("Record every line, then save.");
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      let savedName = name.trim();
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        if (savedLines.current.has(line.id)) continue;
        const blob = takes[line.id];
        if (!blob) {
          setStatus("Record every line, then save.");
          return;
        }
        setStatus(`Saving line ${index + 1} of ${lines.length}.`);
        const audio_b64 = await fileToB64(blob);
        const one = { id: line.id, text: line.text, audio_b64 };
        const response = savedId.current
          ? await consentFetch(`/pvt/voice-consent/${savedId.current}/takes`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ...one, content_type: blob.type || "audio/webm" }),
          })
          : await consentFetch("/pvt/voice-consent", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              name, signature, role, language: lang,
              agreements: AGREEMENTS.map(([id]) => id).filter((id) => agreed[id]),
              content_type: blob.type || "audio/webm",
              takes: [one],
            }),
          });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          setStatus(typeof body.detail === "string" ? body.detail : `The recordings were not saved (${response.status}).`);
          return;
        }
        savedId.current = String(body.id || savedId.current);
        savedName = String(body.name || savedName);
        savedLines.current.add(line.id);
      }
      setPhase("done");
      setStatus(`${savedName} is saved. An admin can listen to each line and decide whether this voice joins the website.`);
      if (admin) void loadPeople();
    } finally {
      setBusy(false);
    }
  }

  async function play(path: string) {
    const response = await consentFetch(path);
    if (!response.ok) {
      setStatus("That recording could not be played.");
      return;
    }
    const url = URL.createObjectURL(await response.blob());
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    await audio.play();
  }

  async function mark(person: Person, use: boolean) {
    const response = await consentFetch(`/pvt/voice-consent/${person.id}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ use_on_website: use }),
    });
    if (!response.ok) {
      setStatus("The choice was not saved.");
      return;
    }
    setPeople((prev) => (prev || []).map((row) => row.id === person.id ? { ...row, use_on_website: use } : row));
  }

  return (
    <main style={{ maxWidth: 720, margin: "2rem auto", padding: "0 1.25rem 4rem", fontFamily: "Georgia, serif", color: "#2a2118" }}>
      <p style={{ letterSpacing: "0.08em", textTransform: "uppercase", fontSize: 12, fontFamily: "system-ui, sans-serif" }}>Private · not listed on the site</p>
      <h1 style={{ fontWeight: 500, fontSize: "2rem" }}>Voice enrollment</h1>
      {phase === "disclosure" && (
        <>
          <p>Read the disclosure and sign with your name. The readings to record come next, after this is complete.</p>
          <label style={{ display: "block", marginTop: "1rem" }}>Full name
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" style={field} />
          </label>
          <label style={{ display: "block", marginTop: "0.75rem" }}>Role
            <select value={role} onChange={(e) => setRole(e.target.value)} style={field}>
              <option value="employee">Employee</option>
              <option value="owner">Owner</option>
            </select>
          </label>
          <label style={{ display: "block", marginTop: "0.75rem" }}>Language you will read in
            <select value={lang} onChange={(e) => setLang(e.target.value as ReadingLang)} style={field}>
              {READING_LANGS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <fieldset style={{ border: "1px solid #e4d8c8", borderRadius: 12, marginTop: "1rem" }}>
            <legend>Disclosure</legend>
            {AGREEMENTS.map(([id, text]) => (
              <label key={id} style={{ display: "flex", gap: 8, margin: "0.55rem 0", alignItems: "flex-start" }}>
                <input type="checkbox" checked={Boolean(agreed[id])} onChange={() => toggle(id)} />
                <span>{text}</span>
              </label>
            ))}
          </fieldset>
          <label style={{ display: "block", marginTop: "0.75rem" }}>Type your full name as your signature
            <input value={signature} onChange={(e) => setSignature(e.target.value)} autoComplete="off" style={field} />
          </label>
          <button type="button" onClick={continueToReadings} style={{ ...button, marginTop: "1rem" }}>Continue to the readings</button>
        </>
      )}
      {phase === "readings" && (
        <>
          <p>Read each line aloud and record it. {recorded} of {lines.length} are recorded.</p>
          <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {lines.map((line, index) => (
              <li key={line.id} style={{ background: "#f7f1e8", borderRadius: 12, padding: "0.9rem 1rem", marginTop: "0.75rem" }}>
                <div style={{ fontFamily: "system-ui, sans-serif", fontSize: 12, letterSpacing: "0.06em", textTransform: "uppercase" }}>Line {index + 1} of {lines.length}</div>
                <p style={{ fontSize: "1.15rem", margin: "0.4rem 0 0.7rem" }}>{line.text}</p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  {active === line.id
                    ? <button type="button" onClick={stop} style={button}>Stop</button>
                    : <button type="button" onClick={() => { void start(line.id).catch(() => setStatus("The microphone was blocked.")); }} style={button}>{takes[line.id] ? "Record again" : "Record"}</button>}
                  {takes[line.id] && <span>Recorded ({Math.round(takes[line.id].size / 1024)} KB)</span>}
                </div>
              </li>
            ))}
          </ol>
          <div style={{ display: "flex", gap: 8, marginTop: "1rem", flexWrap: "wrap" }}>
            <button type="button" onClick={() => setPhase("disclosure")} style={button}>Back to the disclosure</button>
            <button type="button" disabled={busy || recorded < lines.length} onClick={() => { void submit(); }} style={button}>Save the recordings</button>
          </div>
        </>
      )}
      {phase === "done" && (
        <p>The disclosure and every reading are stored on Salareen’s private storage. They are not on the public narrator list until an admin listens and marks them.</p>
      )}
      {recorded > 0 && (
        <section style={{ marginTop: "1.5rem" }}>
          <h2 style={{ fontWeight: 500, fontSize: "1.4rem" }}>Hear your voice</h2>
          <p>Type a sentence in English and pick a language. Your recording speaks the translation.</p>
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
        </section>
      )}
      {status && <p role="status">{status}</p>}
      {admin && (
        <section style={{ marginTop: "2.5rem" }}>
          <h2 style={{ fontWeight: 500 }}>Recordings</h2>
          <p>Listen to each reading. Marking a voice keeps it for the website list. It does not publish lesson clips until that voice is rendered.</p>
          {people !== null && people.length === 0 && <p>No recordings yet.</p>}
          <ul style={{ listStyle: "none", padding: 0 }}>
            {(people || []).map((person) => (
              <li key={person.id} style={{ padding: "0.6rem 0", borderTop: "1px solid #eadfd2" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <strong>{person.name}</strong>
                  <span>{person.role}</span>
                  <span>{person.language}</span>
                  <span>{person.created_at.replace("T", " ").replace("Z", " UTC")}</span>
                  <button type="button" onClick={() => { void mark(person, !person.use_on_website); }} style={button}>
                    {person.use_on_website ? "Marked for the website" : "Add to the website list"}
                  </button>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  {(person.readings || []).map((reading, index) => (
                    <button key={reading.id} type="button" onClick={() => { void play(`/pvt/voice-consent/${person.id}/takes/${reading.id}`); }} style={button}>
                      Play line {index + 1}
                    </button>
                  ))}
                  {(person.readings || []).length === 0 && (
                    <button type="button" onClick={() => { void play(`/pvt/voice-consent/${person.id}/audio`); }} style={button}>Play</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

const field: CSSProperties = { display: "block", width: "100%", marginTop: 6, padding: "0.55rem 0.7rem", font: "inherit", border: "1px solid #e4d8c8", borderRadius: 8, boxSizing: "border-box" };
const button: CSSProperties = { font: "inherit", padding: "0.45rem 0.8rem", borderRadius: 999, border: "1px solid #8c3a2f", background: "#fffaf3", cursor: "pointer" };
