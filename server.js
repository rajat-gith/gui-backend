const http = require("http");
const mongoose = require("mongoose");
const WebSocket = require("ws");
const config = require("./config");
const app = require("./app");
const { initializeWebSocket } = require("./utils/wsController");
const { sqlConnector } = require("./utils/dbConnectorClass");

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: "/ws" });
initializeWebSocket(wss);

const start = async () => {
  try {
    await mongoose.connect(config.mongoUri);
    console.log("MongoDB connected");
  } catch (err) {
    console.error("MongoDB connection failed:", err.message);
    process.exit(1);
  }

  server.listen(config.port, () => {
    console.log(`HTTP + WebSocket server running on port ${config.port}`);
  });
};

let shuttingDown = false;
const shutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down...`);

  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();

  wss.clients.forEach((ws) => ws.close(1001, "Server shutting down"));
  wss.close();
  server.close();
  await sqlConnector.closeAll();
  await mongoose.disconnect().catch(() => {});
  process.exit(0);
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection:", reason);
});

if (require.main === module) start();

module.exports = { server, wss, start };
