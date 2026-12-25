const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validatePredictionInput,
  getRunBucket,
  calculatePredictionPoints,
  sumOverRuns,
  isOverUpcoming,
  shouldScoreOver,
} = require("../src/predictions/predictionLogic");
const {
  createPrediction,
  scoreOverPredictions,
} = require("../src/predictions/predictionService");

test("validatePredictionInput enforces innings, 0-indexed over, and bucket", () => {
  assert.deepEqual(
    validatePredictionInput({ innings: 1, over: 0, bucket: "0-5" }),
    { valid: true, value: { innings: 1, over: 0, bucket: "0-5" } }
  );
  assert.deepEqual(
    validatePredictionInput({ innings: 2, over: 19, bucket: "11+" }),
    { valid: true, value: { innings: 2, over: 19, bucket: "11+" } }
  );

  assert.equal(validatePredictionInput({ innings: 0, over: 1, bucket: "0-5" }).valid, false);
  assert.equal(validatePredictionInput({ innings: 3, over: 1, bucket: "0-5" }).valid, false);
  assert.equal(validatePredictionInput({ innings: 1, over: -1, bucket: "0-5" }).valid, false);
  assert.equal(validatePredictionInput({ innings: 1, over: 20, bucket: "0-5" }).valid, false);
  assert.equal(validatePredictionInput({ innings: 1, over: 1.5, bucket: "0-5" }).valid, false);
  assert.equal(validatePredictionInput({ innings: "1", over: 1, bucket: "0-5" }).valid, false);
  assert.equal(validatePredictionInput({ innings: 1, over: 1, bucket: "12+" }).valid, false);
});

test("isOverUpcoming locks started overs including first-ball wide or no-ball", () => {
  // Before match starts, all overs are open in cycle 1
  assert.deepEqual(isOverUpcoming({ innings: 1, over: 0 }, null), {
    allowed: true,
    cycle: 1,
  });

  // After 0.6 completes, over 0 is locked and over 1 is still upcoming
  const endOfOver0 = {
    cycle: 1,
    innings: 1,
    over: 0,
    ball: 6,
    score: { runs: 8, wickets: 0, legalBalls: 6 },
  };
  assert.equal(isOverUpcoming({ innings: 1, over: 0 }, endOfOver0).allowed, false);
  assert.deepEqual(isOverUpcoming({ innings: 1, over: 1 }, endOfOver0), {
    allowed: true,
    cycle: 1,
  });

  // First delivery of over 1 is a wide -> over 1 is now locked!
  const wideStartOver1 = {
    cycle: 1,
    innings: 1,
    over: 1,
    ball: 0,
    score: { runs: 9, wickets: 0, legalBalls: 6 },
  };
  assert.equal(isOverUpcoming({ innings: 1, over: 1 }, wideStartOver1).allowed, false);
  assert.deepEqual(isOverUpcoming({ innings: 1, over: 2 }, wideStartOver1), {
    allowed: true,
    cycle: 1,
  });

  // Innings 1 completed -> innings 1 locked, innings 2 over 0 open in cycle 1
  const endOfInnings1 = {
    cycle: 1,
    innings: 1,
    over: 19,
    ball: 6,
    score: { runs: 160, wickets: 6, legalBalls: 120 },
  };
  assert.equal(isOverUpcoming({ innings: 1, over: 19 }, endOfInnings1).allowed, false);
  assert.deepEqual(isOverUpcoming({ innings: 2, over: 0 }, endOfInnings1), {
    allowed: true,
    cycle: 1,
  });

  // Cycle 1 completed -> next open prediction belongs to cycle 2
  const endOfCycle1 = {
    cycle: 1,
    innings: 2,
    over: 19,
    ball: 6,
    score: { runs: 155, wickets: 8, legalBalls: 120 },
  };
  assert.deepEqual(isOverUpcoming({ innings: 1, over: 0 }, endOfCycle1), {
    allowed: true,
    cycle: 2,
  });
});

test("bucket mapping and points calculation award 10, 3, or 0", () => {
  assert.equal(getRunBucket(0), "0-5");
  assert.equal(getRunBucket(5), "0-5");
  assert.equal(getRunBucket(6), "6-10");
  assert.equal(getRunBucket(10), "6-10");
  assert.equal(getRunBucket(11), "11+");
  assert.equal(getRunBucket(24), "11+");

  assert.equal(calculatePredictionPoints("0-5", 4), 10);
  assert.equal(calculatePredictionPoints("0-5", 7), 3);
  assert.equal(calculatePredictionPoints("0-5", 11), 0);
  assert.equal(calculatePredictionPoints("6-10", 5), 3);
  assert.equal(calculatePredictionPoints("6-10", 10), 10);
  assert.equal(calculatePredictionPoints("6-10", 12), 3);
  assert.equal(calculatePredictionPoints("11+", 3), 0);
  assert.equal(calculatePredictionPoints("11+", 8), 3);
  assert.equal(calculatePredictionPoints("11+", 15), 10);
});

