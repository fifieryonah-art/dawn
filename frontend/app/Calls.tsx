"use client";

import { useCallback, useEffect, useState } from "react";

type Call = { id: number; name: string; note: string };
const API = process.env.NEXT_PUBLIC_API_URL ?? "/api";

export default function Calls({ refreshKey = 0 }: { refreshKey?: number }) {
  const [calls, setCalls] = useState<Call[]>([]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API}/calls`);
      if (!res.ok) throw new Error(String(res.status));
      setCalls(await res.json());
    } catch {
      setMsg("Could not load your calls.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  async function add() {
    if (!name.trim()) return;
    try {
      const res = await fetch(`${API}/calls`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, note }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setName("");
      setNote("");
      setOpen(false);
      setMsg("");
      load();
    } catch {
      setMsg("Could not save that call.");
    }
  }

  async function done(id: number) {
    try {
      const res = await fetch(`${API}/calls/${id}`, { method: "PATCH" });
      if (!res.ok) throw new Error(String(res.status));
      setCalls((c) => c.filter((x) => x.id !== id));
    } catch {
      setMsg("Could not update that call.");
    }
  }

  return (
    <section className="card" aria-label="Calls to return">
      <div className="card-head">
        <h2>Calls to return</h2>
        <button className="link" onClick={() => setOpen((o) => !o)}>{open ? "Cancel" : "Log a call"}</button>
      </div>
      {calls.length === 0 && <p className="muted" style={{ margin: 0 }}>No missed calls. Tell Dawn, or log one yourself.</p>}
      {calls.map((c) => (
        <div className="line" key={c.id}>
          <span>{c.name}{c.note ? <span className="muted"> · {c.note}</span> : null}</span>
          <button className="link" onClick={() => done(c.id)} aria-label={`Mark ${c.name} as called back`}>Called back</button>
        </div>
      ))}
      {open && (
        <div className="stack">
          <input className="sel" value={name} onChange={(e) => setName(e.target.value)} placeholder="Who called?" aria-label="Caller name" maxLength={80} />
          <input className="sel" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" maxLength={200} />
          <button className="btn" onClick={add} disabled={!name.trim()}>Save</button>
        </div>
      )}
      {msg && <p className="muted" role="status">{msg}</p>}
    </section>
  );
}