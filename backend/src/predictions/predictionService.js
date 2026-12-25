const { Ball } = require("../models/Ball");
const { Prediction } = require("../models/Prediction");
const {
  calculatePredictionPoints,
  sumOverRuns,
  isOverUpcoming,
} = require("./predictionLogic");

// Create a prediction if the target over is upcoming and not a duplicate
async function createPrediction(
  { matchId, userId, innings, over, bucket },
  { BallModel = Ball, PredictionModel = Prediction } = {}
) {
  const lastBall = await BallModel.findOne({ matchId }).sort({ seq: -1 }).lean();
  const check = isOverUpcoming({ innings, over }, lastBall);

  if (!check.allowed) {
    const err = new Error(check.reason);
    err.status = 400;
    throw err;
  }

  try {
    const created = await PredictionModel.create({
      matchId,
      cycle: check.cycle,
      innings,
      over,
      userId,
      bucket,
      scored: false,
    });

    return {
      matchId: created.matchId,
      cycle: created.cycle,
      innings: created.innings,
      over: created.over,
      bucket: created.bucket,
      scored: created.scored,
    };
  } catch (err) {
    if (err.code === 11000) {
      const dupErr = new Error("Prediction already submitted for this over");
      dupErr.status = 409;
      throw dupErr;
    }
    throw err;
  }
}

// Score all unscored predictions for one completed over (never scores twice)
async function scoreOverPredictions(
  { matchId, cycle, innings, over },
  { BallModel = Ball, PredictionModel = Prediction } = {}
) {
  const unscored = await PredictionModel.find({
    matchId,
    cycle,
    innings,
    over,
    scored: false,
  }).lean();

  if (unscored.length === 0) {
    return { scoredCount: 0, actualRuns: 0 };
  }

  const overBalls = await BallModel.find({
    matchId,
    cycle,
    innings,
    over,
  }).lean();

  // Do not award points if no delivery was ever bowled in this over
  if (overBalls.length === 0) {
    return { scoredCount: 0, actualRuns: 0 };
  }

  const actualRuns = sumOverRuns(overBalls);
  const scoredAt = new Date();
  let scoredCount = 0;

  for (const pred of unscored) {
    const points = calculatePredictionPoints(pred.bucket, actualRuns);
    const result = await PredictionModel.updateOne(
      { _id: pred._id, scored: false },
      {
        $set: {
          actualRuns,
          points,
          scored: true,
          scoredAt,
        },
      }
    );
    if (result.modifiedCount > 0) {
      scoredCount += 1;
    }
  }

  return { scoredCount, actualRuns };
}

// Rank users by total scored points for a match (name and points only, no email)
async function getLeaderboard(matchId) {
  return Prediction.aggregate([
    { $match: { matchId, scored: true } },
    {
      $group: {
        _id: "$userId",
        points: { $sum: "$points" },
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user",
      },
    },
    { $unwind: "$user" },
    {
      $project: {
        _id: 0,
        name: "$user.name",
        points: 1,
      },
    },
    { $sort: { points: -1, name: 1 } },
  ]);
}

module.exports = {
  createPrediction,
  scoreOverPredictions,
  getLeaderboard,
};
