"use client";

import { useCallback, useEffect, useState } from "react";

type Ev = { title: string; time: string };
type Data = {
  connected: boolean;
  needs_reconnect: boolean;
  events: Ev[] | null;
  events_error: boolean;
  unread_important: string | null;
  job_matches: number;
  tasks_open: number;
};

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api";

export default function Briefing({ refreshKey = 0 }: { refreshKey?: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/briefing`);
      if (!res.ok) throw new Error(String(res.status));
      setData(await res.json());
      setErr("");
    } catch {
      setErr("Could not load your briefing. Is the backend running?");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const connectUrl = `${API}/auth/google/login`;

  return (
    <section className="card" aria-label="Morning briefing">
      <div className="card-head">
        <h2>Morning briefing</h2>
        <button className="link" onClick={load} disabled={loading}>{loading ? "Loading…" : "Refresh"}</button>
      </div>

      {err && <p className="muted" role="status">{err}</p>}

      {data && (
        <>
          <div className="stats">
            <div className="stat"><b>{data.events ? data.events.length : "–"}</b><span>Events</span></div>
            <div className="stat"><b>{data.unread_important ?? "–"}</b><span>Unread important</span></div>
            <div className="stat"><b>{data.job_matches}</b><span>Job matches</span></div>
          </div>

          {!data.connected && (
            <div className="line">
              <span className="muted">Connect Google to see your events and mail.</span>
              <a className="link" href={connectUrl}>Connect</a>
            </div>
          )}
          {data.connected && data.needs_reconnect && (
            <div className="line">
              <span className="muted">Dawn needs your permission to read your calendar.</span>
              <a className="link" href={connectUrl}>Reconnect</a>
            </div>
          )}
          {data.events_error && <p className="muted">Could not read your calendar right now.</p>}
          {data.events && data.events.length === 0 && <p className="muted" style={{ margin: 0 }}>No events today.</p>}
          {data.events?.map((e, i) => (
            <div className="line" key={i}><span>{e.title}</span><span className="muted">{e.time}</span></div>
          ))}
          <p className="muted" style={{ margin: "8px 0 0" }}>
            {data.tasks_open} task{data.tasks_open === 1 ? "" : "s"} still open today.
          </p>
        </>
      )}
    </section>
  );
}