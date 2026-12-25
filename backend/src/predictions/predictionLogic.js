const {
  MAX_OVERS,
  BALLS_PER_OVER,
  MAX_INNINGS,
  MAX_WICKETS,
  getNextState,
} = require("../simulator/scoring");

const BUCKETS = ["0-5", "6-10", "11+"];
const EXACT_POINTS = 10;
const NEIGHBOUR_POINTS = 3;

// Validate { innings, over, bucket } using 0-indexed over numbers (0..19)
function validatePredictionInput(body) {
  if (!body || typeof body !== "object") {
    return { valid: false, error: "Request body must be a JSON object" };
  }

  const { innings, over, bucket } = body;

  if (!Number.isInteger(innings) || innings < 1 || innings > MAX_INNINGS) {
    return { valid: false, error: `innings must be an integer between 1 and ${MAX_INNINGS}` };
  }

  if (!Number.isInteger(over) || over < 0 || over >= MAX_OVERS) {
    return { valid: false, error: `over must be an integer between 0 and ${MAX_OVERS - 1}` };
  }

  if (!BUCKETS.includes(bucket)) {
    return { valid: false, error: 'bucket must be "0-5", "6-10", or "11+"' };
  }

  return { valid: true, value: { innings, over, bucket } };
}

// Map total runs in an over (including extras) to its bucket
function getRunBucket(totalRuns) {
  if (totalRuns <= 5) return "0-5";
  if (totalRuns <= 10) return "6-10";
  return "11+";
}

// 10 points for exact bucket, 3 for neighbouring bucket, else 0
function calculatePredictionPoints(predictedBucket, actualRuns) {
  const predictedIdx = BUCKETS.indexOf(predictedBucket);
  const actualIdx = BUCKETS.indexOf(getRunBucket(actualRuns));

  if (predictedIdx === -1 || actualIdx === -1) {
    return 0;
  }

  const distance = Math.abs(predictedIdx - actualIdx);
  if (distance === 0) return EXACT_POINTS;
  if (distance === 1) return NEIGHBOUR_POINTS;
  return 0;
}

// Sum bat runs and all extras across every delivery in an over
function sumOverRuns(balls) {
  return balls.reduce(
    (total, ball) => total + (ball.runs || 0) + (ball.extras?.runs || 0),
    0
  );
}

// Check if (innings, over) has not started yet (even via a wide or no-ball)
function isOverUpcoming(target, lastBall) {
  if (!lastBall) {
    return { allowed: true, cycle: 1 };
  }

  const nextState = getNextState(lastBall);
  const { cycle, innings: currentInnings, prevScore } = nextState;

  if (target.innings < currentInnings) {
    return { allowed: false, cycle, reason: "Innings has already ended" };
  }

  if (target.innings > currentInnings) {
    return { allowed: true, cycle };
  }

  const isSameActiveInnings =
    lastBall.cycle === cycle && lastBall.innings === currentInnings;

  if (!isSameActiveInnings) {
    return { allowed: true, cycle };
  }

  const currentLegalOver = Math.floor(prevScore.legalBalls / BALLS_PER_OVER);
  // Checking lastBall.over catches wides/no-balls bowled before the first legal ball
  if (target.over <= lastBall.over || target.over < currentLegalOver) {
    return { allowed: false, cycle, reason: "Over has already started" };
  }

  return { allowed: true, cycle };
}

// Score an over only when it completes (6th legal ball) or innings ends on 10 wickets
function shouldScoreOver(legal, score) {
  if (legal && score.legalBalls % BALLS_PER_OVER === 0) {
    return true;
  }
  return score.wickets >= MAX_WICKETS;
}

module.exports = {
  BUCKETS,
  EXACT_POINTS,
  NEIGHBOUR_POINTS,
  validatePredictionInput,
  getRunBucket,
  calculatePredictionPoints,
  sumOverRuns,
  isOverUpcoming,
  shouldScoreOver,
};
