"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Priority = "high" | "normal" | "low";
type Email = {
  id: string;
  from: string;
  subject: string;
  date: string;
  summary: string;
  priority: Priority;
  needs_reply: boolean;
};

const API = process.env.NEXT_PUBLIC_API_URL;
const LABEL: Record<Priority, string> = { high: "Important", normal: "Normal", low: "Low" };

function shortDate(s: string) {
  const d = new Date(s);
  if (isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

export default function MailPage() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [emails, setEmails] = useState<Email[]>([]);
  const [aiOk, setAiOk] = useState(true);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  async function loadMail() {
    setLoading(true);
    try {
      const res = await fetch(`${API}/mail`);
      if (res.status === 401) {
        const err = await res.json().catch(() => null);
        setConnected(false);
        setMsg(err?.detail === "login_expired" ? "Your Google login expired. Please connect again." : "");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setEmails(data.emails);
      setAiOk(data.ai);
      setMsg("");
    } catch {
      setMsg("Could not read your email right now. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("google");
    if (result === "denied") setMsg("Google sign-in was cancelled.");
    if (result === "failed") setMsg("Google sign-in failed. Please try again.");
    async function start() {
      try {
        const res = await fetch(`${API}/auth/status`);
        const data = await res.json();
        setConnected(data.connected);
        if (data.connected) loadMail();
      } catch {
        setConnected(false);
        setMsg("Could not reach the backend. Is it running on port 8000?");
      }
    }
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function connect() {
    window.location.href = `${API}/auth/google/login`;
  }

  async function disconnect() {
    try {
      await fetch(`${API}/auth/google/disconnect`, { method: "POST" });
    } finally {
      setConnected(false);
      setEmails([]);
      setDrafts({});
    }
  }

  async function draft(id: string) {
    setBusy(id);
    setMsg("");
    try {
      const res = await fetch(`${API}/mail/${id}/draft`, { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setDrafts((d) => ({ ...d, [id]: data.draft }));
    } catch {
      setMsg("Could not write a draft right now. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMsg("Draft copied.");
    } catch {
      setMsg("Could not copy. Select the text and copy it by hand.");
    }
  }

  return (
    <div className="app">
      <div className="top">
        <div className="logo" aria-hidden>D</div>
        <div className="brand">Mail<small>Your inbox, summarized</small></div>
        <div className="spacer" />
        {connected && <button className="link" onClick={loadMail}>Refresh</button>}
      </div>

      {connected === null && <p className="muted">Checking your Google connection…</p>}

      {connected === false && (
        <section className="card">
          <h2>Connect your Gmail</h2>
          <p className="muted">
            Dawn gets read-only access to your inbox. It cannot send, delete or change anything.
            Google will show a warning that the app is unverified, because it is in testing mode.
            Choose Advanced, then continue.
          </p>
          <button className="btn" onClick={connect}>Connect Google</button>
        </section>
      )}

      {connected && loading && <p className="muted">Reading your inbox…</p>}
      {connected && !loading && !aiOk && (
        <p className="muted">The AI model is unavailable, so summaries and priorities are not shown.</p>
      )}
      {connected && !loading && emails.length === 0 && <p className="muted">No emails to show.</p>}

      {connected &&
        emails.map((m) => (
          <section key={m.id} className="card">
            <div className="card-head">
              <span className="sender">{m.from}</span>
              <span className={`pill ${m.priority === "high" ? "prog" : ""}`}>{LABEL[m.priority]}</span>
            </div>
            <div>{m.subject}</div>
            <p className="muted" style={{ margin: "6px 0 0" }}>{m.summary}</p>
            <p className="muted" style={{ margin: "4px 0 0" }}>{shortDate(m.date)}</p>

            {drafts[m.id] !== undefined ? (
              <>
                <textarea
                  className="draft"
                  value={drafts[m.id]}
                  onChange={(e) => setDrafts((d) => ({ ...d, [m.id]: e.target.value }))}
                  aria-label={`Draft reply to ${m.from}`}
                />
                <div className="row">
                  <button className="btn" onClick={() => copy(drafts[m.id])}>Copy draft</button>
                  <button
                    className="btn alt"
                    onClick={() =>
                      setDrafts((d) => {
                        const next = { ...d };
                        delete next[m.id];
                        return next;
                      })
                    }
                  >
                    Discard
                  </button>
                </div>
                <p className="muted">Nothing is sent. Sending comes in the next step.</p>
              </>
            ) : m.needs_reply ? (
              <div className="row">
                <button className="btn" onClick={() => draft(m.id)} disabled={busy === m.id}>
                  {busy === m.id ? "Writing…" : "Draft reply"}
                </button>
              </div>
            ) : (
              <p className="muted">No reply needed.</p>
            )}
          </section>
        ))}

      {msg && <p className="muted footer-note" role="status">{msg}</p>}
      {connected && (
        <p className="footer-note"><button className="link" onClick={disconnect}>Disconnect Google</button></p>
      )}

      <nav aria-label="Main">
        <Link className="tab" href="/">Today</Link>
        <Link className="tab active" href="/mail">Mail</Link>
        <span />
        <Link className="tab" href="/jobs">Jobs</Link>
        <button className="tab" disabled>Music</button>
      </nav>
    </div>
  );
}