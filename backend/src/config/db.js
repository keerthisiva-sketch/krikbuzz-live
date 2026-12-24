const mongoose = require("mongoose");
const env = require("./env");

// Connect to MongoDB using the URI from .env
async function connectDB() {
  await mongoose.connect(env.MONGODB_URI);
  console.log("Connected to MongoDB");
}

module.exports = { connectDB };
