from __future__ import annotations
from .extended_analysis import ExtendedAnalysis, module_relationships

import ast
import asyncio
import json
import math
import re
import time
import tomllib
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple

from .ai_orchestrator import orchestrator
from .config import MAX_ANALYZE_FILES, TMP_DIR, PROCESSING_BUDGET_SECONDS
from .static_tools import run_static_tools, tree_sitter_check
from .zip_safety import cleanup_directory, is_probably_text, safe_extract_zip

ProgressCB = Optional[Callable[[int, str, str], Awaitable[None]]]

EXT_LANG_MAP = {
    ".py": "Python",
    ".js": "JavaScript",
    ".mjs": "JavaScript",
    ".cjs": "JavaScript",
    ".jsx": "JavaScript",
    ".ts": "TypeScript",
    ".tsx": "TypeScript",
    ".java": "Java",
    ".kt": "Kotlin",
    ".go": "Go",
    ".php": "PHP",
    ".rb": "Ruby",
    ".cs": "C#",
    ".rs": "Rust",
    ".sql": "SQL",
    ".json": "JSON",
    ".yaml": "YAML",
    ".yml": "YAML",
    ".toml": "TOML",
    ".xml": "XML",
    ".env": "Config",
    ".sh": "Shell",
    ".md": "Markdown",
    ".html": "HTML",
    ".css": "CSS",
}

CODE_LANGS = {
    "Python", "JavaScript", "TypeScript", "Java", "Kotlin",
    "Go", "PHP", "Ruby", "C#", "Rust",
}

# Security rules (regex, severity, category, title, cwe, recommendation, languages)
SECURITY_RULES: List[Tuple[re.Pattern, str, str, str, str, str]] = [
    (
        re.compile(r"""(?i)(api[_-]?key|secret[_-]?key|auth[_-]?token|password|passwd|private[_-]?key)\s*[:=]\s*['"][A-Za-z0-9_\-./+=]{8,}['"]"""),
        "critical",
        "Hardcoded Secret",
        "CWE-798",
        "Move secrets into environment variables or a secret manager (e.g., Vault, dotenv).",
        "any",
    ),
    (
        re.compile(r"""(?i)(sk-[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z\-_]{25,}|ghp_[A-Za-z0-9]{25,})"""),
        "critical",
        "Exposed API Credential Pattern",
        "CWE-798",
        "Revoke this credential immediately and load it from environment variables instead.",
        "any",
    ),
    (
        re.compile(r"""\b(eval|exec)\s*\("""),
        "high",
        "Dynamic Code Execution (eval/exec)",
        "CWE-95",
        "Avoid eval/exec on dynamic input; use safe parsers (json.loads, ast.literal_eval) or explicit dispatch maps.",
        "pyjs",
    ),
    (
        re.compile(r"""(os\.system|subprocess\.(Popen|call|run)\s*\([^)]*shell\s*=\s*True|child_process\.exec\s*\()"""),
        "high",
        "Command Injection Risk",
        "CWE-78",
        "Avoid shell=True or string-concatenated shell commands; pass argument lists directly.",
        "any",
    ),
    (
        re.compile(r"""(?i)(execute|query|raw)\s*\(\s*(f['"]|['"].*?\+|`[^`]*\$\{)"""),
        "high",
        "Potential SQL Injection",
        "CWE-89",
        "Use parameterized queries / prepared statements or ORM bindings instead of string interpolation.",
        "any",
    ),
    (
        re.compile(r"""(pickle\.loads?|yaml\.load\s*\((?![^)]*SafeLoader)|marshal\.loads?)"""),
        "high",
        "Insecure Deserialization",
        "CWE-502",
        "Use yaml.safe_load() or JSON instead of pickle/unsafe YAML deserialization.",
        "py",
    ),
    (
        re.compile(r"""(hashlib\.(md5|sha1)\s*\(|createHash\s*\(\s*['"](md5|sha1)['"]\s*\))"""),
        "medium",
        "Weak Cryptographic Hash (MD5/SHA1)",
        "CWE-328",
        "Use SHA-256/SHA-512 for integrity checks, or bcrypt/argon2/scrypt for passwords.",
        "any",
    ),
    (
        re.compile(r"""(?i)(allow_origins\s*=\s*\[\s*['"]\*['"]\s*\]|origin\s*:\s*['"]\*['"]|Access-Control-Allow-Origin['"]?\s*[,:]\s*['"]\*['"])"""),
        "medium",
        "Overly Permissive CORS Policy (*)",
        "CWE-942",
        "Restrict CORS allowed origins to explicit trusted frontend domains in production.",
        "any",
    ),
    (
        re.compile(r"""(?i)(debug\s*=\s*True|NODE_ENV.*development|app\.run\([^)]*debug\s*=\s*True)"""),
        "low",
        "Debug Mode Enabled in Code",
        "CWE-489",
        "Control debug mode strictly via environment variables and disable it in production.",
        "any",
    ),
    (
        re.compile(r"""(dangerouslySetInnerHTML|innerHTML\s*=|document\.write\s*\()"""),
        "medium",
        "Potential XSS Sink",
        "CWE-79",
        "Sanitize untrusted HTML (e.g., DOMPurify) or render safe text bindings.",
        "js",
    ),
    (
        re.compile(r"""verify\s*=\s*False|rejectUnauthorized\s*:\s*false"""),
        "high",
        "TLS Certificate Verification Disabled",
        "CWE-295",
        "Re-enable TLS verification to prevent man-in-the-middle attacks.",
        "any",
    ),
]

