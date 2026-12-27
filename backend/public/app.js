(function () {
  const api = window.KrikbuzzApi;
  const logic = window.KrikbuzzState;

  const MAX_FEED_ITEMS = 60;
  const MAX_CHAT_ITEMS = 80;
  const WAKE_DELAY_MS = 3500;

  const appState = {
    matchId: "demo",
    authMode: "login",
    lastSeq: 0,
    lastBall: null,
    seenSeqs: new Set(),
    seenChatIds: new Set(),
    commentaryBySeq: new Map(),
    balls: [],
    chat: [],
    ws: null,
    reconnectDelayMs: 1000,
    reconnectTimer: null,
    stopped: false,
    predictionInitialized: false,
    selectedWasOpen: true,
  };

  // DOM references
  const el = {
    matchTitle: document.getElementById("match-title"),
    wsStatus: document.getElementById("ws-status"),
    globalBanner: document.getElementById("global-banner"),
    globalBannerText: document.getElementById("global-banner-text"),
    retryBtn: document.getElementById("retry-btn"),

    authTabs: document.getElementById("auth-tabs"),
    tabLogin: document.getElementById("tab-login"),
    tabSignup: document.getElementById("tab-signup"),
    userPanel: document.getElementById("user-panel"),
    userName: document.getElementById("user-name"),
    userRole: document.getElementById("user-role"),
    logoutBtn: document.getElementById("logout-btn"),
    authForm: document.getElementById("auth-form"),
    signupNameField: document.getElementById("signup-name-field"),
    authName: document.getElementById("auth-name"),
    authEmail: document.getElementById("auth-email"),
    authPassword: document.getElementById("auth-password"),
    authSubmit: document.getElementById("auth-submit"),
    authFeedback: document.getElementById("auth-feedback"),

    scoreMeta: document.getElementById("score-meta"),
    scoreEmpty: document.getElementById("score-empty"),
    scoreBody: document.getElementById("score-body"),
    scoreRuns: document.getElementById("score-runs"),
    scoreWickets: document.getElementById("score-wickets"),
    scoreOvers: document.getElementById("score-overs"),
    scoreRr: document.getElementById("score-rr"),
    scoreStriker: document.getElementById("score-striker"),
    scoreNonStriker: document.getElementById("score-non-striker"),
    scoreBowler: document.getElementById("score-bowler"),

    predictForm: document.getElementById("predict-form"),
    predictInnings: document.getElementById("predict-innings"),
    predictOver: document.getElementById("predict-over"),
    predictLockBadge: document.getElementById("predict-lock-badge"),
    predictHint: document.getElementById("predict-hint"),
    predictSubmit: document.getElementById("predict-submit"),
    predictFeedback: document.getElementById("predict-feedback"),

    feedCount: document.getElementById("feed-count"),
    feedEmpty: document.getElementById("feed-empty"),
    ballFeed: document.getElementById("ball-feed"),

    leaderboardEmpty: document.getElementById("leaderboard-empty"),
    leaderboardList: document.getElementById("leaderboard-list"),

    chatEmpty: document.getElementById("chat-empty"),
    chatList: document.getElementById("chat-list"),
    chatForm: document.getElementById("chat-form"),
    chatInput: document.getElementById("chat-input"),
    chatSubmit: document.getElementById("chat-submit"),
    chatFeedback: document.getElementById("chat-feedback"),

    askForm: document.getElementById("ask-form"),
    askInput: document.getElementById("ask-input"),
    askSubmit: document.getElementById("ask-submit"),
    askAnswer: document.getElementById("ask-answer"),
    askFeedback: document.getElementById("ask-feedback"),
  };

  function setBanner(kind, message, showRetry = false) {
    if (!message) {
      el.globalBanner.hidden = true;
      return;
    }
    el.globalBanner.hidden = false;
    el.globalBanner.className = `banner banner-${kind}`;
    el.globalBannerText.textContent = message;
    el.retryBtn.hidden = !showRetry;
  }

  function setFeedback(node, kind, message) {
    if (!message) {
      node.hidden = true;
      node.textContent = "";
      return;
    }
    node.hidden = false;
    node.className = `feedback feedback-${kind}`;
    node.textContent = message;
  }

  function setWsStatus(kind, label) {
    el.wsStatus.className = `status-pill status-${kind}`;
    el.wsStatus.textContent = label;
  }

  // Populate 0..19 over selector matching stored ball numbering
  function populateOverSelect() {
    el.predictOver.textContent = "";
    for (let i = 0; i < logic.MAX_OVERS; i += 1) {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = `Over ${i}`;
      el.predictOver.appendChild(opt);
    }
  }

  // Auth UI
  function renderAuth() {
    const user = api.getUser();
    const token = api.getToken();
    const loggedIn = Boolean(user && token);

    el.userPanel.hidden = !loggedIn;
    el.authForm.hidden = loggedIn;
    el.authTabs.hidden = loggedIn;

    if (loggedIn) {
      el.userName.textContent = user.name || "Fan";
      el.userRole.textContent = user.role || "fan";
      return;
    }

    const isSignup = appState.authMode === "signup";
    el.tabLogin.classList.toggle("active", !isSignup);
    el.tabLogin.setAttribute("aria-selected", String(!isSignup));
    el.tabSignup.classList.toggle("active", isSignup);
    el.tabSignup.setAttribute("aria-selected", String(isSignup));
    el.signupNameField.hidden = !isSignup;
    el.authName.required = isSignup;
    el.authPassword.autocomplete = isSignup ? "new-password" : "current-password";
    el.authSubmit.textContent = isSignup ? "Create account" : "Log in";
  }

  // Scoreboard UI
  function renderScoreboard() {
    const ball = appState.lastBall;
    if (!ball) {
      el.scoreEmpty.hidden = false;
      el.scoreBody.hidden = true;
      el.scoreMeta.textContent = "Cycle 1 · Innings 1";
      return;
    }

    el.scoreEmpty.hidden = true;
    el.scoreBody.hidden = false;
    el.scoreMeta.textContent = `Cycle ${ball.cycle} · Innings ${ball.innings}`;
    el.scoreRuns.textContent = String(ball.score.runs);
    el.scoreWickets.textContent = String(ball.score.wickets);
    el.scoreOvers.textContent = String(ball.score.overs);
    el.scoreRr.textContent = Number(ball.score.runRate).toFixed(2);
    el.scoreStriker.textContent = ball.batter || "—";
    el.scoreNonStriker.textContent = ball.nonStriker || "—";
    el.scoreBowler.textContent = ball.bowler || "—";
  }

  // Keep user's selected innings, over, and bucket unless that over starts
  function updatePredictionLock({ fromNewBall = false } = {}) {
    if (!appState.predictionInitialized && appState.lastBall) {
      const firstOpen = logic.getFirstOpenOver(appState.lastBall);
      el.predictInnings.value = String(firstOpen.innings);
      el.predictOver.value = String(firstOpen.over);
      appState.predictionInitialized = true;
    }

    let innings = Number(el.predictInnings.value);
    let over = Number(el.predictOver.value);
    let status = logic.checkOverStatus(innings, over, appState.lastBall);

    // Advance only when a new ball starts/locks the previously open selection
    if (fromNewBall && !status.open && appState.selectedWasOpen && appState.lastBall) {
      const nextOpen = logic.getFirstOpenOver(appState.lastBall);
      el.predictInnings.value = String(nextOpen.innings);
      el.predictOver.value = String(nextOpen.over);
      innings = nextOpen.innings;
      over = nextOpen.over;
      status = logic.checkOverStatus(innings, over, appState.lastBall);
    }

    appState.selectedWasOpen = status.open;

    if (status.open) {
      el.predictLockBadge.className = "status-pill status-live";
      el.predictLockBadge.textContent = "Open";
      el.predictSubmit.disabled = false;
      el.predictHint.textContent = `${status.reason} · Overs are 0-indexed (0–19), matching the ball feed.`;
    } else {
      el.predictLockBadge.className = "status-pill status-locked";
      el.predictLockBadge.textContent = "Locked";
      el.predictSubmit.disabled = true;
      el.predictHint.textContent = `${status.reason}. Choose a later upcoming over.`;
    }
  }

  // Ball-by-ball item built safely using textContent only
  function createBallElement(ball) {
    const li = document.createElement("li");
    li.className = "ball-item";
    li.dataset.seq = String(ball.seq);

    const badgeInfo = logic.ballBadge(ball);
    const badge = document.createElement("div");
    badge.className = `ball-badge ${badgeInfo.kind}`.trim();
    badge.textContent = badgeInfo.label;

    const body = document.createElement("div");

    const top = document.createElement("div");
    top.className = "ball-top";
    const overSpan = document.createElement("span");
    overSpan.textContent = `Inn ${ball.innings} · ${ball.over}.${ball.ball}`;
    const scoreSpan = document.createElement("span");
    scoreSpan.textContent = `${ball.score.runs}/${ball.score.wickets} (${ball.score.overs})`;
    top.append(overSpan, scoreSpan);

    const detail = document.createElement("div");
    detail.className = "ball-detail";
    detail.textContent = `${ball.bowler} to ${ball.batter}: ${logic.formatBallOutcome(ball)}`;

    body.append(top, detail);

    const commentaryText = appState.commentaryBySeq.get(ball.seq) || ball.commentary || "";
    const commentary = document.createElement("p");
    commentary.className = "ball-commentary";
    if (commentaryText) {
      commentary.textContent = commentaryText;
    } else {
      commentary.hidden = true;
    }
    body.appendChild(commentary);

    li.append(badge, body);
    return li;
  }

  function renderBallFeed() {
    el.feedCount.textContent = `${appState.seenSeqs.size} ball${appState.seenSeqs.size === 1 ? "" : "s"}`;
    el.feedEmpty.hidden = appState.balls.length > 0;
  }

  function addBall(ball) {
    if (!ball || !Number.isInteger(ball.seq) || appState.seenSeqs.has(ball.seq)) {
      return;
    }

    appState.seenSeqs.add(ball.seq);
    if (ball.commentary) {
      appState.commentaryBySeq.set(ball.seq, ball.commentary);
    }

    const isLatest = ball.seq > appState.lastSeq;
    if (isLatest) {
      appState.lastSeq = ball.seq;
      appState.lastBall = ball;
    }

    appState.balls.push(ball);
    if (appState.balls.length > MAX_FEED_ITEMS) {
      appState.balls.shift();
    }

    const li = createBallElement(ball);
    el.ballFeed.prepend(li);
    while (el.ballFeed.children.length > MAX_FEED_ITEMS) {
      el.ballFeed.removeChild(el.ballFeed.lastElementChild);
    }

    renderScoreboard();
    renderBallFeed();
    updatePredictionLock({ fromNewBall: true });
  }

  function applyCommentary(msg) {
    if (!Number.isInteger(msg.seq) || typeof msg.text !== "string") return;
    appState.commentaryBySeq.set(msg.seq, msg.text);

    const item = el.ballFeed.querySelector(`[data-seq="${msg.seq}"] .ball-commentary`);
    if (item) {
      item.textContent = msg.text;
      item.hidden = false;
    }
  }

  function renderLeaderboard(entries) {
    el.leaderboardList.textContent = "";
    const list = Array.isArray(entries) ? entries : [];
    el.leaderboardEmpty.hidden = list.length > 0;

    list.forEach((entry, index) => {
      const li = document.createElement("li");
      li.className = "leaderboard-row";

      const left = document.createElement("span");
      const rank = document.createElement("span");
      rank.className = "leaderboard-rank";
      rank.textContent = `#${index + 1}`;
      const name = document.createElement("span");
      name.textContent = entry.name || "Fan";
      left.append(rank, name);

      const pts = document.createElement("strong");
      pts.textContent = `${entry.points} pts`;

      li.append(left, pts);
      el.leaderboardList.appendChild(li);
    });
  }

  function addChatMessage(msg) {
    if (!msg || !msg.id || appState.seenChatIds.has(msg.id)) return;
    appState.seenChatIds.add(msg.id);
    appState.chat.push(msg);

    const li = document.createElement("li");
    li.className = "chat-item";

    const author = document.createElement("span");
    author.className = "chat-author";
    author.textContent = `${msg.user?.name || "Fan"}:`;

    const text = document.createElement("span");
    text.textContent = msg.text || "";

    li.append(author, text);
    el.chatList.appendChild(li);
    while (el.chatList.children.length > MAX_CHAT_ITEMS) {
      el.chatList.removeChild(el.chatList.firstElementChild);
    }

    el.chatEmpty.hidden = true;
    el.chatList.scrollTop = el.chatList.scrollHeight;
  }

  // WebSocket lifecycle with wss on https and since=<lastSeq> reconnect
  function closeWebSocket() {
    if (appState.reconnectTimer) {
      clearTimeout(appState.reconnectTimer);
      appState.reconnectTimer = null;
    }
    if (appState.ws) {
      appState.ws.onclose = null;
      appState.ws.close();
      appState.ws = null;
    }
  }

  function connectWebSocket(isReconnect = false) {
    if (appState.stopped) return;
    closeWebSocket();

    setWsStatus(
      isReconnect ? "reconnecting" : "connecting",
      isReconnect ? "Reconnecting…" : "Connecting…"
    );

    const url = api.buildWsUrl(appState.matchId, appState.lastSeq);
    const socket = new WebSocket(url);
    appState.ws = socket;

    socket.onopen = () => {
      appState.reconnectDelayMs = 1000;
      setWsStatus("live", "Live");
    };

    socket.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === "ball") {
        addBall(msg);
      } else if (msg.type === "commentary") {
        applyCommentary(msg);
      } else if (msg.type === "leaderboard") {
        renderLeaderboard(msg.leaderboard);
      } else if (msg.type === "chat") {
        addChatMessage(msg);
      }
    };

    socket.onerror = () => {
      setWsStatus("offline", "Disconnected");
    };

    socket.onclose = () => {
      if (appState.stopped) return;
      setWsStatus("reconnecting", "Reconnecting…");
      const delay = appState.reconnectDelayMs;
      appState.reconnectDelayMs = Math.min(delay * 2, 10000);
      appState.reconnectTimer = setTimeout(() => connectWebSocket(true), delay);
    };
  }

  // Initial load with "server is waking up" detection
  async function loadMatch() {
    setBanner("info", "Loading live match data…", false);
    const wakeTimer = setTimeout(() => {
      setBanner("warn", "Server is waking up… this may take a few seconds.", false);
    }, WAKE_DELAY_MS);

    const matchesRes = await api.request("/api/matches", { timeoutMs: 25000 });
    clearTimeout(wakeTimer);

    if (!matchesRes.ok) {
      setBanner("error", `Unable to reach server: ${matchesRes.error}`, true);
      el.matchTitle.textContent = "Unavailable";
      setWsStatus("offline", "Offline");
      return;
    }

    const matches = matchesRes.data?.matches || [];
    if (matches.length === 0) {
      setBanner("warn", "No matches are available right now.", true);
      el.matchTitle.textContent = "No active matches";
      return;
    }

    const selected = matches.find((m) => m.id === "demo") || matches[0];
    appState.matchId = selected.id;
    el.matchTitle.textContent = selected.title || selected.id;

    const [ballsRes, lbRes, chatRes] = await Promise.all([
      api.request(`/api/matches/${encodeURIComponent(appState.matchId)}/balls?since=0`),
      api.request(`/api/matches/${encodeURIComponent(appState.matchId)}/leaderboard`),
      api.request(`/api/matches/${encodeURIComponent(appState.matchId)}/chat`),
    ]);

    if (ballsRes.ok && Array.isArray(ballsRes.data?.balls)) {
      ballsRes.data.balls.forEach(addBall);
    }
    if (lbRes.ok) {
      renderLeaderboard(lbRes.data?.leaderboard || []);
    }
    if (chatRes.ok && Array.isArray(chatRes.data?.messages)) {
      chatRes.data.messages.forEach(addChatMessage);
    }

    setBanner("", "");
    updatePredictionLock();
    connectWebSocket(false);
  }

  // Event handlers
  el.retryBtn.addEventListener("click", () => {
    loadMatch();
  });

  el.tabLogin.addEventListener("click", () => {
    appState.authMode = "login";
    setFeedback(el.authFeedback, "", "");
    renderAuth();
  });

  el.tabSignup.addEventListener("click", () => {
    appState.authMode = "signup";
    setFeedback(el.authFeedback, "", "");
    renderAuth();
  });

  el.logoutBtn.addEventListener("click", () => {
    api.clearSession();
    setFeedback(el.authFeedback, "", "");
    renderAuth();
  });

  el.authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setFeedback(el.authFeedback, "", "");

    const email = el.authEmail.value.trim();
    const password = el.authPassword.value;
    const isSignup = appState.authMode === "signup";
    const name = el.authName.value.trim();

    if (isSignup && !name) {
      setFeedback(el.authFeedback, "error", "Please enter your name.");
      return;
    }
    if (!email || !password) {
      setFeedback(el.authFeedback, "error", "Email and password are required.");
      return;
    }

    el.authSubmit.disabled = true;
    const path = isSignup ? "/api/auth/signup" : "/api/auth/login";
    const payload = isSignup ? { name, email, password } : { email, password };
    const res = await api.request(path, { method: "POST", body: payload });
    el.authSubmit.disabled = false;

    if (!res.ok) {
      setFeedback(el.authFeedback, "error", res.error);
      return;
    }

    api.saveSession(res.data.token, res.data.user);
    el.authPassword.value = "";
    renderAuth();
  });

  el.predictInnings.addEventListener("change", () => {
    setFeedback(el.predictFeedback, "", "");
    updatePredictionLock({ fromNewBall: false });
  });

  el.predictOver.addEventListener("change", () => {
    setFeedback(el.predictFeedback, "", "");
    updatePredictionLock({ fromNewBall: false });
  });

  el.predictForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setFeedback(el.predictFeedback, "", "");

    if (!api.getToken()) {
      setFeedback(el.predictFeedback, "error", "Please log in to submit a prediction.");
      return;
    }

    const innings = Number(el.predictInnings.value);
    const over = Number(el.predictOver.value);
    const checked = el.predictForm.querySelector('input[name="bucket"]:checked');
    const bucket = checked ? checked.value : "0-5";

    el.predictSubmit.disabled = true;
    const res = await api.request(
      `/api/matches/${encodeURIComponent(appState.matchId)}/predictions`,
      { method: "POST", body: { innings, over, bucket } }
    );
    updatePredictionLock();

    if (!res.ok) {
      const msg =
        res.status === 409
          ? "You already predicted this over for the current cycle."
          : res.status === 401
            ? "Please log in again to submit a prediction."
            : res.error;
      setFeedback(el.predictFeedback, res.status === 409 ? "warn" : "error", msg);
      return;
    }

    const saved = res.data.prediction;
    setFeedback(
      el.predictFeedback,
      "ok",
      `Saved: Cycle ${saved.cycle}, Innings ${saved.innings}, Over ${saved.over} → ${saved.bucket}`
    );
  });

  el.chatForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setFeedback(el.chatFeedback, "", "");

    if (!api.getToken()) {
      setFeedback(el.chatFeedback, "error", "Please log in to send chat messages.");
      return;
    }

    const text = el.chatInput.value.trim();
    if (!text) {
      setFeedback(el.chatFeedback, "error", "Please type a message.");
      return;
    }

    el.chatSubmit.disabled = true;
    const res = await api.request(
      `/api/matches/${encodeURIComponent(appState.matchId)}/chat`,
      { method: "POST", body: { text } }
    );
    el.chatSubmit.disabled = false;

    if (!res.ok) {
      if (res.status === 429) {
        setFeedback(
          el.chatFeedback,
          "warn",
          "Rate limit reached (429): max 5 messages per 10 seconds. Please wait a moment."
        );
      } else if (res.status === 422) {
        setFeedback(
          el.chatFeedback,
          "error",
          "Message blocked (422): abusive content is not allowed in chat."
        );
      } else if (res.status === 401) {
        setFeedback(el.chatFeedback, "error", "Please log in again to send chat messages.");
      } else {
        setFeedback(el.chatFeedback, "error", res.error);
      }
      return;
    }

    el.chatInput.value = "";
    if (res.data?.message) {
      addChatMessage(res.data.message);
    }
  });

  el.askForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setFeedback(el.askFeedback, "", "");
    el.askAnswer.hidden = true;

    const question = el.askInput.value.trim();
    if (!question) {
      setFeedback(el.askFeedback, "error", "Please enter a question.");
      return;
    }

    el.askSubmit.disabled = true;
    el.askAnswer.hidden = false;
    el.askAnswer.textContent = "Checking match stats…";

    const res = await api.request(
      `/api/matches/${encodeURIComponent(appState.matchId)}/ask`,
      { method: "POST", body: { question } }
    );
    el.askSubmit.disabled = false;

    if (!res.ok) {
      el.askAnswer.hidden = true;
      setFeedback(el.askFeedback, "error", res.error);
      return;
    }

    el.askAnswer.textContent = res.data?.answer || "No answer returned.";
  });

  window.addEventListener("beforeunload", () => {
    appState.stopped = true;
    closeWebSocket();
  });

  // Boot
  populateOverSelect();
  renderAuth();
  renderScoreboard();
  renderBallFeed();
  updatePredictionLock();
  loadMatch();
})();
