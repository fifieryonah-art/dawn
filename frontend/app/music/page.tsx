"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Now = { video_id: string; title: string; channel: string } | null;
type Taste = { id: number; text: string };

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api";
const MOODS = ["Calm", "Upbeat", "Focus", "Gospel", "Afrobeat"];
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, init);
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(typeof err?.detail === "string" ? err.detail : "Request failed");
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export default function MusicPage() {
  const [configured, setConfigured] = useState(true);
  const [now, setNow] = useState<Now>(null);
  const [tastes, setTastes] = useState<Taste[]>([]);
  const [query, setQuery] = useState("");
  const [taste, setTaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const s = await call<{ configured: boolean }>("/music/status");
      setConfigured(s.configured);
      setNow(await call<Now>("/music/now"));
      setTastes(await call<Taste[]>("/music/tastes"));
    } catch {
      setMsg("Could not load music. Is the backend running on port 8000?");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function play(mood?: string, q?: string) {
    setBusy(true);
    setMsg("");
    try {
      setNow(
        await call<Now>("/music/play", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mood: mood ?? null, query: q ?? null }),
        })
      );
      setQuery("");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not play that.");
    } finally {
      setBusy(false);
    }
  }

  async function addTaste() {
    const text = taste.trim();
    if (!text) return;
    try {
      const saved = await call<Taste>("/music/tastes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      setTastes((t) => (t.some((x) => x.id === saved.id) ? t : [...t, saved]));
      setTaste("");
      setMsg("");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not save that.");
    }
  }

  async function removeTaste(id: number) {
    try {
      await call(`/music/tastes/${id}`, { method: "DELETE" });
      setTastes((t) => t.filter((x) => x.id !== id));
    } catch {
      setMsg("Could not remove that.");
    }
  }

  const safe = now && VIDEO_ID.test(now.video_id);

  return (
    <div className="app">
      <div className="top">
        <div className="logo" aria-hidden>D</div>
        <div className="brand">Music<small>Played from your taste</small></div>
      </div>

      {!configured && (
        <section className="card">
          <h2>Music is not set up yet</h2>
          <p className="muted">Add YOUTUBE_API_KEY to backend/.env, then restart the backend.</p>
        </section>
      )}

      <section className="card" aria-label="Now playing">
        <h2>Now playing</h2>
        {safe && now ? (
          <>
            <iframe
              className="player"
              src={`https://www.youtube-nocookie.com/embed/${now.video_id}?autoplay=1&playsinline=1&rel=0`}
              title={now.title}
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
            />
            <p style={{ margin: "8px 0 0" }}>{now.title}</p>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              {now.channel} ·{" "}
              <a href={`https://www.youtube.com/watch?v=${now.video_id}`} target="_blank" rel="noopener noreferrer">Open on YouTube</a>
            </p>
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>Nothing playing yet. Pick a mood below, or ask Dawn to play something.</p>
        )}
      </section>

      <section className="card" aria-label="Play music">
        <h2>Play something</h2>
        <div className="filters">
          {MOODS.map((m) => (
            <button key={m} className="chip" onClick={() => play(m)} disabled={busy}>{m}</button>
          ))}
        </div>
        <div className="goal">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && query.trim() && play(undefined, query)}
            placeholder="An artist, song or style"
            aria-label="What to play"
            maxLength={100}
          />
          <button className="btn" onClick={() => play(undefined, query)} disabled={busy || !query.trim()}>
            {busy ? "Finding…" : "Play"}
          </button>
        </div>
        <p className="muted" style={{ margin: "8px 0 0" }}>Moods mix in a random item from your taste list.</p>
      </section>

      <section className="card" aria-label="My music taste">
        <div className="card-head"><h2>My taste</h2><span className="muted">{tastes.length} saved</span></div>
        {tastes.length === 0 && <p className="muted">Nothing yet. Add genres or artists, or tell Dawn what you like.</p>}
        {tastes.map((t) => (
          <div className="line" key={t.id}>
            <span>{t.text}</span>
            <button className="link" onClick={() => removeTaste(t.id)} aria-label={`Remove ${t.text}`}>Remove</button>
          </div>
        ))}
        <div className="goal">
          <input
            value={taste}
            onChange={(e) => setTaste(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addTaste()}
            placeholder="e.g. lo-fi, Burna Boy, gospel"
            aria-label="New music taste"
            maxLength={60}
          />
          <button className="btn" onClick={addTaste}>Save</button>
        </div>
      </section>

      {msg && <p className="muted" role="status">{msg}</p>}

      <nav aria-label="Main">
        <Link className="tab" href="/">Today</Link>
        <Link className="tab" href="/mail">Mail</Link>
        <span />
        <Link className="tab" href="/jobs">Jobs</Link>
        <Link className="tab active" href="/music">Music</Link>
      </nav>
    </div>
  );
}