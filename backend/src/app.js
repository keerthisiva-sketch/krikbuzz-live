const path = require("path");
const express = require("express");
const healthRouter = require("./routes/health");
const authRouter = require("./routes/auth");
const matchesRouter = require("./routes/matches");

const app = express();

// Parse incoming JSON request bodies
app.use(express.json());

// Mount API routes
app.use("/api/health", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/matches", matchesRouter);

// Serve the plain HTML/CSS/JS web client at "/"
app.use(express.static(path.resolve(__dirname, "../public")));

// Handle unknown routes
app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Central error handler (avoid leaking stack traces)
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON body" });
  }

  console.error(err);
  return res.status(500).json({ error: "Internal server error" });
});

module.exports = app;
