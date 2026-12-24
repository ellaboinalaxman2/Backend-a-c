import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import AsyncMock, patch

from app.analyzer import analyze_project_zip
from app.extended_analysis import ExtendedAnalysis, module_relationships
from app.pdf_report import render_report


class ReportTests(unittest.IsolatedAsyncioTestCase):
    def test_duplicates_and_bug_checks(self):
        checks = ExtendedAnalysis()
        source = "def example(items=[]):\n    a = 1\n    b = 2\n    c = 3\n    d = 4\n    return items\n"
        findings = checks.inspect(source, "one.py", ".py")
        checks.inspect(source, "two.py", ".py")
        self.assertTrue(any(f["rule"] == "MUTABLE-DEFAULT" for f in findings))
        self.assertEqual(checks.report()["duplication"]["matching_blocks"], 1)
        self.assertEqual(checks.report()["ai_code_signals"]["confidence"], "Low")

    def test_relationships(self):
        graph = module_relationships({"pkg/main.py": [".helper"], "pkg/helper.py": [],
                                      "web/main.js": ["./util"], "web/util.js": []})
        self.assertEqual(graph["total_internal_edges"], 2)

    async def test_full_report_and_pdf(self):
        async def tools(*args):
            return {name: {"status": "unavailable", "findings": []}
                    for name in ("eslint", "pylint", "bandit", "semgrep")}

        evaluation = {"mode": "deterministic-fallback", "executive_summary": "Review findings.",
                      "strengths": [], "prioritized_actions": []}
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "sample.zip"
            with zipfile.ZipFile(archive, "w") as z:
                z.writestr("pkg/main.py", "from .helper import run\ndef f(items=[]):\n    return run()\n")
                z.writestr("pkg/helper.py", "def run():\n    return 1\n")
            with patch("app.analyzer.run_static_tools", new=tools), patch(
                "app.analyzer._generate_ai_evaluation", new=AsyncMock(return_value=evaluation)
            ):
                report = await analyze_project_zip(archive, "an_123456789abc")
            self.assertEqual(len(report["file_metrics"]), 2)
            self.assertGreater(report["architecture"]["relationships"]["total_internal_edges"], 0)
            self.assertTrue(any(f["category"] == "bug" for f in report["findings"]))
            pdf = render_report(report)
            self.assertTrue(pdf.startswith(b"%PDF"))
            self.assertGreater(len(pdf), 1000)


if __name__ == "__main__":
    unittest.main()
