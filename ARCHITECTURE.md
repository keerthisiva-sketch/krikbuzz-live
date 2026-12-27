# Krikbuzz Live — Architecture

This document describes how the current repository actually works, based directly on the code in `backend/`.

---

## System Overview

```mermaid
flowchart LR
    Browser["Web Client (backend/public)"]
    HTTP["Express API (src/app.js)"]
    WS["WebSocket Hub (/ws, src/ws/liveFeed.js)"]
    Sim["Ball Simulator (src/simulator/ballSimulator.js)"]
    Pred["Prediction Service (src/predictions/)"]
    Chat["Chat Logic (src/chat/chatLogic.js)"]
    Comm["Commentary Batcher (src/ai/commentary.js)"]
    Ask["Ask Service + Stats (src/ai/askService.js)"]
    DB[("MongoDB (Mongoose)")]
    Gemini["Gemini REST API (gemini-3.1-flash-lite)"]

    Browser -- "REST JSON + Bearer JWT" --> HTTP
    Browser -- "ws / wss (since=seq)" --> WS
    HTTP --> Chat
    HTTP --> Pred
    HTTP --> Ask
    HTTP -- "admin /simulate & /predictions" --> Sim
    Sim -- "serialized writeQueue" --> DB
    Sim -- "broadcastBall" --> WS
    Sim -- "on over/innings end" --> Pred
    Sim -- "non-blocking queue" --> Comm
    Pred --> DB
    Pred -- "broadcastLeaderboard" --> WS
    Chat -- "moderation" --> Gemini
    Chat --> DB
    Chat -- "broadcastChat" --> WS
    Comm -- "batch (4 balls / 8s, clients > 0)" --> Gemini
    Comm --> DB
    Comm -- "broadcastCommentary" --> WS
    Ask --> DB
    Ask -- "stats JSON + untrusted question" --> Gemini
    WS -- "replay missed balls" --> DB
```

---

## Data Model (MongoDB Collections)

1. **`User`** ([User.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/models/User.js))
   - Fields: `name`, `email` (unique, lowercased), `passwordHash` (bcrypt, 10 rounds), `role` (`"fan"` | `"admin"`), timestamps.
   - `toSafeJSON()` strips `passwordHash`. Signup always sets `role: "fan"`.
2. **`Match`** ([Match.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/models/Match.js))
   - Fields: `id` (unique string, e.g. `"demo"`), `title`, `teamA`, `teamB`, `venue`, `status` (`"upcoming"` | `"live"` | `"completed"`), `startTime`, timestamps.
3. **`Ball`** ([Ball.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/models/Ball.js))
   - Fields: `matchId`, `seq` (monotonically increasing, never resets), `cycle`, `innings` (`1` | `2`), `over` (0-indexed), `ball` (`0..6`), `batter` (striker), `nonStriker`, `bowler`, `runs`, `extras` (`{ type, runs }`), `wicket`, `score` (`{ runs, wickets, legalBalls, overs, runRate }`), `crease` (`{ strikerIndex, nonStrikerIndex, nextBatterIndex }`), optional `commentary`, `bowledAt`.
   - Unique index: `{ matchId: 1, seq: 1 }`.
4. **`Prediction`** ([Prediction.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/models/Prediction.js))
   - Fields: `matchId`, `cycle`, `innings`, `over` (0-indexed `0..19`), `userId` (`ObjectId` ref `User`), `bucket` (`"0-5"` | `"6-10"` | `"11+"`), `actualRuns`, `points`, `scored` (boolean guard), `scoredAt`, timestamps.
   - Unique index: `{ matchId: 1, cycle: 1, innings: 1, over: 1, userId: 1 }`.
5. **`ChatMessage`** ([ChatMessage.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/models/ChatMessage.js))
   - Fields: `matchId` (indexed), `userId` (`ObjectId` ref `User`), `userName`, `text` (max `300`), timestamps.

---

## Serialized Writes & Strike Rotation

- `runSerialized()` in [ballSimulator.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/simulator/ballSimulator.js) chains promises on a single global `writeQueue` so two ball writes never overlap — and `POST /api/matches/:id/predictions` runs inside the same queue so an over cannot start mid-check.
- `advanceCrease()` in [scoring.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/simulator/scoring.js) updates batters in cricket order:
  1. Replace dismissed striker with `nextBatterIndex` (if `< rosterSize`).
  2. Swap ends on odd runs actually run by batters (`runs` + `bye` / `legBye`; wide/no-ball penalty runs excluded).
  3. Swap ends when a legal delivery completes an over (`newLegalBalls % 6 === 0`).
- Persisting `crease` on every `Ball` document allows seamless resume after server restarts (with fallback defaults if legacy docs lack `crease`).

---

## Reconnect Replay (No Gaps, No Duplicates)

```mermaid
sequenceDiagram
    participant C as Browser Client
    participant W as liveFeed.js (/ws)
    participant M as MongoDB (Ball)

    C->>W: Connect /ws?matchId=demo&since=10
    Note over W: Register client with ready=false,<br/>lastSentSeq=10, buffer=[]
    W->>M: Ball.find({ matchId, seq: { $gt: 10 } }).sort({ seq: 1 })
    Note over W: Live ball 12 arrives during query -> pushed to buffer
    M-->>W: Returns balls [11, 12]
    Note over W: Synchronous (no await) drain:<br/>1. Send DB balls if seq > lastSentSeq (sends 11, 12)<br/>2. Sort buffer by seq, send if seq > lastSentSeq (skips 12)<br/>3. Set buffer=[], ready=true
    W-->>C: {"type":"ball","seq":11,...}
    W-->>C: {"type":"ball","seq":12,...}
    Note over C: Client tracks seenSeqs Set<br/>and updates lastSeq=12
```

