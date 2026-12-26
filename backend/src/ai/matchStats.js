const {
  isLegalDelivery,
  formatOvers,
  calculateRunRate,
} = require("../simulator/scoring");

const CANNOT_ANSWER_TEXT = "I cannot answer that from the current match data.";

// Compute exact match stats for a single cycle from stored Ball documents
function computeCycleStats(balls) {
  if (!balls || balls.length === 0) {
    return null;
  }

  const cycle = balls[0].cycle;
  const inningsMap = new Map();
  const batterMap = new Map();
  const bowlerMap = new Map();
  let totalRuns = 0;
  let totalWickets = 0;
  let totalExtras = 0;

  for (const ball of balls) {
    const batRuns = ball.runs || 0;
    const extraType = ball.extras?.type || "none";
    const extraRuns = ball.extras?.runs || 0;
    const legal = isLegalDelivery(ball.extras);

    totalRuns += batRuns + extraRuns;
    totalExtras += extraRuns;
    if (ball.wicket) totalWickets += 1;

    // Latest snapshot per innings
    inningsMap.set(ball.innings, {
      innings: ball.innings,
      runs: ball.score.runs,
      wickets: ball.score.wickets,
      legalBalls: ball.score.legalBalls,
      overs: ball.score.overs,
      runRate: ball.score.runRate,
    });

    // Batter stats (wides do not count as balls faced)
    let batter = batterMap.get(ball.batter);
    if (!batter) {
      batter = { name: ball.batter, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, out: false };
      batterMap.set(ball.batter, batter);
    }
    batter.runs += batRuns;
    if (extraType !== "wide") batter.ballsFaced += 1;
    if (batRuns === 4) batter.fours += 1;
    if (batRuns === 6) batter.sixes += 1;
    if (ball.wicket) batter.out = true;

    // Bowler stats (byes and leg-byes are not charged to the bowler)
    let bowler = bowlerMap.get(ball.bowler);
    if (!bowler) {
      bowler = { name: ball.bowler, legalBalls: 0, runsConceded: 0, wickets: 0 };
      bowlerMap.set(ball.bowler, bowler);
    }
    if (legal) bowler.legalBalls += 1;
    bowler.runsConceded +=
      extraType === "wide" || extraType === "noBall" ? batRuns + extraRuns : batRuns;
    if (ball.wicket) bowler.wickets += 1;
  }

  const batters = Array.from(batterMap.values()).sort(
    (a, b) =>
      b.runs - a.runs || a.ballsFaced - b.ballsFaced || a.name.localeCompare(b.name)
  );

  const bowlers = Array.from(bowlerMap.values())
    .map((b) => ({
      ...b,
      overs: formatOvers(b.legalBalls),
      economy: calculateRunRate(b.runsConceded, b.legalBalls),
    }))
    .sort(
      (a, b) =>
        b.wickets - a.wickets ||
        a.runsConceded - b.runsConceded ||
        b.legalBalls - a.legalBalls ||
        a.name.localeCompare(b.name)
    );

  const innings = Array.from(inningsMap.values()).sort((a, b) => a.innings - b.innings);
  const lastBall = balls[balls.length - 1];

  return {
    cycle,
    innings,
    currentScore: {
      innings: lastBall.innings,
      runs: lastBall.score.runs,
      wickets: lastBall.score.wickets,
      overs: lastBall.score.overs,
      runRate: lastBall.score.runRate,
    },
    totalRuns,
    totalWickets,
    totalExtras,
    topScorer: batters[0] || null,
    bestBowler: bowlers[0] || null,
    batters,
    bowlers,
  };
}

// Recursively collect every numeric or overs string in computed stats
function collectStatsAllowedNumbers(stats) {
  const allowed = new Set();

  function walk(value) {
    if (value === null || value === undefined) return;
    if (typeof value === "number" && Number.isFinite(value)) {
      allowed.add(String(value));
      return;
    }
    if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value)) {
      allowed.add(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (typeof value === "object") {
      Object.values(value).forEach(walk);
    }
  }

  walk(stats);
  return allowed;
}

// Deterministic fallback answer using computed stats only
function answerFromStatsFallback(question, stats) {
  if (!stats) {
    return "No balls have been bowled yet in this match.";
  }

  const q = String(question || "").toLowerCase();

  if (q.includes("top scorer") || q.includes("most runs") || q.includes("highest scorer") || q.includes("leading batter")) {
    if (!stats.topScorer) return CANNOT_ANSWER_TEXT;
    const t = stats.topScorer;
    return `Top scorer in cycle ${stats.cycle} is ${t.name} with ${t.runs} run${t.runs === 1 ? "" : "s"} off ${t.ballsFaced} ball${t.ballsFaced === 1 ? "" : "s"}.`;
  }

  if (q.includes("best bowler") || q.includes("most wickets") || q.includes("top bowler") || q.includes("leading bowler")) {
    if (!stats.bestBowler) return CANNOT_ANSWER_TEXT;
    const b = stats.bestBowler;
    return `Best bowler in cycle ${stats.cycle} is ${b.name} with ${b.wickets} wicket${b.wickets === 1 ? "" : "s"} for ${b.runsConceded} runs in ${b.overs} overs.`;
  }

  if (q.includes("run rate")) {
    const s = stats.currentScore;
    return `Current run rate in innings ${s.innings} is ${s.runRate} (${s.runs}/${s.wickets} in ${s.overs} overs).`;
  }

  if (q.includes("wicket")) {
    const s = stats.currentScore;
    return `Current innings has ${s.wickets} wicket${s.wickets === 1 ? "" : "s"} down; cycle ${stats.cycle} has ${stats.totalWickets} total wickets.`;
  }

  if (q.includes("extra")) {
    return `There have been ${stats.totalExtras} extras in cycle ${stats.cycle}.`;
  }

  if (q.includes("score") || q.includes("over")) {
    const s = stats.currentScore;
    return `Current score in cycle ${stats.cycle}, innings ${s.innings} is ${s.runs}/${s.wickets} in ${s.overs} overs (run rate ${s.runRate}).`;
  }

  return CANNOT_ANSWER_TEXT;
}

module.exports = {
  CANNOT_ANSWER_TEXT,
  computeCycleStats,
  collectStatsAllowedNumbers,
  answerFromStatsFallback,
};
