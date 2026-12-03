# Dawn: a voice-first personal assistant

Dawn helps you plan your day, review email, find and track jobs, tailor your CV, and play music based on your tastes. You can type or speak to it. The project is built with free tools and currently runs locally for one user.

> **Course project:** Sprint 3, AI agent  
> **Status:** Working prototype for one user, running locally

## What Dawn does

- **Today:** Plan goals into tasks, update their status, review the day, and carry unfinished tasks forward.
- **Voice:** Speak to Dawn and choose voice, text, or combined responses. Voice input uses the browser's Web Speech API.
- **Briefing:** See today's calendar events, important unread email, high-fit jobs, and open tasks.
- **Memory:** Keep conversation context for the current day and save, view, or delete long-term preferences.
- **Mail:** Read and summarize inbox messages. Draft a reply on request, then review the recipient and subject before sending.
- **Jobs:** Search remote listings, add local adverts from text or supported files, score fit against your CV and preferences, draft application letters, tailor your CV, and track application status.
- **Music:** Search for music by mood or query, save music tastes, and play videos in an embedded YouTube player.
- **Calls:** Log missed calls and mark them as returned.

Try requests such as “Are there data analyst jobs?”, “Prepare for my interview on Friday”, “I missed a call from Alex”, or “Play something calm”.

### Intended users

Dawn is designed for job seekers, students, and busy professionals who want a personal assistant in one place. It was built first for one person in Kampala; local job adverts can be added by pasting text or uploading a PDF or image.

## Screenshots

Screenshots are not included in the repository yet.

## Architecture

```text
Browser (Next.js, TypeScript) ── HTTP ──▶ FastAPI backend (Python)
  Today, Mail, Jobs, Music                  ├─ LangGraph agent and tools ──▶ Gemini
  Browser speech APIs                       ├─ Gmail and Calendar APIs (read)
                                             ├─ Gmail API (send, after review)
                                             ├─ Remotive jobs API, YouTube Data API
                                             └─ SQLite (tasks, memories, jobs, CV, calls)
```

```text
backend/
  main.py          API routes and input validation
  agent.py         LangGraph agent, tools, short-term conversation memory
  db.py            SQLite setup and long-term memory
  jobs.py          Job search, scoring, letters, CV tailoring, file reading
  mailer.py        Mail summaries, reply drafts, guarded sending
  google_auth.py   Google OAuth and API scopes
  briefing.py      Calendar and inbox data for the briefing
  music.py         YouTube search, saved tastes, now playing
  clock.py         Time-zone helpers
  requirements.txt Python dependencies
frontend/
  app/
    page.tsx       Today screen
    Briefing.tsx   Morning briefing
    Calls.tsx      Missed-call list
    MemoryCard.tsx Saved preferences
    mail/          Mail screen
    jobs/          Jobs screen
    music/         Music screen
```

## Requirements

- Python 3.12 or newer
- Node.js 20.9 or newer
- Git
- A Google account

Google API keys are needed for Gemini and YouTube search. Google OAuth credentials are needed for Gmail and Calendar features. The app can still be used for local tasks without connecting Google, but AI-powered features require a Gemini API key.

## Setup

### 1. Get the code

```bash
git clone https://github.com/fifieryonah-art/dawn.git
cd dawn
```

### 2. Configure and run the backend

```bash
python3 -m venv venv
source venv/bin/activate            # Windows: venv\Scripts\activate
cd backend
pip install -r requirements.txt
cp .env.example .env
```