- On disconnect, the browser reconnects with exponential backoff (`1s → 2s → 4s → 8s → 10s max`) using `since=<lastSeq>`.
- Non-ball events (`commentary`, `leaderboard`, `chat`) bypass `lastSentSeq` and are sent only to clients where `client.ready === true`, keeping ball replay strictly ordered.
- The client also deduplicates chat messages by `id` (`seenChatIds` Set) because the sender receives the saved message in both the HTTP `201` response and the WebSocket broadcast.

---

## Stopping AI From Inventing Numbers

1. **Default model**: `gemini-3.1-flash-lite` (via built-in `fetch`, `8s` timeout, `x-goog-api-key` header, API key redacted from all error text).
2. **Ball commentary** ([commentary.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/ai/commentary.js)):
   - Runs **after** `broadcastBall()` without `await` so the live ball feed is never delayed.
   - Only calls Gemini when `hasMatchClients(matchId)` is true and `GEMINI_API_KEY` is set; batches up to `4` balls (or `8s` timer) into one call.
   - `collectBallAllowedNumbers(ball)` builds a strict set of numbers from **that ball only** (`innings`, `over`, `ball`, `over.ball`, `runs`, `extras.runs`, total ball runs, `score.runs`, `score.wickets`, `score.overs`, `score.runRate`).
   - `hasOnlyAllowedNumbers()` extracts every `\d+(?:\.\d+)?` token from the AI line. Any unrecognised number or length `> 240` rejects the line and falls back to `buildTemplateCommentary(ball)` with a logged warning.
3. **Ask the match** ([matchStats.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/ai/matchStats.js), [askService.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/ai/askService.js)):
   - All stats (`currentScore`, `topScorer`, `bestBowler`, `totalRuns`, `totalWickets`, `totalExtras`, `overs`, `runRate`) are computed **in JavaScript** from MongoDB balls belonging to the **current cycle only**.
   - `USER_QUESTION` is placed in a separate JSON field from `MATCH_STATS` and explicitly marked untrusted in `systemInstruction`.
   - Every number in Gemini's reply must exist in `collectStatsAllowedNumbers(stats)`. On any error, timeout, or invented number, it falls back to `answerFromStatsFallback()`, which either gives the exact code-computed stat or replies `"I cannot answer that from the current match data."`.
4. **Chat moderation** ([chatLogic.js](file:///c:/Users/DELL/Desktop/krikbuzz-live/backend/src/chat/chatLogic.js)):
   - Chat text is sent as JSON data with `systemInstruction` requesting `{"flagged": true|false}`.
   - If the AI call fails or returns invalid JSON, it falls back to a word-boundary local filter (`containsAbusiveWord`).

---

## What Breaks First at 100,000 Fans

1. **Single-process WebSocket fan-out (`clientsByMatch`)**: One Node.js event loop calling `ws.send()` 100,000 times per ball (every 2.5s) saturates CPU, memory, and outbound sockets. Needs horizontal WebSocket gateways + Redis pub/sub (or a managed fan-out layer).
2. **In-memory state cannot scale horizontally**:
   - `clientsByMatch` only knows sockets attached to the current process.
   - `chatRateLimiter` (`Map`) resets per instance and per restart.
   - `writeQueue` only serializes writes inside one Node process (across multiple instances, only MongoDB's unique index catches conflicts without retry logic).
   - `pendingByMatch` commentary batches live in memory.
3. **MongoDB query hotspots**:
   - `GET /api/matches/:id/balls?since=0` loads **every historical ball** ever bowled (since `seq` never resets across cycles). Needs pagination / cap (e.g., last N balls for initial load).
   - `POST /api/matches/:id/ask` loads all balls in the current cycle on every request. Needs pre-aggregated stats or caching per ball.
   - `GET /api/matches/:id/chat` sorts by `{ createdAt: -1 }` with only a single-field index on `matchId`. Needs a compound index `{ matchId: 1, createdAt: -1 }`.
   - `getLeaderboard()` runs an aggregation + `$lookup` on `users` after every scored over. Should be cached or updated incrementally.
   - `Match.exists({ id })` runs on nearly every REST request.
4. **Gemini free-tier quota**: `gemini-3.1-flash-lite` free tier caps at ~500 RPD / 15 RPM per project. Heavy chat moderation or `/ask` traffic hits `429` quickly (already falling back safely to local filter / deterministic answers, but AI coverage drops).
5. **No WebSocket heartbeat / slow-consumer eviction**: Dead half-open sockets or slow clients can linger in memory until TCP timeout.

---

## Key Trade-offs

| Choice | Benefit | Cost |
| --- | --- | --- |
| Plain HTML/CSS/JS client (`backend/public`) | Zero build step, instant load, served by the same Express process | Manual DOM updates; no component framework for complex future screens |
| Built-in `fetch` for Gemini | Zero extra dependencies, simple timeout and key redaction | No SDK retry/backoff helpers |
| `gemini-3.1-flash-lite` default | Fast (~1.5s) and much higher free-tier quota (~500 RPD) than `gemini-3.8-flash` (20 RPD) | Less expressive prose than larger models |
| Strict regex number guard | Eliminates hallucinated scores/stats reliably | Can occasionally reject harmless phrasing (e.g., `"two"` vs `"2"` is fine, but `"first 2 balls"` fails if `2` is absent) |
| Global in-process `writeQueue` | Simple, deterministic lock with zero external infrastructure | Works only on a single server instance |
| Snapshot `score` & `crease` on every `Ball` | Instant restart resume and O(1) reads for latest score | Slightly larger `Ball` documents |
| In-memory sliding-window chat limiter | Zero Redis cost, predictable `5 / 10s` per user | Per-process only; lost on restart |
