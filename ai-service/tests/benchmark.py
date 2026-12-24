"""Local 5,000-file benchmark. AI is disabled to avoid network calls."""
import asyncio
import tempfile
import time
import zipfile
from pathlib import Path
from unittest.mock import AsyncMock, patch
from app.analyzer import analyze_project_zip
from app.ai_orchestrator import orchestrator

with tempfile.TemporaryDirectory() as temp:
    archive = Path(temp) / "benchmark.zip"
    with zipfile.ZipFile(archive, "w") as z:
        for i in range(5000):
            z.writestr(f"src/module_{i}.js", f"export function item{i}(n) {{ return n > 0 ? n : 0; }}\n")
    started = time.perf_counter()
    with patch.object(orchestrator, "evaluate_pool", new=AsyncMock(return_value=[])):
        report = asyncio.run(analyze_project_zip(archive, "benchmark"))
    print({"seconds": round(time.perf_counter() - started, 2), "coverage": report["coverage"],
           "tools": {k: v.get("status", "summary") for k, v in report["static_tools"].items()}})
