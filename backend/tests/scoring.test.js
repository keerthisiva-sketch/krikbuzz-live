const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_LEGAL_BALLS,
  MAX_WICKETS,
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
} = require("../src/simulator/scoring");

test("isLegalDelivery excludes wides and no-balls", () => {
  assert.equal(isLegalDelivery({ type: "none", runs: 0 }), true);
  assert.equal(isLegalDelivery({ type: "bye", runs: 1 }), true);
  assert.equal(isLegalDelivery({ type: "legBye", runs: 2 }), true);
  assert.equal(isLegalDelivery({ type: "wide", runs: 1 }), false);
  assert.equal(isLegalDelivery({ type: "noBall", runs: 1 }), false);
  assert.equal(isLegalDelivery(undefined), true);
});

test("formatOvers converts legal ball counts to cricket overs", () => {
  assert.equal(formatOvers(0), "0.0");
  assert.equal(formatOvers(1), "0.1");
  assert.equal(formatOvers(5), "0.5");
  assert.equal(formatOvers(6), "1.0");
  assert.equal(formatOvers(7), "1.1");
  assert.equal(formatOvers(119), "19.5");
  assert.equal(formatOvers(120), "20.0");
});

test("calculateRunRate handles zero balls and rounds to 2 decimals", () => {
  assert.equal(calculateRunRate(0, 0), 0);
  assert.equal(calculateRunRate(2, 0), 0);
  assert.equal(calculateRunRate(9, 6), 9);
  assert.equal(calculateRunRate(6, 3), 12);
  assert.equal(calculateRunRate(14, 10), 8.4);
  assert.equal(calculateRunRate(10, 7), 8.57);
});

test("getDeliveryPosition advances only on legal deliveries", () => {
  assert.deepEqual(getDeliveryPosition(0, true), { over: 0, ball: 1 });
  assert.deepEqual(getDeliveryPosition(5, true), { over: 0, ball: 6 });
  assert.deepEqual(getDeliveryPosition(6, true), { over: 1, ball: 1 });
  assert.deepEqual(getDeliveryPosition(0, false), { over: 0, ball: 0 });
  assert.deepEqual(getDeliveryPosition(2, false), { over: 0, ball: 2 });
  assert.deepEqual(getDeliveryPosition(6, false), { over: 1, ball: 0 });
});

test("applyBallToScore adds bat runs and updates overs and run rate", () => {
  const start = { runs: 0, wickets: 0, legalBalls: 0 };
  const afterFour = applyBallToScore(start, {
    runs: 4,
    extras: { type: "none", runs: 0 },
    wicket: false,
  });

  assert.deepEqual(afterFour, {
    runs: 4,
    wickets: 0,
    legalBalls: 1,
    overs: "0.1",
    runRate: 24,
  });

  const afterSix = applyBallToScore(afterFour, {
    runs: 6,
    extras: { type: "none", runs: 0 },
    wicket: false,
  });

  assert.deepEqual(afterSix, {
    runs: 10,
    wickets: 0,
    legalBalls: 2,
    overs: "0.2",
    runRate: 30,
  });
});

test("wides and no-balls add runs without incrementing legal balls or overs", () => {
  const start = { runs: 0, wickets: 0, legalBalls: 0 };
  const afterWide = applyBallToScore(start, {
    runs: 0,
    extras: { type: "wide", runs: 1 },
    wicket: false,
  });

  assert.deepEqual(afterWide, {
    runs: 1,
    wickets: 0,
    legalBalls: 0,
    overs: "0.0",
    runRate: 0,
  });

  const afterNoBall = applyBallToScore(afterWide, {
    runs: 2,
    extras: { type: "noBall", runs: 1 },
    wicket: false,
  });

  assert.deepEqual(afterNoBall, {
    runs: 4,
    wickets: 0,
    legalBalls: 0,
    overs: "0.0",
    runRate: 0,
  });

  const afterLegal = applyBallToScore(afterNoBall, {
    runs: 0,
    extras: { type: "none", runs: 0 },
    wicket: false,
  });

  assert.deepEqual(afterLegal, {
    runs: 4,
    wickets: 0,
    legalBalls: 1,
    overs: "0.1",
    runRate: 24,
  });
});