PERF_RULES: List[Tuple[re.Pattern, str, str, str]] = [
    (
        re.compile(r"""\b(fs\.readFileSync|fs\.writeFileSync|fs\.existsSync|child_process\.execSync)\s*\("""),
        "medium",
        "Synchronous Blocking I/O in Node.js",
        "Prefer async fs/promises APIs so the event loop is not blocked under concurrent requests.",
    ),
    (
        re.compile(r"""\btime\.sleep\s*\("""),
        "medium",
        "Blocking sleep() Call",
        "In async Python services (FastAPI/aiohttp), use `await asyncio.sleep()` instead of `time.sleep()`.",
    ),
    (
        re.compile(r"""(?i)\bSELECT\s+\*\s+FROM\b"""),
        "low",
        "Unbounded SELECT * Query",
        "Select only required columns and apply pagination (LIMIT/OFFSET or cursor) on large tables.",
    ),
    (
        re.compile(r"""\brequests\.(get|post|put|delete|patch)\s*\((?![^)]*timeout\s*=)"""),
        "medium",
        "HTTP Request Without Explicit Timeout",
        "Add `timeout=` to outbound HTTP requests to prevent hanging worker threads.",
    ),
    (
        re.compile(r"""(?i)\.(find|findAll|all)\s*\(\s*\)(?!.*(limit|take|slice|paginate))"""),
        "low",
        "Unbounded Collection Query",
        "Add pagination/limit clauses to avoid loading entire tables into RAM.",
    ),
]

RISKY_DEPS = {
    "pyyaml": ("5.4", "Ensure PyYAML >= 6.0 and use safe_load()."),
    "django": ("4.0", "Older Django versions miss security patches; consider >= 4.2 LTS."),
    "flask": ("2.2", "Consider Flask >= 2.3/3.x for updated Werkzeug security fixes."),
    "requests": ("2.31", "Consider requests >= 2.31.0 for CVE fixes."),
    "express": ("4.18", "Consider Express >= 4.19+ or 5.x for security & async improvements."),
    "lodash": ("4.17.21", "Lodash < 4.17.21 has prototype pollution vulnerabilities."),
    "axios": ("1.6.0", "Axios < 1.6.0 has known SSRF/CSRF vulnerabilities."),
    "jsonwebtoken": ("9.0.0", "jsonwebtoken < 9.0.0 has algorithm confusion CVEs."),
    "mongoose": ("7.0.0", "Older Mongoose releases have prototype pollution and query issues."),
    "moment": ("99.0.0", "Moment.js is in maintenance mode; consider dayjs or date-fns."),
}

ROUTE_PATTERNS = [
    # FastAPI / Flask decorators
    re.compile(r"""@(?:app|router|bp|blueprint)\.(get|post|put|delete|patch|options|head)\(\s*['"]([^'"]+)['"]"""),
    re.compile(r"""@(?:app|bp)\.route\(\s*['"]([^'"]+)['"](?:[^)]*methods\s*=\s*\[([^\]]+)\])?"""),
    # Express / Fastify
    re.compile(r"""\b(?:app|router|server)\.(get|post|put|delete|patch|all)\(\s*['"]([^'"]+)['"]"""),
    # Spring Boot
    re.compile(r"""@(Get|Post|Put|Delete|Patch|Request)Mapping\(\s*(?:value\s*=\s*)?['"]?([^'")\s]+)?"""),
    # Go Gin / Echo
    re.compile(r"""\.(GET|POST|PUT|DELETE|PATCH)\(\s*['"]([^'"]+)['"]"""),
    # Laravel
    re.compile(r"""Route::(get|post|put|delete|patch)\(\s*['"]([^'"]+)['"]"""),
]


def _parse_version_tuple(v: str) -> Tuple[int, ...]:
    nums = re.findall(r"\d+", v or "")
    return tuple(int(n) for n in nums[:3]) if nums else (0,)


def _python_ast_metrics(source: str, rel_path: str) -> Dict[str, Any]:
    hotspots: List[Dict[str, Any]] = []
    imports: List[str] = []
    classes: List[str] = []
    functions: List[Dict[str, Any]] = []
    parse_error: Optional[str] = None

    try:
        tree = ast.parse(source, filename=rel_path)
    except SyntaxError as exc:
        return {
            "parse_error": f"SyntaxError line {exc.lineno}: {exc.msg}",
            "hotspots": [],
            "imports": [],
            "classes": [],
            "functions": [],
            "async_blocking": [],
        }

    async_blocking: List[Dict[str, Any]] = []

    def _cyclomatic(node: ast.AST) -> int:
        score = 1
        for child in ast.walk(node):
            if isinstance(child, (ast.If, ast.While, ast.For, ast.AsyncFor, ast.ExceptHandler, ast.With, ast.AsyncWith, ast.IfExp)):
                score += 1
            elif isinstance(child, ast.BoolOp):
                score += max(0, len(child.values) - 1)
            elif isinstance(child, ast.comprehension):
                score += 1 + len(child.ifs)
        return score

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append(alias.name)
        elif isinstance(node, ast.ImportFrom):
            module = "." * node.level + (node.module or "")
            if module:
                imports.append(module)
            if node.level or node.module:
                for alias in node.names:
                    if alias.name != "*":
                        imports.append(module + ("." if node.module else "") + alias.name)
        elif isinstance(node, ast.ClassDef):
            classes.append(node.name)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            cc = _cyclomatic(node)
            length = (node.end_lineno or node.lineno) - node.lineno + 1
            fn_info = {
                "file": rel_path,
                "name": node.name,
                "line": node.lineno,
                "length": length,
                "complexity": cc,
                "is_async": isinstance(node, ast.AsyncFunctionDef),
            }
            functions.append(fn_info)
            if cc >= 6 or length >= 60:
                hotspots.append(fn_info)

            if isinstance(node, ast.AsyncFunctionDef):
                for sub in ast.walk(node):
                    if isinstance(sub, ast.Call):
                        call_name = ""
                        if isinstance(sub.func, ast.Attribute):
                            parent = getattr(sub.func.value, "id", "")
                            call_name = f"{parent}.{sub.func.attr}" if parent else sub.func.attr
                        elif isinstance(sub.func, ast.Name):
                            call_name = sub.func.id
                        if call_name in ("requests.get", "requests.post", "requests.put", "requests.delete", "time.sleep"):
                            async_blocking.append({
                                "file": rel_path,
                                "line": getattr(sub, "lineno", node.lineno),
                                "call": call_name,
                                "function": node.name,
                            })

    return {
        "parse_error": parse_error,
        "hotspots": hotspots,
        "imports": sorted(set(imports)),
        "classes": classes,
        "functions": functions,
        "async_blocking": async_blocking,
    }


