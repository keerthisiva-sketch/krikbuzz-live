const { WebSocketServer, WebSocket } = require("ws");
const { Ball, toBallPayload } = require("../models/Ball");

// Active WebSocket subscribers grouped by matchId
const clientsByMatch = new Map();

// Parse a non-negative integer "since" query param (defaults to 0)
function parseSince(raw) {
  if (raw === undefined || raw === null || raw === "") {
    return 0;
  }
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) {
    return null;
  }
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

function getMatchClients(matchId) {
  let set = clientsByMatch.get(matchId);
  if (!set) {
    set = new Set();
    clientsByMatch.set(matchId, set);
  }
  return set;
}

function removeClient(client) {
  const set = clientsByMatch.get(client.matchId);
  if (!set) return;
  set.delete(client);
  if (set.size === 0) {
    clientsByMatch.delete(client.matchId);
  }
}

// Send a ball only if it has not already been delivered to this client
function sendBall(client, ball) {
  if (client.ws.readyState !== WebSocket.OPEN) {
    return;
  }
  if (ball.seq <= client.lastSentSeq) {
    return;
  }
  client.ws.send(JSON.stringify(ball));
  client.lastSentSeq = ball.seq;
}

// Replay missed balls from MongoDB before draining buffered live balls
async function replayMissedBalls(client, since) {
  try {
    const docs = await Ball.find({
      matchId: client.matchId,
      seq: { $gt: since },
    })
      .sort({ seq: 1 })
      .lean();

    if (client.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    for (const doc of docs) {
      sendBall(client, toBallPayload(doc));
    }

    // Drain any live balls that arrived while the DB query was running
    client.buffer.sort((a, b) => a.seq - b.seq);
    for (const buffered of client.buffer) {
      sendBall(client, buffered);
    }
    client.buffer = [];
    client.ready = true;
  } catch (err) {
    console.error("WebSocket replay failed:", err.message);
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.close(1011, "Failed to replay missed balls");
    }
    removeClient(client);
  }
}

// Broadcast a saved ball to all subscribers of its match
function broadcastBall(ball) {
  const set = clientsByMatch.get(ball.matchId);
  if (!set) return;

  for (const client of set) {
    if (client.ready) {
      sendBall(client, ball);
    } else {
      client.buffer.push(ball);
    }
  }
}

// Check whether at least one client is currently connected for a match
function hasMatchClients(matchId) {
  const set = clientsByMatch.get(matchId);
  if (!set) return false;
  for (const client of set) {
    if (client.ws.readyState === WebSocket.OPEN) {
      return true;
    }
  }
  return false;
}

// Send a non-ball event to all ready clients of a match (outside ball seq)
function broadcastEvent(matchId, type, payload) {
  const set = clientsByMatch.get(matchId);
  if (!set) return;

  const message = JSON.stringify({
    type,
    matchId,
    ...payload,
  });

  for (const client of set) {
    if (client.ready && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(message);
    }
  }
}

// Broadcast updated leaderboard to ready clients of a match
function broadcastLeaderboard(matchId, payload) {
  broadcastEvent(matchId, "leaderboard", payload);
}

// Broadcast a moderated fan chat message to ready clients of a match
function broadcastChat(matchId, payload) {
  broadcastEvent(matchId, "chat", payload);
}

// Broadcast ball commentary (AI or template) to ready clients of a match
function broadcastCommentary(matchId, payload) {
  broadcastEvent(matchId, "commentary", payload);
}

// Attach the "ws" WebSocketServer at /ws on the existing HTTP server
function attachLiveFeed(server) {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws, req) => {
    const url = new URL(req.url, "http://localhost");
    const matchId = (url.searchParams.get("matchId") || "").trim();

    if (!matchId) {
      ws.close(1008, "matchId query parameter is required");
      return;
    }

    const since = parseSince(url.searchParams.get("since"));
    if (since === null) {
      ws.close(1008, "since must be a non-negative integer");
      return;
    }

    const client = {
      ws,
      matchId,
      lastSentSeq: since,
      ready: false,
      buffer: [],
    };

    getMatchClients(matchId).add(client);

    ws.on("close", () => removeClient(client));
    ws.on("error", () => removeClient(client));

    // Start replaying missed balls immediately; live balls buffer until done
    replayMissedBalls(client, since);
  });

  return wss;
}

module.exports = {
  attachLiveFeed,
  hasMatchClients,
  broadcastBall,
  broadcastLeaderboard,
  broadcastChat,
  broadcastCommentary,
  parseSince,
};
