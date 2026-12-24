const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const multer = require("multer");
const env = require("../config/env");
const { getMongoStatus } = require("../config/db");
const {
  saveJob,
  updateJob,
  getJob,
  listJobs,
  deleteJob,
} = require("../services/storage");
const { enqueueJob, getQueueStatus, emitProgress } = require("../services/queue");
const { subscribeSSE } = require("../services/realtime");
const { getMaskedProviderConfig, saveProviderConfig } = require("../services/settingsStore");

const router = express.Router();

const uploadStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, env.UPLOADS_DIR),
  filename: (req, file, cb) => {
    const id = crypto.randomBytes(6).toString("hex");
    cb(null, `${Date.now()}-${id}.zip`);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: env.MAX_ZIP_BYTES },
  fileFilter: (req, file, cb) => {
    const ok =
      file.originalname.toLowerCase().endsWith(".zip") ||
      file.mimetype === "application/zip" ||
      file.mimetype === "application/x-zip-compressed" ||
      file.mimetype === "application/octet-stream";
    if (!ok) return cb(new Error("Only .zip archive uploads are allowed."));
    cb(null, true);
  },
});

async function fetchAI(endpoint, options = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(`${env.AI_SERVICE_URL}${endpoint}`, {
      ...options,
      signal: controller.signal,
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err.message };
  } finally {
    clearTimeout(t);
  }
}

// System status aggregation for dashboard + Settings
router.get("/status", async (req, res) => {
  const [aiHealth, queue] = await Promise.all([
    fetchAI("/health", {}, 2500),
    getQueueStatus(),
  ]);
  const mongo = getMongoStatus();
  res.json({
    success: true,
    timestamp: new Date().toISOString(),
    backend: { running: true, uptime: Math.round(process.uptime()), port: env.PORT },
    aiService: {
      running: aiHealth.ok,
      url: env.AI_SERVICE_URL,
      ...(aiHealth.ok ? aiHealth.data : { error: aiHealth.error || "unreachable" }),
    },
    mongodb: mongo,
    redis: queue,
    limits: {
      maxZipBytes: env.MAX_ZIP_BYTES,
      maxDecompressedBytes: env.MAX_DECOMPRESSED_BYTES,
      maxAnalyzeFiles: env.MAX_ANALYZE_FILES,
      maxConvertFiles: env.MAX_CONVERT_FILES,
      maxSingleFileBytes: env.MAX_SINGLE_FILE_BYTES,
      retentionHours: env.RETENTION_HOURS,
    },
  });
});

// Internal progress callback from FastAPI AI Service
router.post("/internal/jobs/:jobId/progress", async (req, res) => {
  const { jobId } = req.params;
  const { progress = 0, stage = "processing", message = "" } = req.body || {};
  await emitProgress(jobId, Number(progress), String(stage), String(message));
  res.json({ success: true });
});

// Upload & queue Backend Analyzer job
router.post("/analyzer/upload", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: "Please upload a .zip project archive." });
  }

  const jobId = `an_${crypto.randomBytes(6).toString("hex")}`;
  const queueMode = (await getQueueStatus()).connected ? "bullmq" : "memory";
  const job = await saveJob({
    jobId,
    type: "analyzer",
    status: "queued",
    progress: 2,
    stage: "queued",
    message: `Uploaded ${req.file.originalname} (${Math.max(1, Math.round(req.file.size / 1024))} KB)`,
    originalFilename: req.file.originalname,
    zipSizeBytes: req.file.size,
    uploadPath: req.file.path,
    queueMode,
    logs: [
      {
        ts: new Date().toISOString(),
        progress: 2,
        stage: "queued",
        message: `Queued via ${queueMode}`,
      },
    ],
  });

  try {
    await enqueueJob("analyzer", { jobId, zipPath: req.file.path });
  } catch (err) {
    await updateJob(jobId, { status: "failed", stage: "failed", error: "Queue unavailable" });
    fs.unlinkSync(req.file.path);
    return res.status(503).json({ success: false, error: "Queue unavailable" });
  }
  res.status(202).json({ success: true, jobId, job });
});

// Upload & queue Backend Converter job
router.post("/converter/upload", upload.single("file"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: "Please upload a .zip source project archive." });
  }

  const sourceStack = String(req.body?.sourceStack || "auto").trim();
  const targetStack = String(req.body?.targetStack || "express").trim().toLowerCase();
  const jobId = `cv_${crypto.randomBytes(6).toString("hex")}`;

  const allowed = new Set(["express", "fastapi", "flask", "django", "springboot", "nestjs", "gin", "laravel"]);
  if (!allowed.has(targetStack)) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ success: false, error: "Unsupported target stack." });
  }
  const queueMode = (await getQueueStatus()).connected ? "bullmq" : "memory";
  const job = await saveJob({
    jobId,
    type: "converter",
    status: "queued",
    progress: 2,
    stage: "queued",
    message: `Queued conversion ${sourceStack} -> ${targetStack}`,
    originalFilename: req.file.originalname,
    zipSizeBytes: req.file.size,
    sourceStack,
    targetStack,
    uploadPath: req.file.path,
    queueMode,
    logs: [
      {
        ts: new Date().toISOString(),
        progress: 2,
        stage: "queued",
        message: `Queued via ${queueMode} (${sourceStack} -> ${targetStack})`,
      },
    ],
  });

  try {
    await enqueueJob("converter", { jobId, zipPath: req.file.path, sourceStack, targetStack });
  } catch (err) {
    await updateJob(jobId, { status: "failed", stage: "failed", error: "Queue unavailable" });
    fs.unlinkSync(req.file.path);
    return res.status(503).json({ success: false, error: "Queue unavailable" });
  }
  res.status(202).json({ success: true, jobId, job });
});