def _generic_complexity_metrics(source: str, rel_path: str, lang: str) -> Dict[str, Any]:
    lines = source.splitlines()
    functions: List[Dict[str, Any]] = []
    hotspots: List[Dict[str, Any]] = []
    imports: List[str] = []
    classes: List[str] = []

    fn_re = re.compile(
        r"""^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:public|private|protected|static|\s)*"""
        r"""(?:function\s+(\w+)|(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>|func\s+(?:\([^)]+\)\s*)?(\w+)\s*\(|def\s+(\w+))"""
    )
    class_re = re.compile(r"""^\s*(?:export\s+)?(?:public\s+|abstract\s+)?class\s+(\w+)""")
    import_re_js = re.compile(r"""(?:import\s+.*?from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\))""")

    for m in import_re_js.finditer(source):
        mod = m.group(1) or m.group(2)
        if mod:
            imports.append(mod)

    for idx, line in enumerate(lines, start=1):
        cm = class_re.match(line)
        if cm:
            classes.append(cm.group(1))
        fm = fn_re.match(line)
        if fm:
            name = next((g for g in fm.groups() if g), f"fn_{idx}")
            window = "\n".join(lines[idx - 1 : min(len(lines), idx + 80)])
            cc = 1 + len(re.findall(r"\b(if|else\s+if|for|while|case|catch)\b|&&|\|\||\?", window))
            info = {
                "file": rel_path,
                "name": name,
                "line": idx,
                "length": min(80, len(lines) - idx + 1),
                "complexity": cc,
                "is_async": "async" in line,
            }
            functions.append(info)
            if cc >= 8:
                hotspots.append(info)

    # Whole-file fallback complexity estimate if no functions matched
    if not functions:
        cc = 1 + len(re.findall(r"\b(if|elif|else\s+if|for|while|case|catch|except)\b|&&|\|\|", source))
        if cc >= 10:
            hotspots.append({
                "file": rel_path,
                "name": "<module>",
                "line": 1,
                "length": len(lines),
                "complexity": cc,
                "is_async": False,
            })

    return {
        "parse_error": None,
        "hotspots": hotspots,
        "imports": sorted(set(imports))[:40],
        "classes": classes,
        "functions": functions,
        "async_blocking": [],
    }


def _extract_routes(source: str, rel_path: str) -> List[Dict[str, str]]:
    found: List[Dict[str, str]] = []
    lines = source.splitlines()
    for idx, line in enumerate(lines, start=1):
        for pat in ROUTE_PATTERNS:
            m = pat.search(line)
            if not m:
                continue
            groups = m.groups()
            if "@app.route" in line or "@bp.route" in line:
                path = groups[0]
                methods = groups[1] or "GET"
                for method in re.findall(r"[A-Za-z]+", methods):
                    found.append({"method": method.upper(), "path": path, "file": rel_path, "line": idx})
            elif "Mapping(" in line:
                method = (groups[0] or "ALL").upper()
                if method == "REQUEST":
                    method = "ALL"
                path = groups[1] or "/"
                found.append({"method": method, "path": path, "file": rel_path, "line": idx})
            else:
                method = (groups[0] or "GET").upper()
                path = groups[1] or "/"
                found.append({"method": method, "path": path, "file": rel_path, "line": idx})
            break
    return found


def _count_lines(source: str, ext: str) -> Tuple[int, int, int]:
    code = comment = blank = 0
    for line in source.splitlines():
        s = line.strip()
        if not s:
            blank += 1
        elif ext == ".py" and s.startswith("#"):
            comment += 1
        elif ext in (".js", ".ts", ".jsx", ".tsx", ".java", ".go", ".php", ".cs", ".rs") and (
            s.startswith("//") or s.startswith("/*") or s.startswith("*")
        ):
            comment += 1
        else:
            code += 1
    return code, comment, blank


def _detect_frameworks(file_map: Dict[str, str], rel_paths: List[str]) -> List[str]:
    frameworks: set[str] = set()
    joined = "\n".join(file_map.values()).lower()
    names = {Path(p).name.lower() for p in rel_paths}

    if "fastapi" in joined:
        frameworks.add("FastAPI")
    if "from flask" in joined or "import flask" in joined:
        frameworks.add("Flask")
    if "django" in joined or "manage.py" in names:
        frameworks.add("Django")
    if '"express"' in joined or "require('express')" in joined or 'from "express"' in joined or "from 'express'" in joined:
        frameworks.add("Express.js")
    if "@nestjs/" in joined:
        frameworks.add("NestJS")
    if '"next"' in joined and ("next.config.js" in names or "next.config.mjs" in names or "next.config.ts" in names):
        frameworks.add("Next.js")
    if "spring-boot" in joined or "@springbootapplication" in joined or "@restcontroller" in joined:
        frameworks.add("Spring Boot")
    if "github.com/gin-gonic/gin" in joined:
        frameworks.add("Go Gin")
    if "laravel/framework" in joined or "artisan" in names:
        frameworks.add("Laravel")
    if '"fastify"' in joined:
        frameworks.add("Fastify")
    if "mongoose" in joined or "pymongo" in joined or "mongodb" in joined:
        frameworks.add("MongoDB")
    if "sqlalchemy" in joined or "psycopg" in joined or "sequelize" in joined or "prisma" in joined:
        frameworks.add("SQL / ORM")
    if "redis" in joined or "bullmq" in joined:
        frameworks.add("Redis")
    return sorted(frameworks)


