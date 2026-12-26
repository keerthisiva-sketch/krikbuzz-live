(function () {
  const MAX_OVERS = 20;
  const BALLS_PER_OVER = 6;
  const MAX_LEGAL_BALLS = MAX_OVERS * BALLS_PER_OVER;
  const MAX_WICKETS = 10;
  const MAX_INNINGS = 2;

  // Mirror backend next-state calculation for prediction locking
  function getNextState(lastBall) {
    if (!lastBall) {
      return { cycle: 1, innings: 1, legalBalls: 0 };
    }

    const done =
      lastBall.score.legalBalls >= MAX_LEGAL_BALLS ||
      lastBall.score.wickets >= MAX_WICKETS;

    if (done) {
      return lastBall.innings < MAX_INNINGS
        ? { cycle: lastBall.cycle, innings: lastBall.innings + 1, legalBalls: 0 }
        : { cycle: lastBall.cycle + 1, innings: 1, legalBalls: 0 };
    }

    return {
      cycle: lastBall.cycle,
      innings: lastBall.innings,
      legalBalls: lastBall.score.legalBalls,
    };
  }

  // Mirror backend isOverUpcoming (catches first-ball wide/no-ball via lastBall.over)
  function checkOverStatus(innings, over, lastBall) {
    if (!lastBall) {
      return { open: true, cycle: 1, reason: "Open for prediction" };
    }

    const next = getNextState(lastBall);
    if (innings < next.innings) {
      return { open: false, cycle: next.cycle, reason: "Locked: innings already ended" };
    }
    if (innings > next.innings) {
      return { open: true, cycle: next.cycle, reason: `Open (cycle ${next.cycle})` };
    }

    const sameActiveInnings =
      lastBall.cycle === next.cycle && lastBall.innings === next.innings;
    if (!sameActiveInnings) {
      return { open: true, cycle: next.cycle, reason: `Open (cycle ${next.cycle})` };
    }

    const currentLegalOver = Math.floor(next.legalBalls / BALLS_PER_OVER);
    if (over <= lastBall.over || over < currentLegalOver) {
      return {
        open: false,
        cycle: next.cycle,
        reason: "Locked: over has already started",
      };
    }

    return { open: true, cycle: next.cycle, reason: `Open (cycle ${next.cycle})` };
  }

  // Find the first upcoming (innings, over) for default selection
  function getFirstOpenOver(lastBall) {
    for (let innings = 1; innings <= MAX_INNINGS; innings += 1) {
      for (let over = 0; over < MAX_OVERS; over += 1) {
        if (checkOverStatus(innings, over, lastBall).open) {
          return { innings, over };
        }
      }
    }
    return { innings: 1, over: 0 };
  }

  // Badge label and color class for one delivery
  function ballBadge(ball) {
    const extraType = ball.extras?.type || "none";
    if (ball.wicket) return { label: "W", kind: "kind-wicket" };
    if (extraType === "wide") return { label: "Wd", kind: "kind-extra" };
    if (extraType === "noBall") return { label: "Nb", kind: "kind-extra" };
    if (extraType === "bye") return { label: `${ball.extras.runs}B`, kind: "kind-extra" };
    if (extraType === "legBye") return { label: `${ball.extras.runs}Lb`, kind: "kind-extra" };
    if (ball.runs === 6) return { label: "6", kind: "kind-six" };
    if (ball.runs === 4) return { label: "4", kind: "kind-four" };
    if (ball.runs === 0) return { label: "•", kind: "" };
    return { label: String(ball.runs), kind: "" };
  }

  // Short human-readable outcome description
  function formatBallOutcome(ball) {
    const extraType = ball.extras?.type || "none";
    const extraRuns = ball.extras?.runs || 0;
    if (ball.wicket) return "WICKET";
    if (extraType === "wide") return `Wide (+${extraRuns})`;
    if (extraType === "noBall") return `No ball (+${ball.runs + extraRuns})`;
    if (extraType === "bye") return `${extraRuns} bye`;
    if (extraType === "legBye") return `${extraRuns} leg-bye`;
    if (ball.runs === 0) return "Dot ball";
    return `${ball.runs} run${ball.runs === 1 ? "" : "s"}`;
  }

  window.KrikbuzzState = {
    MAX_OVERS,
    getNextState,
    checkOverStatus,
    getFirstOpenOver,
    ballBadge,
    formatBallOutcome,
  };
})();
