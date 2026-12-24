const http = require("http");
const express = require("express");
const cors = require("cors");
const env = require("./config/env");
const { connectMongo, getMongoStatus } = require("./config/db");
const { initQueues, getQueueStatus } = require("./services/queue");
const { attachWebSocketServer } = require("./services/realtime");
const { cleanupExpiredArtifacts } = require("./services/storage");
const apiRoutes = require("./routes/api");

const app = express();
app.use(
  cors({
    origin: ["http://localhost:3000", "http://127.0.0.1:3000", process.env.FRONTEND_ORIGIN].filter(Boolean),
    credentials: true,
  })
);
app.use(express.json({ limit: "2mb" }));

app.get("/health", async (req, res) => {
  const queue = await getQueueStatus();
  res.json({
    success: true,
    service: "Backend Intelligence API",
    status: "running",
    uptime: Math.round(process.uptime()),
    mongodb: getMongoStatus().mode,
    queue: queue.mode,
    timestamp: new Date().toISOString(),
  });
});

app.use("/api", apiRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ success: false, error: "Not found" });
});

// Error handler (including multer upload errors)
app.use((err, req, res, next) => {
  console.error("[API Error]", err.message);
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      success: false,
      error: `Uploaded ZIP exceeds limit of ${Math.round(env.MAX_ZIP_BYTES / (1024 * 1024))} MB`,
    });
  }
  res.status(err.status || 400).json({ success: false, error: err.message || "Internal server error" });
});

const server = http.createServer(app);
attachWebSocketServer(server);

async function start() {
  await connectMongo();
  await initQueues();

  // Periodic cleanup of expired ZIP/upload artifacts (every 30 minutes)
  setInterval(() => {
    cleanupExpiredArtifacts().catch(() => {});
  }, 30 * 60 * 1000);

  server.listen(env.PORT, () => {
    console.log(`Backend Intelligence API on http://localhost:${env.PORT}`);
    console.log(`WebSocket progress stream on ws://localhost:${env.PORT}/ws?jobId=<id>`);
  });
}

start();
