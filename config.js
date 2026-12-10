require("dotenv").config();

const toInt = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const config = {
  port: toInt(process.env.PORT || process.env.HTTPS_PORT, 5000),
  mongoUri: process.env.MONGO_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "12h",
  fastApiUrl: (process.env.FASTAPI_URL || "http://127.0.0.1:8000")
    // 0.0.0.0 is a bind address, not something a client can connect to on every OS.
    .replace("://0.0.0.0", "://127.0.0.1")
    .replace(/\/+$/, ""),
  // Comma-separated list of allowed origins; "*" (default) allows any origin.
  corsOrigins: (process.env.CORS_ORIGIN || "*")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  maxRows: toInt(process.env.MAX_ROWS, 1000),
  queryTimeoutMs: toInt(process.env.QUERY_TIMEOUT_MS, 30000),
  idleConnectionTimeoutMs: toInt(
    process.env.IDLE_CONNECTION_TIMEOUT_MS,
    30 * 60 * 1000
  ),
  maxConnectionsPerUser: toInt(process.env.MAX_CONNECTIONS_PER_USER, 5),
  healthCheckIntervalMs: toInt(process.env.HEALTH_CHECK_INTERVAL_MS, 15000),
};

const missing = ["mongoUri", "jwtSecret"].filter((key) => !config[key]);
if (missing.length) {
  throw new Error(
    `Missing required environment variables: ${missing
      .map((k) => (k === "mongoUri" ? "MONGO_URI" : "JWT_SECRET"))
      .join(", ")}`
  );
}

module.exports = config;
