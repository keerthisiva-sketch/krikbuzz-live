const MAX_OVERS = 20;
const BALLS_PER_OVER = 6;
const MAX_LEGAL_BALLS = MAX_OVERS * BALLS_PER_OVER;
const MAX_WICKETS = 10;
const MAX_INNINGS = 2;

// Wides and no-balls do not count as legal deliveries
function isLegalDelivery(extras) {
  const type = extras?.type || "none";
  return type !== "wide" && type !== "noBall";
}

// Format legal ball count as cricket overs (e.g. 14 -> "2.2")
function formatOvers(legalBalls) {
  const completedOvers = Math.floor(legalBalls / BALLS_PER_OVER);
  const ballsInOver = legalBalls % BALLS_PER_OVER;
  return `${completedOvers}.${ballsInOver}`;
}

// Calculate run rate per over rounded to 2 decimals
function calculateRunRate(runs, legalBalls) {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs * BALLS_PER_OVER) / legalBalls).toFixed(2));
}

// An innings ends at 20 overs or 10 wickets
function isInningsComplete(score) {
  return score.legalBalls >= MAX_LEGAL_BALLS || score.wickets >= MAX_WICKETS;
}

// Determine seq, cycle, innings, and starting score for the next ball
function getNextState(lastBall) {
  if (!lastBall) {
    return {
      seq: 1,
      cycle: 1,
      innings: 1,
      prevScore: { runs: 0, wickets: 0, legalBalls: 0 },
    };
  }

  const nextSeq = lastBall.seq + 1;

  if (isInningsComplete(lastBall.score)) {
    const nextInnings = lastBall.innings < MAX_INNINGS ? lastBall.innings + 1 : 1;
    const nextCycle = lastBall.innings < MAX_INNINGS ? lastBall.cycle : lastBall.cycle + 1;

    return {
      seq: nextSeq,
      cycle: nextCycle,
      innings: nextInnings,
      prevScore: { runs: 0, wickets: 0, legalBalls: 0 },
    };
  }

  return {
    seq: nextSeq,
    cycle: lastBall.cycle,
    innings: lastBall.innings,
    prevScore: {
      runs: lastBall.score.runs,
      wickets: lastBall.score.wickets,
      legalBalls: lastBall.score.legalBalls,
    },
  };
}

// Compute the ball's (over, ball) label without advancing on wides/no-balls
function getDeliveryPosition(prevLegalBalls, legal) {
  const completedOvers = Math.floor(prevLegalBalls / BALLS_PER_OVER);
  const ballsInOver = prevLegalBalls % BALLS_PER_OVER;

  if (!legal) {
    return { over: completedOvers, ball: ballsInOver };
  }

  return { over: completedOvers, ball: ballsInOver + 1 };
}

// Apply a single delivery to the previous score and return the new scoreboard
function applyBallToScore(prevScore, delivery) {
  const extrasRuns = delivery.extras?.runs || 0;
  const totalRuns = prevScore.runs + (delivery.runs || 0) + extrasRuns;
  const legal = isLegalDelivery(delivery.extras);
  const legalBalls = prevScore.legalBalls + (legal ? 1 : 0);
  const wickets = prevScore.wickets + (delivery.wicket ? 1 : 0);

  return {
    runs: totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
  };
}

// Return runs actually run by batters (bat runs plus byes/leg-byes)
function getRunsForStrikeSwap(delivery) {
  const batRuns = delivery.runs || 0;
  const extraType = delivery.extras?.type || "none";
  const extraRuns = delivery.extras?.runs || 0;

  if (extraType === "bye" || extraType === "legBye") {
    return batRuns + extraRuns;
  }
  return batRuns;
}

// Fresh crease state for the start of an innings
function createInitialCrease() {
  return {
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
  };
}

// Update striker, non-striker, and next batter after one delivery
function advanceCrease(crease, delivery, { legal, newLegalBalls, rosterSize = 11 }) {
  let { strikerIndex, nonStrikerIndex, nextBatterIndex } = crease;

  // New batter replaces the dismissed striker before any end-of-over swap
  if (delivery.wicket && nextBatterIndex < rosterSize) {
    strikerIndex = nextBatterIndex;
    nextBatterIndex += 1;
  }

  // Swap ends on odd runs run by the batters
  if (getRunsForStrikeSwap(delivery) % 2 === 1) {
    [strikerIndex, nonStrikerIndex] = [nonStrikerIndex, strikerIndex];
  }

  // Swap ends at the completion of a legal over
  if (legal && newLegalBalls % BALLS_PER_OVER === 0) {
    [strikerIndex, nonStrikerIndex] = [nonStrikerIndex, strikerIndex];
  }

  return { strikerIndex, nonStrikerIndex, nextBatterIndex };
}

// Generate a random T20 delivery outcome
function generateDelivery(rng = Math.random) {
  const roll = rng();

  if (roll < 0.05) {
    return { runs: 0, extras: { type: "wide", runs: 1 }, wicket: false };
  }
  if (roll < 0.08) {
    return { runs: 0, extras: { type: "noBall", runs: 1 }, wicket: false };
  }
  if (roll < 0.13) {
    return { runs: 0, extras: { type: "none", runs: 0 }, wicket: true };
  }
  if (roll < 0.41) {
    return { runs: 0, extras: { type: "none", runs: 0 }, wicket: false };
  }
  if (roll < 0.69) {
    return { runs: 1, extras: { type: "none", runs: 0 }, wicket: false };
  }
  if (roll < 0.79) {
    return { runs: 2, extras: { type: "none", runs: 0 }, wicket: false };
  }
  if (roll < 0.81) {
    return { runs: 3, extras: { type: "none", runs: 0 }, wicket: false };
  }
  if (roll < 0.93) {
    return { runs: 4, extras: { type: "none", runs: 0 }, wicket: false };
  }
  return { runs: 6, extras: { type: "none", runs: 0 }, wicket: false };
}

module.exports = {
  MAX_OVERS,
  BALLS_PER_OVER,
  MAX_LEGAL_BALLS,
  MAX_WICKETS,
  MAX_INNINGS,
  isLegalDelivery,
  formatOvers,
  calculateRunRate,
  isInningsComplete,
  getNextState,
  getDeliveryPosition,
  applyBallToScore,
  getRunsForStrikeSwap,
  createInitialCrease,
  advanceCrease,
  generateDelivery,
};
