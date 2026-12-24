const fs = require("fs");
const path = require("path");
const { Queue, Worker } = require("bullmq");
const Redis = require("ioredis");
const env = require("../config/env");
const {
  updateJob,
  appendJobLog,
  safeUnlink,
  safeRmDir,
} = require("./storage");
const { broadcast } = require("./realtime");
const { zipDirectory } = require("./zipper");

let redisClient = null;
let analyzerQueue = null;
let converterQueue = null;
let analyzerWorker = null;
let converterWorker = null;
let redisReady = false;
let redisError = "";

const inMemoryStats = {
  analyzer: { waiting: 0, active: 0, completed: 0, failed: 0 },
  converter: { waiting: 0, active: 0, completed: 0, failed: 0 },
};

async function emitProgress(jobId, progress, stage, message, extra = {}) {
  await appendJobLog(jobId, progress, stage, message);
  broadcast(jobId, { type: "progress", progress, stage, message, ...extra });
}

async function callAIService(endpoint, payload, timeoutMs = 180000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${env.AI_SERVICE_URL}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.detail || data.error || `AI service HTTP ${resp.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function runAnalyzerJob(jobData) {
  const { jobId, zipPath } = jobData;
  const t0 = Date.now();
  await updateJob(jobId, { status: "processing", stage: "starting", progress: 4 });
  await emitProgress(jobId, 4, "starting", "Dispatching project archive to static analysis engine...", {
    status: "processing",
  });

  try {
    const res = await callAIService("/analyze", {
      job_id: jobId,
      zip_path: zipPath,
      callback_url: process.env.BACKEND_CALLBACK_URL || `http://127.0.0.1:${env.PORT}`,
    });

    const report = res.report;
    const durationMs = Date.now() - t0;
    const reportSummary = {
      overall_score: report.overall_score,
      grade: report.grade,
      category_scores: report.category_scores,
      total_files: report.summary.total_files,
      total_loc: report.summary.total_loc,
      finding_count: report.summary.finding_count,
      severity_counts: report.summary.severity_counts,
      frameworks: report.frameworks,
      route_count: report.summary.route_count,
    };

    const expiresAt = new Date(Date.now() + env.RETENTION_HOURS * 3600 * 1000).toISOString();
    await updateJob(jobId, {
      status: "completed",
      progress: 100,
      stage: "completed",
      message: `Analysis complete — Score ${report.overall_score}/100 (${report.grade})`,
      reportSummary,
      resultData: report,
      durationMs,
      expiresAt,
      completedAt: new Date().toISOString(),
    });
    await emitProgress(jobId, 100, "completed", `Analysis complete — Score ${report.overall_score}/100 (${report.grade})`, {
      status: "completed",
      reportSummary,
    });
    inMemoryStats.analyzer.completed += 1;
  } catch (err) {
    const msg = err.message || "Analyzer job failed";
    await updateJob(jobId, {
      status: "failed",
      stage: "failed",
      message: msg,
      error: msg,
      durationMs: Date.now() - t0,
    });
    broadcast(jobId, { type: "failed", status: "failed", stage: "failed", message: msg, error: msg });
    inMemoryStats.analyzer.failed += 1;
  } finally {
    // Requirement: delete temporary uploaded project files after analysis completes
    safeUnlink(zipPath);
  }
}