def _audit_dependencies(root: Path, rel_paths: List[str]) -> Dict[str, Any]:
    deps: List[Dict[str, str]] = []
    issues: List[Dict[str, Any]] = []

    for rel in rel_paths:
        name = Path(rel).name.lower()
        fp = root / rel
        if name == "package.json":
            try:
                data = json.loads(fp.read_text(encoding="utf-8", errors="ignore"))
                for section in ("dependencies", "devDependencies"):
                    for pkg, ver in (data.get(section) or {}).items():
                        deps.append({"ecosystem": "npm", "name": pkg, "version": str(ver), "file": rel, "type": section})
                        if pkg.lower() in RISKY_DEPS:
                            min_v, note = RISKY_DEPS[pkg.lower()]
                            if str(ver).strip() in ("*", "latest") or _parse_version_tuple(str(ver)) < _parse_version_tuple(min_v):
                                issues.append({
                                    "ecosystem": "npm",
                                    "package": pkg,
                                    "version": str(ver),
                                    "severity": "medium" if pkg.lower() != "lodash" else "high",
                                    "file": rel,
                                    "message": note,
                                })
            except Exception:
                pass

        elif name == "requirements.txt":
            try:
                for line in fp.read_text(encoding="utf-8", errors="ignore").splitlines():
                    s = line.strip()
                    if not s or s.startswith("#") or s.startswith("-"):
                        continue
                    m = re.match(r"^([A-Za-z0-9_.\-]+)\s*([=<>!~]+)?\s*([^\s;#]+)?", s)
                    if not m:
                        continue
                    pkg, op, ver = m.group(1), m.group(2) or "", m.group(3) or "unpinned"
                    deps.append({"ecosystem": "pip", "name": pkg, "version": f"{op}{ver}" if op else "unpinned", "file": rel, "type": "runtime"})
                    if not op:
                        issues.append({
                            "ecosystem": "pip",
                            "package": pkg,
                            "version": "unpinned",
                            "severity": "low",
                            "file": rel,
                            "message": f"Unpinned dependency '{pkg}'; pin a version for reproducible builds.",
                        })
                    elif pkg.lower() in RISKY_DEPS:
                        min_v, note = RISKY_DEPS[pkg.lower()]
                        if _parse_version_tuple(ver) < _parse_version_tuple(min_v):
                            issues.append({
                                "ecosystem": "pip",
                                "package": pkg,
                                "version": ver,
                                "severity": "medium",
                                "file": rel,
                                "message": note,
                            })
            except Exception:
                pass

        elif name == "pyproject.toml":
            try:
                data = tomllib.loads(fp.read_text(encoding="utf-8", errors="ignore"))
                for item in (data.get("project") or {}).get("dependencies", []) or []:
                    deps.append({"ecosystem": "pip", "name": str(item), "version": "spec", "file": rel, "type": "runtime"})
            except Exception:
                pass

        elif name == "pom.xml":
            try:
                tree = ET.fromstring(fp.read_text(encoding="utf-8", errors="ignore"))
                ns = {"m": "http://maven.apache.org/POM/4.0.0"}
                for dep in tree.findall(".//m:dependency", ns) or tree.findall(".//dependency"):
                    gid = (dep.findtext("m:groupId", default="", namespaces=ns) or dep.findtext("groupId", default="")).strip()
                    aid = (dep.findtext("m:artifactId", default="", namespaces=ns) or dep.findtext("artifactId", default="")).strip()
                    ver = (dep.findtext("m:version", default="", namespaces=ns) or dep.findtext("version", default="managed")).strip()
                    if aid:
                        deps.append({"ecosystem": "maven", "name": f"{gid}:{aid}", "version": ver, "file": rel, "type": "runtime"})
            except Exception:
                pass

        elif name == "go.mod":
            try:
                for line in fp.read_text(encoding="utf-8", errors="ignore").splitlines():
                    m = re.match(r"^\s*([a-zA-Z0-9._\-/]+)\s+(v[0-9]+\.[0-9]+\.[0-9]+[^\s]*)", line)
                    if m and not line.strip().startswith("module"):
                        deps.append({"ecosystem": "go", "name": m.group(1), "version": m.group(2), "file": rel, "type": "runtime"})
            except Exception:
                pass

        elif name == "composer.json":
            try:
                data = json.loads(fp.read_text(encoding="utf-8", errors="ignore"))
                for pkg, ver in (data.get("require") or {}).items():
                    deps.append({"ecosystem": "composer", "name": pkg, "version": str(ver), "file": rel, "type": "runtime"})
            except Exception:
                pass

    return {"total": len(deps), "items": deps[:200], "issues": issues[:80]}


def _build_folder_tree(rel_paths: List[str], limit: int = 120) -> List[str]:
    return sorted(rel_paths)[:limit]


def _evaluate_architecture(rel_paths: List[str], routes: List[Dict], imports_by_file: Dict[str, List[str]]) -> Dict[str, Any]:
    lower_paths = [p.lower() for p in rel_paths]
    has_routes = any(any(k in p for k in ("route", "controller", "api/", "handler", "endpoint")) for p in lower_paths)
    has_services = any(any(k in p for k in ("service", "usecase", "logic")) for p in lower_paths)
    has_models = any(any(k in p for k in ("model", "schema", "entity", "repo")) for p in lower_paths)
    has_middleware = any("middleware" in p for p in lower_paths)
    has_config = any(any(k in p for k in ("config", "settings", ".env.example")) for p in lower_paths)
    has_tests = any(any(k in p for k in ("test", "spec", "__tests__")) for p in lower_paths)
    has_docker = any("dockerfile" in p or "docker-compose" in p for p in lower_paths)
    has_readme = any(Path(p).name.lower().startswith("readme") for p in rel_paths)
    has_health = any("/health" in r["path"].lower() for r in routes)

    top_dirs = Counter(p.split("/")[0] if "/" in p else "<root>" for p in rel_paths)
    layers = [
        {"name": "Routes / Controllers", "present": has_routes},
        {"name": "Services / Business Logic", "present": has_services},
        {"name": "Models / Schemas", "present": has_models},
        {"name": "Middleware", "present": has_middleware},
        {"name": "Configuration", "present": has_config},
        {"name": "Automated Tests", "present": has_tests},
        {"name": "Docker Setup", "present": has_docker},
        {"name": "Health Check Endpoint", "present": has_health},
    ]

    score = 50
    for lyr in layers:
        if lyr["present"]:
            score += 6
    if has_readme:
        score += 2
    if len(top_dirs) > 12:
        score -= 8
    score = max(20, min(100, score))

    suggestions = []
    if not has_services:
        suggestions.append("Separate business logic from route handlers into a dedicated `services/` layer.")
    if not has_tests:
        suggestions.append("Add automated unit and API integration tests (`pytest` / `jest` / `vitest`).")
    if not has_health:
        suggestions.append("Expose a `/health` endpoint for Docker, Kubernetes, and uptime monitoring.")
    if not has_docker:
        suggestions.append("Add a `Dockerfile` and `docker-compose.yml` for reproducible deployments.")
    if not has_config:
        suggestions.append("Add a centralized config module and `.env.example` template.")

    return {
        "score": score,
        "layers": layers,
        "top_directories": [{"name": k, "file_count": v} for k, v in top_dirs.most_common(12)],
        "avg_imports_per_file": round(
            sum(len(v) for v in imports_by_file.values()) / max(len(imports_by_file), 1), 2
        ),
        "suggestions": suggestions,
    }


