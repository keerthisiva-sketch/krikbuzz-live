const http = require("http");
const mongoose = require("mongoose");
const env = require("./config/env");
const { connectDB } = require("./config/db");
const { seedDatabase } = require("./seed");
const app = require("./app");
const { attachLiveFeed } = require("./ws/liveFeed");
const {
  DEMO_MATCH_ID,
  DEMO_INTERVAL_MS,
  startDemoSimulator,
} = require("./simulator/ballSimulator");

// Connect to DB, seed required records, then start HTTP + WS server and simulator
async function startServer() {
  await connectDB();
  await seedDatabase();

  const server = http.createServer(app);
  const wss = attachLiveFeed(server);
  let simulator = null;

  server.listen(env.PORT, () => {
    console.log(`Krikbuzz Live backend running on port ${env.PORT}`);
    simulator = startDemoSimulator({
      matchId: DEMO_MATCH_ID,
      intervalMs: DEMO_INTERVAL_MS,
    });
  });

  // Stop timer, sockets, HTTP server, and DB cleanly on exit signals
  async function shutdown() {
    if (simulator) simulator.stop();
    wss.close();
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

startServer().catch((err) => {
  console.error("Failed to start server:", err.message);
  process.exit(1);
});
