"""PDF rendering for stored analyzer reports. Source code is never executed."""
import io
import re
from html import escape
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.graphics.shapes import Drawing, Rect, String
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, LongTable, TableStyle


def _font():
    for path in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf"):
        if Path(path).exists():
            if "ReportSans" not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont("ReportSans", path))
            return "ReportSans"
    return "Helvetica"


def render_report(report):
    output = io.BytesIO()
    font = _font()
    doc = SimpleDocTemplate(output, pagesize=A4, rightMargin=18*mm, leftMargin=18*mm,
                            topMargin=19*mm, bottomMargin=19*mm, title="Backend analysis report")
    styles = getSampleStyleSheet()
    body = ParagraphStyle("ReportBody", parent=styles["BodyText"], fontName=font, fontSize=9,
                          leading=14, spaceAfter=5, splitLongWords=True)
    heading = ParagraphStyle("ReportHeading", parent=body, fontSize=15, leading=20,
                             textColor=colors.HexColor("#166534"), spaceBefore=14, spaceAfter=7, keepWithNext=True)
    title = ParagraphStyle("ReportTitle", parent=heading, fontSize=24, leading=30, spaceBefore=0)
    small = ParagraphStyle("ReportSmall", parent=body, fontSize=8, leading=11)
    story = []

    def p(value, style=body):
        clean = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(value if value is not None else ""))[:3000]
        return Paragraph(escape(clean).replace("\n", "<br/>"), style)

    def section(name):
        story.append(p(name, heading))

    def line(value):
        story.append(p(value))

    def table(headers, rows, widths):
        data = [[p(h, small) for h in headers]]
        data.extend([p(v, small) for v in row] for row in rows)
        t = LongTable(data, colWidths=[doc.width*w for w in widths], repeatRows=1, hAlign="LEFT")
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#dcfce7")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEBELOW", (0, 0), (-1, 0), 0.6, colors.HexColor("#86a895")),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f5f7f6")]),
            ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ]))
        story.extend([t, Spacer(1, 5*mm)])

    story.append(p("Backend analysis report", title))
    line(f"Job {report.get('job_id', '')} | Score {report.get('overall_score', 0)}/100 | Grade {report.get('grade', '')}")
    summary = report.get("summary", {})
    line(f"{summary.get('total_files', 0)} files | {summary.get('total_loc', 0)} lines of code | "
         f"{summary.get('total_functions', 0)} functions | {summary.get('finding_count', 0)} findings")
    section("Scores and visual analytics")
    table(["Area", "Score"], [(k.replace("_", " ").title(), f"{v}/100") for k, v in report.get("category_scores", {}).items()], [.7, .3])
    counts = summary.get("severity_counts", {})
    maximum = max([int(v) for v in counts.values()] + [1])
    chart = Drawing(doc.width, 76)
    for index, severity in enumerate(("critical", "high", "medium", "low")):
        count = int(counts.get(severity, 0))
        y = 58 - index * 18
        chart.add(String(0, y, f"{severity.title()} ({count})", fontName=font, fontSize=8))
        chart.add(Rect(100, y-2, doc.width-105, 9, fillColor=colors.HexColor("#e2e8f0"), strokeColor=None))
        chart.add(Rect(100, y-2, (doc.width-105)*count/maximum, 9,
                       fillColor=colors.HexColor(("#991b1b", "#dc2626", "#d97706", "#16a34a")[index]), strokeColor=None))
    story.append(chart)
    section("Language distribution")
    table(["Language", "Files", "LOC", "Share"], [(l.get("name"), l.get("files"), l.get("loc"), f"{l.get('percentage')}%")
          for l in report.get("languages", [])], [.4, .2, .2, .2])
    section("Evaluation and recommendations")
    evaluation = report.get("ai_evaluation", {})
    line(f"Evaluation mode: {evaluation.get('mode', 'unknown')}")
    line(evaluation.get("executive_summary", ""))
    for key in ("strengths", "weaknesses"):
        line(key.title())
        for item in evaluation.get(key, []):
            line(f"- {item}")
    for action in evaluation.get("prioritized_actions", []):
        line(f"{action.get('priority')} | {action.get('area')} | {action.get('action')} {action.get('impact')}")
    line(evaluation.get("architecture_notes", ""))
    section("Improvement suggestions")
    for suggestion in report.get("improvement_suggestions", []):
        line(f"{suggestion.get('severity')} | {suggestion.get('area')} | {suggestion.get('action')}")
    extended = report.get("extended_analysis", {})
    section("Maintainability and AI code signals")
    duplication = extended.get("duplication", {})
    line(f"Duplicate blocks: {duplication.get('matching_blocks', 0)} of {duplication.get('sampled_blocks', 0)} sampled. "
         f"Block size {duplication.get('block_lines', 5)} lines. Limit reached: {duplication.get('limit_reached', False)}.")
    signals = extended.get("ai_code_signals", {})
    line(f"AI code assessment: {signals.get('assessment', 'Inconclusive')} (low confidence). {signals.get('note', '')}")
    for item in duplication.get("examples", []):
        line(f"Duplicate: {item.get('file')}:{item.get('line')} matches {item.get('matches_file')}:{item.get('matches_line')}")
    section("Architecture and module relationships")
    for layer in report.get("architecture", {}).get("layers", []):
        line(f"{layer.get('name')}: {'detected' if layer.get('present') else 'not detected'}")
    relationships = report.get("architecture", {}).get("relationships", {})
    line(f"Internal relationships: {relationships.get('total_internal_edges', 0)}. "
         f"Unresolved or external imports: {relationships.get('unresolved_imports', 0)}.")
    for edge in relationships.get("edges", []):
        line(f"{edge.get('from')} -> {edge.get('to')}")
    if relationships.get("truncated"):
        line("Relationship list limited to 1,000 edges.")
    section("Dependency security")
    line("Manifest checks use local version rules. Verify flagged packages against a current advisory database.")
    for issue in report.get("dependencies", {}).get("issues", []):
        line(f"{issue.get('severity')} | {issue.get('package')} {issue.get('version')} | {issue.get('message')}")
    section("File metrics")
    metrics = report.get("file_metrics", [])
    table(["File", "LOC", "Functions", "Max CC"], [(m.get("file"), m.get("loc"), m.get("functions"), m.get("max_complexity"))
          for m in metrics], [.55, .13, .17, .15])
    section("Findings")
    findings = report.get("findings", [])
    line(f"Showing {len(findings)} of {summary.get('finding_count', len(findings))} findings.")
    for finding in findings:
        line(f"{finding.get('severity')} | {finding.get('category')} | {finding.get('title')}")
        story.append(p(f"{finding.get('file')}:{finding.get('line')} | {finding.get('recommendation')}", small))
    section("Coverage and limitations")
    line(f"Coverage: {report.get('coverage', {})}")
    for name, value in report.get("static_tools", {}).items():
        line(f"{name}: {value.get('status', 'see metrics') if isinstance(value, dict) else value}")
    line("Static findings are candidates for review. Complexity and import resolution are estimates for some languages.")

    def footer(canvas, document):
        canvas.setFont(font, 8)
        canvas.setFillColor(colors.HexColor("#64748b"))
        canvas.drawString(18*mm, 10*mm, "Backend Intelligence | Analysis report")
        canvas.drawRightString(A4[0]-18*mm, 10*mm, f"Page {document.page}")

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()