def _grade(score: int) -> str:
    if score >= 90:
        return "A"
    if score >= 80:
        return "B"
    if score >= 70:
        return "C"
    if score >= 55:
        return "D"
    return "F"


async def _generate_ai_evaluation(summary: Dict[str, Any], budget: float = 5.0) -> Dict[str, Any]:
    system_prompt = (
        "You are a senior backend software architect. You receive MEASURED static analysis metrics "
        "(do NOT invent file names or vulnerabilities). Return valid JSON with keys: "
        '"executive_summary" (2-3 sentences), '
        '"strengths" (list of 2-4 concise strings), '
        '"weaknesses" (list of 2-4 concise strings grounded in the metrics), '
        '"prioritized_actions" (list of 4-6 objects with keys "priority" (P1/P2/P3), "area", "action", "impact"), '
        '"architecture_notes" (1-2 sentences).'
    )
    user_prompt = json.dumps(summary, indent=2)
    reviews = await orchestrator.evaluate_pool(system_prompt, user_prompt, max(0.2, budget))
    successful = [review for review in reviews if review.get("ok")]
    resp = successful[0] if successful else {"ok": False}
    pool_summary = []
    for review in reviews:
        entry = {"slot_id": review["slot_id"], "focus": review["focus"],
                 "status": "completed" if review.get("ok") else "unavailable",
                 "latency_ms": review.get("latency_ms", 0)}
        if review.get("ok"):
            match = re.search(r"\{[\s\S]*\}", review.get("content", ""))
            if match:
                try:
                    parsed_review = json.loads(match.group(0))
                    items = parsed_review.get("prioritized_actions", [])
                    entry["actions"] = [
                        {key: str(item.get(key, ""))[:400] for key in ("priority", "area", "action", "impact")}
                        for item in items[:4] if isinstance(item, dict)
                    ] if isinstance(items, list) else []
                except (ValueError, TypeError, AttributeError):
                    entry["actions"] = []
        pool_summary.append(entry)
    if resp["ok"]:
        raw = resp["content"].strip()
        # Extract JSON block if wrapped in markdown fences
        m = re.search(r"\{[\s\S]*\}", raw)
        if m:
            try:
                parsed = json.loads(m.group(0))
                return {
                    "mode": "ai",
                    "provider_id": resp["provider_id"],
                    "provider": resp["provider"],
                    "model": resp["model"],
                    "latency_ms": resp["latency_ms"],
                    "executive_summary": str(parsed.get("executive_summary", ""))[:1500],
                    "strengths": [str(x)[:400] for x in parsed.get("strengths", [])[:6]]
                        if isinstance(parsed.get("strengths"), list) else [],
                    "weaknesses": [str(x)[:400] for x in parsed.get("weaknesses", [])[:6]]
                        if isinstance(parsed.get("weaknesses"), list) else [],
                    "prioritized_actions": [
                        {key: str(item.get(key, ""))[:400] for key in ("priority", "area", "action", "impact")}
                        for item in parsed.get("prioritized_actions", [])[:6] if isinstance(item, dict)
                    ] if isinstance(parsed.get("prioritized_actions"), list) else [],
                    "architecture_notes": str(parsed.get("architecture_notes", ""))[:1000],
                    "provider_reviews": pool_summary,
                }
            except Exception:
                pass
        return {
            "mode": "ai",
            "provider_reviews": pool_summary,
            "provider_id": resp["provider_id"],
            "provider": resp["provider"],
            "model": resp["model"],
            "latency_ms": resp["latency_ms"],
            "executive_summary": raw[:600],
            "strengths": [],
            "prioritized_actions": [],
            "architecture_notes": "",
        }

    # Deterministic expert evaluation fallback when no AI provider is currently reachable
    sec = summary["category_scores"]["security"]
    qual = summary["category_scores"]["code_quality"]
    comp = summary["category_scores"]["complexity"]
    arch = summary["category_scores"]["architecture"]
    perf = summary["category_scores"]["performance"]
    deps = summary["category_scores"]["dependencies"]

    actions = []
    if summary["severity_counts"].get("critical", 0) > 0:
        actions.append({
            "priority": "P1",
            "area": "Security",
            "action": f"Remediate {summary['severity_counts']['critical']} critical finding(s) (hardcoded secrets / injection risks) before deployment.",
            "impact": "Eliminates immediate exploit and credential exposure risk.",
        })
    if summary["severity_counts"].get("high", 0) > 0:
        actions.append({
            "priority": "P1",
            "area": "Security",
            "action": f"Resolve {summary['severity_counts']['high']} high-severity issue(s) identified by static scanning.",
            "impact": "Significantly hardens input handling and runtime safety.",
        })
    if comp < 75:
        actions.append({
            "priority": "P2",
            "area": "Complexity",
            "action": "Refactor top cyclomatic complexity hotspots into smaller single-responsibility helpers.",
            "impact": "Improves readability, testability, and defect rate.",
        })
    if perf < 85:
        actions.append({
            "priority": "P2",
            "area": "Performance",
            "action": "Replace synchronous/blocking calls, add HTTP timeouts, and paginate unbounded queries.",
            "impact": "Prevents thread/event-loop saturation under load.",
        })
    if arch < 80:
        actions.append({
            "priority": "P2",
            "area": "Architecture",
            "action": "Introduce clearer separation (routes -> services -> models) and add automated tests + /health endpoint.",
            "impact": "Simplifies onboarding, deployment, and future migrations.",
        })
    if deps < 85:
        actions.append({
            "priority": "P3",
            "area": "Dependencies",
            "action": "Upgrade flagged packages and pin dependency versions in lockfiles.",
            "impact": "Reduces supply-chain vulnerabilities and build drift.",
        })
    if not actions:
        actions.append({
            "priority": "P3",
            "area": "Quality",
            "action": "Maintain current standards by adding CI linting, SAST (Semgrep), and coverage gates.",
            "impact": "Prevents quality regressions as the codebase grows.",
        })

    strengths = []
    if sec >= 85:
        strengths.append("Strong baseline security posture with minimal risky patterns.")
    if qual >= 80:
        strengths.append("Healthy code maintainability and manageable file sizes.")
    if arch >= 75:
        strengths.append("Recognizable backend project layout and layer organization.")
    if summary.get("route_count", 0) > 0:
        strengths.append(f"Detected {summary['route_count']} structured API endpoint(s).")
    if not strengths:
        strengths.append("Compact, analyzable backend codebase ready for targeted hardening.")

    return {
        "mode": "deterministic-fallback",
        "provider_reviews": pool_summary,
        "provider_id": None,
        "provider": None,
        "model": None,
        "latency_ms": 0,
        "notice": "No AI review completed within the available budget. Check provider settings and connectivity. Showing rule-based architect evaluation generated from static metrics.",
        "executive_summary": (
            f"Overall backend health score is {summary['overall_score']}/100 (Grade {summary['grade']}) across "
            f"{summary['total_files']} files and {summary['total_loc']} lines of code. "
            f"Detected frameworks: {', '.join(summary['frameworks']) or 'Generic / undetected'}. "
            f"Priority focus should be on the lowest-scoring area(s) and high/critical static findings."
        ),
        "strengths": strengths,
        "prioritized_actions": actions[:6],
        "architecture_notes": (
            "Consider containerizing with Docker Compose and enforcing automated Semgrep/ESLint checks in CI."
        ),
    }


