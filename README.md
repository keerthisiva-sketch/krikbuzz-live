# Krikbuzz Live

Real-time T20 cricket match centre built with **Express**, **Mongoose (MongoDB)**, native **WebSockets (`ws`)**, **Gemini API** (via built-in `fetch`), and a plain **HTML/CSS/JavaScript** mobile-first web client served directly from `"/"`.

- **Live link**: https://krikbuzz-live-jvdo.onrender.com *(free-tier hosting may sleep when idle; the client displays "Server is waking up…" during slow cold starts)*
- **Test fan login**: `fan@example.com` / `TestFan12345`

---

## What It Does

- Runs a continuous T20 ball simulator on match `"demo"` (one ball every `2.5s`, 2 innings, 20 overs or 10 wickets per innings, then a new `cycle`; `seq` never resets).
- Tracks authentic strike rotation (odd bat runs, byes, leg-byes, end-of-over swap, wicket replacement before end-of-over swap) and persists crease indices on each ball so restarts resume cleanly.
- Streams balls over `ws` at `/ws?matchId=<id>&since=<seq>` with missed-ball replay buffered before live balls (no gaps or duplicates).
- Lets logged-in fans predict upcoming 0-indexed overs (`0-5`, `6-10`, `11+`), locks overs on the first delivery (including wide or no-ball), enforces one prediction per user per cycle/innings/over via a unique MongoDB index (`409` on duplicate), scores once (`10` exact / `3` neighbouring / `0` otherwise, extras included), and pushes live leaderboard updates.
- Provides authenticated fan chat with a sliding-window rate limit (`5` messages per `10s` per user → `429`), Gemini moderation (`422` on abuse, local word-filter fallback on AI failure), and reload history via `GET /api/matches/:id/chat`.
- Generates batched ball commentary (`4` balls / `8s` flush, only while clients are connected, otherwise template) and answers match questions from current-cycle code-computed stats (`POST /api/matches/:id/ask`). Both reject AI text containing invented numbers.

---

## Local Setup

Requirements: **Node.js** (18+; built-in `fetch` and `node --test` are used) and **MongoDB**.

```powershell
cd backend
npm install
copy .env.example .env
# Edit backend/.env with your MONGODB_URI, JWT_SECRET, and optional GEMINI_API_KEY
npm run seed
npm start
```

Open `http://localhost:5000/`.

Run unit tests:

```powershell
cd backend
npm test
```

