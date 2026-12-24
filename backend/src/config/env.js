const path = require("path");
const fs = require("fs");
require("dotenv").config({ path: path.resolve(__dirname, "../../../.env") });

const ROOT_DIR = path.resolve(__dirname, "../../..");
const STORAGE_DIR = path.join(ROOT_DIR, "storage");
const UPLOADS_DIR = path.join(STORAGE_DIR, "uploads");
const CONVERTED_DIR = path.join(STORAGE_DIR, "converted");
const REPORTS_DIR = path.join(STORAGE_DIR, "reports");
const TMP_DIR = path.join(STORAGE_DIR, "tmp");

for (const dir of [UPLOADS_DIR, CONVERTED_DIR, REPORTS_DIR, TMP_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

module.exports = {
  ROOT_DIR,
  STORAGE_DIR,
  UPLOADS_DIR,
  CONVERTED_DIR,
  REPORTS_DIR,
  TMP_DIR,
  PORT: Number(process.env.PORT || 3100),
  AI_SERVICE_URL: (process.env.AI_SERVICE_URL || "http://127.0.0.1:8000").replace(/\/$/, ""),
  MONGODB_URI: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/backend_intelligence",
  REDIS_HOST: process.env.REDIS_HOST || "127.0.0.1",
  REDIS_PORT: Number(process.env.REDIS_PORT || 6379),
  OLLAMA_BASE_URL: (process.env.OLLAMA_BASE_URL || "http://localhost:11434").replace(/\/$/, ""),
  OLLAMA_MODEL: process.env.OLLAMA_MODEL || "qwen2.5:3b",
  MAX_ZIP_BYTES: Number(process.env.MAX_ZIP_BYTES || 104857600),
  MAX_DECOMPRESSED_BYTES: Number(process.env.MAX_DECOMPRESSED_BYTES || 524288000),
  MAX_ANALYZE_FILES: Number(process.env.MAX_ANALYZE_FILES || 5000),
  MAX_CONVERT_FILES: Number(process.env.MAX_CONVERT_FILES || 100),
  MAX_SINGLE_FILE_BYTES: Number(process.env.MAX_SINGLE_FILE_BYTES || 2097152),
  RETENTION_HOURS: Number(process.env.RETENTION_HOURS || 24),
  PROVIDERS_FILE: process.env.PROVIDERS_FILE || path.join(ROOT_DIR, ".env.providers.json"),
};
