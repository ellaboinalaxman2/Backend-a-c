"""Bounded, non-executing checks used by the analyzer."""
import ast
import hashlib
import posixpath
import re
from collections import Counter


class ExtendedAnalysis:
    def __init__(self):
        self.blocks = {}
        self.duplicates = []
        self.duplicate_count = 0
        self.block_count = 0
        self.block_limit = 100_000
        self.ai_signals = Counter()
        self.ai_examples = []

    def inspect(self, source, path, ext):
        findings = []

        def add(line, title, recommendation, rule, category="code_quality"):
            if len(findings) < 30:
                findings.append({"category": category, "severity": "low", "title": title,
                                 "file": path, "line": line, "snippet": "",
                                 "recommendation": recommendation, "rule": rule})

        if ext == ".py":
            try:
                tree = ast.parse(source)
                for node in ast.walk(tree):
                    if isinstance(node, ast.ExceptHandler) and node.type is None:
                        add(node.lineno, "Bare except handler", "Catch specific exceptions and preserve error context.", "BARE-EXCEPT", "bug")
                    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                        for default in node.args.defaults + node.args.kw_defaults:
                            if isinstance(default, (ast.List, ast.Dict, ast.Set)):
                                add(node.lineno, "Mutable default argument", "Use None as the default and create a new collection inside the function.", "MUTABLE-DEFAULT", "bug")
                    if isinstance(node, ast.Compare) and any(isinstance(x, ast.Constant) and x.value is None for x in node.comparators):
                        if any(isinstance(op, (ast.Eq, ast.NotEq)) for op in node.ops):
                            add(node.lineno, "Equality comparison with None", "Use is None or is not None.", "NONE-COMPARISON", "bug")
            except (SyntaxError, ValueError, RecursionError):
                pass

        normalized = []
        for line_no, line in enumerate(source.splitlines(), 1):
            stripped = line.strip()
            if not stripped or stripped.startswith(("#", "//", "/*", "*")):
                continue
            if len(stripped) <= 500:
                normalized.append((line_no, re.sub(r"\s+", " ", stripped)))
            if ext in (".js", ".jsx", ".ts", ".tsx") and len(stripped) < 500:
                if re.search(r"catch\s*\([^)]*\)\s*\{\s*\}", stripped):
                    add(line_no, "Empty catch block", "Handle or explicitly document the ignored error.", "EMPTY-CATCH", "bug")
                if re.search(r"\bif\s*\(\s*\w+\s*=(?!=)", stripped):
                    add(line_no, "Assignment in condition", "Check whether a comparison was intended.", "CONDITIONAL-ASSIGNMENT", "bug")

        for start in range(0, len(normalized) - 4, 5):
            if self.block_count >= self.block_limit:
                break
            chunk = normalized[start:start + 5]
            # Ignore blocks consisting primarily of punctuation.
            if sum(bool(re.search(r"[A-Za-z0-9_]", value)) for _, value in chunk) < 3:
                continue
            digest = hashlib.blake2b("\n".join(v for _, v in chunk).encode(), digest_size=16).digest()
            self.block_count += 1
            if digest in self.blocks:
                first = self.blocks[digest]
                self.duplicate_count += 1
                if len(self.duplicates) < 100:
                    self.duplicates.append({"file": path, "line": chunk[0][0],
                                            "matches_file": first[0], "matches_line": first[1], "lines": 5})
            else:
                self.blocks[digest] = (path, chunk[0][0])

        # Explicit self-references are weak signals and cannot establish authorship.
        marker = re.search(r"\bas an ai (?:language )?model\b|\bgenerated (?:by|with) (?:chatgpt|github copilot|claude)\b", source, re.I)
        if marker:
            self.ai_signals["files_with_explicit_markers"] += 1
            if len(self.ai_examples) < 30:
                self.ai_examples.append({"file": path, "line": source.count("\n", 0, marker.start()) + 1})
        return findings

    def report(self):
        return {
            "duplication": {"matching_blocks": self.duplicate_count, "sampled_blocks": self.block_count,
                            "block_lines": 5, "block_limit": self.block_limit,
                            "limit_reached": self.block_count >= self.block_limit, "examples": self.duplicates},
            "ai_code_signals": {"assessment": "Possible AI-assisted patterns" if self.ai_examples else "Inconclusive",
                                "confidence": "Low", "signals": dict(self.ai_signals), "examples": self.ai_examples,
                                "note": "Explicit markers are weak signals. Code authorship or a reliable probability cannot be inferred from source patterns."},
        }


def module_relationships(imports_by_file):
    paths = set(imports_by_file)
    python_modules = {}
    suffixes = {}
    for path in sorted(paths):
        if path.endswith(".py"):
            module = path[:-3].replace("/", ".")
            if module.endswith(".__init__"):
                module = module[:-9]
            python_modules[module] = path
            parts = module.split(".")
            for i in range(1, len(parts)):
                suffix = ".".join(parts[i:])
                suffixes[suffix] = path if suffix not in suffixes else None
    edges = []
    count = unresolved = 0
    for path, imports in imports_by_file.items():
        for name in imports:
            target = None
            if name.startswith(".") and not path.endswith(".py"):
                base = posixpath.normpath(posixpath.join(posixpath.dirname(path), name))
                candidates = [base] + [base + ext for ext in (".js", ".jsx", ".ts", ".tsx", ".json")] + [base + "/index" + ext for ext in (".js", ".ts", ".tsx")]
                target = next((p for p in candidates if p in paths), None)
            elif path.endswith(".py"):
                if name.startswith("."):
                    level = len(name) - len(name.lstrip("."))
                    parts = path[:-3].split("/")[:-level]
                    name = ".".join(parts + ([name[level:]] if name[level:] else []))
                target = python_modules.get(name) or suffixes.get(name)
            if target and target != path:
                count += 1
                if len(edges) < 1000:
                    edges.append({"from": path, "to": target})
            elif not target:
                unresolved += 1
    return {"total_internal_edges": count, "edges": edges, "unresolved_imports": unresolved,
            "truncated": count > len(edges)}
