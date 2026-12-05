"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useUser } from "./AuthGate";
import Briefing from "./Briefing";
import MemoryCard from "./MemoryCard";
import Calls from "./Calls";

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
const API = process.env.NEXT_PUBLIC_API_URL ?? "/api";
const VOICE_LANG = "en-GB"; // language the microphone listens for

export default function Home() {
  const { user, signOut } = useUser();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [thinking, setThinking] = useState(false);
  const [listening, setListening] = useState(false);
  const [mode, setMode] = useState<Mode>("Both");
  const [filter, setFilter] = useState<Filter>("All");
  const [goal, setGoal] = useState("");
  const [now, setNow] = useState<Date | null>(null);
  const [showEvening, setShowEvening] = useState(false);
  const [note, setNote] = useState("");
  const [backendMsg, setBackendMsg] = useState("");
  const [memVersion, setMemVersion] = useState(0);
  const recRef = useRef<Rec | null>(null);

  useEffect(() => {
    const tick = () => {
      const current = new Date();
      setNow(current);
      if (current.getHours() >= 18) setShowEvening(true);
    };
    tick();
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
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

  async function carryOver() {
    try {
      const res = await fetch(`${API}/tasks/carry`, { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const list = await fetch(`${API}/tasks`);
      if (list.ok) setTasks(await list.json());
      setNote(data.moved ? `${data.moved} task(s) moved to tomorrow.` : "Nothing to move. Everything is done.");
    } catch {
      setNote("Could not move your tasks. Try again.");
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

  const hour = now?.getHours() ?? 12;
  const greeting = !now ? "Hello" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const dateText = now ? now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "";
  const clockText = now ? now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "";
  const firstName = user.name.split(" ")[0];

  return (
    <div className="app">
      <div className="top">
        <div className="logo" aria-hidden>D</div>
        <div className="brand">Dawn<small>{dateText}</small></div>
        <div className="spacer" />
        <Link className="chip" href="/music">♪ Music</Link>
      </div>

      <div className="acct">
        {user.picture && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="avatar" src={user.picture} alt="" referrerPolicy="no-referrer" />
        )}
        <span className="muted">{user.email}</span>
        <span className="spacer" />
        <button className="link" onClick={signOut}>Sign out</button>
      </div>

      <div className="hello">
        <h1>{greeting}{firstName ? `, ${firstName}` : ""}</h1>
        <span className="alarm">🕒 {clockText}</span>
      </div>

      <Briefing refreshKey={memVersion} />
      <Calls refreshKey={memVersion} />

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
        {showEvening &&
          (open === 0 ? (
            <p className="muted">Everything is done for today. Well done!</p>
          ) : (
            <>
              <p className="muted">Still open:</p>
              <ul style={{ margin: "4px 0 10px", paddingLeft: 20 }}>
                {tasks.filter((t) => t.status !== "Done").map((t) => <li key={t.id}>{t.title}</li>)}
              </ul>
              <button className="btn" onClick={carryOver}>Carry to tomorrow</button>
            </>
          ))}
      </section>

      {note && <p className="muted footer-note" role="status">{note}</p>}
      <p className="muted footer-note">
        <button className="link" onClick={checkBackend}>Check backend</button> {backendMsg}
      </p>

      <nav aria-label="Main">
        <button className="tab active">Today</button>
        <Link className="tab" href="/mail">Mail</Link>
        <button
          className={`mic ${listening ? "listening" : ""}`}
          aria-label={listening ? "Stop listening" : "Talk to Dawn"}
          aria-pressed={listening}
          onClick={toggleMic}
        >
          🎤
        </button>
        <Link className="tab" href="/jobs">Jobs</Link>
        <Link className="tab" href="/music">Music</Link>
      </nav>
    </div>
  );
}