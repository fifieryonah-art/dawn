import os
from datetime import date, datetime, timedelta, timezone

try:
    from zoneinfo import ZoneInfo

    TZ = ZoneInfo(os.getenv("DAWN_TZ", "Africa/Kampala"))
except Exception:
    TZ = timezone(timedelta(hours=3))  # East Africa Time fallback


def today() -> date:
    return datetime.now(TZ).date()


def today_str() -> str:
    return today().isoformat()


def tomorrow_str() -> str:
    return (today() + timedelta(days=1)).isoformat()