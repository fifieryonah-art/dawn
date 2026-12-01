import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

import google_auth as ga
from db import add_memory, delete_memory, get_conn, init_db, list_memories

load_dotenv(Path(__file__).parent / ".env")

# Locally this defaults to localhost. When hosted, set FRONTEND_URL in the host's settings.
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000")

Status = Literal["Planned", "In progress", "Done"]


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(title="Dawn API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted({FRONTEND_URL, "http://localhost:3000", "http://127.0.0.1:3000"}),
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------- models ----------

class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    hint: str = Field(default="", max_length=300)


class TaskUpdate(BaseModel):
    status: Status


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=1000)


class MemoryIn(BaseModel):
    content: str = Field(min_length=1, max_length=200)


def row_to_task(row) -> dict:
    return {
        "id": row["id"],
        "title": row["title"],
        "hint": row["hint"],
        "status": row["status"],
    }


# ---------- basics ----------

@app.get("/")
def root():
    return {"app": "Dawn", "docs": "/docs", "health": "/health"}


@app.get("/health")
def health():
    return {"status": "ok", "app": "Dawn"}


# ---------- tasks ----------

@app.get("/tasks")
def list_tasks():
    conn = get_conn()
    try:
        rows = conn.execute("SELECT * FROM tasks ORDER BY id").fetchall()
        return [row_to_task(r) for r in rows]
    finally:
        conn.close()


@app.post("/tasks", status_code=201)
def create_task(body: TaskCreate):
    hint = body.hint or "Dawn will suggest steps once the agent is connected"
    conn = get_conn()
    try:
        cur = conn.execute(
            "INSERT INTO tasks (title, hint, status) VALUES (?, ?, 'Planned')",
            (body.title.strip(), hint),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (cur.lastrowid,)).fetchone()
        return row_to_task(row)
    finally:
        conn.close()


@app.patch("/tasks/{task_id}")
def update_task(task_id: int, body: TaskUpdate):
    conn = get_conn()
    try:
        cur = conn.execute(
            "UPDATE tasks SET status = ? WHERE id = ?", (body.status, task_id)
        )
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Task not found")
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        return row_to_task(row)
    finally:
        conn.close()


@app.delete("/tasks/{task_id}", status_code=204)
def delete_task(task_id: int):
    conn = get_conn()
    try:
        cur = conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Task not found")
    finally:
        conn.close()


# ---------- agent ----------

@app.post("/chat")
def chat(body: ChatIn):
    try:
        from agent import run_agent  # imported here so the app still starts if AI setup fails
        reply = run_agent(body.message.strip())
    except Exception:
        raise HTTPException(
            status_code=502,
            detail="The assistant is unavailable right now. Your tasks are still saved.",
        )
    return {"reply": reply}


# ---------- long-term memory ----------

@app.get("/memories")
def get_memories():
    return list_memories()


@app.post("/memories", status_code=201)
def create_memory(body: MemoryIn):
    try:
        saved = add_memory(body.content)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not saved:
        raise HTTPException(status_code=400, detail="Nothing to save")
    return saved


@app.delete("/memories/{memory_id}", status_code=204)
def remove_memory(memory_id: int):
    if not delete_memory(memory_id):
        raise HTTPException(status_code=404, detail="Memory not found")


# ---------- Google sign-in ----------

@app.get("/auth/google/login")
def google_login():
    try:
        return RedirectResponse(ga.login_url())
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/auth/google/callback")
def google_callback(state: str = "", code: str = "", error: str = ""):
    if error or not code:
        return RedirectResponse(f"{FRONTEND_URL}/mail?google=denied")
    try:
        ga.finish_login(state, code)
    except Exception:
        return RedirectResponse(f"{FRONTEND_URL}/mail?google=failed")
    return RedirectResponse(f"{FRONTEND_URL}/mail?google=connected")


@app.get("/auth/status")
def auth_status():
    return {"connected": ga.is_connected()}


@app.post("/auth/google/disconnect", status_code=204)
def google_disconnect():
    ga.disconnect()


# ---------- mail ----------

@app.get("/mail")
def mail_inbox():
    try:
        import mailer
        return mailer.inbox()
    except ga.NotConnected:
        raise HTTPException(status_code=401, detail="not_connected")
    except ga.LoginExpired:
        raise HTTPException(status_code=401, detail="login_expired")
    except Exception:
        raise HTTPException(status_code=502, detail="Could not read your email right now.")


@app.post("/mail/{email_id}/draft")
def mail_draft(email_id: str):
    # Drafts happen only through this endpoint, which the Draft reply button calls.
    # It is not an agent tool, so the agent can never write one by itself.
    if not re.fullmatch(r"[0-9a-fA-F]{6,32}", email_id):
        raise HTTPException(status_code=400, detail="Bad email id")
    try:
        import mailer
        return {"draft": mailer.draft_reply(email_id)}
    except ga.NotConnected:
        raise HTTPException(status_code=401, detail="not_connected")
    except ga.LoginExpired:
        raise HTTPException(status_code=401, detail="login_expired")
    except Exception:
        raise HTTPException(status_code=502, detail="Could not write a draft right now.")