const { Ball, toBallPayload } = require("../models/Ball");
const { broadcastBall, broadcastLeaderboard } = require("../ws/liveFeed");
const { queueBallCommentary } = require("../ai/commentary");
const { shouldScoreOver } = require("../predictions/predictionLogic");
const {
  scoreOverPredictions,
  getLeaderboard,
} = require("../predictions/predictionService");
const {
  BALLS_PER_OVER,
  isLegalDelivery,
  getNextState,
  getDeliveryPosition,
  applyBallToScore,
  createInitialCrease,
  advanceCrease,
  generateDelivery,
} = require("./scoring");

const DEMO_MATCH_ID = "demo";
const DEMO_INTERVAL_MS = 2500;

const TEAM_ROSTERS = {
  teamA: {
    batters: [
      "Rohit Sharma",
      "Shubman Gill",
      "Virat Kohli",
      "Suryakumar Yadav",
      "Rishabh Pant",
      "Hardik Pandya",
      "Ravindra Jadeja",
      "Axar Patel",
      "Kuldeep Yadav",
      "Jasprit Bumrah",
      "Arshdeep Singh",
    ],
    bowlers: [
      "Jasprit Bumrah",
      "Arshdeep Singh",
      "Hardik Pandya",
      "Kuldeep Yadav",
      "Ravindra Jadeja",
    ],
  },
  teamB: {
    batters: [
      "David Warner",
      "Travis Head",
      "Mitchell Marsh",
      "Glenn Maxwell",
      "Marcus Stoinis",
      "Tim David",
      "Matthew Wade",
      "Pat Cummins",
      "Mitchell Starc",
      "Adam Zampa",
      "Josh Hazlewood",
    ],
    bowlers: [
      "Mitchell Starc",
      "Josh Hazlewood",
      "Pat Cummins",
      "Adam Zampa",
      "Glenn Maxwell",
    ],
  },
};

// Global promise chain ensures two ball writes never run at the same time
let writeQueue = Promise.resolve();

function runSerialized(task) {
  const result = writeQueue.then(task);
  writeQueue = result.catch(() => {});
  return result;
}

// Get teams batting and bowling in the given innings
function getTeams(innings) {
  return innings === 1
    ? { batting: TEAM_ROSTERS.teamA, bowling: TEAM_ROSTERS.teamB }
    : { batting: TEAM_ROSTERS.teamB, bowling: TEAM_ROSTERS.teamA };
}

// Resolve crease state for the next ball (supports restarts and legacy docs)
function resolveCrease(lastBall, state, rosterSize) {
  const isNewInnings =
    !lastBall ||
    lastBall.cycle !== state.cycle ||
    lastBall.innings !== state.innings;

  if (isNewInnings) {
    return createInitialCrease();
  }

  if (
    lastBall.crease &&
    Number.isInteger(lastBall.crease.strikerIndex) &&
    Number.isInteger(lastBall.crease.nonStrikerIndex) &&
    Number.isInteger(lastBall.crease.nextBatterIndex)
  ) {
    return {
      strikerIndex: lastBall.crease.strikerIndex,
      nonStrikerIndex: lastBall.crease.nonStrikerIndex,
      nextBatterIndex: lastBall.crease.nextBatterIndex,
    };
  }

  const maxIdx = rosterSize - 1;
  return {
    strikerIndex: Math.min(state.prevScore.wickets, maxIdx),
    nonStrikerIndex: Math.min(state.prevScore.wickets + 1, maxIdx),
    nextBatterIndex: Math.min(state.prevScore.wickets + 2, rosterSize),
  };
}

// Bowl one ball for matchId, save it to MongoDB, push WS updates, and score overs
function bowlNextBall(matchId) {
  return runSerialized(async () => {
    const lastBall = await Ball.findOne({ matchId }).sort({ seq: -1 }).lean();
    const state = getNextState(lastBall);
    const delivery = generateDelivery();
    const legal = isLegalDelivery(delivery.extras);
    const position = getDeliveryPosition(state.prevScore.legalBalls, legal);
    const score = applyBallToScore(state.prevScore, delivery);

    const { batting, bowling } = getTeams(state.innings);
    const crease = resolveCrease(lastBall, state, batting.batters.length);
    const batter = batting.batters[crease.strikerIndex];
    const nonStriker = batting.batters[crease.nonStrikerIndex];
    const overIndex = Math.floor(state.prevScore.legalBalls / BALLS_PER_OVER);
    const bowler = bowling.bowlers[overIndex % bowling.bowlers.length];

    const nextCrease = advanceCrease(crease, delivery, {
      legal,
      newLegalBalls: score.legalBalls,
      rosterSize: batting.batters.length,
    });

    const created = await Ball.create({
      matchId,
      seq: state.seq,
      cycle: state.cycle,
      innings: state.innings,
      over: position.over,
      ball: position.ball,
      batter,
      nonStriker,
      bowler,
      runs: delivery.runs,
      extras: delivery.extras,
      wicket: delivery.wicket,
      score,
      crease: nextCrease,
      bowledAt: new Date(),
    });

    const payload = toBallPayload(created);
    broadcastBall(payload);
    // Queue commentary asynchronously so the live ball feed is never delayed
    queueBallCommentary(payload);

    if (shouldScoreOver(legal, score)) {
      try {
        const result = await scoreOverPredictions({
          matchId,
          cycle: state.cycle,
          innings: state.innings,
          over: position.over,
        });

        if (result.scoredCount > 0) {
          const leaderboard = await getLeaderboard(matchId);
          broadcastLeaderboard(matchId, {
            cycle: state.cycle,
            innings: state.innings,
            over: position.over,
            actualRuns: result.actualRuns,
            leaderboard,
          });
        }
      } catch (err) {
        console.error(
          `Prediction scoring failed for match "${matchId}" over ${position.over}:`,
          err.message
        );
      }
    }

    return payload;
  });
}

// Start the continuous demo match simulator loop
function startDemoSimulator({
  matchId = DEMO_MATCH_ID,
  intervalMs = DEMO_INTERVAL_MS,
} = {}) {
  let stopped = false;
  let timer = null;

  async function tick() {
    if (stopped) return;

    try {
      await bowlNextBall(matchId);
    } catch (err) {
      console.error(`Simulator error for match "${matchId}":`, err.message);
    }

    if (!stopped) {
      timer = setTimeout(tick, intervalMs);
    }
  }

  timer = setTimeout(tick, intervalMs);
  console.log(`Started ball simulator on match "${matchId}" (${intervalMs}ms interval)`);

  return {
    stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}

module.exports = {
  DEMO_MATCH_ID,
  DEMO_INTERVAL_MS,
  runSerialized,
  bowlNextBall,
  startDemoSimulator,
};
