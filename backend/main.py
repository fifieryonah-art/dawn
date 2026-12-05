import os
import re
import httpx
from fastapi import File, UploadFile

import jobs as jobsvc
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from clock import today_str, tomorrow_str
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse, Response
from pydantic import BaseModel, Field


import auth
import google_auth as ga
import music
from db import add_memory, delete_memory, get_conn, init_db, list_memories

load_dotenv(Path(__file__).parent / ".env")

# Locally this defaults to localhost. When hosted, set FRONTEND_URL in the host's settings.
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000")

Status = Literal["Planned", "In progress", "Done"]


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    jobsvc.init_jobs_tables()
    music.init_music_tables()
    auth.init_auth_tables()
    yield


app = FastAPI(title="Dawn API", lifespan=lifespan)

PUBLIC_PATHS = {
    "/", "/health", "/docs", "/redoc", "/openapi.json",
    "/auth/signin", "/auth/login/callback", "/auth/me", "/auth/logout",
}


@app.middleware("http")
async def require_login(request: Request, call_next):
    if request.method == "OPTIONS" or request.url.path in PUBLIC_PATHS:
        return await call_next(request)
    user = auth.user_from_token(request.cookies.get(auth.COOKIE))
    if not user:
        return JSONResponse({"detail": "not_signed_in"}, status_code=401)
    request.state.user = user
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted({FRONTEND_URL, "http://localhost:3000", "http://127.0.0.1:3000"}),
    allow_credentials=True,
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

class SendIn(BaseModel):
    body: str = Field(min_length=1, max_length=5000)
    to: str = Field(min_length=3, max_length=320)

class CallIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    note: str = Field(default="", max_length=200)

class PlayIn(BaseModel):
    mood: str | None = Field(default=None, max_length=30)
    query: str | None = Field(default=None, max_length=100)


class TasteIn(BaseModel):
    text: str = Field(min_length=1, max_length=60)

class JobSearch(BaseModel):
    query: str = Field(min_length=1, max_length=80)


class JobText(BaseModel):
    text: str = Field(min_length=20, max_length=8000)


class JobStatus(BaseModel):
    status: Literal["New", "Saved", "Applied", "Interview", "Rejected"]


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
        rows = conn.execute(
            "SELECT * FROM tasks WHERE COALESCE(day, :t) <= :t "
            "AND (COALESCE(day, :t) = :t OR status != 'Done') ORDER BY id",
            {"t": today_str()},
        ).fetchall()
        return [row_to_task(r) for r in rows]
    finally:
        conn.close()


@app.post("/tasks", status_code=201)
def create_task(body: TaskCreate):
    hint = body.hint or "Dawn will suggest steps once the agent is connected"
    conn = get_conn()
    try:
        cur = conn.execute(
            "INSERT INTO tasks (title, hint, status, day) VALUES (?, ?, 'Planned', ?)",
            (body.title.strip(), hint, today_str()),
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


# ---------- jobs ----------

def run_jobs(fn, *args):
    try:
        return fn(*args)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="The job source is not reachable right now.")
    except Exception:
        raise HTTPException(status_code=502, detail="Something went wrong. Please try again.")


def read_upload(file: UploadFile) -> bytes:
    data = file.file.read(jobsvc.MAX_FILE + 1)
    if len(data) > jobsvc.MAX_FILE:
        raise HTTPException(status_code=413, detail="That file is too large (5 MB maximum).")
    return data


@app.get("/jobs")
def get_jobs():
    return jobsvc.list_jobs()


@app.post("/jobs/search")
def jobs_search(body: JobSearch):
    return run_jobs(jobsvc.search_remote, body.query)


@app.post("/jobs/text")
def jobs_text(body: JobText):
    return run_jobs(jobsvc.add_from_text, body.text)


@app.post("/jobs/upload")
def jobs_upload(file: UploadFile = File(...)):
    return run_jobs(jobsvc.add_from_file, read_upload(file))


@app.patch("/jobs/{job_id}")
def jobs_status(job_id: int, body: JobStatus):
    if not run_jobs(jobsvc.set_status, job_id, body.status):
        raise HTTPException(status_code=404, detail="Job not found")
    return {"ok": True}


@app.post("/jobs/{job_id}/letter")
def jobs_letter(job_id: int):
    # Letters are written only through this endpoint, which the Draft button calls.
    # It is not an agent tool, so the agent can never write one by itself.
    return {"letter": run_jobs(jobsvc.draft_letter, job_id)}


@app.post("/jobs/{job_id}/tailor")
def jobs_tailor(job_id: int):
    # Runs only when the Tailor my CV button is pressed. It is not an agent tool.
    return run_jobs(jobsvc.tailor_cv, job_id)


@app.get("/profile")
def get_profile():
    cv = jobsvc.get_cv()
    return {"has_cv": bool(cv), "chars": len(cv)}

# ---------- briefing ----------

@app.get("/briefing")
def get_briefing():
    import briefing
    return briefing.build()


@app.post("/profile/cv/text")
def cv_text(body: JobText):
    run_jobs(jobsvc.set_cv, body.text)
    return {"ok": True}


