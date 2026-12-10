const express = require("express");
const { register, login, me, logout } = require("../controllers/authController");
const { requireAuth } = require("../middlewares/auth");
const { rateLimit } = require("../middlewares/rateLimit");
const { validate, registerSchema, loginSchema } = require("../middlewares/validationMiddleware");

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: "Too many login attempts, please try again in a few minutes",
});

router.post("/register", authLimiter, validate(registerSchema), register);
router.post("/login", authLimiter, validate(loginSchema), login);
router.get("/me", requireAuth, me);
router.post("/logout", requireAuth, logout);

module.exports = router;
