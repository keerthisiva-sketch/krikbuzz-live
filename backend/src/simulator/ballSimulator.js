const { Ball, toBallPayload } = require("../models/Ball");
const { broadcastBall } = require("../ws/liveFeed");
const {
  BALLS_PER_OVER,
  isLegalDelivery,
  getNextState,
  getDeliveryPosition,
  applyBallToScore,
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

// Pick batter and bowler based on innings, wickets, and current over
function pickPlayers(innings, prevScore) {
  const batting = innings === 1 ? TEAM_ROSTERS.teamA : TEAM_ROSTERS.teamB;
  const bowling = innings === 1 ? TEAM_ROSTERS.teamB : TEAM_ROSTERS.teamA;

  const batterIndex = Math.min(prevScore.wickets, batting.batters.length - 1);
  const overIndex = Math.floor(prevScore.legalBalls / BALLS_PER_OVER);
  const bowlerIndex = overIndex % bowling.bowlers.length;

  return {
    batter: batting.batters[batterIndex],
    bowler: bowling.bowlers[bowlerIndex],
  };
}

// Bowl one ball for matchId, save it to MongoDB, and push to WS clients
function bowlNextBall(matchId) {
  return runSerialized(async () => {
    const lastBall = await Ball.findOne({ matchId }).sort({ seq: -1 }).lean();
    const state = getNextState(lastBall);
    const delivery = generateDelivery();
    const legal = isLegalDelivery(delivery.extras);
    const position = getDeliveryPosition(state.prevScore.legalBalls, legal);
    const score = applyBallToScore(state.prevScore, delivery);
    const { batter, bowler } = pickPlayers(state.innings, state.prevScore);

    const created = await Ball.create({
      matchId,
      seq: state.seq,
      cycle: state.cycle,
      innings: state.innings,
      over: position.over,
      ball: position.ball,
      batter,
      bowler,
      runs: delivery.runs,
      extras: delivery.extras,
      wicket: delivery.wicket,
      score,
      bowledAt: new Date(),
    });

    const payload = toBallPayload(created);
    broadcastBall(payload);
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
  bowlNextBall,
  startDemoSimulator,
};
