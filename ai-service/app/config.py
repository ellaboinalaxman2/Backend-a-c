from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parents[2]
load_dotenv(BASE_DIR / ".env")
load_dotenv(BASE_DIR / ".env.local", override=False)

# Limits
MAX_ZIP_BYTES = int(os.getenv("MAX_ZIP_BYTES", str(100 * 1024 * 1024)))
MAX_DECOMPRESSED_BYTES = int(os.getenv("MAX_DECOMPRESSED_BYTES", str(500 * 1024 * 1024)))
MAX_ANALYZE_FILES = max(1, min(5000, int(os.getenv("MAX_ANALYZE_FILES", "5000"))))
MAX_CONVERT_FILES = int(os.getenv("MAX_CONVERT_FILES", "100"))
MAX_SINGLE_FILE_BYTES = int(os.getenv("MAX_SINGLE_FILE_BYTES", str(2 * 1024 * 1024)))
MAX_COMPRESSION_RATIO = float(os.getenv("MAX_COMPRESSION_RATIO", "100"))

# Storage paths
STORAGE_DIR = Path(os.getenv("STORAGE_DIR", str(BASE_DIR / "storage")))
TMP_DIR = STORAGE_DIR / "tmp"
TMP_DIR.mkdir(parents=True, exist_ok=True)

# Ollama defaults
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5:3b")

# Optional backend callback URL for live progress pushes
BACKEND_CALLBACK_URL = os.getenv("BACKEND_CALLBACK_URL", "http://127.0.0.1:3100").rstrip("/")

# Best-effort processing budget, excluding upload and queue wait.
PROCESSING_BUDGET_SECONDS = max(5.0, min(40.0, float(os.getenv("PROCESSING_BUDGET_SECONDS", "40"))))
