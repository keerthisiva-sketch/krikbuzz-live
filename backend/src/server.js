const env = require("./config/env");
const { connectDB } = require("./config/db");
const { seedDatabase } = require("./seed");
const app = require("./app");

// Connect to DB, seed required records, then start listening
async function startServer() {
  await connectDB();
  await seedDatabase();

  app.listen(env.PORT, () => {
    console.log(`Krikbuzz Live backend running on port ${env.PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err.message);
  process.exit(1);
});