async def analyze_project_zip(
    zip_path: str | Path,
    job_id: str,
    progress_cb: ProgressCB = None,
) -> Dict[str, Any]:
    started = time.perf_counter()
    deadline = time.monotonic() + PROCESSING_BUDGET_SECONDS
    workspace = TMP_DIR / f"analyze_{job_id}"

    async def emit(pct: int, stage: str, message: str) -> None:
        if progress_cb:
            await progress_cb(pct, stage, message)

    try:
        await emit(8, "extracting", "Safely extracting archive (zip-slip & size checks)...")
        extract = safe_extract_zip(zip_path, workspace, max_files=MAX_ANALYZE_FILES)
        files = extract["files"]
        rel_paths = [f["rel_path"] for f in files]
        dest_root = Path(extract["dest_dir"])

        await emit(25, "discovery", f"Classifying {len(files)} discovered files...")

        lang_counts: Counter = Counter()
        lang_loc: Counter = Counter()
        total_loc = total_comments = total_blank = 0
        code_files = 0
        parse_errors: List[Dict[str, str]] = []

        findings: List[Dict[str, Any]] = []
        hotspots: List[Dict[str, Any]] = []
        routes: List[Dict[str, str]] = []
        imports_by_file: Dict[str, List[str]] = {}
        file_samples: Dict[str, str] = {}
        all_functions: List[Dict[str, Any]] = []
        file_metrics = []
        extended = ExtendedAnalysis()
        largest_files: List[Dict[str, Any]] = []
        scanned = 0
        tree_results = Counter()
        scanned_files = []
        incomplete = False

        await emit(45, "static_analysis", "Running AST, complexity, security & performance scanners...")

        for idx, finfo in enumerate(files):
            if time.monotonic() >= deadline - 1:
                incomplete = True
                break
            if idx % 100 == 0:
                await asyncio.sleep(0)
            scanned += 1
            rel = finfo["rel_path"]
            ext = finfo["ext"]
            abs_p = Path(finfo["abs_path"])
            if finfo["is_binary"]:
                continue

            lang = EXT_LANG_MAP.get(ext, "Other")
            lang_counts[lang] += 1

            try:
                raw = abs_p.read_bytes()
                if b"\x00" in raw[:2048]:
                    continue
                content = raw.decode("utf-8", errors="ignore")
            except OSError:
                continue

            # Keep manifest/entry files for framework detection
            if Path(rel).name.lower() in (
                "package.json", "requirements.txt", "pyproject.toml", "pom.xml", "go.mod", "composer.json"
            ) or len(file_samples) < 60:
                file_samples[rel] = content[:4000]

            code, comment, blank = _count_lines(content, ext)
            total_loc += code
            total_comments += comment
            total_blank += blank
            lang_loc[lang] += code

            largest_files.append({"file": rel, "loc": code, "bytes": finfo["size"], "language": lang})

            if lang not in CODE_LANGS:
                continue
            code_files += 1
            scanned_files.append(finfo)
            tree = tree_sitter_check(content, ext)
            tree_results[tree["status"]] += 1
            if tree.get("has_errors"):
                tree_results["syntax_errors"] += 1

            # Routes
            routes.extend(_extract_routes(content, rel))

            # AST / complexity
            if ext == ".py":
                metrics = _python_ast_metrics(content, rel)
            else:
                metrics = _generic_complexity_metrics(content, rel, lang)

            if metrics["parse_error"]:
                parse_errors.append({"file": rel, "error": metrics["parse_error"]})
                findings.append({
                    "category": "code_quality",
                    "severity": "medium",
                    "title": "Python Syntax Error",
                    "file": rel,
                    "line": 1,
                    "snippet": metrics["parse_error"],
                    "recommendation": "Fix syntax error so the module parses and executes cleanly.",
                    "rule": "AST-SYNTAX",
                })

            imports_by_file[rel] = metrics["imports"]
            all_functions.extend(metrics["functions"])
            hotspots.extend(metrics["hotspots"])
            functions = metrics["functions"]
            file_metrics.append({
                "file": rel, "language": lang, "loc": code, "functions": len(functions),
                "avg_complexity": round(sum(f["complexity"] for f in functions) / max(len(functions), 1), 2),
                "max_complexity": max((f["complexity"] for f in functions), default=0),
                "imports": len(metrics["imports"]),
            })
            findings.extend(extended.inspect(content, rel, ext))
            for function in sorted(functions, key=lambda f: f["complexity"], reverse=True)[:3]:
                if function["complexity"] >= 10 or function["length"] > 60:
                    findings.append({
                        "category": "code_quality", "severity": "low",
                        "title": f"Complex or long function: {function['name']}",
                        "file": rel, "line": function["line"], "snippet": "",
                        "recommendation": "Extract focused helpers and add tests for branching behavior.",
                        "rule": "FUNCTION-MAINTAINABILITY",
                    })

            for blk in metrics["async_blocking"]:
                findings.append({
                    "category": "performance",
                    "severity": "high",
                    "title": f"Blocking call '{blk['call']}' inside async function '{blk['function']}'",
                    "file": rel,
                    "line": blk["line"],
                    "snippet": blk["call"],
                    "recommendation": "Replace with async equivalent (e.g., httpx.AsyncClient or asyncio.sleep).",
                    "rule": "ASYNC-BLOCK",
                })

            # Security & performance line scan
            lines = content.splitlines()
            is_test_file = any(k in rel.lower() for k in ("test_", "_test.", ".spec.", ".test.", "/tests/"))
            for line_no, line in enumerate(lines, start=1):
                if len(line) > 500:
                    continue
                for pat, sev, title, cwe, rec, scope in SECURITY_RULES:
                    if scope == "py" and ext != ".py":
                        continue
                    if scope == "js" and ext not in (".js", ".jsx", ".ts", ".tsx"):
                        continue
                    if scope == "pyjs" and ext not in (".py", ".js", ".jsx", ".ts", ".tsx"):
                        continue
                    if is_test_file and title == "Hardcoded Secret":
                        continue
                    if pat.search(line):
                        findings.append({
                            "category": "security",
                            "severity": sev,
                            "title": title,
                            "cwe": cwe,
                            "file": rel,
                            "line": line_no,
                            "snippet": "[redacted]" if title == "Hardcoded Secret" else line.strip()[:140],
                            "recommendation": rec,
                            "rule": cwe,
                        })
                        break

                for pat, sev, title, rec in PERF_RULES:
                    if pat.search(line):
                        findings.append({
                            "category": "performance",
                            "severity": sev,
                            "title": title,
                            "file": rel,
                            "line": line_no,
                            "snippet": line.strip()[:140],
                            "recommendation": rec,
                            "rule": "PERF",
                        })
                        break

            # Maintainability checks on long files
            if code > 450:
                findings.append({
                    "category": "code_quality",
                    "severity": "low",
                    "title": f"Large source file ({code} LOC)",
                    "file": rel,
                    "line": 1,
                    "snippet": f"{code} lines of code",
                    "recommendation": "Split large modules into smaller, focused files for maintainability.",
                    "rule": "FILE-SIZE",
                })

            if idx > 0 and idx % 250 == 0:
                await emit(45 + int(25 * (idx / max(len(files), 1))), "static_analysis", f"Scanned {idx}/{len(files)} files...")

        remaining = max(0.0, deadline - time.monotonic() - 8)
        if remaining >= 1:
            tool_results = await run_static_tools(scanned_files, min(8.0, remaining))
        else:
            tool_results = {name: {"status": "budget_exhausted", "findings": []}
                            for name in ("eslint", "pylint", "bandit", "semgrep")}
        for name, result in tool_results.items():
            for item in result["findings"]:
                findings.append({"category": "security" if name in ("bandit", "semgrep") else "code_quality",
                                 "severity": "medium", "title": item["title"], "file": item["file"],
                                 "line": item["line"], "snippet": "", "rule": item["rule"] or name,
                                 "recommendation": f"Review the {name} finding in context."})

        # Deduplicate noisy findings & cap list size
        findings_sorted = sorted(
            findings,
            key=lambda f: {"critical": 0, "high": 1, "medium": 2, "low": 3}.get(f["severity"], 4),
        )
        severity_counts = Counter(f["severity"] for f in findings_sorted)
        category_counts = Counter(f["category"] for f in findings_sorted)

        await emit(74, "dependencies", "Auditing dependencies and architecture layers...")
        frameworks = _detect_frameworks(file_samples, rel_paths)
        deps_report = _audit_dependencies(dest_root, rel_paths)
        arch_report = _evaluate_architecture(rel_paths, routes, imports_by_file)
        arch_report["relationships"] = module_relationships(imports_by_file)
        extended_report = extended.report()
        suggestions = []
        seen_rules = set()
        for finding in findings_sorted:
            rule = finding.get("rule", finding["title"])
            if rule not in seen_rules:
                seen_rules.add(rule)
                suggestions.append({"area": finding["category"], "severity": finding["severity"],
                                    "action": finding["recommendation"], "rule": rule})
            if len(suggestions) >= 20:
                break
        if extended.duplicate_count:
            suggestions.append({"area": "code_quality", "severity": "low", "rule": "DUPLICATION",
                                "action": "Review matching blocks and extract shared behavior where appropriate."})

        # Compute measurable category scores (0-100)
        sec_penalty = sum(
            {"critical": 18, "high": 8, "medium": 4, "low": 1}.get(f["severity"], 1)
            for f in findings_sorted if f["category"] == "security"
        )
        security_score = max(15, 100 - min(sec_penalty, 85))

        avg_cc = (
            sum(f["complexity"] for f in all_functions) / max(len(all_functions), 1)
            if all_functions
            else 1.0
        )
        max_cc = max((f["complexity"] for f in all_functions), default=1)
        complexity_score = max(20, min(100, round(100 - max(0, avg_cc - 2.5) * 6 - len(hotspots) * 2.5)))

        comment_ratio = total_comments / max(total_loc + total_comments, 1)
        long_file_penalty = sum(1 for f in largest_files if f["loc"] > 450) * 3
        duplicate_penalty = min(12, extended.duplicate_count)
        standards_penalty = min(12, sum(1 for f in findings_sorted if f["category"] in ("code_quality", "bug")))
        quality_score = max(
            25,
            min(
                100,
                round(88 + (6 if 0.05 <= comment_ratio <= 0.35 else -2) - long_file_penalty - len(parse_errors) * 8 - duplicate_penalty - standards_penalty - (100 - complexity_score) * 0.18),
            ),
        )

        perf_penalty = sum(
            {"high": 10, "medium": 5, "low": 2}.get(f["severity"], 2)
            for f in findings_sorted
            if f["category"] == "performance"
        )
        performance_score = max(25, 100 - min(perf_penalty, 75))

        dep_penalty = sum(
            {"high": 12, "medium": 6, "low": 2}.get(i["severity"], 2) for i in deps_report["issues"]
        )
        dependency_score = max(30, 100 - min(dep_penalty, 70))

        architecture_score = arch_report["score"]

        overall_score = round(
            security_score * 0.25
            + quality_score * 0.20
            + complexity_score * 0.15
            + architecture_score * 0.15
            + performance_score * 0.15
            + dependency_score * 0.10
        )
        grade = _grade(overall_score)

        category_scores = {
            "code_quality": quality_score,
            "security": security_score,
            "complexity": complexity_score,
            "architecture": architecture_score,
            "performance": performance_score,
            "dependencies": dependency_score,
        }

        await emit(86, "ai_evaluation", "Generating contextual evaluation via AI orchestrator...")
        ai_summary_input = {
            "overall_score": overall_score,
            "grade": grade,
            "total_files": len(files),
            "code_files": code_files,
            "total_loc": total_loc,
            "languages": dict(lang_counts.most_common(8)),
            "frameworks": frameworks,
            "route_count": len(routes),
            "category_scores": category_scores,
            "severity_counts": dict(severity_counts),
            "top_findings": [
                {"category": f["category"], "severity": f["severity"], "title": f["title"], "file": f["file"]}
                for f in findings_sorted[:10]
            ],
            "architecture_missing": [l["name"] for l in arch_report["layers"] if not l["present"]],
            "dependency_issues_count": len(deps_report["issues"]),
            "avg_cyclomatic_complexity": round(avg_cc, 2),
            "max_cyclomatic_complexity": max_cc,
        }
        ai_evaluation = await _generate_ai_evaluation(ai_summary_input, min(8.0, max(0.2, deadline - time.monotonic() - 1)))
        if not ai_evaluation.get("weaknesses"):
            weakest = sorted(category_scores.items(), key=lambda item: item[1])[:3]
            ai_evaluation["weaknesses"] = [
                f"{name.replace('_', ' ').title()} scored {score}/100; review the related findings."
                for name, score in weakest if score < 85
            ]

        await emit(96, "finalizing", "Assembling report and cleaning up temporary workspace...")
        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)

        languages_list = [
            {
                "name": name,
                "files": count,
                "loc": lang_loc.get(name, 0),
                "percentage": round(count * 100 / max(sum(lang_counts.values()), 1), 1),
            }
            for name, count in lang_counts.most_common(12)
        ]

        return {
            "job_id": job_id,
            "analyzed_at": time.time(),
            "duration_ms": elapsed_ms,
            "overall_score": overall_score,
            "grade": grade,
            "category_scores": category_scores,
            "summary": {
                "total_files": len(files),
                "code_files": code_files,
                "total_loc": total_loc,
                "total_comments": total_comments,
                "total_blank": total_blank,
                "comment_ratio_pct": round(comment_ratio * 100, 1),
                "total_functions": len(all_functions),
                "avg_complexity": round(avg_cc, 2),
                "max_complexity": max_cc,
                "route_count": len(routes),
                "dependency_count": deps_report["total"],
                "finding_count": len(findings_sorted),
                "parse_error_count": len(parse_errors),
                "severity_counts": {
                    "critical": severity_counts["critical"],
                    "high": severity_counts["high"],
                    "medium": severity_counts["medium"],
                    "low": severity_counts["low"],
                },
                "category_counts": dict(category_counts),
            },
            "coverage": {"visited_files": scanned, "total_files": len(files), "partial": incomplete},
            "static_tools": {"tree_sitter": dict(tree_results), **tool_results},
            "extract_stats": extract["stats"],
            "languages": languages_list,
            "frameworks": frameworks,
            "routes": routes[:150],
            "complexity_hotspots": sorted(hotspots, key=lambda h: h["complexity"], reverse=True)[:40],
            "largest_files": sorted(largest_files, key=lambda x: x["loc"], reverse=True)[:20],
            "findings": findings_sorted[:2000],
            "findings_truncated": len(findings_sorted) > 2000,
            "file_metrics": sorted(file_metrics, key=lambda f: (-f["max_complexity"], -f["loc"])),
            "extended_analysis": extended_report,
            "improvement_suggestions": suggestions,
            "dependencies": deps_report,
            "architecture": arch_report,
            "folder_structure": _build_folder_tree(rel_paths, 120),
            "parse_errors": parse_errors[:30],
            "ai_evaluation": ai_evaluation,
        }
    finally:
        cleanup_directory(workspace)