*(Tests use Node's built-in `node:test` runner and cover scoring, over counting, strike rotation, prediction locking/duplicates/scoring, rate limiting, moderation fallback, commentary batching/number guard, chat limit parsing, and cycle stats Q&A.)*

---

## Environment Variables (`backend/.env.example`)

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `5000` | HTTP and WebSocket server port |
| `MONGODB_URI` | Yes | — | MongoDB connection string |
| `JWT_SECRET` | Yes | — | Signing secret (minimum 16 characters) |
| `ADMIN_EMAIL` | No | — | Email for seeded admin account |
| `ADMIN_PASSWORD` | No | — | Password (min 8 chars) for seeded admin account |
| `GEMINI_API_KEY` | No | `""` | Google AI Studio key; without it, AI features use local fallbacks |
| `GEMINI_MODEL` | No | `gemini-3.1-flash-lite` | Gemini model ID used for commentary, moderation, and `/ask` |

---

## API & WebSocket Reference

### REST Endpoints

| Method & Path | Auth | Description |
| --- | --- | --- |
| `GET /api/health` | Public | Returns `{ "status": "ok" }` |
| `POST /api/auth/signup` | Public | Creates a `"fan"` account (`name`, `email`, `password` min 8); returns `201 { token, user }` |
| `POST /api/auth/login` | Public | Verifies credentials; returns `{ token, user }` |
| `GET /api/matches` | Public | Lists matches (`{ matches }`) |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Returns `{ balls }` with every ball after `seq`, sorted ascending |
| `POST /api/matches/:id/simulate` | Admin Bearer | Bowls one ball immediately via the serialized write queue (`201 { ball }`) |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` for an upcoming 0-indexed over (`0–19`). `400` invalid/locked, `409` duplicate |
| `GET /api/matches/:id/leaderboard` | Public | Returns `{ leaderboard: [{ name, points }] }` ranked by scored points (no email) |
| `GET /api/matches/:id/chat?limit=<n>` | Public | Returns recent `{ messages }` oldest-to-newest (`limit` default `50`, clamped `1–100`) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` (1–300 chars). `429` over 5 msgs/10s/user, `422` blocked by moderation, `201 { message }` |
| `POST /api/matches/:id/ask` | Public | `{ question }` (1–300 chars). Returns `{ answer }` grounded in current-cycle computed stats |

### WebSocket Endpoint

Connect to `/ws?matchId=<id>&since=<seq>` (`wss://` on HTTPS, `ws://` on HTTP) on the same port:

- `type: "ball"` — `{ type, matchId, seq, cycle, innings, over, ball, batter, nonStriker, bowler, runs, extras, wicket, score, commentary?, bowledAt }`
- `type: "commentary"` — `{ type, matchId, seq, text, source }` (`source`: `"ai"` or `"template"`)
- `type: "leaderboard"` — `{ type, matchId, cycle, innings, over, actualRuns, leaderboard }`
- `type: "chat"` — `{ type, matchId, id, user: { id, name }, text, createdAt }`

---

## Feature Status (Honest Summary)

| Item | Area | Status | Notes |
| --- | --- | --- | --- |
| **M1** | Auth & Roles | Done | Signup hardcodes `"fan"`, bcrypt hashes, JWT Bearer auth, admin seeded from env |
| **M2** | Match Model & Seed | Done | Idempotent `"demo"` match seed; `GET /api/matches`. No admin match-creation UI |
| **M3** | Ball Simulator & Live Feed | Done | 2.5s T20 loop on `"demo"`, unique `(matchId, seq)`, serialized write queue, `ws` replay |
| **M4** | Strike Rotation | Done | Odd bat/bye/leg-bye swap, end-of-over swap, wicket replacement, persisted `crease` |
| **M5** | Predictions & Leaderboard | Done | 0-indexed over locking (incl. wide/no-ball), unique index (`409`), 10/3/0 atomic scoring |
| **M6** | Fan Chat & Gemini AI | Done | Rate limit (`429`), moderation (`422` + local fallback), batched commentary, grounded `/ask`, `GET /chat` history |
| **M7** | Web Client & Deploy | Done | Plain HTML/CSS/JS at `"/"`, `textContent` only, `wss:` reconnect, Render deploy, docs |
| **G1** | Replay & Grounding Guarantees | Done | Server buffer + `lastSentSeq` + client `seenSeqs`; regex number guard on AI commentary and `/ask` |
| **G2** | Security & Safety | Done | No email in chat/leaderboard, untrusted prompt isolation, API key redaction in error logs |
| **Bonus** | Accessibility & UX | Done | Skip link, `<label>` on inputs, `:focus-visible`, `aria-live` scoreboard, waking-up banner, reload chat history |
| **Bonus** | Scale & E2E Tooling | Not done | No Redis pub/sub or multi-instance support; unit tests only (no automated browser/DB E2E suite) |

---

## AI Usage Log

- **Antigravity**: Used to inspect the repo, design and implement the backend simulator, WebSocket live feed, strike rotation, predictions/leaderboard, fan chat/moderation, Gemini commentary/stats Q&A, plain web client, unit tests, and documentation.
- **Claude**: Used for step-by-step guidance on planning the implementation, architecture checks, and debugging/review prompts.

## Data retention

A MongoDB TTL index on `balls.bowledAt` deletes balls older than 6 hours, so the free 512 MB database does not fill up. It was created once in Atlas (Data Explorer), not in code: key `{ "bowledAt": 1 }`, option `{ "expireAfterSeconds": 21600 }`. Leaderboard points are kept. Trade-off: replay and the scorecard cover only recent balls.

An external uptime monitor pings `/api/health` every 5 minutes so the free server stays awake.