Edit `backend/.env` and add the keys you need (see [Configuration](#configuration)). Start the API:

```bash
uvicorn main:app --reload --port 8000
```

Check that it is running at [http://127.0.0.1:8000/health](http://127.0.0.1:8000/health). Interactive API documentation is at [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs).

### 3. Configure and run the frontend

In a second terminal, from the repository root:

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Chrome or Edge is recommended for voice input. The frontend environment file should contain only the backend URL; never put API secrets in it.

## Configuration

### `backend/.env`

| Variable | Purpose | Notes |
|---|---|---|
| `GOOGLE_API_KEY` | Gemini model access | Create a key in Google AI Studio. |
| `GEMINI_MODEL` | Gemini model name | Defaults to `gemini-2.5-flash`. |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID | Create a Web application OAuth client in Google Cloud. |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret | Keep this on the backend only. |
| `GOOGLE_REDIRECT_URI` | OAuth callback address | Defaults to `http://localhost:8000/auth/google/callback`. |
| `YOUTUBE_API_KEY` | YouTube music search | Restrict the key to YouTube Data API v3. |
| `FRONTEND_URL` | Allowed frontend origin | Set to `http://localhost:3000` for local development. |
| `DAWN_TZ` | Time zone used for “today” | Defaults to `Africa/Kampala`. |

`backend/.env.example` contains the core backend settings. Add optional values such as `YOUTUBE_API_KEY`, `GOOGLE_REDIRECT_URI`, or `DAWN_TZ` to your local `backend/.env` as needed.

### `frontend/.env.local`

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:8000
```

### Google Cloud setup

1. Create a Google Cloud project and enable the **Gmail API**, **Google Calendar API**, and **YouTube Data API v3**.
2. Configure the OAuth consent screen as **External** and add your account as a test user.
3. Configure these OAuth scopes:
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/calendar.events.readonly`
   - `https://www.googleapis.com/auth/gmail.send`
4. Create a **Web application** OAuth client and add this authorized redirect URI: `http://localhost:8000/auth/google/callback`.
5. Create a YouTube API key restricted to **YouTube Data API v3**.
6. In Dawn's Mail screen, select **Connect Google**. While the OAuth app is in testing mode, Google may show an unverified-app warning; continue only if you trust and control the app.

## How the agent works

The chat assistant uses a LangGraph tool-calling graph:

1. The agent node sends the conversation, saved preferences, and tool descriptions to Gemini.
2. If a tool is needed, the tools node runs the selected Python function and returns its result to the model.
3. The graph repeats until the model produces a text response. A recursion limit prevents runaway tool loops.

Available tools: `add_task`, `list_tasks`, `remember_preference`, `search_jobs`, `log_missed_call`, `play_music`, and `remember_music_taste`.

Each tool is an ordinary typed Python function. LangChain exposes its schema to the model; the model can request a function call, but does not execute code itself.

### Memory

- **Short-term:** A LangGraph in-memory checkpointer stores conversation context under a thread for the current day. It is lost when the backend restarts.
- **Long-term:** User preferences are stored in SQLite and added to the system prompt. They can be viewed or deleted in the Today screen.

### Human approval for sensitive actions

- Mail replies, application letters, and tailored CVs are created through dedicated endpoints called by their respective UI actions; they are not chat-agent tools.
- Sending a reply is a separate action. The review screen shows the recipient and subject, and the backend checks that the recipient has not changed.
- The backend rejects replies that still contain bracketed placeholders and limits sends to 10 per hour. If Reply-To differs from the sender, the interface warns before sending.
- The chat agent has no email-sending tool.

The design uses a simple prompt for fixed-format work such as summaries, job scoring, and drafts, and a tool-calling agent when the next action depends on the user's open-ended request. Plan-and-execute and multi-agent designs were not needed for this single-user prototype.

## Security and privacy

- Email, job adverts, CVs, images, and search results are treated as untrusted text when passed to models. Models that process this content do not have tools attached.
- Gmail and Calendar access uses read-only scopes where possible; Gmail sending is available only through the separate review-and-send flow.
- Google credentials and API keys belong in `backend/.env`. The OAuth token is stored in `backend/token.json` with owner-only permissions. Both are excluded from Git.
- Job and CV uploads are limited to PDF, PNG, JPEG, or WEBP, with a 5 MB maximum; file contents are checked rather than trusting the extension.
- Remote job searches are rate-limited to one every 30 seconds. Music search is limited to 80 searches per day and caches results.
- API request bodies are validated and length-limited.

Email text, CV text, and job adverts may be sent to Gemini for summarizing, scoring, or drafting. Review Google's current API and data-use terms before using personal information; consider using a test mailbox. Browser speech recognition may send audio to the browser provider. Local application data is stored in `backend/dawn.db`, and Google login data is stored in `backend/token.json`.

## Error handling and limitations

- If Gemini is unavailable, the UI can still load tasks, email, and jobs where their respective sources are available; AI summaries or scores may be unavailable.
- If Google login expires or lacks a required permission, reconnect Google from the app.
- If the remote job source is unavailable, Dawn reports the issue; previously saved jobs remain local.
- A scanned PDF without extractable text should be uploaded as an image instead.
- If voice input is unavailable or the microphone is blocked, typing remains available.
- Unfinished tasks remain visible until carried forward; they are not silently discarded.
- One user only: tokens, tasks, and memories are not separated by account.
- Google OAuth testing mode is limited to listed test users; refresh-token behavior may require reconnecting.
- Short-term conversation memory resets when the backend restarts.
- There are no scheduled 7 a.m. push notifications.
- Music playback is available on the Music tab and does not pause automatically while Dawn listens or speaks.
- Gemini, YouTube, and job-source quotas or rate limits may restrict use.
- Remote job listings come from Remotive; local listings must be pasted or uploaded by the user.
- Tailored CV output is plain text and is not saved as a Word or PDF document.
- Local SQLite storage is not suitable for a hosted multi-user deployment; data may not persist on hosts with ephemeral filesystems.

## Technical choices

- **Next.js and FastAPI:** A TypeScript frontend and Python backend keep the UI separate from the agent and its tools.
- **Gemini:** Used through Google AI Studio; the model is configurable.
- **Browser speech APIs:** Avoid another speech service, with browser-support and privacy trade-offs.
- **SQLite:** Requires no separate database for a local single-user app.
- **Backend-managed OAuth:** Keeps the Google client secret off the browser.
- **Dedicated draft endpoints:** Keeps composing and sending separate from chat-agent actions.

## Possible improvements

1. Per-user accounts, tokens, and data separation.
2. LangGraph `interrupt` for resumable approval steps.
3. Observability and an evaluation report for summaries and tailored CVs.
4. Retrieval-augmented generation over saved emails and notes.
5. Tool on/off switches, token and cost display, and feedback controls.
6. Scheduled push notifications after deployment.
7. Word and PDF export for CVs and letters.
8. Persistent short-term conversation memory.

## Credits

- Remote job listings use [Remotive](https://remotive.com) and link back to the original listing.
- Music results use the YouTube Data API and play in YouTube's embedded player.
- Built with Next.js, FastAPI, LangGraph, LangChain, and Gemini.

## License

No license has been selected and no `LICENSE` file is included. Until a license is added, do not assume that the source code may be reused, modified, or redistributed.
