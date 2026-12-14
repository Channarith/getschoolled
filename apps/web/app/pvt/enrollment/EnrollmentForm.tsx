"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { IDENTITY_URL, getMe } from "../../lib/api";

const AGREEMENTS = [
  ["commercial_use", "The company may use a synthetic version of my voice in courses and products, including commercially."],
  ["model_training", "The company may train and improve its voice models with this recording."],
  ["course_narration", "The synthetic voice may narrate lessons, including words I did not personally speak."],
  ["may_withdraw", "I can withdraw consent later. New audio stops, and recordings are deleted within 30 days. Audio already published is not recalled."],
] as const;

type Person = {
  id: string;
  name: string;
  role: string;
  created_at: string;
  bytes: number;
  content_type: string;
  use_on_website: boolean;
};

async function consentFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${IDENTITY_URL}${path}`, { credentials: "include", ...init });
}

export default function EnrollmentForm() {
  const [name, setName] = useState("");
  const [role, setRole] = useState("employee");
  const [signature, setSignature] = useState("");
  const [agreed, setAgreed] = useState<Record<string, boolean>>({});
  const [recording, setRecording] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [people, setPeople] = useState<Person[] | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);

  async function loadPeople() {
    const response = await consentFetch("/pvt/voice-consent");
    if (!response.ok) {
      setPeople(null);
      return;
    }
    const body = await response.json();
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

  async function start() {
    setStatus("");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    chunks.current = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.current.push(event.data); };
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      setBlob(new Blob(chunks.current, { type: recorder.mimeType || "audio/webm" }));
      setRecording(false);
    };
    recorder.start();
    rec.current = recorder;
    setRecording(true);
    window.setTimeout(() => { if (rec.current && rec.current.state === "recording") rec.current.stop(); }, 90000);
  }

  function stop() {
    if (rec.current && rec.current.state === "recording") rec.current.stop();
  }

  async function submit() {
    if (!blob) {
      setStatus("Record a short sample first.");
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      const audio_b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = () => reject(new Error("read"));
        reader.readAsDataURL(blob);
      });
      const response = await consentFetch("/pvt/voice-consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name, signature, role,
          agreements: AGREEMENTS.map(([id]) => id).filter((id) => agreed[id]),
          content_type: blob.type || "audio/webm",
          audio_b64,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setStatus(body.detail || "The recording was not saved.");
        return;
      }
      setStatus(`${body.name} is saved. An admin can listen and decide whether this voice joins the website.`);
      setBlob(null);
      if (admin) void loadPeople();
    } finally {
      setBusy(false);
    }
  }

  async function play(id: string) {
    const response = await consentFetch(`/pvt/voice-consent/${id}/audio`);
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
      <p>Read the disclosure, type your name as your signature, and record a short sample in the language you will teach in. The recording and the signature are stored on Salareen’s private storage. They are not added to the public narrator list until an admin has listened and marked them.</p>
      <section style={{ background: "#f7f1e8", padding: "1rem 1.1rem", borderRadius: 12 }}>
        <h2 style={{ fontSize: "1.15rem", fontWeight: 500 }}>Please read this aloud</h2>
        <p>Good morning, and welcome to today’s lesson. We will start with something simple, then build up one step at a time.</p>
      </section>
      <label style={{ display: "block", marginTop: "1rem" }}>Full name
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" style={field} />
      </label>
      <label style={{ display: "block", marginTop: "0.75rem" }}>Role
        <select value={role} onChange={(e) => setRole(e.target.value)} style={field}>
          <option value="employee">Employee</option>
          <option value="owner">Owner</option>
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
      <div style={{ display: "flex", gap: 8, marginTop: "1rem", flexWrap: "wrap" }}>
        {recording
          ? <button type="button" onClick={stop} style={button}>Stop</button>
          : <button type="button" onClick={() => { void start().catch(() => setStatus("The microphone was blocked.")); }} style={button}>Record</button>}
        <button type="button" disabled={busy} onClick={() => { void submit(); }} style={button}>Submit</button>
      </div>
      {blob && <p>Recording ready ({Math.round(blob.size / 1024)} KB).</p>}
      {status && <p role="status">{status}</p>}
      {admin && (
        <section style={{ marginTop: "2.5rem" }}>
          <h2 style={{ fontWeight: 500 }}>Recordings</h2>
          <p>Listen here. Marking a voice keeps it for the website list. It does not publish lesson clips until that voice is rendered.</p>
          {(people || []).length === 0 && <p>No recordings yet.</p>}
          <ul style={{ listStyle: "none", padding: 0 }}>
            {(people || []).map((person) => (
              <li key={person.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "0.6rem 0", borderTop: "1px solid #eadfD2" }}>
                <strong>{person.name}</strong>
                <span>{person.role}</span>
                <span>{person.created_at.replace("T", " ").replace("Z", " UTC")}</span>
                <button type="button" onClick={() => { void play(person.id); }} style={button}>Play</button>
                <button type="button" onClick={() => { void mark(person, !person.use_on_website); }} style={button}>
                  {person.use_on_website ? "Marked for the website" : "Add to the website list"}
                </button>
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