async function runConverterJob(jobData) {
  const { jobId, zipPath, sourceStack, targetStack } = jobData;
  const t0 = Date.now();
  const outDir = path.join(env.CONVERTED_DIR, `job_${jobId}`);
  const outZip = path.join(env.CONVERTED_DIR, `${jobId}-${targetStack}.zip`);
  const logPath = path.join(env.CONVERTED_DIR, `${jobId}.log`);

  await updateJob(jobId, { status: "processing", stage: "starting", progress: 4 });
  await emitProgress(jobId, 4, "starting", `Preparing conversion (${sourceStack} -> ${targetStack})...`, {
    status: "processing",
  });

  try {
    const res = await callAIService(
      "/convert",
      {
        job_id: jobId,
        zip_path: zipPath,
        output_dir: outDir,
        source_stack: sourceStack,
        target_stack: targetStack,
        concurrency: 12,
        callback_url: process.env.BACKEND_CALLBACK_URL || `http://127.0.0.1:${env.PORT}`,
      },
      240000
    );

    const result = res.result;
    if (Array.isArray(result.logs)) {
      fs.writeFileSync(logPath, result.logs.join("\n") + "\n", "utf8");
    }

    await emitProgress(jobId, 98, "zipping", "Creating downloadable ZIP artifact with Archiver...");
    const zipped = await zipDirectory(outDir, outZip);

    // Keep ZIP & log for download until retention expires; remove extracted folder
    safeRmDir(outDir);

    const durationMs = Date.now() - t0;
    const reportSummary = {
      source_stack: result.source_stack,
      target_stack: result.target_stack,
      target_label: result.target_label,
      ai_mode: result.ai_mode,
      total_source_files: result.summary.total_source_files,
      converted_count: result.summary.converted_count,
      fallback_count: result.summary.fallback_count,
      file_success_pct: result.accuracy.file_success_pct,
      endpoint_parity_pct: result.accuracy.endpoint_parity_pct,
      syntax_valid_pct: result.accuracy.syntax_valid_pct,
      zip_bytes: zipped.bytes,
    };

    const expiresAt = new Date(Date.now() + env.RETENTION_HOURS * 3600 * 1000).toISOString();
    await updateJob(jobId, {
      status: "completed",
      progress: 100,
      stage: "completed",
      message: `Converted to ${result.target_label} (${result.accuracy.file_success_pct}% success, ${result.accuracy.endpoint_parity_pct}% endpoint parity)`,
      reportSummary,
      resultData: result,
      outputZipPath: outZip,
      logPath,
      durationMs,
      expiresAt,
      completedAt: new Date().toISOString(),
    });
    await emitProgress(
      jobId,
      100,
      "completed",
      `Converted to ${result.target_label} — ZIP ready (${Math.max(1, Math.round(zipped.bytes / 1024))} KB)`,
      { status: "completed", reportSummary }
    );
    inMemoryStats.converter.completed += 1;
  } catch (err) {
    safeRmDir(outDir);
    const msg = err.message || "Converter job failed";
    await updateJob(jobId, {
      status: "failed",
      stage: "failed",
      message: msg,
      error: msg,
      durationMs: Date.now() - t0,
    });
    broadcast(jobId, { type: "failed", status: "failed", stage: "failed", message: msg, error: msg });
    inMemoryStats.converter.failed += 1;
  } finally {
    safeUnlink(zipPath);
  }
}

async function initQueues() {
  try {
    const client = new Redis({
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      maxRetriesPerRequest: null,
      lazyConnect: true,
      retryStrategy: () => null,
      connectTimeout: 2000,
    });

    client.on("error", () => {});
    await client.connect();
    await client.ping();

    redisClient = client;
    redisReady = true;
    redisError = "";

    const connection = { host: env.REDIS_HOST, port: env.REDIS_PORT, maxRetriesPerRequest: null };
    analyzerQueue = new Queue("analyzer-jobs", { connection });
    converterQueue = new Queue("converter-jobs", { connection });

    analyzerWorker = new Worker("analyzer-jobs", async (job) => runAnalyzerJob(job.data), {
      connection,
      concurrency: 2,
    });
    converterWorker = new Worker("converter-jobs", async (job) => runConverterJob(job.data), {
      connection,
      concurrency: 2,
    });

    console.log(`[BullMQ] Connected to Redis at ${env.REDIS_HOST}:${env.REDIS_PORT}`);
  } catch (err) {
    redisReady = false;
    redisError = err.message || "Redis unavailable";
    if (redisClient) {
      try {
        redisClient.disconnect();
      } catch (_) {}
      redisClient = null;
    }
    console.warn(`[BullMQ] Redis unavailable (${redisError}). Using in-memory async queue fallback.`);
  }
}

async function enqueueJob(type, jobData) {
  if (redisReady && type === "analyzer" && analyzerQueue) {
    await analyzerQueue.add("analyze", jobData, { removeOnComplete: 50, removeOnFail: 50 });
    return "bullmq";
  }
  if (redisReady && type === "converter" && converterQueue) {
    await converterQueue.add("convert", jobData, { removeOnComplete: 50, removeOnFail: 50 });
    return "bullmq";
  }

  // In-memory async execution fallback
  setImmediate(async () => {
    inMemoryStats[type].active += 1;
    try {
      if (type === "analyzer") await runAnalyzerJob(jobData);
      else await runConverterJob(jobData);
    } finally {
      inMemoryStats[type].active = Math.max(0, inMemoryStats[type].active - 1);
    }
  });
  return "memory";
}

async function getQueueStatus() {
  if (redisReady && analyzerQueue && converterQueue) {
    try {
      const [aCounts, cCounts] = await Promise.all([
        analyzerQueue.getJobCounts(),
        converterQueue.getJobCounts(),
      ]);
      return {
        connected: true,
        mode: "bullmq-redis",
        analyzer: aCounts,
        converter: cCounts,
        error: "",
      };
    } catch (_) {}
  }
  return {
    connected: false,
    mode: "in-memory-fallback",
    analyzer: inMemoryStats.analyzer,
    converter: inMemoryStats.converter,
    error: redisError,
  };
}

module.exports = { initQueues, enqueueJob, getQueueStatus, emitProgress };
