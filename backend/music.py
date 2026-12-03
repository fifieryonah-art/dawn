import html
import os
import random
import re
import time
from pathlib import Path

import httpx
from dotenv import load_dotenv

from clock import today_str
from db import get_conn

load_dotenv(Path(__file__).parent / ".env")

API_URL = "https://www.googleapis.com/youtube/v3/search"
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
MAX_TASTES = 30
DAILY_LIMIT = 80
CACHE_SECONDS = 12 * 3600
_cache: dict[str, tuple[float, dict]] = {}
_used = {"day": "", "n": 0}


def init_music_tables() -> None:
    conn = get_conn()
    try:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS music_tastes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL)"
        )
        conn.execute(
            "CREATE TABLE IF NOT EXISTS now_playing (id INTEGER PRIMARY KEY CHECK (id = 1), "
            "video_id TEXT NOT NULL, title TEXT NOT NULL, channel TEXT NOT NULL DEFAULT '')"
        )
        conn.commit()
    finally:
        conn.close()


def configured() -> bool:
    return bool(os.getenv("YOUTUBE_API_KEY"))


# ---------- tastes ----------

def list_tastes() -> list[dict]:
    conn = get_conn()
    try:
        rows = conn.execute("SELECT id, text FROM music_tastes ORDER BY id").fetchall()
        return [{"id": r["id"], "text": r["text"]} for r in rows]
    finally:
        conn.close()


def add_taste(text: str) -> dict:
    text = " ".join(text.split())[:60]
    if not text:
        raise ValueError("Type a genre, artist or mood.")
    conn = get_conn()
    try:
        same = conn.execute("SELECT id, text FROM music_tastes WHERE lower(text) = lower(?)", (text,)).fetchone()
        if same:
            return {"id": same["id"], "text": same["text"]}
        if conn.execute("SELECT COUNT(*) FROM music_tastes").fetchone()[0] >= MAX_TASTES:
            raise ValueError("Your music list is full. Remove something first.")
        cur = conn.execute("INSERT INTO music_tastes (text) VALUES (?)", (text,))
        conn.commit()
        return {"id": cur.lastrowid, "text": text}
    finally:
        conn.close()


def delete_taste(taste_id: int) -> bool:
    conn = get_conn()
    try:
        cur = conn.execute("DELETE FROM music_tastes WHERE id = ?", (taste_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


# ---------- playing ----------

def build_query(mood: str | None, query: str | None) -> str:
    if query and query.strip():
        return query
    tastes = [t["text"] for t in list_tastes()]
    parts = []
    if mood:
        parts.append(mood)
    if tastes:
        parts.append(random.choice(tastes))
    return (" ".join(parts) + " music") if parts else "relaxing music"


def find_video(query: str) -> dict:
    key = os.getenv("YOUTUBE_API_KEY")
    if not key:
        raise ValueError("Music is not set up yet. Add YOUTUBE_API_KEY to backend/.env.")
    q = " ".join(query.split())[:100]
    if not q:
        raise ValueError("What would you like to hear?")
    hit = _cache.get(q.lower())
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]
    today = today_str()
    if _used["day"] != today:
        _used.update(day=today, n=0)
    if _used["n"] >= DAILY_LIMIT:
        raise ValueError("Today's music search limit is used up. Try again tomorrow.")
    _used["n"] += 1
    r = httpx.get(
        API_URL,
        params={
            "part": "snippet",
            "q": q,
            "type": "video",
            "videoEmbeddable": "true",
            "videoSyndicated": "true",
            "videoCategoryId": "10",
            "safeSearch": "moderate",
            "maxResults": 5,
            "key": key,
        },
        timeout=15,
    )
    if r.status_code in (400, 403):
        raise ValueError("YouTube refused the request. Check the key, that the YouTube Data API is enabled, and your daily quota.")
    r.raise_for_status()
    for item in r.json().get("items", []):
        vid = item.get("id", {}).get("videoId", "")
        if VIDEO_ID.match(vid):
            sn = item.get("snippet", {})
            result = {
                "video_id": vid,
                "title": html.unescape(sn.get("title", ""))[:150],
                "channel": html.unescape(sn.get("channelTitle", ""))[:80],
            }
            _cache[q.lower()] = (time.time(), result)
            return result
    raise ValueError("No playable result found. Try different words.")


def set_now(video: dict) -> None:
    conn = get_conn()
    try:
        conn.execute(
            "INSERT INTO now_playing (id, video_id, title, channel) VALUES (1, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET video_id = excluded.video_id, title = excluded.title, channel = excluded.channel",
            (video["video_id"], video["title"], video["channel"]),
        )
        conn.commit()
    finally:
        conn.close()


def get_now() -> dict | None:
    conn = get_conn()
    try:
        row = conn.execute("SELECT video_id, title, channel FROM now_playing WHERE id = 1").fetchone()
    finally:
        conn.close()
    return dict(row) if row else None


def play(mood: str | None, query: str | None) -> dict:
    video = find_video(build_query(mood, query))
    set_now(video)
    return video