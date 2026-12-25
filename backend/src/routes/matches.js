const express = require("express");
const { Match } = require("../models/Match");
const { Ball, toBallPayload } = require("../models/Ball");
const { requireAuth, requireRole } = require("../middleware/auth");
const { bowlNextBall, runSerialized } = require("../simulator/ballSimulator");
const { parseSince } = require("../ws/liveFeed");
const { validatePredictionInput } = require("../predictions/predictionLogic");
const {
  createPrediction,
  getLeaderboard,
} = require("../predictions/predictionService");

const router = express.Router();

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

module.exports = router;
