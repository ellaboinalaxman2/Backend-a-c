const fs = require("fs");
const path = require("path");
const env = require("../config/env");
const { getMongoStatus } = require("../config/db");
const JobModel = require("../models/Job");

const INDEX_FILE = path.join(env.REPORTS_DIR, "jobs_index.json");

function _loadIndex() {
  try {
    if (fs.existsSync(INDEX_FILE)) {
      return JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
    }
  } catch (_) {}
  return {};
}

function _saveIndex(data) {
  try {
    fs.writeFileSync(INDEX_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch (err) {
    console.error("[Storage] Failed writing jobs_index.json:", err.message);
  }
}

const memoryJobs = _loadIndex();

function _reportFile(jobId) {
  return path.join(env.REPORTS_DIR, `${jobId}.json`);
}

function _stripLargeForSummary(job) {
  const { resultData, uploadPath, outputDir, ...rest } = job;
  return rest;
}

async function saveJob(job) {
  const record = {
    ...job,
    updatedAt: new Date().toISOString(),
    createdAt: job.createdAt || new Date().toISOString(),
  };

  // Always keep lightweight index locally for resilience
  const { resultData, ...metaOnly } = record;
  memoryJobs[record.jobId] = metaOnly;
  _saveIndex(memoryJobs);

  if (resultData) {
    try {
      fs.writeFileSync(_reportFile(record.jobId), JSON.stringify(resultData, null, 2), "utf8");
    } catch (err) {
      console.error("[Storage] Failed writing report file:", err.message);
    }
  }

  if (getMongoStatus().connected) {
    try {
      await JobModel.findOneAndUpdate(
        { jobId: record.jobId },
        { $set: record },
        { upsert: true, new: true }
      );
    } catch (err) {
      console.warn("[Storage] MongoDB save failed, kept in local fallback:", err.message);
    }
  }

  return record;
}

async function updateJob(jobId, patch) {
  const existing = await getJob(jobId, true);
  if (!existing) return null;
  const merged = { ...existing, ...patch, updatedAt: new Date().toISOString() };
  return saveJob(merged);
}

async function appendJobLog(jobId, progress, stage, message) {
  const entry = { ts: new Date().toISOString(), progress, stage, message };
  const existing = memoryJobs[jobId];
  const logs = [...(existing?.logs || []), entry].slice(-200);
  const patch = {
    progress: Math.max(existing?.progress || 0, progress),
    stage,
    message,
    logs,
  };
  memoryJobs[jobId] = { ...(existing || { jobId }), ...patch, updatedAt: entry.ts };
  _saveIndex(memoryJobs);

  if (getMongoStatus().connected) {
    try {
      await JobModel.findOneAndUpdate({ jobId }, { $set: patch });
    } catch (_) {}
  }
  return memoryJobs[jobId];
}

async function getJob(jobId, includeResult = false) {
  if (getMongoStatus().connected) {
    try {
      const projection = includeResult ? undefined : { resultData: 0 };
      const doc = await JobModel.findOne({ jobId }, projection).lean();
      if (doc) return doc;
    } catch (_) {}
  }

  const meta = memoryJobs[jobId];
  if (!meta) return null;
  if (!includeResult) return { ...meta };

  const rf = _reportFile(jobId);
  if (fs.existsSync(rf)) {
    try {
      const resultData = JSON.parse(fs.readFileSync(rf, "utf8"));
      return { ...meta, resultData };
    } catch (_) {}
  }
  return { ...meta, resultData: null };
}

async function listJobs(type = null, limit = 30) {
  if (getMongoStatus().connected) {
    try {
      const q = type ? { type } : {};
      const docs = await JobModel.find(q, { resultData: 0 })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();
      return docs.map(_stripLargeForSummary);
    } catch (_) {}
  }

  return Object.values(memoryJobs)
    .filter((j) => (!type ? true : j.type === type))
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .slice(0, limit)
    .map(_stripLargeForSummary);
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (_) {}
}

function safeRmDir(dirPath) {
  try {
    if (dirPath && fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  } catch (_) {}
}

async function deleteJob(jobId) {
  const job = await getJob(jobId, false);
  if (!job) return false;
  safeUnlink(job.uploadPath);
  safeUnlink(job.outputZipPath);
  safeUnlink(job.logPath);
  safeRmDir(job.outputDir);
  safeUnlink(_reportFile(jobId));

  delete memoryJobs[jobId];
  _saveIndex(memoryJobs);

  if (getMongoStatus().connected) {
    try {
      await JobModel.deleteOne({ jobId });
    } catch (_) {}
  }
  return true;
}

async function cleanupExpiredArtifacts() {
  const now = Date.now();
  const jobs = await listJobs(null, 200);
  let cleaned = 0;
  for (const job of jobs) {
    if (job.expiresAt && new Date(job.expiresAt).getTime() < now) {
      if (job.outputZipPath && fs.existsSync(job.outputZipPath)) {
        safeUnlink(job.outputZipPath);
        cleaned += 1;
      }
      if (job.uploadPath && fs.existsSync(job.uploadPath)) {
        safeUnlink(job.uploadPath);
        cleaned += 1;
      }
    }
  }
  return cleaned;
}

module.exports = {
  saveJob,
  updateJob,
  appendJobLog,
  getJob,
  listJobs,
  deleteJob,
  safeUnlink,
  safeRmDir,
  cleanupExpiredArtifacts,
};
