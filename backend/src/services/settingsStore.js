const fs = require("fs");
const env = require("../config/env");

function mask(key) {
  if (!key) return "";
  if (key.length <= 10) return "*".repeat(key.length);
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

function readProviderConfig() {
  try {
    if (fs.existsSync(env.PROVIDERS_FILE)) {
      return JSON.parse(fs.readFileSync(env.PROVIDERS_FILE, "utf8"));
    }
  } catch (_) {}
  return {
    openrouter: {
      api_key: process.env.OPENROUTER_API_KEY || "",
      base_url: process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
      model: process.env.OPENROUTER_MODEL || "qwen/qwen-2.5-coder-32b-instruct",
      enabled: true,
    },
    groq_model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    groq_keys: [1, 2, 3, 4, 5].map((i) => process.env[`GROQ_API_KEY_${i}`] || (i === 1 ? process.env.GROQ_API_KEY || "" : "")),
    gemini_model: process.env.GEMINI_MODEL || "gemini-2.0-flash",
    gemini_keys: [1, 2, 3].map((i) => process.env[`GEMINI_API_KEY_${i}`] || (i === 1 ? process.env.GEMINI_API_KEY || "" : "")),
    deepseek_model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
    deepseek_keys: [1, 2, 3].map(i => process.env[`DEEPSEEK_API_KEY_${i}`] || (i === 1 ? process.env.DEEPSEEK_API_KEY || "" : "")),
    ollama: {
      base_url: env.OLLAMA_BASE_URL,
      model: env.OLLAMA_MODEL,
      enabled: true,
    },
  };
}

function saveProviderConfig(incoming) {
  const current = readProviderConfig();
  const next = {
    openrouter: {
      api_key:
        incoming.openrouter?.api_key !== undefined && incoming.openrouter.api_key !== "__KEEP__"
          ? String(incoming.openrouter.api_key).trim()
          : current.openrouter?.api_key || "",
      base_url: String(incoming.openrouter?.base_url || current.openrouter?.base_url || "https://openrouter.ai/api/v1").trim(),
      model: String(incoming.openrouter?.model || current.openrouter?.model || "qwen/qwen-2.5-coder-32b-instruct").trim(),
      enabled: incoming.openrouter?.enabled !== undefined ? Boolean(incoming.openrouter.enabled) : Boolean(current.openrouter?.enabled ?? true),
    },
    groq_model: String(incoming.groq_model || current.groq_model || "llama-3.3-70b-versatile").trim(),
    groq_keys: [0, 1, 2, 3, 4].map((idx) => {
      const val = incoming.groq_keys?.[idx];
      if (val === undefined || val === "__KEEP__") return current.groq_keys?.[idx] || "";
      return String(val).trim();
    }),
    gemini_model: String(incoming.gemini_model || current.gemini_model || "gemini-2.0-flash").trim(),
    gemini_keys: [0, 1, 2].map((idx) => {
      const val = incoming.gemini_keys?.[idx];
      if (val === undefined || val === "__KEEP__") return current.gemini_keys?.[idx] || "";
      return String(val).trim();
    }),
    deepseek_model: String(incoming.deepseek_model || current.deepseek_model || "deepseek-chat").trim(),
    deepseek_keys: [0, 1, 2].map(idx => {
      const val = incoming.deepseek_keys?.[idx];
      return val === undefined || val === "__KEEP__" ? current.deepseek_keys?.[idx] || "" : String(val).trim();
    }),
    ollama: {
      base_url: String(incoming.ollama?.base_url || current.ollama?.base_url || env.OLLAMA_BASE_URL).trim().replace(/\/$/, ""),
      model: String(incoming.ollama?.model || current.ollama?.model || env.OLLAMA_MODEL).trim(),
      enabled: incoming.ollama?.enabled !== undefined ? Boolean(incoming.ollama.enabled) : Boolean(current.ollama?.enabled ?? true),
    },
  };

  fs.mkdirSync(require("path").dirname(env.PROVIDERS_FILE), { recursive: true });
  fs.writeFileSync(env.PROVIDERS_FILE, JSON.stringify(next, null, 2), "utf8");
  return getMaskedProviderConfig();
}

function getMaskedProviderConfig() {
  const cfg = readProviderConfig();
  return {
    openrouter: {
      configured: Boolean(cfg.openrouter?.api_key),
      masked_key: mask(cfg.openrouter?.api_key || ""),
      base_url: cfg.openrouter?.base_url || "https://openrouter.ai/api/v1",
      model: cfg.openrouter?.model || "qwen/qwen-2.5-coder-32b-instruct",
      enabled: Boolean(cfg.openrouter?.enabled ?? true),
    },
    groq_model: cfg.groq_model || "llama-3.3-70b-versatile",
    groq_keys: (cfg.groq_keys || []).slice(0, 5).map((k, idx) => ({
      slot: idx + 1,
      configured: Boolean(k),
      masked_key: mask(k),
    })),
    gemini_model: cfg.gemini_model || "gemini-2.0-flash",
    gemini_keys: (cfg.gemini_keys || []).slice(0, 3).map((k, idx) => ({
      slot: idx + 1,
      configured: Boolean(k),
      masked_key: mask(k),
    })),
    deepseek_model: cfg.deepseek_model || "deepseek-chat",
    deepseek_keys: [0, 1, 2].map(idx => ({ slot: idx + 1, configured: Boolean(cfg.deepseek_keys?.[idx]), masked_key: mask(cfg.deepseek_keys?.[idx] || "") })),
    ollama: {
      base_url: cfg.ollama?.base_url || env.OLLAMA_BASE_URL,
      model: cfg.ollama?.model || env.OLLAMA_MODEL,
      enabled: Boolean(cfg.ollama?.enabled ?? true),
    },
  };
}

module.exports = { readProviderConfig, saveProviderConfig, getMaskedProviderConfig };
