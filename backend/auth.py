import hashlib
import os
import secrets
import time
from pathlib import Path

from dotenv import load_dotenv
from google.auth.transport import requests as g_requests
from google.oauth2 import id_token as google_id_token
from google_auth_oauthlib.flow import Flow

from db import get_conn

load_dotenv(Path(__file__).parent / ".env")

COOKIE = "dawn_session"
SESSION_DAYS = int(os.getenv("SESSION_DAYS", "90"))
SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"
OPEN_SIGNUP = os.getenv("OPEN_SIGNUP", "false").lower() == "true"  # stays false until data is per user
LOGIN_REDIRECT = os.getenv("LOGIN_REDIRECT_URI", "http://localhost:3000/api/auth/login/callback")
SCOPES = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
]

if not SECURE:  # local http only
    os.environ.setdefault("OAUTHLIB_INSECURE_TRANSPORT", "1")
os.environ.setdefault("OAUTHLIB_RELAX_TOKEN_SCOPE", "1")

_pending: dict[str, tuple[str | None, float]] = {}


class Private(Exception):
    """Sign-ups are closed: this Dawn already belongs to someone."""


def init_auth_tables() -> None:
    conn = get_conn()
    try:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                google_sub TEXT UNIQUE NOT NULL,
                email TEXT NOT NULL,
                name TEXT NOT NULL DEFAULT '',
                picture TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        conn.execute(
            """CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                refreshed_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            )"""
        )
        conn.commit()
    finally:
        conn.close()


def _flow() -> Flow:
    client_id = os.getenv("GOOGLE_CLIENT_ID")
    client_secret = os.getenv("GOOGLE_CLIENT_SECRET")
    if not client_id or not client_secret:
        raise RuntimeError("GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is missing in backend/.env")
    config = {
        "web": {
            "client_id": client_id,
            "client_secret": client_secret,
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
            "redirect_uris": [LOGIN_REDIRECT],
        }
    }
    return Flow.from_client_config(config, scopes=SCOPES, redirect_uri=LOGIN_REDIRECT)


def signin_url() -> str:
    now = time.time()
    for k in [k for k, v in _pending.items() if v[1] < now]:
        _pending.pop(k, None)
    flow = _flow()
    url, state = flow.authorization_url(prompt="select_account")
    _pending[state] = (getattr(flow, "code_verifier", None), now + 600)
    return url


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _upsert_user(info: dict) -> dict:
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE google_sub = ?", (info["sub"],)).fetchone()
        if row:
            conn.execute(
                "UPDATE users SET email = ?, name = ?, picture = ? WHERE id = ?",
                (info.get("email", ""), info.get("name", ""), info.get("picture", ""), row["id"]),
            )
            conn.commit()
            return {"id": row["id"]}
        if not OPEN_SIGNUP and conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] >= 1:
            raise Private()
        cur = conn.execute(
            "INSERT INTO users (google_sub, email, name, picture) VALUES (?, ?, ?, ?)",
            (info["sub"], info.get("email", ""), info.get("name", ""), info.get("picture", "")),
        )
        conn.commit()
        return {"id": cur.lastrowid}
    finally:
        conn.close()


def _new_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = int(time.time())
    conn = get_conn()
    try:
        conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, refreshed_at, expires_at) VALUES (?, ?, ?, ?)",
            (_hash(token), user_id, now, now + SESSION_DAYS * 86400),
        )
        conn.commit()
    finally:
        conn.close()
    return token


def finish_signin(state: str, code: str) -> str:
    item = _pending.pop(state, None)
    if not item or item[1] < time.time():
        raise ValueError("Unknown or expired sign-in attempt")
    flow = _flow()
    flow.code_verifier = item[0]
    flow.fetch_token(code=code)
    info = google_id_token.verify_oauth2_token(
        flow.credentials.id_token,
        g_requests.Request(),
        os.getenv("GOOGLE_CLIENT_ID"),
        clock_skew_in_seconds=10,
    )
    if not info.get("email_verified"):
        raise ValueError("Your Google email is not verified.")
    user = _upsert_user(info)
    return _new_session(user["id"])


def user_from_token(token: str | None) -> dict | None:
    if not token:
        return None
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT u.id, u.email, u.name, u.picture FROM sessions s JOIN users u ON u.id = s.user_id "
            "WHERE s.token_hash = ? AND s.expires_at > ?",
            (_hash(token), int(time.time())),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def extend(token: str) -> bool:
    """Slide the expiry forward, at most once a day. Returns True if it changed."""
    now = int(time.time())
    conn = get_conn()
    try:
        cur = conn.execute(
            "UPDATE sessions SET refreshed_at = ?, expires_at = ? WHERE token_hash = ? AND refreshed_at < ?",
            (now, now + SESSION_DAYS * 86400, _hash(token), now - 86400),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def end_session(token: str | None) -> None:
    if not token:
        return
    conn = get_conn()
    try:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_hash(token),))
        conn.commit()
    finally:
        conn.close()


def set_cookie(response, token: str) -> None:
    response.set_cookie(
        COOKIE, token, max_age=SESSION_DAYS * 86400, httponly=True, secure=SECURE, samesite="lax", path="/"
    )


def clear_cookie(response) -> None:
    response.delete_cookie(COOKIE, path="/")