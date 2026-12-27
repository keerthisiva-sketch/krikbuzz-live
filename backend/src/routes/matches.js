const express = require("express");
const { Match } = require("../models/Match");
const { Ball, toBallPayload } = require("../models/Ball");
const { ChatMessage, toChatPayload } = require("../models/ChatMessage");
const { requireAuth, requireRole } = require("../middleware/auth");
const { bowlNextBall, runSerialized } = require("../simulator/ballSimulator");
const { parseSince, broadcastChat } = require("../ws/liveFeed");
const {
  parseChatLimit,
  validateChatInput,
  createRateLimiter,
  moderateChatMessage,
} = require("../chat/chatLogic");
const {
  validateQuestionInput,
  answerMatchQuestion,
} = require("../ai/askService");
const { validatePredictionInput } = require("../predictions/predictionLogic");
const {
  createPrediction,
  getLeaderboard,
} = require("../predictions/predictionService");

const router = express.Router();
const chatRateLimiter = createRateLimiter();

// GET /api/matches - list all matches
router.get("/", async (req, res, next) => {
  try {
    const matches = await Match.find(
      {},
      { _id: 0, __v: 0 }
    ).sort({ startTime: 1 });

    return res.json({ matches });
  } catch (err) {
    return next(err);
  }
});

// GET /api/matches/:id/balls?since=<seq> - return every ball after seq in order
router.get("/:id/balls", async (req, res, next) => {
  const since = parseSince(req.query.since);
  if (since === null) {
    return res.status(400).json({ error: "since must be a non-negative integer" });
  }

  try {
    const matchExists = await Match.exists({ id: req.params.id });
    if (!matchExists) {
      return res.status(404).json({ error: "Match not found" });
    }

    const docs = await Ball.find({
      matchId: req.params.id,
      seq: { $gt: since },
    })
      .sort({ seq: 1 })
      .lean();

    return res.json({ balls: docs.map(toBallPayload) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/matches/:id/simulate - admin only, bowls one ball immediately
router.post("/:id/simulate", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const matchExists = await Match.exists({ id: req.params.id });
    if (!matchExists) {
      return res.status(404).json({ error: "Match not found" });
    }

    const ball = await bowlNextBall(req.params.id);
    return res.status(201).json({ ball });
  } catch (err) {
    return next(err);
  }
});

// POST /api/matches/:id/predictions - authenticated user predicts an upcoming over
router.post("/:id/predictions", requireAuth, async (req, res, next) => {
  const parsed = validatePredictionInput(req.body);
  if (!parsed.valid) {
    return res.status(400).json({ error: parsed.error });
  }

  try {
    const matchExists = await Match.exists({ id: req.params.id });
    if (!matchExists) {
      return res.status(404).json({ error: "Match not found" });
    }

    // Serialize with ball writes so an over cannot start mid-check
    const prediction = await runSerialized(() =>
      createPrediction({
        matchId: req.params.id,
        userId: req.user.id,
        ...parsed.value,
      })
    );

    return res.status(201).json({ prediction });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

// GET /api/matches/:id/leaderboard - users ranked by total points (no email)
router.get("/:id/leaderboard", async (req, res, next) => {
  try {
    const matchExists = await Match.exists({ id: req.params.id });
    if (!matchExists) {
      return res.status(404).json({ error: "Match not found" });
    }

    const leaderboard = await getLeaderboard(req.params.id);
    return res.json({ leaderboard });
  } catch (err) {
    return next(err);
  }
});

// GET /api/matches/:id/chat?limit=<n> - recent chat messages (oldest to newest)
router.get("/:id/chat", async (req, res, next) => {
  try {
    const matchExists = await Match.exists({ id: req.params.id });
    if (!matchExists) {
      return res.status(404).json({ error: "Match not found" });
    }

    const limit = parseChatLimit(req.query.limit);
    const docs = await ChatMessage.find({ matchId: req.params.id })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    const messages = docs.reverse().map(toChatPayload);
    return res.json({ messages });
  } catch (err) {
    return next(err);
  }
});

// POST /api/matches/:id/chat - authenticated fan chat with rate limit and moderation
router.post("/:id/chat", requireAuth, async (req, res, next) => {
  const parsed = validateChatInput(req.body);
  if (!parsed.valid) {
    return res.status(400).json({ error: parsed.error });
  }

  const limit = chatRateLimiter.check(req.user.id);
  if (!limit.allowed) {
    res.set("Retry-After", String(Math.ceil(limit.retryAfterMs / 1000)));
    return res.status(429).json({
      error: "Too many messages. Limit is 5 per 10 seconds.",
    });
  }

  try {
    const matchExists = await Match.exists({ id: req.params.id });
    if (!matchExists) {
      return res.status(404).json({ error: "Match not found" });
    }

    const moderation = await moderateChatMessage(parsed.value);
    if (moderation.flagged) {
      return res.status(422).json({ error: "Message blocked by moderation" });
    }

    const created = await ChatMessage.create({
      matchId: req.params.id,
      userId: req.user.id,
      userName: req.user.name,
      text: parsed.value,
    });

    const payload = toChatPayload(created);
    broadcastChat(req.params.id, {
      id: payload.id,
      user: payload.user,
      text: payload.text,
      createdAt: payload.createdAt,
    });

    return res.status(201).json({ message: payload });
  } catch (err) {
    return next(err);
  }
});

// POST /api/matches/:id/ask - answer questions from current-cycle stats only
router.post("/:id/ask", async (req, res, next) => {
  const parsed = validateQuestionInput(req.body);
  if (!parsed.valid) {
    return res.status(400).json({ error: parsed.error });
  }

  try {
    const matchExists = await Match.exists({ id: req.params.id });
    if (!matchExists) {
      return res.status(404).json({ error: "Match not found" });
    }

    const answer = await answerMatchQuestion({
      matchId: req.params.id,
      question: parsed.value,
    });

    return res.json({ answer });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