test("full over with extras counts only 6 legal balls", () => {
  const deliveries = [
    { runs: 1, extras: { type: "none", runs: 0 }, wicket: false },
    { runs: 0, extras: { type: "wide", runs: 1 }, wicket: false },
    { runs: 0, extras: { type: "none", runs: 0 }, wicket: true },
    { runs: 0, extras: { type: "noBall", runs: 1 }, wicket: false },
    { runs: 4, extras: { type: "none", runs: 0 }, wicket: false },
    { runs: 0, extras: { type: "none", runs: 0 }, wicket: false },
    { runs: 2, extras: { type: "none", runs: 0 }, wicket: false },
    { runs: 0, extras: { type: "none", runs: 0 }, wicket: false },
  ];

  let score = { runs: 0, wickets: 0, legalBalls: 0 };
  for (const delivery of deliveries) {
    score = applyBallToScore(score, delivery);
  }

  assert.deepEqual(score, {
    runs: 9,
    wickets: 1,
    legalBalls: 6,
    overs: "1.0",
    runRate: 9,
  });
});

test("isInningsComplete triggers at 20 overs or 10 wickets", () => {
  assert.equal(isInningsComplete({ legalBalls: 119, wickets: 9 }), false);
  assert.equal(isInningsComplete({ legalBalls: MAX_LEGAL_BALLS, wickets: 3 }), true);
  assert.equal(isInningsComplete({ legalBalls: 42, wickets: MAX_WICKETS }), true);
});

test("getNextState transitions innings and starts new cycle without resetting seq", () => {
  assert.deepEqual(getNextState(null), {
    seq: 1,
    cycle: 1,
    innings: 1,
    prevScore: { runs: 0, wickets: 0, legalBalls: 0 },
  });

  // Mid-innings continues same cycle and innings
  assert.deepEqual(
    getNextState({
      seq: 15,
      cycle: 1,
      innings: 1,
      score: { runs: 22, wickets: 1, legalBalls: 14 },
    }),
    {
      seq: 16,
      cycle: 1,
      innings: 1,
      prevScore: { runs: 22, wickets: 1, legalBalls: 14 },
    }
  );

  // Innings 1 ends at 20 overs -> Innings 2 starts with fresh score
  assert.deepEqual(
    getNextState({
      seq: 124,
      cycle: 1,
      innings: 1,
      score: { runs: 168, wickets: 6, legalBalls: 120 },
    }),
    {
      seq: 125,
      cycle: 1,
      innings: 2,
      prevScore: { runs: 0, wickets: 0, legalBalls: 0 },
    }
  );

  // Innings 1 ends at 10 wickets -> Innings 2 starts with fresh score
  assert.deepEqual(
    getNextState({
      seq: 90,
      cycle: 2,
      innings: 1,
      score: { runs: 112, wickets: 10, legalBalls: 88 },
    }),
    {
      seq: 91,
      cycle: 2,
      innings: 2,
      prevScore: { runs: 0, wickets: 0, legalBalls: 0 },
    }
  );

  // Innings 2 ends -> Cycle increments, innings resets to 1, seq keeps growing
  assert.deepEqual(
    getNextState({
      seq: 245,
      cycle: 1,
      innings: 2,
      score: { runs: 170, wickets: 10, legalBalls: 116 },
    }),
    {
      seq: 246,
      cycle: 2,
      innings: 1,
      prevScore: { runs: 0, wickets: 0, legalBalls: 0 },
    }
  );
});

test("generateDelivery returns valid outcomes across RNG range", () => {
  assert.deepEqual(generateDelivery(() => 0.01), {
    runs: 0,
    extras: { type: "wide", runs: 1 },
    wicket: false,
  });
  assert.deepEqual(generateDelivery(() => 0.06), {
    runs: 0,
    extras: { type: "noBall", runs: 1 },
    wicket: false,
  });
  assert.deepEqual(generateDelivery(() => 0.1), {
    runs: 0,
    extras: { type: "none", runs: 0 },
    wicket: true,
  });
  assert.deepEqual(generateDelivery(() => 0.9), {
    runs: 4,
    extras: { type: "none", runs: 0 },
    wicket: false,
  });
  assert.deepEqual(generateDelivery(() => 0.99), {
    runs: 6,
    extras: { type: "none", runs: 0 },
    wicket: false,
  });
});

test("getRunsForStrikeSwap counts bat runs, byes, and leg-byes only", () => {
  assert.equal(getRunsForStrikeSwap({ runs: 1, extras: { type: "none", runs: 0 } }), 1);
  assert.equal(getRunsForStrikeSwap({ runs: 2, extras: { type: "none", runs: 0 } }), 2);
  assert.equal(getRunsForStrikeSwap({ runs: 0, extras: { type: "bye", runs: 1 } }), 1);
  assert.equal(getRunsForStrikeSwap({ runs: 0, extras: { type: "legBye", runs: 3 } }), 3);
  assert.equal(getRunsForStrikeSwap({ runs: 0, extras: { type: "bye", runs: 2 } }), 2);
  assert.equal(getRunsForStrikeSwap({ runs: 0, extras: { type: "wide", runs: 1 } }), 0);
  assert.equal(getRunsForStrikeSwap({ runs: 0, extras: { type: "noBall", runs: 1 } }), 0);
  assert.equal(getRunsForStrikeSwap({ runs: 1, extras: { type: "noBall", runs: 1 } }), 1);
});

