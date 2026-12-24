const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const env = require("../config/env");
const { User, ROLES } = require("../models/User");

// Verify Bearer JWT and attach the current user from MongoDB
async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing Bearer token" });
  }

  const token = header.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: "Missing Bearer token" });
  }

  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  if (!payload || !mongoose.isValidObjectId(payload.sub)) {
    return res.status(401).json({ error: "Invalid user session" });
  }

  try {
    const user = await User.findById(payload.sub).select("-passwordHash");
    if (!user || !ROLES.includes(user.role)) {
      return res.status(401).json({ error: "Invalid user session" });
    }

    req.user = user.toSafeJSON();
    return next();
  } catch (err) {
    return next(err);
  }
}

// Enforce one or more allowed roles (e.g. "fan", "admin") on the server
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "Forbidden: insufficient role" });
    }

    return next();
  };
}

module.exports = { requireAuth, requireRole };
