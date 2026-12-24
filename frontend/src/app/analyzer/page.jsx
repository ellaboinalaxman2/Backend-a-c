"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "@/lib/navigation";
import {
  ScanSearch,
  UploadCloud,
  FileArchive,
  Download,
  AlertTriangle,
  Sparkles,
  CheckCircle2,
  XCircle,
  Shield,
  RotateCcw,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import ProgressPanel from "@/components/ProgressPanel";
import ProjectPicker from "@/components/ProjectPicker";
import { AnalysisAnalytics, ReportTable } from "@/components/AnalysisAnalytics";
import { useProjectInput } from "@/lib/projectInput";
import {
  getAnalyzerReport,
  getAnalyzerReportDownloadUrl,
  getAnalyzerPdfDownloadUrl,
  uploadAnalyzerZip,
} from "@/lib/api";

function scoreColor(score) {
  if (score >= 80) return "#16a34a";
  if (score >= 65) return "#d97706";
  return "#dc2626";
}

function AnalyzerContent() {
  const searchParams = useSearchParams();
  const initialJobId = searchParams.get("jobId");

  const projectInput = useProjectInput(5000);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [activeJobId, setActiveJobId] = useState(null);
  const [report, setReport] = useState(null);
  const [jobMeta, setJobMeta] = useState(null);
  const [tab, setTab] = useState("findings");
  const [sevFilter, setSevFilter] = useState("all");
  const [catFilter, setCatFilter] = useState("all");
  const [findingPage, setFindingPage] = useState(0);

  const loadReport = useCallback(async (jobId) => {
    try {
      const res = await getAnalyzerReport(jobId);
      setJobMeta(res.job);
      if (res.report) {
        setReport(res.report);
        setActiveJobId(null);
      } else if (res.job?.status === "processing" || res.job?.status === "queued") {
        setActiveJobId(jobId);
      } else if (res.job?.status === "failed") {
        setError(res.job.error || "Analysis failed");
      }
    } catch (err) {
      setError(err.response?.data?.error || err.message || "Failed to load report");
    }
  }, []);

  useEffect(() => {
    if (initialJobId) {
      loadReport(initialJobId);
    }
  }, [initialJobId, loadReport]);

  const startAnalysis = async () => {
    if (!projectInput.project) return;
    setError("");
    setFindingPage(0);
    setReport(null);
    setUploading(true);
    try {
      const file = await projectInput.getArchive();
      const res = await uploadAnalyzerZip(file);
      setJobMeta(res.job);
      setActiveJobId(res.jobId);
    } catch (err) {
      setError(err.response?.data?.error || err.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const reset = () => {
    projectInput.reset();
    setReport(null);
    setJobMeta(null);
    setActiveJobId(null);
    setError("");
  };

  const filteredFindings = (report?.findings || []).filter((f) => {
    if (sevFilter !== "all" && f.severity !== sevFilter) return false;
    if (catFilter !== "all" && f.category !== catFilter) return false;
    return true;
  });

  const ringBg = report
    ? `conic-gradient(${scoreColor(report.overall_score)} ${report.overall_score * 3.6}deg, #e2e8f0 0deg)`
    : "";

  return (
    <main className="page-shell">
      <div className="page-container">
        <Navbar />

        <div className="page-header">
          <div>
            <span className="section-label">STATIC + AI CODE EVALUATION</span>
            <h1 style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <ScanSearch size={30} color="#15803d" /> Backend Analyzer
            </h1>
            <p>
              Select a backend folder or ZIP (up to 5,000 files) for measurable AST, security, complexity, architecture, performance, and dependency checks.
            </p>
          </div>
          {(report || activeJobId) && (
            <button className="btn btn-outline" onClick={reset}>
              <RotateCcw size={15} /> Analyze Another Project
            </button>
          )}
        </div>

        {error && (
          <div className="alert alert-error">
            <AlertTriangle size={17} style={{ flexShrink: 0 }} />
            <div>{error}</div>
          </div>
        )}

        {!report && !activeJobId && (
          <div className="panel-card" style={{ maxWidth: 760, margin: "20px auto" }}>
            <ProjectPicker input={projectInput} disabled={uploading} accent="green" />
            <button className="convert-button" disabled={!projectInput.project || uploading} onClick={startAnalysis}>
              {uploading ? "Preparing / uploading..." : "Start analysis"}
            </button>
          </div>
        )}

        {activeJobId && (
          <ProgressPanel
            jobId={activeJobId}
            mode="analyzer"
            initialJob={jobMeta}
            onComplete={(id) => loadReport(id)}
            onError={(msg) => {
              setError(msg);
              setActiveJobId(null);
            }}
          />
        )}

        {report && (
          <>
            {/* Top summary hero */}
            <div className="panel-card">
              <div className="panel-title">
                <h2>
                  <Shield size={18} color="#15803d" />
                  Analysis Report {jobMeta?.originalFilename ? `· ${jobMeta.originalFilename}` : ""}
                </h2>
                <div className="report-actions">
                  <a href={getAnalyzerPdfDownloadUrl(report.job_id)} className="btn btn-primary btn-sm">
                    <Download size={14} /> Download PDF
                  </a>
                  <a href={getAnalyzerReportDownloadUrl(report.job_id)} className="btn btn-outline btn-sm">
                    <Download size={14} /> JSON
                  </a>
                </div>
              </div>

              <div className="report-hero">
                <div>
                  <div className="score-ring" style={{ background: ringBg }}>
                    <div className="score-ring-inner">
                      <strong style={{ color: scoreColor(report.overall_score) }}>
                        {report.overall_score}
                      </strong>
                      <span>Grade {report.grade}</span>
                    </div>
                  </div>
                </div>

                <div className="kpi-grid">
                  <div className="kpi-box">
                    <label>Files Scanned</label>
                    <strong>{report.summary.total_files.toLocaleString()}</strong>
                  </div>
                  <div className="kpi-box">
                    <label>Lines of Code</label>
                    <strong>{report.summary.total_loc.toLocaleString()}</strong>
                  </div>
                  <div className="kpi-box">
                    <label>API Routes</label>
                    <strong>{report.summary.route_count}</strong>
                  </div>
                  <div className="kpi-box">
                    <label>Findings</label>
                    <strong>{report.summary.finding_count}</strong>
                  </div>
                  <div className="kpi-box">
                    <label>Avg / Max Complexity</label>
                    <strong>
                      {report.summary.avg_complexity} / {report.summary.max_complexity}
                    </strong>
                  </div>
                  <div className="kpi-box">
                    <label>Frameworks</label>
                    <strong style={{ fontSize: 14 }}>
                      {report.frameworks?.length ? report.frameworks.join(", ") : "Generic"}
                    </strong>
                  </div>
                </div>
              </div>

              {/* 6 Category Scores */}
              <div className="cat-grid" style={{ marginTop: 22 }}>
                {[
                  ["Code Quality", report.category_scores.code_quality],
                  ["Security", report.category_scores.security],
                  ["Complexity", report.category_scores.complexity],
                  ["Architecture", report.category_scores.architecture],
                  ["Performance", report.category_scores.performance],
                  ["Dependencies", report.category_scores.dependencies],
                ].map(([label, val]) => (
                  <div key={label} className="cat-card">
                    <span>{label}</span>
                    <strong style={{ color: scoreColor(val) }}>{val}</strong>
                    <div className="mini-bar">
                      <div style={{ width: `${val}%`, background: scoreColor(val) }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <AnalysisAnalytics report={report} />

            {/* AI Evaluation */}
            <div className="panel-card">
              <h3>Analysis coverage</h3>
              {report.coverage?.partial && <div className="alert alert-warn">
                Processing budget reached. Only {report.coverage.visited_files} of {report.coverage.total_files} files were visited. Split the archive for full coverage.
              </div>}
              <div className="field-grid">
                {Object.entries(report.static_tools || {}).map(([name, value]) =>
                  <div key={name}><strong>{name}</strong> · {typeof value?.status === "string"
                    ? value.status.replaceAll("_", " ")
                    : `${value.checked || 0} checked, ${value.unavailable || 0} unavailable`}</div>)}
              </div>
            </div>
            {report.ai_evaluation && (
              <div className="panel-card">
                <div className="panel-title">
                  <h3>
                    <Sparkles size={17} color="#7c3aed" /> AI Evaluation & Recommendations
                  </h3>
                  <span className="badge badge-info">
                    {report.ai_evaluation.mode === "ai"
                      ? `${report.ai_evaluation.provider} (${report.ai_evaluation.model})`
                      : "Rule-based fallback"}
                  </span>
                </div>
                {report.ai_evaluation.notice && (
                  <div className="alert alert-warn">{report.ai_evaluation.notice}</div>
                )}
                <p style={{ fontSize: 14, lineHeight: 1.7, color: "#334155", marginTop: 0 }}>
                  {report.ai_evaluation.executive_summary}
                </p>
                <div className="analytics-grid">
                  {[["Strengths", report.ai_evaluation.strengths], ["Weaknesses", report.ai_evaluation.weaknesses]].map(([label, items]) =>
                    <div key={label}><h4>{label}</h4>
                      {items?.length ? <ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul> : <p>No specific items identified.</p>}
                    </div>)}
                </div>

                {report.ai_evaluation.provider_reviews?.length > 0 && (
                  <details>
                    <summary>Provider reviews ({report.ai_evaluation.provider_reviews.filter(r => r.status === "completed").length} completed)</summary>
                    {report.ai_evaluation.provider_reviews.map(review => (
                      <div key={review.slot_id} style={{ margin: "10px 0" }}>
                        <strong>{review.slot_id} · {review.focus}</strong> · {review.status}
                        {(review.actions || []).map((action, i) => <div key={i}>{action.action}</div>)}
                      </div>
                    ))}
                  </details>
                )}
                {report.ai_evaluation.prioritized_actions?.length > 0 && (
                  <div className="action-list" style={{ marginTop: 14 }}>
                    {report.ai_evaluation.prioritized_actions.map((act, i) => (
                      <div key={i} className="action-item">
                        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}>
                          <span className={`badge ${act.priority === "P1" ? "badge-critical" : act.priority === "P2" ? "badge-medium" : "badge-low"}`}>
                            {act.priority}
                          </span>
                          <strong style={{ fontSize: 13 }}>{act.area}</strong>
                        </div>
                        <div style={{ fontSize: 13, color: "#1e293b" }}>{act.action}</div>
                        <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>Impact: {act.impact}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Tabbed Details */}
            <div className="panel-card">
              <div className="tabs">
                {[
                  ["findings", `Findings (${report.summary.finding_count})`],
                  ["complexity", `Complexity (${report.complexity_hotspots?.length || 0})`],
                  ["files", "File Metrics"],
                  ["suggestions", "Suggestions"],
                  ["architecture", "Architecture & Languages"],
                  ["dependencies", `Dependencies (${report.dependencies?.total || 0})`],
                  ["routes", `API Routes (${report.routes?.length || 0})`],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    className={`tab ${tab === key ? "active" : ""}`}
                    onClick={() => setTab(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tab === "findings" && (
                <>
                  <div className="filter-row">
                    <select className="input-field" style={{ width: 170 }} value={sevFilter} onChange={(e) => { setSevFilter(e.target.value); setFindingPage(0); }}>
                      <option value="all">All Severities</option>
                      <option value="critical">Critical ({report.summary.severity_counts.critical})</option>
                      <option value="high">High ({report.summary.severity_counts.high})</option>
                      <option value="medium">Medium ({report.summary.severity_counts.medium})</option>
                      <option value="low">Low ({report.summary.severity_counts.low})</option>
                    </select>
                    <select className="input-field" style={{ width: 180 }} value={catFilter} onChange={(e) => { setCatFilter(e.target.value); setFindingPage(0); }}>
                      <option value="all">All Categories</option>
                      <option value="security">Security</option>
                      <option value="performance">Performance</option>
                      <option value="code_quality">Code Quality</option>
                      <option value="bug">Potential Bugs</option>
                    </select>
                    <span style={{ fontSize: 12, color: "#64748b" }}>
                      Showing {filteredFindings.length} finding(s)
                    </span>
                  </div>
                  {report.findings_truncated && <p>Showing the first {report.findings.length} findings of {report.summary.finding_count}. Split the project for a more detailed report.</p>}

                  {filteredFindings.length === 0 ? (
                    <div className="alert alert-success">
                      <CheckCircle2 size={16} /> No findings match the current filter.
                    </div>
                  ) : (
                    <div className="data-table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Severity</th>
                            <th>Category</th>
                            <th>Issue & Recommendation</th>
                            <th>Location</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredFindings.slice(findingPage * 100, (findingPage + 1) * 100).map((f, i) => (
                            <tr key={i}>
                              <td>
                                <span className={`badge badge-${f.severity}`}>{f.severity}</span>
                              </td>
                              <td style={{ textTransform: "capitalize" }}>{f.category.replace("_", " ")}</td>
                              <td>
                                <strong>{f.title}</strong>
                                {f.snippet && (
                                  <div style={{ marginTop: 4 }}>
                                    <span className="code-chip">{f.snippet}</span>
                                  </div>
                                )}
                                <div style={{ fontSize: 12, color: "#475569", marginTop: 4 }}>
                                  {f.recommendation}
                                </div>
                              </td>
                              <td>
                                <span className="code-chip">
                                  {f.file}:{f.line}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {filteredFindings.length > 100 && <div className="report-pager">
                    <button className="btn btn-outline btn-sm" disabled={!findingPage} onClick={() => setFindingPage(p => p - 1)}>Previous</button>
                    <span>Page {findingPage + 1} of {Math.ceil(filteredFindings.length / 100)}</span>
                    <button className="btn btn-outline btn-sm" disabled={(findingPage + 1) * 100 >= filteredFindings.length} onClick={() => setFindingPage(p => p + 1)}>Next</button>
                  </div>}
                </>
              )}

              {tab === "files" && <ReportTable headers={["File", "Language", "LOC", "Functions", "Avg CC", "Max CC", "Imports"]}
                rows={report.file_metrics || []} renderRow={f => [f.file, f.language, f.loc, f.functions, f.avg_complexity, f.max_complexity, f.imports]} />}
              {tab === "suggestions" && <div className="action-list">
                {(report.improvement_suggestions || []).length ? report.improvement_suggestions.map((s, i) =>
                  <div key={i} className="action-item"><span className={`badge badge-${s.severity}`}>{s.severity}</span> <strong>{s.area.replaceAll("_", " ")}</strong><p>{s.action}</p></div>)
                  : <p>No additional suggestions available.</p>}
              </div>}
              {tab === "complexity" && (
                <div className="data-table-wrap">
                  {report.complexity_hotspots?.length ? (
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Function</th>
                          <th>File</th>
                          <th>Line</th>
                          <th>Lines</th>
                          <th>Cyclomatic</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.complexity_hotspots.map((h, i) => (
                          <tr key={i}>
                            <td><span className="code-chip">{h.name}</span></td>
                            <td>{h.file}</td>
                            <td>{h.line}</td>
                            <td>{h.length}</td>
                            <td>
                              <span className={`badge ${h.complexity >= 15 ? "badge-critical" : h.complexity >= 10 ? "badge-high" : "badge-medium"}`}>
                                {h.complexity}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="alert alert-success">
                      <CheckCircle2 size={16} /> No high-complexity hotspots detected.
                    </div>
                  )}
                </div>
              )}

              {tab === "architecture" && (
                <div className="two-col">
                  <div>
                    <h4 style={{ marginTop: 0 }}>Languages</h4>
                    {report.languages?.map((l) => (
                      <div key={l.name} className="lang-row">
                        <span>{l.name}</span>
                        <div className="mini-bar" style={{ height: 8 }}>
                          <div style={{ width: `${l.percentage}%`, background: "#16a34a" }} />
                        </div>
                        <span style={{ textAlign: "right", color: "#64748b", fontSize: 12 }}>
                          {l.files} ({l.percentage}%)
                        </span>
                      </div>
                    ))}

                    <h4 style={{ marginTop: 24 }}>Layer Checklist</h4>
                    <div style={{ display: "grid", gap: 8 }}>
                      {report.architecture?.layers?.map((lyr) => (
                        <div key={lyr.name} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                          {lyr.present ? (
                            <CheckCircle2 size={16} color="#16a34a" />
                          ) : (
                            <XCircle size={16} color="#94a3b8" />
                          )}
                          <span>{lyr.name}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h4 style={{ marginTop: 0 }}>Project Structure (first 120 files)</h4>
                    <div className="tree-box">
                      {report.folder_structure?.map((p) => (
                        <div key={p}>{p}</div>
                      ))}
                    </div>
                    <h4>Module relationships</h4>
                    <p>{report.architecture?.relationships?.total_internal_edges || 0} resolved internal imports.
                      {" "}{report.architecture?.relationships?.unresolved_imports || 0} external or unresolved imports.</p>
                    <div className="tree-box">
                      {(report.architecture?.relationships?.edges || []).slice(0, 100).map((edge, i) =>
                        <div key={i}>{edge.from} → {edge.to}</div>)}
                    </div>
                    {(report.architecture?.relationships?.total_internal_edges || 0) > 100 &&
                      <small>Showing the first 100 relationships. Download the report for more.</small>}
                  </div>
                </div>
              )}

              {tab === "dependencies" && (
                <>
                  {report.dependencies?.issues?.length > 0 && (
                    <div style={{ marginBottom: 18 }}>
                      <h4 style={{ marginTop: 0 }}>Flagged Dependency Issues</h4>
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Severity</th>
                            <th>Package</th>
                            <th>Version</th>
                            <th>Note</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.dependencies.issues.map((d, i) => (
                            <tr key={i}>
                              <td><span className={`badge badge-${d.severity}`}>{d.severity}</span></td>
                              <td><strong>{d.package}</strong></td>
                              <td><span className="code-chip">{d.version}</span></td>
                              <td>{d.message}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <h4 style={{ marginTop: 0 }}>All Discovered Dependencies ({report.dependencies?.total || 0})</h4>
                  <div className="data-table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Ecosystem</th>
                          <th>Package</th>
                          <th>Version</th>
                          <th>Manifest</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(report.dependencies?.items || []).slice(0, 100).map((d, i) => (
                          <tr key={i}>
                            <td><span className="badge badge-muted">{d.ecosystem}</span></td>
                            <td>{d.name}</td>
                            <td><span className="code-chip">{d.version}</span></td>
                            <td>{d.file}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {tab === "routes" && (
                <div className="data-table-wrap">
                  {report.routes?.length ? (
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Method</th>
                          <th>Path</th>
                          <th>File</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.routes.map((r, i) => (
                          <tr key={i}>
                            <td><span className="badge badge-info">{r.method}</span></td>
                            <td><span className="code-chip">{r.path}</span></td>
                            <td>{r.file}:{r.line}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p style={{ fontSize: 13, color: "#64748b" }}>No HTTP route patterns were detected automatically.</p>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export default function AnalyzerPage() {
  return (
    <Suspense fallback={<div className="page-shell"><p style={{ padding: 40 }}>Loading analyzer...</p></div>}>
      <AnalyzerContent />
    </Suspense>
  );
}