@app.post("/profile/cv/upload")
def cv_upload(file: UploadFile = File(...)):
    text = run_jobs(jobsvc.file_to_text, read_upload(file))
    run_jobs(jobsvc.set_cv, text)
    return {"ok": True}


@app.delete("/profile/cv", status_code=204)
def cv_delete():
    jobsvc.clear_cv()

def check_id(email_id: str) -> None:
    if not re.fullmatch(r"[0-9a-fA-F]{6,32}", email_id):
        raise HTTPException(status_code=400, detail="Bad email id")


def mail_errors(fn, *args):
    try:
        return fn(*args)
    except ga.NeedsReconnect:
        raise HTTPException(status_code=403, detail="needs_reconnect")
    except ga.NotConnected:
        raise HTTPException(status_code=401, detail="not_connected")
    except ga.LoginExpired:
        raise HTTPException(status_code=401, detail="login_expired")
    except LookupError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception:
        raise HTTPException(status_code=502, detail="Could not complete that right now.")


@app.get("/mail/{email_id}/reply-info")
def mail_reply_info(email_id: str):
    check_id(email_id)
    import mailer
    return mail_errors(mailer.reply_context, email_id)


@app.post("/mail/{email_id}/send")
def mail_send(email_id: str, data: SendIn):
    # Sends only when the user confirms in the app. It is not an agent tool.
    check_id(email_id)
    import mailer
    return mail_errors(mailer.send_reply, email_id, data.body, data.to)


@app.post("/tasks/carry")
def carry_tasks():
    conn = get_conn()
    try:
        cur = conn.execute(
            "UPDATE tasks SET day = :tom WHERE status != 'Done' AND COALESCE(day, :t) <= :t",
            {"tom": tomorrow_str(), "t": today_str()},
        )
        conn.commit()
        return {"moved": cur.rowcount}
    finally:
        conn.close()


@app.get("/calls")
def list_calls():
    conn = get_conn()
    try:
        rows = conn.execute("SELECT id, name, note FROM calls WHERE done = 0 ORDER BY id DESC").fetchall()
        return [{"id": r["id"], "name": r["name"], "note": r["note"]} for r in rows]
    finally:
        conn.close()


@app.post("/calls", status_code=201)
def add_call(body: CallIn):
    name = " ".join(body.name.split())
    if not name:
        raise HTTPException(status_code=400, detail="Who called?")
    conn = get_conn()
    try:
        cur = conn.execute(
            "INSERT INTO calls (name, note) VALUES (?, ?)", (name, " ".join(body.note.split()))
        )
        conn.commit()
        return {"id": cur.lastrowid, "name": name, "note": " ".join(body.note.split())}
    finally:
        conn.close()


@app.patch("/calls/{call_id}")
def call_done(call_id: int):
    conn = get_conn()
    try:
        cur = conn.execute("UPDATE calls SET done = 1 WHERE id = ?", (call_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Call not found")
        return {"ok": True}
    finally:
        conn.close()

# ---------- music ----------

def run_music(fn, *args):
    try:
        return fn(*args)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Music search is not reachable right now.")
    except Exception:
        raise HTTPException(status_code=502, detail="Something went wrong. Please try again.")


@app.get("/music/status")
def music_status():
    return {"configured": music.configured()}


@app.get("/music/now")
def music_now():
    return music.get_now()


@app.post("/music/play")
def music_play(body: PlayIn):
    return run_music(music.play, body.mood, body.query)


@app.get("/music/tastes")
def music_tastes():
    return music.list_tastes()


@app.post("/music/tastes", status_code=201)
def music_add_taste(body: TasteIn):
    return run_music(music.add_taste, body.text)


@app.delete("/music/tastes/{taste_id}", status_code=204)
def music_delete_taste(taste_id: int):
    if not music.delete_taste(taste_id):
        raise HTTPException(status_code=404, detail="Not found")

# ---------- sign in ----------

@app.get("/auth/signin")
def signin():
    try:
        return RedirectResponse(auth.signin_url())
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/auth/login/callback")
def login_callback(state: str = "", code: str = "", error: str = ""):
    if error or not code:
        return RedirectResponse(f"{FRONTEND_URL}/?login=denied")
    try:
        token = auth.finish_signin(state, code)
    except auth.Private:
        return RedirectResponse(f"{FRONTEND_URL}/?login=private")
    except Exception:
        return RedirectResponse(f"{FRONTEND_URL}/?login=failed")
    resp = RedirectResponse(f"{FRONTEND_URL}/")
    auth.set_cookie(resp, token)
    return resp


@app.get("/auth/me")
def auth_me(request: Request, response: Response):
    token = request.cookies.get(auth.COOKIE)
    user = auth.user_from_token(token)
    if user and token and auth.extend(token):
        auth.set_cookie(response, token)
    return {"user": user}


@app.post("/auth/logout")
def auth_logout(request: Request):
    auth.end_session(request.cookies.get(auth.COOKIE))
    resp = Response(status_code=204)
    auth.clear_cookie(resp)
    return resp