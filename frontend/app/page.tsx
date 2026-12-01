"use client";

import { useEffect, useRef, useState } from "react";
import MemoryCard from "./MemoryCard";

type Status = "Planned" | "In progress" | "Done";
type Task = { id: number; title: string; hint: string; status: Status };
type Filter = "All" | Status;
type Mode = "Voice" | "Both" | "Text";

type RecEvent = { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> };
type Rec = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: RecEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

const FILTERS: Filter[] = ["All", "Planned", "In progress", "Done"];
const MODES: Mode[] = ["Voice", "Both", "Text"];
const API = process.env.NEXT_PUBLIC_API_URL;
const VOICE_LANG = "en-GB"; // language the microphone listens for

export default function Home() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [thinking, setThinking] = useState(false);
  const [listening, setListening] = useState(false);
  const [mode, setMode] = useState<Mode>("Both");
  const [filter, setFilter] = useState<Filter>("All");
  const [goal, setGoal] = useState("");
  const [greeting, setGreeting] = useState("Hello");
  const [dateText, setDateText] = useState("");
  const [showEvening, setShowEvening] = useState(false);
  const [note, setNote] = useState("");
  const [backendMsg, setBackendMsg] = useState("");
  const [memVersion, setMemVersion] = useState(0);
  const recRef = useRef<Rec | null>(null);

  useEffect(() => {
    const now = new Date();
    const h = now.getHours();
    setGreeting(h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening");
    setDateText(now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }));
    setShowEvening(h >= 18);
  }, []);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`${API}/tasks`);
        if (!res.ok) throw new Error(String(res.status));
        setTasks(await res.json());
      } catch {
        setNote("Could not load tasks. Is the backend running on port 8000?");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const visible = tasks.filter((t) => filter === "All" || t.status === filter);
  const done = tasks.filter((t) => t.status === "Done").length;
  const open = tasks.length - done;

  function speak(text: string) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }

  function showReply(text: string) {
    setNote(mode === "Voice" ? "🔊 Dawn is replying by voice" : text);
    if (mode !== "Text") speak(text);
  }

  async function toggle(id: number) {
    const task = tasks.find((t) => t.id === id);
    if (!task) return;
    const next: Status = task.status === "Done" ? "Planned" : "Done";
    try {
      const res = await fetch(`${API}/tasks/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const updated: Task = await res.json();
      setTasks((all) => all.map((t) => (t.id === id ? updated : t)));
      setNote("");
    } catch {
      setNote("Could not save that change. Try again.");
    }
  }

  async function addGoal() {
    const text = goal.trim();
    if (!text) return;
    try {
      const res = await fetch(`${API}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: text }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const created: Task = await res.json();
      setTasks((all) => [...all, created]);
      setGoal("");
      setNote("");
    } catch {
      setNote("Could not add that goal. Try again.");
    }
  }

  async function planGoal(text: string) {
    const clean = text.trim();
    if (!clean) return;
    setThinking(true);
    setNote("");
    try {
      const res = await fetch(`${API}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: clean }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const list = await fetch(`${API}/tasks`);
      if (list.ok) setTasks(await list.json());
      showReply(data.reply);
      setMemVersion((v) => v + 1);
      setGoal("");
    } catch {
      setNote("Dawn could not plan that right now. You can still add it as a task.");
    } finally {
      setThinking(false);
    }
  }

  function toggleMic() {
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => Rec;
      webkitSpeechRecognition?: new () => Rec;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setNote("Voice input is not supported in this browser. Try Chrome or Edge.");
      return;
    }
    const rec = new Ctor();
    rec.lang = VOICE_LANG;
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = "";

    rec.onresult = (e) => {
      let finalPart = "";
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalPart += r[0].transcript;
        else interim += r[0].transcript;
      }
      finalText = finalPart;
      setNote(`Listening… ${finalPart}${interim}`);
    };
    rec.onerror = (e) => {
      const messages: Record<string, string> = {
        "not-allowed": "Microphone access is blocked. Allow it in your browser's site settings.",
        "no-speech": "I did not hear anything. Tap the microphone and try again.",
        network: "Voice recognition needs an internet connection.",
      };
      setNote(messages[e.error] ?? "Voice input stopped unexpectedly.");
    };
    rec.onend = () => {
      setListening(false);
      recRef.current = null;
      const text = finalText.trim();
      if (text) planGoal(text);
    };

    try {
      recRef.current = rec;
      setListening(true);
      setNote("Listening…");
      rec.start();
    } catch {
      setListening(false);
      setNote("Could not start the microphone. Try again.");
    }
  }

  async function checkBackend() {
    setBackendMsg("Checking…");
    try {
      const res = await fetch(`${API}/health`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setBackendMsg(`Backend: ${data.status}`);
    } catch {
      setBackendMsg("Backend not reachable");
    }
  }

  return (
    <div className="app">
      <div className="top">
        <div className="logo" aria-hidden>D</div>
        <div className="brand">Dawn<small>{dateText}</small></div>
        <div className="spacer" />
        <span className="chip">♪ Calm Lo-Fi</span>
        <button className="icon-btn" aria-label="Settings" onClick={() => setNote("Settings screen comes later")}>⚙</button>
      </div>

      <div className="hello">
        <h1>{greeting}, Sam</h1>
        <span className="alarm">⏰ 07:00</span>
      </div>

      <section className="card" aria-label="Morning briefing">
        <div className="card-head"><h2>Morning briefing</h2><span className="muted">Ready</span></div>
        <div className="stats">
          <div className="stat"><b>2</b><span>Events</span></div>
          <div className="stat"><b>2</b><span>Priority mail</span></div>
          <div className="stat"><b>3</b><span>Job matches</span></div>
        </div>
        <div className="line"><span>Design sync with Maya</span><span className="muted">10:30</span></div>
        <div className="line">
          <span>Missed call: Alex Chen</span>
          <button className="link" onClick={() => setNote("Call back reminder set (sample)")}>Call back</button>
        </div>
        <div className="line">
          <span className="muted">Missed a call that is not listed?</span>
          <button className="link" onClick={() => setNote("Log a missed call comes later")}>Log a call</button>
        </div>
      </section>

      <section className="card" aria-label="Today's goal">
        <h2>What do you want to do today?</h2>
        <div className="goal">
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addGoal()}
            placeholder="Speak or type a goal for today"
            aria-label="Goal for today"
          />
          <button className="btn" onClick={addGoal}>Add</button>
          <button className="btn alt" onClick={() => planGoal(goal)} disabled={thinking}>
            {thinking ? "Planning…" : "Plan it"}
          </button>
        </div>
        <div className="modes" role="group" aria-label="Reply mode">
          <span className="muted">Replies:</span>
          {MODES.map((m) => (
            <button key={m} className={`chip ${mode === m ? "on" : ""}`} onClick={() => setMode(m)}>{m}</button>
          ))}
        </div>
        <p className="muted">Add saves one task. Plan it, or the microphone, asks Dawn to break your goal into steps.</p>
      </section>

      <section className="card" aria-label="Today's tasks">
        <div className="card-head"><h2>Today’s tasks</h2><span className="muted">{tasks.length} tasks</span></div>
        <div className="filters">
          {FILTERS.map((f) => (
            <button key={f} className={`chip ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)}>{f}</button>
          ))}
        </div>
        {loading && <p className="muted">Loading your tasks…</p>}
        {!loading && visible.length === 0 && <p className="muted">Nothing here yet. Add a goal above to get started.</p>}
        {visible.map((t) => (
          <div key={t.id} className={`task ${t.status === "Done" ? "done" : ""}`}>
            <button
              className={`check ${t.status === "Done" ? "done" : ""}`}
              role="checkbox"
              aria-checked={t.status === "Done"}
              aria-label={`Mark ${t.title} as done`}
              onClick={() => toggle(t.id)}
            >
              {t.status === "Done" ? "✓" : ""}
            </button>
            <div className="task-body">
              <div className="task-title">{t.title}</div>
              <div className="muted">{t.hint}</div>
            </div>
            <span className={`pill ${t.status === "Done" ? "done" : t.status === "In progress" ? "prog" : ""}`}>{t.status}</span>
          </div>
        ))}
      </section>

      <MemoryCard refreshKey={memVersion} />
      <section className="card" aria-label="Evening review">
        <button className="evening-toggle" onClick={() => setShowEvening((s) => !s)} aria-expanded={showEvening}>
          <h2>Evening review</h2>
          <span className="muted">{done} done · {open} open {showEvening ? "▴" : "▾"}</span>
        </button>
        {showEvening && (
          <>
            <p className="muted">Check off what you finish today, or carry the remaining tasks into tomorrow’s 07:00 briefing.</p>
            <button className="btn" onClick={() => setNote(`${open} task(s) will carry to tomorrow (sample)`)}>Carry to tomorrow</button>
          </>
        )}
      </section>

      {note && <p className="muted footer-note" role="status">{note}</p>}
      <p className="muted footer-note">
        <button className="link" onClick={checkBackend}>Check backend</button> {backendMsg}
      </p>

      <nav aria-label="Main">
        <button className="tab active">Today</button>
        <button className="tab" disabled>Mail</button>
        <button
          className={`mic ${listening ? "listening" : ""}`}
          aria-label={listening ? "Stop listening" : "Talk to Dawn"}
          aria-pressed={listening}
          onClick={toggleMic}
        >
          🎤
        </button>
        <button className="tab" disabled>Jobs</button>
        <button className="tab" disabled>Music</button>
      </nav>
    </div>
  );
}