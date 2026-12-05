"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type Job = {
  id: number;
  title: string;
  company: string;
  url: string | null;
  source: string;
  snippet: string;
  fit: number | null;
  why: string;
  status: string;
};
type Tailored = { cv: string; changes: string[]; gaps: string[] };

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api";
const STATUSES = ["New", "Saved", "Applied", "Interview", "Rejected"];

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, init);
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(typeof err?.detail === "string" ? err.detail : "Request failed");
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 40) || "tailored"}-cv.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function JobsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [hasCv, setHasCv] = useState(false);
  const [query, setQuery] = useState("");
  const [pasted, setPasted] = useState("");
  const [cvPaste, setCvPaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [showCvPaste, setShowCvPaste] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [letters, setLetters] = useState<Record<number, string>>({});
  const [tailored, setTailored] = useState<Record<number, Tailored>>({});
  const jobFile = useRef<HTMLInputElement>(null);
  const cvFile = useRef<HTMLInputElement>(null);

  async function reload() {
    try {
      setJobs(await call<Job[]>("/jobs"));
      const p = await call<{ has_cv: boolean }>("/profile");
      setHasCv(p.has_cv);
    } catch {
      setMsg("Could not load jobs. Is the backend running on port 8000?");
    }
  }

  useEffect(() => {
    reload();
  }, []);

  async function run(label: string, fn: () => Promise<string | void>) {
    setBusy(label);
    setMsg("");
    try {
      const m = await fn();
      if (m) setMsg(m);
      await reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy("");
    }
  }

  const search = () =>
    run("search", async () => {
      const r = await call<{ added: number; ai: boolean }>("/jobs/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      return `${r.added} new job(s) found.${r.ai ? "" : " The AI model was unavailable, so fit scores are missing."}`;
    });

  const sendFile = (path: string, file: File, done: string) =>
    run("file", async () => {
      const fd = new FormData();
      fd.append("file", file);
      await call(path, { method: "POST", body: fd });
      return done;
    });

  const addPasted = () =>
    run("paste", async () => {
      await call("/jobs/text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: pasted }),
      });
      setPasted("");
      setShowPaste(false);
      return "Job added.";
    });

  const saveCvText = () =>
    run("cv", async () => {
      await call("/profile/cv/text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cvPaste }),
      });
      setCvPaste("");
      setShowCvPaste(false);
      return "CV saved.";
    });

  const clearCv = () =>
    run("cv", async () => {
      await call("/profile/cv", { method: "DELETE" });
      return "CV removed.";
    });

  const setStatus = (id: number, status: string) =>
    run("status", async () => {
      await call(`/jobs/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
    });

  const draft = (id: number) =>
    run(`letter${id}`, async () => {
      const r = await call<{ letter: string }>(`/jobs/${id}/letter`, { method: "POST" });
      setLetters((l) => ({ ...l, [id]: r.letter }));
    });

  const tailor = (id: number) =>
    run(`tailor${id}`, async () => {
      const r = await call<Tailored>(`/jobs/${id}/tailor`, { method: "POST" });
      setTailored((t) => ({ ...t, [id]: r }));
    });

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMsg(`${label} copied.`);
    } catch {
      setMsg("Could not copy. Select the text and copy it by hand.");
    }
  }

  function drop<T>(setter: React.Dispatch<React.SetStateAction<Record<number, T>>>, id: number) {
    setter((s) => {
      const n = { ...s };
      delete n[id];
      return n;
    });
  }

  return (
    <div className="app">
      <div className="top">
        <div className="logo" aria-hidden>D</div>
        <div className="brand">Jobs<small>Find, score and apply</small></div>
      </div>

      <section className="card" aria-label="Your CV">
        <div className="card-head">
          <h2>Your CV</h2>
          <span className="pill">{hasCv ? "Saved" : "Not added"}</span>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Letters and tailored CVs use only what is in your CV. It is stored on your computer and sent to the AI model when it scores jobs or writes for you.
        </p>
        <div className="row">
          <button className="btn" onClick={() => cvFile.current?.click()} disabled={busy === "file"}>Upload CV</button>
          <button className="btn alt" onClick={() => setShowCvPaste((s) => !s)}>Paste text</button>
          {hasCv && <button className="link" onClick={clearCv}>Remove CV</button>}
        </div>
        <input
          ref={cvFile}
          type="file"
          accept="application/pdf,image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) sendFile("/profile/cv/upload", f, "CV saved.");
          }}
        />
        {showCvPaste && (
          <div className="stack">
            <textarea value={cvPaste} onChange={(e) => setCvPaste(e.target.value)} placeholder="Paste your CV text here" aria-label="CV text" maxLength={8000} />
            <button className="btn" onClick={saveCvText}>Save CV</button>
          </div>
        )}
      </section>

      <section className="card" aria-label="Find jobs">
        <h2>Find jobs</h2>
        <div className="goal">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && query.trim() && search()}
            placeholder="e.g. data analyst"
            aria-label="Job search"
            maxLength={80}
          />
          <button className="btn" onClick={search} disabled={busy === "search" || !query.trim()}>
            {busy === "search" ? "Searching…" : "Search remote jobs"}
          </button>
        </div>
        <p className="muted" style={{ margin: "8px 0 0" }}>
          Remote jobs come from <a href="https://remotive.com" target="_blank" rel="noopener noreferrer">Remotive</a>. You can also ask Dawn on the Today screen, for example “are there jobs for data analysts?”. For local jobs, add an advert below.
        </p>
        <div className="row">
          <button className="btn alt" onClick={() => jobFile.current?.click()} disabled={busy === "file"}>
            {busy === "file" ? "Reading…" : "Upload a job advert"}
          </button>
          <button className="btn alt" onClick={() => setShowPaste((s) => !s)}>Paste an advert</button>
        </div>
        <input
          ref={jobFile}
          type="file"
          accept="application/pdf,image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) sendFile("/jobs/upload", f, "Job added.");
          }}
        />
        {showPaste && (
          <div className="stack">
            <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Paste the job advert here" aria-label="Job advert text" maxLength={8000} />
            <button className="btn" onClick={addPasted} disabled={pasted.trim().length < 20}>Add job</button>
          </div>
        )}
      </section>

      {msg && <p className="muted" role="status">{msg}</p>}
      {jobs.length === 0 && <p className="muted">No jobs yet. Search above or add an advert.</p>}

      {jobs.map((j) => (
        <section key={j.id} className="card">
          <div className="card-head">
            <span className="sender">{j.title}</span>
            {j.fit !== null && <span className="fit">{j.fit}% fit</span>}
          </div>
          <div className="muted">{j.company || "Company not stated"} · {j.source}</div>
          {j.why && <p style={{ margin: "8px 0 0" }}>{j.why}</p>}
          <p className="muted" style={{ margin: "6px 0 0" }}>{j.snippet}…</p>
          {j.url && (
            <p style={{ margin: "6px 0 0" }}>
              <a href={j.url} target="_blank" rel="noopener noreferrer">View on {j.source}</a>
            </p>
          )}
          <div className="row">
            <label className="muted" htmlFor={`st${j.id}`}>Status</label>
            <select id={`st${j.id}`} className="sel" value={j.status} onChange={(e) => setStatus(j.id, e.target.value)}>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>

          <div className="row">
            <button className="btn" onClick={() => draft(j.id)} disabled={busy === `letter${j.id}` || letters[j.id] !== undefined}>
              {busy === `letter${j.id}` ? "Writing…" : "Draft application letter"}
            </button>
            <button className="btn alt" onClick={() => tailor(j.id)} disabled={busy === `tailor${j.id}` || tailored[j.id] !== undefined}>
              {busy === `tailor${j.id}` ? "Tailoring…" : "Tailor my CV"}
            </button>
          </div>

          {letters[j.id] !== undefined && (
            <>
              <h3 style={{ margin: "12px 0 0", fontSize: 15 }}>Application letter</h3>
              <textarea
                className="draft"
                value={letters[j.id]}
                onChange={(e) => setLetters((l) => ({ ...l, [j.id]: e.target.value }))}
                aria-label={`Application letter for ${j.title}`}
              />
              <div className="row">
                <button className="btn" onClick={() => copy(letters[j.id], "Letter")}>Copy letter</button>
                <button className="btn alt" onClick={() => drop(setLetters, j.id)}>Discard</button>
              </div>
              <p className="muted">Check every detail before you send it. Fill in the [brackets].</p>
            </>
          )}

          {tailored[j.id] !== undefined && (
            <>
              <h3 style={{ margin: "12px 0 0", fontSize: 15 }}>Tailored CV</h3>
              {tailored[j.id].changes.length > 0 && (
                <>
                  <p className="muted" style={{ margin: "6px 0 0" }}>What changed:</p>
                  <ul style={{ margin: "4px 0 0", paddingLeft: 20 }}>
                    {tailored[j.id].changes.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                </>
              )}
              {tailored[j.id].gaps.length > 0 && (
                <>
                  <p className="muted" style={{ margin: "8px 0 0" }}>
                    The job asks for these, but your CV does not show them. Add them yourself only if they are true:
                  </p>
                  <ul style={{ margin: "4px 0 0", paddingLeft: 20 }}>
                    {tailored[j.id].gaps.map((g, i) => <li key={i}>{g}</li>)}
                  </ul>
                </>
              )}
              <textarea
                className="draft"
                style={{ minHeight: 260 }}
                value={tailored[j.id].cv}
                onChange={(e) => setTailored((t) => ({ ...t, [j.id]: { ...t[j.id], cv: e.target.value } }))}
                aria-label={`Tailored CV for ${j.title}`}
              />
              <div className="row">
                <button className="btn" onClick={() => copy(tailored[j.id].cv, "CV")}>Copy CV</button>
                <button className="btn alt" onClick={() => download(j.title, tailored[j.id].cv)}>Download .txt</button>
                <button className="btn alt" onClick={() => drop(setTailored, j.id)}>Discard</button>
              </div>
              <p className="muted">Your original CV is unchanged. Read every line before you use this version.</p>
            </>
          )}
        </section>
      ))}

      <nav aria-label="Main">
        <Link className="tab" href="/">Today</Link>
        <Link className="tab" href="/mail">Mail</Link>
        <span />
        <Link className="tab active" href="/jobs">Jobs</Link>
        <Link className="tab" href="/music">Music</Link>
      </nav>
    </div>
  );
}