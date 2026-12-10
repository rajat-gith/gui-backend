const jwt = require("jsonwebtoken");
const config = require("../config");

const verifyToken = (token) => {
  const payload = jwt.verify(token, config.jwtSecret);
  const userId = payload?.user?.id;
  if (!userId) throw new Error("Invalid token payload");
  return userId;
};

const requireAuth = (req, res, next) => {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");

  if (scheme !== "Bearer" || !token) {
    return res
      .status(401)
      .json({ success: false, message: "Authentication required" });
  }

  try {
    req.userId = verifyToken(token);
    return next();
  } catch (err) {
    const message =
      err.name === "TokenExpiredError"
        ? "Session expired, please log in again"
        : "Invalid authentication token";
    return res.status(401).json({ success: false, message });
  }
};

module.exports = { requireAuth, verifyToken };
