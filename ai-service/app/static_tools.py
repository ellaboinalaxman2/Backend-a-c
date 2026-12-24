"""Bounded static checks using trusted configurations only."""
from __future__ import annotations

import asyncio
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

TOOLS = Path(__file__).resolve().parents[1] / "tools"
ROOT = TOOLS.parents[1]


def tree_sitter_check(content: str, ext: str) -> dict:
    modules = {".py": ("tree_sitter_python", "language"),
               ".js": ("tree_sitter_javascript", "language"),
               ".mjs": ("tree_sitter_javascript", "language"),
               ".cjs": ("tree_sitter_javascript", "language"),
               ".jsx": ("tree_sitter_javascript", "language"),
               ".ts": ("tree_sitter_typescript", "language_typescript"),
               ".tsx": ("tree_sitter_typescript", "language_tsx")}
    if ext not in modules:
        return {"status": "unsupported"}
    try:
        from tree_sitter import Language, Parser
        import importlib
        module, factory = modules[ext]
        language = Language(getattr(importlib.import_module(module), factory)())
        tree = Parser(language).parse(content.encode("utf-8"))
        return {"status": "checked", "has_errors": tree.root_node.has_error}
    except ImportError:
        return {"status": "unavailable"}
    except Exception:
        return {"status": "error"}


def _run_tool(name: str, command: list[str] | None, paths: list[str], timeout: float, cwd: Path) -> dict:
    if not paths:
        return {"status": "not_applicable", "findings": []}
    if not command:
        return {"status": "unavailable", "findings": []}
    # Never load configuration or plugins from the uploaded project.
    safe_env = {k: v for k, v in os.environ.items() if k in ("PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "HOME")}
    safe_env.update({"SEMGREP_SEND_METRICS": "off", "PYTHONNOUSERSITE": "1"})
    try:
        with tempfile.TemporaryFile() as output:
            proc = subprocess.run(command + paths, cwd=cwd, env=safe_env, stdout=output,
                                  stderr=subprocess.DEVNULL, timeout=max(0.1, timeout), check=False)
            output.seek(0)
            raw = output.read(2_000_000).decode("utf-8", errors="replace")
        if name == "pylint":
            # Pylint emits a JSON array.
            rows = json.loads(raw or "[]")
            findings = [{"file": x.get("path", ""), "line": x.get("line", 1),
                         "title": x.get("message", ""), "rule": x.get("message-id", "")} for x in rows]
        elif name == "bandit":
            rows = json.loads(raw or "{}").get("results", [])
            findings = [{"file": x.get("filename", ""), "line": x.get("line_number", 1),
                         "title": x.get("issue_text", ""), "rule": x.get("test_id", "")} for x in rows]
        elif name == "semgrep":
            rows = json.loads(raw or "{}").get("results", [])
            findings = [{"file": x.get("path", ""), "line": x.get("start", {}).get("line", 1),
                         "title": x.get("extra", {}).get("message", ""), "rule": x.get("check_id", "")} for x in rows]
        else:
            rows = json.loads(raw or "[]")
            findings = [{"file": f.get("filePath", ""), "line": x.get("line", 1),
                         "title": x.get("message", ""), "rule": x.get("ruleId", "")}
                        for f in rows for x in f.get("messages", [])]
        return {"status": "checked" if findings or proc.returncode == 0 else "error",
                "findings": findings[:200], "truncated": len(findings) > 200}
    except subprocess.TimeoutExpired:
        return {"status": "timeout", "findings": []}
    except (OSError, ValueError, TypeError):
        return {"status": "error", "findings": []}


async def run_static_tools(files: list[dict], budget: float = 8.0) -> dict:
    py = [f["abs_path"] for f in files if f["ext"] == ".py"]
    js = [f["abs_path"] for f in files if f["ext"] in (".js", ".mjs", ".cjs")]
    all_code = py + js + [f["abs_path"] for f in files if f["ext"] in (".ts", ".tsx", ".jsx")]
    def python_tool(module, args):
        return [sys.executable, "-I", "-m", module, *args] if importlib.util.find_spec(module) else None
    eslint = ROOT / "frontend/node_modules/eslint/bin/eslint.js"
    if not eslint.exists():
        eslint = Path("/opt/bi-tools/node_modules/eslint/bin/eslint.js")
    node = shutil.which("node")
    semgrep = shutil.which("semgrep")
    configs = {
        "eslint": ([node, str(eslint), "--no-config-lookup", "--config", str(TOOLS / "eslint.config.mjs"), "--format", "json"] if node and eslint.exists() else None, js),
        "pylint": (python_tool("pylint", ["--rcfile", str(TOOLS / "pylint.rc"), "--output-format=json", "--persistent=no", "--disable=import-error,no-name-in-module"]), py),
        "bandit": (python_tool("bandit", ["-c", str(TOOLS / "bandit.yaml"), "-f", "json", "-q"]), py),
        "semgrep": ([semgrep, "scan", "--config", str(TOOLS / "semgrep.yml"), "--json", "--metrics=off", "--disable-version-check", "--no-git-ignore", "--no-rewrite-rule-ids"] if semgrep else None, all_code),
    }
    # Split large argument lists to stay below Windows command-line limits.
    async def run(name, command, paths):
        started = time.monotonic()
        collected = []
        status = "not_applicable" if not paths else "checked"
        batch = []
        size = 0
        batches = []
        # Linux permits much larger argument lists than Windows. Avoid repeated
        # scanner startups for large archives while staying below ARG_MAX.
        argument_limit = 6000 if os.name == "nt" else 500000
        for path in paths:
            if batch and size + len(path) + 3 > argument_limit:
                batches.append(batch)
                batch, size = [], 0
            batch.append(path)
            size += len(path) + 3
        if batch:
            batches.append(batch)
        for batch in batches:
            left = budget - (time.monotonic() - started)
            if left <= 0:
                status = "timeout"
                break
            result = await asyncio.to_thread(_run_tool, name, command, batch, left, ROOT)
            collected.extend(result["findings"])
            if result["status"] != "checked":
                status = result["status"]
                break
        return {"status": status, "findings": collected[:200], "truncated": len(collected) > 200}
    results = await asyncio.gather(*(run(n, c, p) for n, (c, p) in configs.items()))
    # Return project-relative paths, never host paths.
    mapping = {str(Path(f["abs_path"]).resolve()): f["rel_path"] for f in files}
    for result in results:
        for finding in result["findings"]:
            filename = finding["file"]
            finding["file"] = mapping.get(str(Path(filename).resolve()), Path(filename).name)
    return dict(zip(configs, results))


async def sandbox_check(content: str, ext: str, budget: float) -> dict:
    url = os.getenv("SANDBOX_URL", "").rstrip("/")
    if not url or ext not in (".py", ".js", ".mjs", ".cjs") or len(content) > 100000:
        return {"status": "not_run"}
    import httpx
    try:
        async with httpx.AsyncClient(timeout=max(0.1, budget)) as client:
            response = await client.post(url + "/check", json={
                "language": "python" if ext == ".py" else "javascript", "code": content})
            response.raise_for_status()
            return response.json()
    except (httpx.HTTPError, ValueError):
        return {"status": "unavailable"}
