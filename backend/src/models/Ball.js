const mongoose = require("mongoose");

const ballSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      trim: true,
    },
    // Strictly increasing per matchId; never resets on new cycle or restart
    seq: {
      type: Number,
      required: true,
      min: 1,
    },
    cycle: {
      type: Number,
      required: true,
      min: 1,
    },
    innings: {
      type: Number,
      required: true,
      enum: [1, 2],
    },
    over: {
      type: Number,
      required: true,
      min: 0,
    },
    ball: {
      type: Number,
      required: true,
      min: 0,
      max: 6,
    },
    batter: {
      type: String,
      required: true,
      trim: true,
    },
    nonStriker: {
      type: String,
      trim: true,
    },
    bowler: {
      type: String,
      required: true,
      trim: true,
    },
    runs: {
      type: Number,
      required: true,
      min: 0,
    },
    extras: {
      type: {
        type: String,
        enum: ["none", "wide", "noBall", "bye", "legBye"],
        default: "none",
      },
      runs: {
        type: Number,
        default: 0,
        min: 0,
      },
    },
    wicket: {
      type: Boolean,
      required: true,
      default: false,
    },
    // Scoreboard snapshot immediately after this ball
    score: {
      runs: {
        type: Number,
        required: true,
        min: 0,
      },
      wickets: {
        type: Number,
        required: true,
        min: 0,
      },
      legalBalls: {
        type: Number,
        required: true,
        min: 0,
      },
      overs: {
        type: String,
        required: true,
      },
      runRate: {
        type: Number,
        required: true,
        min: 0,
      },
    },
    // Crease indices after this ball so strike rotation survives restarts
    crease: {
      strikerIndex: { type: Number, min: 0 },
      nonStrikerIndex: { type: Number, min: 0 },
      nextBatterIndex: { type: Number, min: 0 },
    },
    commentary: {
      type: String,
      trim: true,
    },
    bowledAt: {
      type: Date,
      default: Date.now,
    },
  },
  { versionKey: false }
);

// Prevent duplicate (matchId, seq) at the database level
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

// Normalize a Mongoose doc or lean object into the shared REST/WS contract
function toBallPayload(doc) {
  return {
    type: "ball",
    matchId: doc.matchId,
    seq: doc.seq,
    cycle: doc.cycle,
    innings: doc.innings,
    over: doc.over,
    ball: doc.ball,
    batter: doc.batter,
    ...(doc.nonStriker ? { nonStriker: doc.nonStriker } : {}),
    bowler: doc.bowler,
    runs: doc.runs,
    extras: {
      type: doc.extras?.type || "none",
      runs: doc.extras?.runs || 0,
    },
    wicket: Boolean(doc.wicket),
    score: {
      runs: doc.score.runs,
      wickets: doc.score.wickets,
      legalBalls: doc.score.legalBalls,
      overs: doc.score.overs,
      runRate: doc.score.runRate,
    },
    ...(doc.commentary ? { commentary: doc.commentary } : {}),
    bowledAt: doc.bowledAt instanceof Date ? doc.bowledAt.toISOString() : doc.bowledAt,
  };
}

const Ball = mongoose.model("Ball", ballSchema);

module.exports = { Ball, toBallPayload };
