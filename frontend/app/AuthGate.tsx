"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

export type User = { id: number; name: string; email: string; picture: string };
type Ctx = { user: User; signOut: () => Promise<void> };

const UserContext = createContext<Ctx | null>(null);
const API = process.env.NEXT_PUBLIC_API_URL ?? "/api";

export function useUser(): Ctx {
  const c = useContext(UserContext);
  if (!c) throw new Error("useUser must be used inside AuthGate");
  return c;
}

const NOTICES: Record<string, string> = {
  denied: "Sign-in was cancelled.",
  failed: "Sign-in failed. Please try again.",
  private: "This Dawn is private for now. It belongs to another account.",
};

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [offline, setOffline] = useState(false);
  const [notice, setNotice] = useState(() => {
    if (typeof window === "undefined") return "";
    const code = new URLSearchParams(window.location.search).get("login");
    return code ? NOTICES[code] ?? "" : "";
  });

  const check = useCallback(async () => {
    try {
      const res = await fetch(`${API}/auth/me`, { cache: "no-store", credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setUser(data.user ?? null);
      setOffline(false);
    } catch {
      setOffline(true);
      setUser((u) => (u === undefined ? null : u));
    }
  }, []);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("login");
    if (code) window.history.replaceState(null, "", window.location.pathname);
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [check]);

  const signOut = useCallback(async () => {
    try {
      await fetch(`${API}/auth/logout`, { method: "POST", credentials: "include" });
    } catch {
      /* the cookie is cleared by the server when it can be reached */
    }
    setUser(null);
    setNotice("You have signed out.");
  }, []);

  if (user === undefined) {
    return <div className="center"><p className="muted">Loading…</p></div>;
  }

  if (!user && offline) {
    return (
      <div className="center">
        <section className="card">
          <h2>Cannot reach Dawn</h2>
          <p className="muted">Is the backend running on port 8000?</p>
          <button className="btn" onClick={check}>Try again</button>
        </section>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="center">
        <section className="card">
          <div className="logo" aria-hidden style={{ margin: "0 auto 12px" }}>D</div>
          <h1 style={{ margin: "0 0 6px" }}>Welcome to Dawn</h1>
          <p className="muted">Your voice-first assistant for your day, your mail, your jobs and your music.</p>
          {notice && <p role="status">{notice}</p>}
          <a className="btn" href={`${API}/auth/signin`}>Continue with Google</a>
          <p className="muted" style={{ marginBottom: 0 }}>
            You stay signed in on this device until you sign out.
          </p>
        </section>
      </div>
    );
  }

  return <UserContext.Provider value={{ user, signOut }}>{children}</UserContext.Provider>;
}