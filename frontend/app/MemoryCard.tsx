"use client";

import { useEffect, useState } from "react";

type Memory = { id: number; content: string };
const API = process.env.NEXT_PUBLIC_API_URL ?? "/api";

export default function MemoryCard({ refreshKey }: { refreshKey: number }) {
  const [items, setItems] = useState<Memory[]>([]);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`${API}/memories`);
        if (!res.ok) throw new Error(String(res.status));
        setItems(await res.json());
      } catch {
        setMsg("Could not load what Dawn remembers.");
      }
    }
    load();
  }, [refreshKey]);

  async function add() {
    const content = text.trim();
    if (!content) return;
    try {
      const res = await fetch(`${API}/memories`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.detail ?? "failed");
      }
      const saved: Memory = await res.json();
      setItems((all) => (all.some((m) => m.id === saved.id) ? all : [...all, saved]));
      setText("");
      setMsg("");
    } catch (e) {
      setMsg(e instanceof Error && e.message !== "failed" ? e.message : "Could not save that.");
    }
  }

  async function remove(id: number) {
    try {
      const res = await fetch(`${API}/memories/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(String(res.status));
      setItems((all) => all.filter((m) => m.id !== id));
    } catch {
      setMsg("Could not delete that.");
    }
  }

  return (
    <section className="card" aria-label="What Dawn knows about me">
      <div className="card-head"><h2>What Dawn knows about me</h2><span className="muted">{items.length} saved</span></div>
      {items.length === 0 && (
        <p className="muted">Nothing yet. Tell Dawn a preference, like “I study best in the evening”, or add one below.</p>
      )}
      {items.map((m) => (
        <div key={m.id} className="line">
          <span>{m.content}</span>
          <button className="link" onClick={() => remove(m.id)} aria-label={`Forget: ${m.content}`}>Forget</button>
        </div>
      ))}
      <div className="goal">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          placeholder="Add a preference"
          aria-label="New preference"
          maxLength={200}
        />
        <button className="btn" onClick={add}>Save</button>
      </div>
      {msg && <p className="muted" role="status">{msg}</p>}
    </section>
  );
}