test("advanceCrease swaps ends on odd runs including byes and leg-byes", () => {
  const start = createInitialCrease();

  // 1 bat run swaps striker and non-striker
  const afterSingle = advanceCrease(
    start,
    { runs: 1, extras: { type: "none", runs: 0 }, wicket: false },
    { legal: true, newLegalBalls: 1 }
  );
  assert.deepEqual(afterSingle, {
    strikerIndex: 1,
    nonStrikerIndex: 0,
    nextBatterIndex: 2,
  });

  // 1 leg-bye swaps back
  const afterLegBye = advanceCrease(
    afterSingle,
    { runs: 0, extras: { type: "legBye", runs: 1 }, wicket: false },
    { legal: true, newLegalBalls: 2 }
  );
  assert.deepEqual(afterLegBye, {
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
  });

  // 3 byes swap ends
  const afterThreeByes = advanceCrease(
    afterLegBye,
    { runs: 0, extras: { type: "bye", runs: 3 }, wicket: false },
    { legal: true, newLegalBalls: 3 }
  );
  assert.deepEqual(afterThreeByes, {
    strikerIndex: 1,
    nonStrikerIndex: 0,
    nextBatterIndex: 2,
  });

  // Wide does NOT swap ends
  const afterWide = advanceCrease(
    afterThreeByes,
    { runs: 0, extras: { type: "wide", runs: 1 }, wicket: false },
    { legal: false, newLegalBalls: 3 }
  );
  assert.deepEqual(afterWide, afterThreeByes);

  // Even runs do NOT swap ends
  const afterFour = advanceCrease(
    afterWide,
    { runs: 4, extras: { type: "none", runs: 0 }, wicket: false },
    { legal: true, newLegalBalls: 4 }
  );
  assert.deepEqual(afterFour, afterWide);

  // No-ball + 1 bat run swaps ends without ending over
  const afterNoBallSingle = advanceCrease(
    afterFour,
    { runs: 1, extras: { type: "noBall", runs: 1 }, wicket: false },
    { legal: false, newLegalBalls: 4 }
  );
  assert.deepEqual(afterNoBallSingle, {
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
  });
});

test("advanceCrease swaps ends at end of over and handles odd run on last ball", () => {
  const start = createInitialCrease();

  // Dot on ball 0.6 swaps ends for the new over
  const afterDotLastBall = advanceCrease(
    start,
    { runs: 0, extras: { type: "none", runs: 0 }, wicket: false },
    { legal: true, newLegalBalls: 6 }
  );
  assert.deepEqual(afterDotLastBall, {
    strikerIndex: 1,
    nonStrikerIndex: 0,
    nextBatterIndex: 2,
  });

  // Odd run on ball 0.6 double-swaps so striker keeps strike for next over
  const afterSingleLastBall = advanceCrease(
    start,
    { runs: 1, extras: { type: "none", runs: 0 }, wicket: false },
    { legal: true, newLegalBalls: 6 }
  );
  assert.deepEqual(afterSingleLastBall, {
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
  });

  // Wide on 0.6 does NOT trigger end-of-over swap
  const afterWideOnLast = advanceCrease(
    start,
    { runs: 0, extras: { type: "wide", runs: 1 }, wicket: false },
    { legal: false, newLegalBalls: 5 }
  );
  assert.deepEqual(afterWideOnLast, start);
});

test("advanceCrease replaces dismissed batter mid-over and on last ball", () => {
  const start = createInitialCrease();

  // Mid-over wicket: new batter (2) replaces striker (0)
  const midOverWicket = advanceCrease(
    start,
    { runs: 0, extras: { type: "none", runs: 0 }, wicket: true },
    { legal: true, newLegalBalls: 3 }
  );
  assert.deepEqual(midOverWicket, {
    strikerIndex: 2,
    nonStrikerIndex: 1,
    nextBatterIndex: 3,
  });

  // Last-ball wicket: new batter (2) replaces striker (0), then ends swap -> non-striker (1) faces
  const lastBallWicket = advanceCrease(
    start,
    { runs: 0, extras: { type: "none", runs: 0 }, wicket: true },
    { legal: true, newLegalBalls: 6 }
  );
  assert.deepEqual(lastBallWicket, {
    strikerIndex: 1,
    nonStrikerIndex: 2,
    nextBatterIndex: 3,
  });
});
