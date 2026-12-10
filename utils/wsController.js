const WebSocket = require("ws");
const config = require("../config");
const { verifyToken } = require("../middlewares/auth");
const { sqlConnector } = require("./dbConnectorClass");

/** userId -> Set<WebSocket> (a user may have several tabs open) */
const clients = new Map();

const send = (ws, payload) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
};

const broadcastToUser = (userId, payload) => {
  for (const ws of clients.get(userId) || []) send(ws, payload);
};

/** Ping every connection the user owns and push the results to their sockets. */
const pushStatus = async (userId) => {
  if (!clients.has(userId)) return;
  const connections = sqlConnector.list(userId);
  const statuses = await Promise.all(connections.map((c) => sqlConnector.ping(userId, c.id)));
  broadcastToUser(userId, {
    type: "status",
    checkedAt: new Date().toISOString(),
    connections: statuses,
  });
};

const initializeWebSocket = (wss) => {
  wss.on("connection", (ws, request) => {
    let userId;
    try {
      const url = new URL(request.url, "http://localhost");
      userId = verifyToken(url.searchParams.get("token") || "");
    } catch {
      ws.close(1008, "Authentication required");
      return;
    }

    if (!clients.has(userId)) clients.set(userId, new Set());
    clients.get(userId).add(ws);

    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });

    const cleanup = () => {
      const set = clients.get(userId);
      if (!set) return;
      set.delete(ws);
      if (set.size === 0) clients.delete(userId);
    };
    ws.on("close", cleanup);
    ws.on("error", cleanup);

    send(ws, { type: "hello", timestamp: new Date().toISOString() });
    pushStatus(userId).catch(() => {});
  });

  // Connect / disconnect events update the UI immediately.
  sqlConnector.on("change", (userId) => {
    pushStatus(userId).catch(() => {});
  });

  // Periodic DB health checks + dead-socket cleanup.
  const interval = setInterval(() => {
    for (const userId of clients.keys()) pushStatus(userId).catch(() => {});
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, config.healthCheckIntervalMs);
  interval.unref();

  wss.on("close", () => clearInterval(interval));
};

module.exports = { initializeWebSocket, broadcastToUser };
