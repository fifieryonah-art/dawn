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
type Ctx = { to: string; from_addr: string; reply_to_differs: boolean; subject: string };

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api";
const LABEL: Record<Priority, string> = { high: "Important", normal: "Normal", low: "Low" };

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, init);
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(typeof err?.detail === "string" ? err.detail : "Request failed");
  }
  return res.json();
}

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
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<Record<string, Ctx>>({});
  const [sent, setSent] = useState<Record<string, string>>({});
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

  const connectUrl = `${API}/auth/google/login`;

  async function disconnect() {
    try {
      await fetch(`${API}/auth/google/disconnect`, { method: "POST" });
    } finally {
      setConnected(false);
      setEmails([]);
      setDrafts({});
      setConfirm({});
    }
  }

  function fail(e: unknown) {
    const m = e instanceof Error ? e.message : "";
    if (m === "needs_reconnect") {
      setNeedsReconnect(true);
      setMsg("");
    } else if (m === "login_expired" || m === "not_connected") {
      setConnected(false);
    } else {
      setMsg(m || "Something went wrong. Please try again.");
    }
  }

  async function draft(id: string) {
    setBusy(id);
    setMsg("");
    try {
      const r = await call<{ draft: string }>(`/mail/${id}/draft`, { method: "POST" });
      setDrafts((d) => ({ ...d, [id]: r.draft }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function review(id: string) {
    setBusy(id);
    setMsg("");
    try {
      const ctx = await call<Ctx>(`/mail/${id}/reply-info`);
      setConfirm((c) => ({ ...c, [id]: ctx }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function send(id: string) {
    const ctx = confirm[id];
    if (!ctx) return;
    setBusy(id);
    setMsg("");
    try {
      const r = await call<{ sent_to: string }>(`/mail/${id}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: drafts[id], to: ctx.to }),
      });
      setSent((s) => ({ ...s, [id]: r.sent_to }));
      drop(setDrafts, id);
      drop(setConfirm, id);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  function drop<T>(setter: React.Dispatch<React.SetStateAction<Record<string, T>>>, id: string) {
    setter((s) => {
      const n = { ...s };
      delete n[id];
      return n;
    });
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
          <h2>Connect your Google account</h2>
          <p className="muted">
            Dawn can read your inbox and calendar. It sends an email only when you review the reply and press Send.
            Google will show a warning that the app is unverified, because it is in testing mode. Choose Advanced, then continue.
          </p>
          <a className="btn" href={connectUrl}>Connect Google</a>
        </section>
      )}

      {needsReconnect && (
        <section className="card">
          <h2>One more permission needed</h2>
          <p className="muted">To send replies, Dawn needs your permission to send email. Reconnect and keep every box ticked.</p>
          <a className="btn" href={connectUrl}>Reconnect Google</a>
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

            {sent[m.id] ? (
              <p style={{ margin: "10px 0 0" }}><span className="pill done">Sent to {sent[m.id]}</span></p>
            ) : drafts[m.id] !== undefined ? (
              <>
                <textarea
                  className="draft"
                  value={drafts[m.id]}
                  onChange={(e) => {
                    setDrafts((d) => ({ ...d, [m.id]: e.target.value }));
                    drop(setConfirm, m.id); // editing means you must review again
                  }}
                  aria-label={`Draft reply to ${m.from}`}
                />
                {confirm[m.id] ? (
                  <div className="alert" role="group" aria-label="Confirm sending">
                    <p><b>To:</b> {confirm[m.id].to}</p>
                    <p><b>Subject:</b> {confirm[m.id].subject}</p>
                    {confirm[m.id].reply_to_differs && (
                      <p><b>Warning:</b> this email asks for replies to a different address than the sender ({confirm[m.id].from_addr}). Make sure that is expected.</p>
                    )}
                    <p className="muted">The reply above is sent exactly as written.</p>
                    <div className="row">
                      <button className="btn" onClick={() => send(m.id)} disabled={busy === m.id}>
                        {busy === m.id ? "Sending…" : `Send to ${confirm[m.id].to}`}
                      </button>
                      <button className="btn alt" onClick={() => drop(setConfirm, m.id)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div className="row">
                    <button className="btn" onClick={() => review(m.id)} disabled={busy === m.id || !drafts[m.id].trim()}>
                      {busy === m.id ? "Checking…" : "Review and send"}
                    </button>
                    <button className="btn alt" onClick={() => copy(drafts[m.id])}>Copy draft</button>
                    <button className="btn alt" onClick={() => drop(setDrafts, m.id)}>Discard</button>
                  </div>
                )}
                <p className="muted">Nothing is sent until you press the Send button in the confirmation box.</p>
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
        <Link className="tab" href="/music">Music</Link>
      </nav>
    </div>
  );
}