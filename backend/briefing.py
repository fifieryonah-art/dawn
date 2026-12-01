import os
from datetime import datetime, timedelta, timezone

import google_auth as ga
from clock import today_str
from db import get_conn

try:
    from zoneinfo import ZoneInfo

    TZ = ZoneInfo(os.getenv("DAWN_TZ", "Africa/Kampala"))
except Exception:
    TZ = timezone(timedelta(hours=3))  # East Africa Time fallback


def events_today() -> list[dict]:
    svc = ga.calendar_service()
    start = datetime.now(TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=1)
    res = (
        svc.events()
        .list(
            calendarId="primary",
            timeMin=start.isoformat(),
            timeMax=end.isoformat(),
            singleEvents=True,
            orderBy="startTime",
            maxResults=10,
        )
        .execute()
    )
    out = []
    for e in res.get("items", []):
        if e.get("status") == "cancelled":
            continue
        s = e.get("start", {})
        if "dateTime" in s:
            when = datetime.fromisoformat(s["dateTime"]).astimezone(TZ).strftime("%H:%M")
        else:
            when = "All day"
        out.append({"title": (e.get("summary") or "(no title)")[:80], "time": when})
    return out


def unread_important() -> str:
    svc = ga.gmail_service()
    res = (
        svc.users()
        .messages()
        .list(userId="me", q="in:inbox is:unread is:important", maxResults=50)
        .execute()
    )
    n = len(res.get("messages", []))
    return "50+" if n >= 50 else str(n)


def _count(sql: str, params: tuple = ()) -> int:
    conn = get_conn()
    try:
        return conn.execute(sql, params).fetchone()[0]
    finally:
        conn.close()


def build() -> dict:
    data = {
        "connected": ga.is_connected(),
        "needs_reconnect": False,
        "events": None,
        "events_error": False,
        "unread_important": None,
        "job_matches": _count("SELECT COUNT(*) FROM jobs WHERE fit >= 70 AND status = 'New'"),
        "tasks_open": _count(
            "SELECT COUNT(*) FROM tasks WHERE status != 'Done' AND COALESCE(day, ?) <= ?",
            (today_str(), today_str()),
        ),
    }
    if not data["connected"]:
        return data
    try:
        data["events"] = events_today()
    except ga.NeedsReconnect:
        data["needs_reconnect"] = True
    except ga.LoginExpired:
        data["connected"] = False
        data["needs_reconnect"] = True
        return data
    except Exception:
        data["events_error"] = True
    try:
        data["unread_important"] = unread_important()
    except Exception:
        pass  # the briefing still shows everything else
    return data