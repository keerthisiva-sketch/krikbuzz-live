const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const env = require("./config/env");
const { connectDB } = require("./config/db");
const { User } = require("./models/User");
const { Match } = require("./models/Match");

const SALT_ROUNDS = 10;

// Seed one admin user using ADMIN_EMAIL and ADMIN_PASSWORD from .env
async function seedAdmin() {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    console.warn("Skipping admin seed: ADMIN_EMAIL or ADMIN_PASSWORD not set");
    return;
  }

  const email = env.ADMIN_EMAIL.toLowerCase();
  const existing = await User.findOne({ email });

  if (existing) {
    if (existing.role !== "admin") {
      console.warn(
        `User ${email} already exists with role "${existing.role}"; leaving unchanged`
      );
    }
    return;
  }

  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, SALT_ROUNDS);
  await User.create({
    name: "Admin",
    email,
    passwordHash,
    role: "admin",
  });
  console.log(`Seeded admin account: ${email}`);
}

// Seed one demo match with id "demo" (idempotent)
async function seedDemoMatch() {
  const result = await Match.updateOne(
    { id: "demo" },
    {
      $setOnInsert: {
        id: "demo",
        title: "Demo Match: India vs Australia",
        teamA: "India",
        teamB: "Australia",
        venue: "Demo Stadium",
        status: "live",
        startTime: new Date(),
      },
    },
    { upsert: true }
  );

  if (result.upsertedCount > 0) {
    console.log('Seeded match with id "demo"');
  }
}

// Run all seed tasks
async function seedDatabase() {
  await seedAdmin();
  await seedDemoMatch();
}

// Allow running directly via `npm run seed`
if (require.main === module) {
  (async () => {
    try {
      await connectDB();
      await seedDatabase();
    } catch (err) {
      console.error("Seed failed:", err.message);
      process.exitCode = 1;
    } finally {
      await mongoose.disconnect();
    }
  })();
}

module.exports = { seedDatabase };
