const env = require("../config/env");
const { Ball } = require("../models/Ball");
const { hasMatchClients, broadcastCommentary } = require("../ws/liveFeed");
const { generateText } = require("./geminiClient");

const DEFAULT_BATCH_SIZE = 4;
const DEFAULT_BATCH_WAIT_MS = 8000;
const MAX_COMMENTARY_LENGTH = 240;

// Build a deterministic one-line template using only this ball's data
function buildTemplateCommentary(ball) {
  const overLabel = `${ball.over}.${ball.ball}`;
  const scoreLabel = `${ball.score.runs}/${ball.score.wickets}`;
  const extraType = ball.extras?.type || "none";
  const extraRuns = ball.extras?.runs || 0;

  if (ball.wicket) {
    return `${overLabel} ${ball.bowler} to ${ball.batter}: WICKET! Score is ${scoreLabel}.`;
  }
  if (extraType === "wide") {
    return `${overLabel} ${ball.bowler} to ${ball.batter}: Wide ball, ${extraRuns} extra. Score ${scoreLabel}.`;
  }
  if (extraType === "noBall") {
    return `${overLabel} ${ball.bowler} to ${ball.batter}: No ball, ${ball.runs + extraRuns} total runs. Score ${scoreLabel}.`;
  }
  if (extraType === "bye" || extraType === "legBye") {
    return `${overLabel} ${ball.bowler} to ${ball.batter}: ${extraRuns} ${extraType}. Score ${scoreLabel}.`;
  }
  if (ball.runs === 6) {
    return `${overLabel} ${ball.bowler} to ${ball.batter}: SIX! Score moves to ${scoreLabel}.`;
  }
  if (ball.runs === 4) {
    return `${overLabel} ${ball.bowler} to ${ball.batter}: FOUR! Score moves to ${scoreLabel}.`;
  }
  if (ball.runs === 0) {
    return `${overLabel} ${ball.bowler} to ${ball.batter}: Dot ball. Score ${scoreLabel}.`;
  }
  return `${overLabel} ${ball.bowler} to ${ball.batter}: ${ball.runs} run${ball.runs === 1 ? "" : "s"}. Score ${scoreLabel}.`;
}

// Collect every number that legitimately exists in this single ball's data
function collectBallAllowedNumbers(ball) {
  const allowed = new Set();
  const add = (value) => {
    if (value === undefined || value === null || value === "") return;
    const text = String(value).trim();
    allowed.add(text);
    const num = Number(value);
    if (Number.isFinite(num)) {
      allowed.add(String(num));
    }
  };

  add(ball.innings);
  add(ball.over);
  add(ball.ball);
  add(`${ball.over}.${ball.ball}`);
  add(ball.runs);
  add(ball.extras?.runs || 0);
  add((ball.runs || 0) + (ball.extras?.runs || 0));

  if (ball.score) {
    add(ball.score.runs);
    add(ball.score.wickets);
    add(ball.score.overs);
    add(ball.score.runRate);
  }

  return allowed;
}

// Reject any text containing numbers not found in the allowed set
function hasOnlyAllowedNumbers(text, allowedNumbers) {
  const matches = text.match(/\d+(?:\.\d+)?/g) || [];
  return matches.every((token) => allowedNumbers.has(token));
}

// Validate a single AI commentary line against that ball's data
function isValidCommentaryLine(line, ball) {
  if (typeof line !== "string") return false;
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > MAX_COMMENTARY_LENGTH) return false;
  return hasOnlyAllowedNumbers(trimmed, collectBallAllowedNumbers(ball));
}

// Strip a ball down to only the facts Gemini needs
function toPromptBall(ball) {
  return {
    seq: ball.seq,
    innings: ball.innings,
    overBall: `${ball.over}.${ball.ball}`,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extras: ball.extras,
    wicket: ball.wicket,
    score: `${ball.score.runs}/${ball.score.wickets}`,
    overs: ball.score.overs,
    runRate: ball.score.runRate,
  };
}

