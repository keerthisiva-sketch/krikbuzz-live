const mongoose = require("mongoose");

const matchSchema = new mongoose.Schema(
  {
    // Custom readable match id (for example, "demo")
    id: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    teamA: {
      type: String,
      required: true,
      trim: true,
    },
    teamB: {
      type: String,
      required: true,
      trim: true,
    },
    venue: {
      type: String,
      default: "TBD",
      trim: true,
    },
    status: {
      type: String,
      enum: ["upcoming", "live", "completed"],
      default: "upcoming",
    },
    startTime: {
      type: Date,
      required: true,
    },
  },
  { timestamps: true }
);

const Match = mongoose.model("Match", matchSchema);

module.exports = { Match };
