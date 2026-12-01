import sqlite3
from pathlib import Path
from clock import today_str

DB_PATH = Path(__file__).parent / "dawn.db"
MAX_MEMORIES = 50

SEED_TASKS = [
    ("Send updated portfolio to Maya", "Suggested: attach the PDF link before the 10:30 sync", "In progress"),
    ("Review 3 new remote product roles", "Suggested: draft a cover letter for the 92% fit match", "Planned"),
    ("Reply to Northstar recruiter email", "Suggested: confirm Tuesday at 14:00", "Planned"),
    ("Update CV metrics for Q3 launch", "Saved to long-term CV memory", "Done"),
]


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    conn = get_conn()
    try:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                hint TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'Planned',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        conn.execute(
            """CREATE TABLE IF NOT EXISTS memories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        count = conn.execute("SELECT COUNT(*) FROM tasks").fetchone()[0]
        if count == 0:
            conn.executemany(
                "INSERT INTO tasks (title, hint, status) VALUES (?, ?, ?)", SEED_TASKS
            )
        cols = [r["name"] for r in conn.execute("PRAGMA table_info(tasks)").fetchall()]
        if "day" not in cols:
            conn.execute("ALTER TABLE tasks ADD COLUMN day TEXT")
        conn.execute("UPDATE tasks SET day = ? WHERE day IS NULL", (today_str(),))
        conn.execute(
            """CREATE TABLE IF NOT EXISTS calls (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                note TEXT NOT NULL DEFAULT '',
                done INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        conn.commit()
    finally:
        conn.close()

# ---- long-term memory helpers ----

def list_memories() -> list[dict]:
    conn = get_conn()
    try:
        rows = conn.execute("SELECT id, content FROM memories ORDER BY id").fetchall()
        return [{"id": r["id"], "content": r["content"]} for r in rows]
    finally:
        conn.close()


def add_memory(text: str) -> dict | None:
    text = " ".join(text.split())[:200]
    if not text:
        return None
    conn = get_conn()
    try:
        same = conn.execute(
            "SELECT id FROM memories WHERE lower(content) = lower(?)", (text,)
        ).fetchone()
        if same:
            return {"id": same["id"], "content": text}
        count = conn.execute("SELECT COUNT(*) FROM memories").fetchone()[0]
        if count >= MAX_MEMORIES:
            raise ValueError("Memory is full. Delete something first.")
        cur = conn.execute("INSERT INTO memories (content) VALUES (?)", (text,))
        conn.commit()
        return {"id": cur.lastrowid, "content": text}
    finally:
        conn.close()


def delete_memory(memory_id: int) -> bool:
    conn = get_conn()
    try:
        cur = conn.execute("DELETE FROM memories WHERE id = ?", (memory_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()