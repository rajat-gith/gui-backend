const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/user");
const config = require("../config");
const { sqlConnector } = require("../utils/dbConnectorClass");

const signToken = (user) =>
  jwt.sign({ user: { id: user.id } }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });

// Case-insensitive lookup so accounts created before emails were normalised still match.
const EMAIL_COLLATION = { locale: "en", strength: 2 };

const publicUser = (user) => ({ id: user.id, name: user.name, email: user.email });

const register = async (req, res, next) => {
  const { name, email, password } = req.body;
  try {
    const existing = await User.findOne({ email }).collation(EMAIL_COLLATION);
    if (existing) {
      return res
        .status(409)
        .json({ success: false, message: "An account with this email already exists" });
    }

    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({ name, email, password: hashed });

    return res
      .status(201)
      .json({ success: true, token: signToken(user), user: publicUser(user) });
  } catch (err) {
    // Unique index race: two registrations with the same email at once.
    if (err?.code === 11000) {
      return res
        .status(409)
        .json({ success: false, message: "An account with this email already exists" });
    }
    return next(err);
  }
};

const login = async (req, res, next) => {
  const { email, password } = req.body;
  try {
    const user = await User.findOne({ email }).collation(EMAIL_COLLATION);
    const isMatch = user ? await bcrypt.compare(password, user.password) : false;

    if (!isMatch) {
      return res.status(401).json({ success: false, message: "Invalid email or password" });
    }

    return res.json({ success: true, token: signToken(user), user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
};

const me = async (req, res, next) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: "Account no longer exists" });
    }
    return res.json({ success: true, user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
};

/** Closes the user's open DB connections; the client discards its token. */
const logout = async (req, res, next) => {
  try {
    await sqlConnector.disconnectAllForUser(req.userId);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
};

module.exports = { register, login, me, logout };
