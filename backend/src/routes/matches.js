const express = require("express");
const { Match } = require("../models/Match");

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

module.exports = router;
