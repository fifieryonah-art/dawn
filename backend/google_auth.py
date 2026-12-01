import json
import os
from pathlib import Path

from dotenv import load_dotenv
from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build

load_dotenv(Path(__file__).parent / ".env")

# Local development over http only. Remove these two lines when deployed with https.
os.environ.setdefault("OAUTHLIB_INSECURE_TRANSPORT", "1")
os.environ.setdefault("OAUTHLIB_RELAX_TOKEN_SCOPE", "1")

TOKEN_PATH = Path(__file__).parent / "token.json"
REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI", "http://localhost:8000/auth/google/callback")

GMAIL = "https://www.googleapis.com/auth/gmail.readonly"
CALENDAR = "https://www.googleapis.com/auth/calendar.events.readonly"
SEND = "https://www.googleapis.com/auth/gmail.send"
SCOPES = [GMAIL, CALENDAR, SEND]

_pending: dict[str, str | None] = {}  # sign-in state -> PKCE code verifier


class NotConnected(Exception):
    pass


class LoginExpired(Exception):
    pass


class NeedsReconnect(Exception):
    """The saved login does not include a permission this feature needs."""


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
            "redirect_uris": [REDIRECT_URI],
        }
    }
    return Flow.from_client_config(config, scopes=SCOPES, redirect_uri=REDIRECT_URI)


def login_url() -> str:
    flow = _flow()
    url, state = flow.authorization_url(access_type="offline", prompt="consent")
    _pending[state] = getattr(flow, "code_verifier", None)
    return url


def finish_login(state: str, code: str) -> None:
    if state not in _pending:
        raise ValueError("Unknown or expired sign-in attempt")
    verifier = _pending.pop(state)
    flow = _flow()
    flow.code_verifier = verifier
    flow.fetch_token(code=code)
    TOKEN_PATH.write_text(flow.credentials.to_json())
    os.chmod(TOKEN_PATH, 0o600)


def is_connected() -> bool:
    return TOKEN_PATH.exists()


def disconnect() -> None:
    TOKEN_PATH.unlink(missing_ok=True)


def _creds(required_scope: str) -> Credentials:
    if not TOKEN_PATH.exists():
        raise NotConnected()
    try:
        granted = set(json.loads(TOKEN_PATH.read_text()).get("scopes") or [])
    except Exception:
        granted = set()
    if required_scope not in granted:
        raise NeedsReconnect()
    creds = Credentials.from_authorized_user_file(str(TOKEN_PATH))  # uses the scopes saved in the file
    if not creds.valid:
        if not creds.refresh_token:
            raise LoginExpired()
        try:
            creds.refresh(Request())
            TOKEN_PATH.write_text(creds.to_json())
        except RefreshError:
            TOKEN_PATH.unlink(missing_ok=True)
            raise LoginExpired()
    return creds


def gmail_service():
    return build("gmail", "v1", credentials=_creds(GMAIL), cache_discovery=False)


def calendar_service():
    return build("calendar", "v3", credentials=_creds(CALENDAR), cache_discovery=False)


def gmail_send_service():
    return build("gmail", "v1", credentials=_creds(SEND), cache_discovery=False)