// Create a non-blocking batched commentary manager (injectable for unit tests)
function createCommentaryManager({
  batchSize = DEFAULT_BATCH_SIZE,
  batchWaitMs = DEFAULT_BATCH_WAIT_MS,
  hasClientsFn = hasMatchClients,
  getApiKeyFn = () => env.GEMINI_API_KEY,
  generateFn = generateText,
  saveFn = (matchId, seq, text) =>
    Ball.updateOne({ matchId, seq }, { $set: { commentary: text } }),
  broadcastFn = broadcastCommentary,
} = {}) {
  const pendingByMatch = new Map();

  async function publishCommentary(ball, text, source) {
    try {
      await saveFn(ball.matchId, ball.seq, text);
    } catch (err) {
      console.error(`Failed to save commentary for seq ${ball.seq}:`, err.message);
    }
    broadcastFn(ball.matchId, { seq: ball.seq, text, source });
  }

  async function flushMatch(matchId) {
    const entry = pendingByMatch.get(matchId);
    if (!entry || entry.balls.length === 0) return;

    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }

    const batch = entry.balls.splice(0);
    pendingByMatch.delete(matchId);

    // If clients disconnected before flush, avoid burning an AI call
    if (!hasClientsFn(matchId) || !getApiKeyFn()) {
      const reason = !getApiKeyFn() ? "no GEMINI_API_KEY" : "no connected clients";
      console.info(
        `Commentary template fallback for match "${matchId}" (${batch.length} balls): ${reason}`
      );
      for (const ball of batch) {
        await publishCommentary(ball, buildTemplateCommentary(ball), "template");
      }
      return;
    }

    const linesBySeq = new Map();
    let batchFailed = false;
    try {
      const systemInstruction = [
        "You are a concise T20 cricket commentator.",
        "Write one exciting, short commentary line (under 180 chars) for each ball in the JSON array.",
        "Use ONLY facts and numbers present in that exact ball object. Do not invent any numbers, milestones, or history.",
        'Respond ONLY with JSON array: [{"seq": 1, "line": "..."}].',
      ].join(" ");

      const raw = await generateFn({
        systemInstruction,
        prompt: JSON.stringify({ balls: batch.map(toPromptBall) }),
        json: true,
      });
      const parsed = JSON.parse(raw);

      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && Number.isInteger(item.seq) && typeof item.line === "string") {
            linesBySeq.set(item.seq, item.line.trim());
          }
        }
      } else {
        batchFailed = true;
        console.warn(`Commentary AI returned non-array JSON for match "${matchId}"`);
      }
    } catch (err) {
      batchFailed = true;
      console.error(`Commentary AI batch failed for match "${matchId}":`, err.message);
    }

    for (const ball of batch) {
      const candidate = linesBySeq.get(ball.seq);
      if (candidate && isValidCommentaryLine(candidate, ball)) {
        await publishCommentary(ball, candidate, "ai");
      } else {
        if (!batchFailed) {
          const reason = candidate ? "rejected by number/length guard" : "missing AI line";
          console.warn(
            `Commentary template fallback for match "${matchId}" seq=${ball.seq}: ${reason}`
          );
        }
        await publishCommentary(ball, buildTemplateCommentary(ball), "template");
      }
    }
  }

  // Queue commentary without awaiting so the live ball feed is never delayed
  function queueBallCommentary(ball) {
    if (!hasClientsFn(ball.matchId) || !getApiKeyFn()) {
      void publishCommentary(ball, buildTemplateCommentary(ball), "template");
      return;
    }

    let entry = pendingByMatch.get(ball.matchId);
    if (!entry) {
      entry = { balls: [], timer: null };
      pendingByMatch.set(ball.matchId, entry);
    }

    entry.balls.push(ball);

    if (entry.balls.length >= batchSize) {
      void flushMatch(ball.matchId);
      return;
    }

    if (!entry.timer) {
      entry.timer = setTimeout(() => {
        void flushMatch(ball.matchId);
      }, batchWaitMs);
      if (entry.timer.unref) entry.timer.unref();
    }
  }

  async function flushAll() {
    const matchIds = Array.from(pendingByMatch.keys());
    for (const matchId of matchIds) {
      await flushMatch(matchId);
    }
  }

  return { queueBallCommentary, flushMatch, flushAll };
}

const defaultManager = createCommentaryManager();

module.exports = {
  buildTemplateCommentary,
  collectBallAllowedNumbers,
  hasOnlyAllowedNumbers,
  isValidCommentaryLine,
  createCommentaryManager,
  queueBallCommentary: defaultManager.queueBallCommentary,
  flushAllCommentary: defaultManager.flushAll,
};
