import asyncio
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import AsyncMock, patch

from app.analyzer import analyze_project_zip
from app.converter import convert_project_zip
from app.static_tools import tree_sitter_check
from app.zip_safety import safe_extract_zip, ZipSafetyError
from app.ai_orchestrator import orchestrator


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.archive = self.root / "source.zip"

    def tearDown(self):
        self.tmp.cleanup()

    def archive_files(self, files):
        with zipfile.ZipFile(self.archive, "w") as z:
            for name, content in files.items():
                z.writestr(name, content)

    def test_archive_rejects_traversal_and_duplicates(self):
        self.archive_files({"../escape.py": "pass"})
        with self.assertRaises(ZipSafetyError):
            safe_extract_zip(self.archive, self.root / "extract", 5000)
        self.archive_files({"A.py": "pass", "a.py": "pass"})
        with self.assertRaises(ZipSafetyError):
            safe_extract_zip(self.archive, self.root / "extract2", 5000)

    def test_secrets_excluded(self):
        self.archive_files({".env": "SECRET=value", "keys/private.key": "secret", "main.py": "pass"})
        result = safe_extract_zip(self.archive, self.root / "extract", 5000)
        self.assertEqual([f["rel_path"] for f in result["files"]], ["main.py"])

    def test_tree_sitter(self):
        self.assertEqual(tree_sitter_check("const x = 1;", ".js")["status"], "checked")
        self.assertTrue(tree_sitter_check("def broken(:", ".py")["has_errors"])

    def test_analysis_report(self):
        self.archive_files({"main.py": "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/health')\ndef health(): return {'ok': True}\n"})
        with patch.object(orchestrator, "generate", new=AsyncMock(return_value={"ok": False})):
            report = asyncio.run(analyze_project_zip(self.archive, "test_analysis"))
        self.assertEqual(report["summary"]["total_files"], 1)
        self.assertFalse(report["coverage"]["partial"])
        self.assertIn("eslint", report["static_tools"])
        self.assertGreaterEqual(report["summary"]["route_count"], 1)

    def test_conversion_and_manual_review(self):
        self.archive_files({"main.py": "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/health')\ndef health(): return {}\n"})
        generated = "const express = require('express');\nconst app = express();\napp.get('/health', (req,res) => res.json({ok:true}));\n"
        response = {"ok": True, "content": generated, "provider_id": "mock", "provider": "mock", "model": "test"}
        with patch.object(orchestrator, "generate", new=AsyncMock(return_value=response)):
            result = asyncio.run(convert_project_zip(self.archive, "test_conversion", "auto", "express", self.root / "out"))
        self.assertEqual(result["summary"]["converted_count"], 1)
        self.assertTrue((self.root / "out/server.js").exists())
        self.assertEqual(result["accuracy"]["matched_endpoint_count"], 1)
        with patch.object(orchestrator, "generate", new=AsyncMock(return_value={"ok": False})):
            result = asyncio.run(convert_project_zip(self.archive, "test_failed", "auto", "express", self.root / "failed"))
        self.assertEqual(result["summary"]["failed_count"], 1)
        self.assertEqual(result["accuracy"]["file_success_pct"], 0)
        self.assertTrue((self.root / "failed/_migration_sources/main.py").exists())

    def test_provider_slots(self):
        self.assertGreaterEqual(len(orchestrator.slots), 12)
        self.assertEqual(sum(s.provider == "deepseek" for s in orchestrator.slots), 3)


if __name__ == "__main__":
    unittest.main()
