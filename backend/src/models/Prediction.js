const mongoose = require("mongoose");
const { BUCKETS } = require("../predictions/predictionLogic");
const { MAX_OVERS } = require("../simulator/scoring");

const predictionSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      trim: true,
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
    // Matches the 0-indexed over field stored on Ball documents
    over: {
      type: Number,
      required: true,
      min: 0,
      max: MAX_OVERS - 1,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    bucket: {
      type: String,
      required: true,
      enum: BUCKETS,
    },
    actualRuns: {
      type: Number,
      default: null,
      min: 0,
    },
    points: {
      type: Number,
      default: null,
      min: 0,
    },
    // Guard flag so a prediction is never scored twice
    scored: {
      type: Boolean,
      required: true,
      default: false,
    },
    scoredAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true, versionKey: false }
);

// One prediction per user per match cycle, innings, and over
predictionSchema.index(
  { matchId: 1, cycle: 1, innings: 1, over: 1, userId: 1 },
  { unique: true }
);

const Prediction = mongoose.model("Prediction", predictionSchema);

module.exports = { Prediction };