test("sumOverRuns includes bat runs and all extras", () => {
  const balls = [
    { runs: 1, extras: { type: "none", runs: 0 } },
    { runs: 0, extras: { type: "wide", runs: 1 } },
    { runs: 0, extras: { type: "noBall", runs: 1 } },
    { runs: 0, extras: { type: "bye", runs: 2 } },
    { runs: 0, extras: { type: "legBye", runs: 1 } },
    { runs: 4, extras: { type: "none", runs: 0 } },
  ];

  assert.equal(sumOverRuns(balls), 10);
});

test("shouldScoreOver triggers on 6th legal ball or 10th wicket only", () => {
  assert.equal(shouldScoreOver(true, { legalBalls: 5, wickets: 2 }), false);
  assert.equal(shouldScoreOver(true, { legalBalls: 6, wickets: 2 }), true);
  assert.equal(shouldScoreOver(false, { legalBalls: 6, wickets: 2 }), false);
  assert.equal(shouldScoreOver(true, { legalBalls: 44, wickets: 10 }), true);
});

test("createPrediction rejects duplicate prediction with 409", async () => {
  const seen = new Set();
  const fakeBallModel = {
    findOne: () => ({ sort: () => ({ lean: async () => null }) }),
  };
  const fakePredictionModel = {
    create: async (doc) => {
      const key = `${doc.matchId}:${doc.cycle}:${doc.innings}:${doc.over}:${doc.userId}`;
      if (seen.has(key)) {
        const dup = new Error("E11000 duplicate key");
        dup.code = 11000;
        throw dup;
      }
      seen.add(key);
      return doc;
    },
  };

  const created = await createPrediction(
    { matchId: "demo", userId: "u1", innings: 1, over: 2, bucket: "6-10" },
    { BallModel: fakeBallModel, PredictionModel: fakePredictionModel }
  );
  assert.equal(created.cycle, 1);
  assert.equal(created.bucket, "6-10");

  await assert.rejects(
    () =>
      createPrediction(
        { matchId: "demo", userId: "u1", innings: 1, over: 2, bucket: "11+" },
        { BallModel: fakeBallModel, PredictionModel: fakePredictionModel }
      ),
    (err) => err.status === 409
  );
});

test("scoreOverPredictions scores once with extras and ignores unstarted overs", async () => {
  const store = [
    { _id: "p1", matchId: "demo", cycle: 1, innings: 1, over: 0, bucket: "6-10", scored: false, points: null },
    { _id: "p2", matchId: "demo", cycle: 1, innings: 1, over: 0, bucket: "11+", scored: false, points: null },
    { _id: "p3", matchId: "demo", cycle: 1, innings: 1, over: 0, bucket: "0-5", scored: false, points: null },
    // Prediction for an over that never starts because innings ended early
    { _id: "p4", matchId: "demo", cycle: 1, innings: 1, over: 15, bucket: "6-10", scored: false, points: null },
  ];

  const over0Balls = [
    { matchId: "demo", cycle: 1, innings: 1, over: 0, runs: 4, extras: { type: "none", runs: 0 } },
    { matchId: "demo", cycle: 1, innings: 1, over: 0, runs: 0, extras: { type: "wide", runs: 1 } },
    { matchId: "demo", cycle: 1, innings: 1, over: 0, runs: 6, extras: { type: "none", runs: 0 } },
  ]; // total = 11 -> "11+"

  const fakeBallModel = {
    find: (query) => ({
      lean: async () =>
        over0Balls.filter(
          (b) =>
            b.matchId === query.matchId &&
            b.cycle === query.cycle &&
            b.innings === query.innings &&
            b.over === query.over
        ),
    }),
  };

  const fakePredictionModel = {
    find: (query) => ({
      lean: async () =>
        store.filter(
          (p) =>
            p.matchId === query.matchId &&
            p.cycle === query.cycle &&
            p.innings === query.innings &&
            p.over === query.over &&
            p.scored === query.scored
        ),
    }),
    updateOne: async (filter, update) => {
      const target = store.find((p) => p._id === filter._id && p.scored === filter.scored);
      if (!target) return { modifiedCount: 0 };
      Object.assign(target, update.$set);
      return { modifiedCount: 1 };
    },
  };

  // First scoring pass awards 3, 10, 0
  const firstRun = await scoreOverPredictions(
    { matchId: "demo", cycle: 1, innings: 1, over: 0 },
    { BallModel: fakeBallModel, PredictionModel: fakePredictionModel }
  );
  assert.deepEqual(firstRun, { scoredCount: 3, actualRuns: 11 });
  assert.equal(store[0].points, 3);
  assert.equal(store[1].points, 10);
  assert.equal(store[2].points, 0);

  // Calling again must NEVER score twice
  const secondRun = await scoreOverPredictions(
    { matchId: "demo", cycle: 1, innings: 1, over: 0 },
    { BallModel: fakeBallModel, PredictionModel: fakePredictionModel }
  );
  assert.deepEqual(secondRun, { scoredCount: 0, actualRuns: 0 });

  // Unstarted over (no balls bowled) gives no points
  const unstarted = await scoreOverPredictions(
    { matchId: "demo", cycle: 1, innings: 1, over: 15 },
    { BallModel: fakeBallModel, PredictionModel: fakePredictionModel }
  );
  assert.deepEqual(unstarted, { scoredCount: 0, actualRuns: 0 });
  assert.equal(store[3].scored, false);
  assert.equal(store[3].points, null);
});
