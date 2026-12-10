/**
 * Minimal in-memory fixed-window rate limiter (per client IP).
 * Good enough for a single-instance deployment; use a shared store
 * (e.g. Redis) if the backend is ever scaled horizontally.
 */
const rateLimit = ({ windowMs = 15 * 60 * 1000, max = 20, message } = {}) => {
  const hits = new Map();

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, windowMs);
  sweep.unref();

  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    let entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;
    if (entry.count > max) {
      res.set("Retry-After", Math.ceil((entry.resetAt - now) / 1000));
      return res.status(429).json({
        success: false,
        message: message || "Too many requests, please try again later",
      });
    }
    return next();
  };
};

module.exports = { rateLimit };