// List jobs / history
router.get("/jobs", async (req, res) => {
  const type = req.query.type === "analyzer" || req.query.type === "converter" ? req.query.type : null;
  const limit = Math.min(100, Number(req.query.limit || 30));
  const jobs = await listJobs(type, limit);
  res.json({ success: true, jobs });
});

// Get job details (includes report/result when completed if ?full=1)
router.get("/jobs/:jobId", async (req, res) => {
  const includeResult = req.query.full === "1" || req.query.full === "true";
  const job = await getJob(req.params.jobId, includeResult);
  if (!job) return res.status(404).json({ success: false, error: "Job not found" });
  res.json({ success: true, job });
});

// SSE live progress stream
router.get("/jobs/:jobId/events", (req, res) => {
  subscribeSSE(req.params.jobId, req, res);
});

// Delete job + cleanup artifacts
router.delete("/jobs/:jobId", async (req, res) => {
  const ok = await deleteJob(req.params.jobId);
  if (!ok) return res.status(404).json({ success: false, error: "Job not found" });
  res.json({ success: true, deleted: req.params.jobId });
});

// Full Analyzer report
router.get("/analyzer/reports/:jobId", async (req, res) => {
  const job = await getJob(req.params.jobId, true);
  if (!job || job.type !== "analyzer") {
    return res.status(404).json({ success: false, error: "Analysis report not found" });
  }
  res.json({ success: true, job, report: job.resultData || null });
});

// Download Analyzer report as JSON
router.get("/analyzer/reports/:jobId/download", async (req, res) => {
  const job = await getJob(req.params.jobId, true);
  if (!job || !job.resultData) {
    return res.status(404).json({ success: false, error: "Report not available" });
  }
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", `attachment; filename="analysis-${job.jobId}.json"`);
  res.send(JSON.stringify(job.resultData, null, 2));
});

// Render the stored report without exposing source files to the PDF service.
router.get("/analyzer/reports/:jobId/pdf", async (req, res) => {
  const job = await getJob(req.params.jobId, true);
  if (!job || job.type !== "analyzer" || !job.resultData) {
    return res.status(404).json({ success: false, error: "Report not available" });
  }
  try {
    const response = await fetch(`${env.AI_SERVICE_URL}/reports/pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(job.resultData),
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error("PDF rendering failed");
    const pdf = Buffer.from(await response.arrayBuffer());
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="analysis-${job.jobId}.pdf"`);
    res.send(pdf);
  } catch {
    res.status(502).json({ success: false, error: "PDF rendering is temporarily unavailable" });
  }
});

// Download Converted project ZIP
router.get("/converter/jobs/:jobId/download", async (req, res) => {
  const job = await getJob(req.params.jobId, false);
  if (!job || job.type !== "converter") {
    return res.status(404).json({ success: false, error: "Conversion job not found" });
  }
  if (!job.outputZipPath || !fs.existsSync(job.outputZipPath)) {
    return res.status(404).json({ success: false, error: "Converted ZIP is missing or expired" });
  }
  const safeBase = path.basename(job.originalFilename || "project", ".zip").replace(/[^a-zA-Z0-9_-]/g, "-");
  res.download(job.outputZipPath, `${safeBase}-converted-${job.targetStack}.zip`);
});

// Download Conversion logs
router.get("/converter/jobs/:jobId/logs", async (req, res) => {
  const job = await getJob(req.params.jobId, true);
  if (!job || job.type !== "converter") {
    return res.status(404).json({ success: false, error: "Conversion job not found" });
  }
  if (job.logPath && fs.existsSync(job.logPath)) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="conversion-${job.jobId}.log"`);
    return res.sendFile(job.logPath);
  }
  const fallbackLogs = (job.resultData?.logs || job.logs?.map((l) => `[${l.ts}] ${l.message}`) || []).join("\n");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="conversion-${job.jobId}.log"`);
  res.send(fallbackLogs);
});

// Supported stacks
router.get("/stacks", async (req, res) => {
  const ai = await fetchAI("/stacks", {}, 2500);
  if (ai.ok) return res.json(ai.data);
  res.json({
    success: true,
    stacks: {
      express: { label: "Express.js (Node.js)", lang: "JavaScript", ext: ".js" },
      fastapi: { label: "FastAPI (Python)", lang: "Python", ext: ".py" },
      flask: { label: "Flask (Python)", lang: "Python", ext: ".py" },
      django: { label: "Django (Python)", lang: "Python", ext: ".py" },
      springboot: { label: "Spring Boot (Java)", lang: "Java", ext: ".java" },
      nestjs: { label: "NestJS (TypeScript)", lang: "TypeScript", ext: ".ts" },
      gin: { label: "Gin (Go)", lang: "Go", ext: ".go" },
      laravel: { label: "Laravel (PHP)", lang: "PHP", ext: ".php" },
    },
  });
});

// Provider settings (masked keys only!)
router.get("/providers", async (req, res) => {
  const config = getMaskedProviderConfig();
  const status = await fetchAI("/providers/status", {}, 4000);
  res.json({
    success: true,
    config,
    live: status.ok ? status.data : null,
    aiReachable: status.ok,
  });
});

router.post("/providers", async (req, res) => {
  const saved = saveProviderConfig(req.body || {});
  await fetchAI("/providers/reload", { method: "POST" }, 4000);
  res.json({ success: true, config: saved });
});

router.post("/providers/test", async (req, res) => {
  const testRes = await fetchAI("/providers/test", { method: "POST" }, 25000);
  if (!testRes.ok) {
    return res.status(503).json({
      success: false,
      error: testRes.error || "AI Service is unreachable",
    });
  }
  res.json(testRes.data);
});

module.exports = router;
