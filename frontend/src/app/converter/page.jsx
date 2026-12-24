"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "@/lib/navigation";
import {
  RefreshCw,
  UploadCloud,
  FileArchive,
  Download,
  FileText,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RotateCcw,
  ArrowRight,
  Cpu,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import ProgressPanel from "@/components/ProgressPanel";
import ProjectPicker from "@/components/ProjectPicker";
import { useProjectInput } from "@/lib/projectInput";
import {
  getConverterLogsDownloadUrl,
  getConverterZipDownloadUrl,
  getJob,
  getStacks,
  getProviders,
  uploadConverterZip,
} from "@/lib/api";

const DEFAULT_STACKS = {
  express: { label: "Express.js (Node.js)" },
  fastapi: { label: "FastAPI (Python)" },
  flask: { label: "Flask (Python)" },
  django: { label: "Django (Python)" },
  springboot: { label: "Spring Boot (Java)" },
  nestjs: { label: "NestJS (TypeScript)" },
  gin: { label: "Gin (Go)" },
  laravel: { label: "Laravel (PHP)" },
};

const TARGET_DETAILS = {
  express: { title: "Node.js · Express", subtitle: "REST API · JavaScript" },
  fastapi: { title: "Python · FastAPI", subtitle: "REST API · Python" },
  flask: { title: "Python · Flask", subtitle: "REST API · Python" },
  django: { title: "Python · Django", subtitle: "REST API · Python" },
  springboot: { title: "Java · Spring Boot", subtitle: "REST API · Java" },
  nestjs: { title: "Node.js · NestJS", subtitle: "REST API · TypeScript" },
  gin: { title: "Go · Gin", subtitle: "REST API · Go" },
  laravel: { title: "PHP · Laravel", subtitle: "REST API · PHP" },
};

function ConverterContent() {
  const searchParams = useSearchParams();
  const initialJobId = searchParams.get("jobId");

  const [stacks, setStacks] = useState(DEFAULT_STACKS);
  const projectInput = useProjectInput(100);
  const [workers, setWorkers] = useState([]);
  const [sourceStack, setSourceStack] = useState("auto");
  const [targetStack, setTargetStack] = useState("express");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [activeJobId, setActiveJobId] = useState(null);
  const [jobMeta, setJobMeta] = useState(null);
  const [result, setResult] = useState(null);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);

  useEffect(() => {
    getProviders().then(res => setWorkers(res.live?.providers || [])).catch(() => {});
    getStacks()
      .then((res) => {
        if (res?.stacks) setStacks(res.stacks);
      })
      .catch(() => {});
  }, []);

  const loadJob = useCallback(async (jobId) => {
    try {
      const res = await getJob(jobId, true);
      const j = res?.job;
      if (!j) return;
      setJobMeta(j);
      if (j.resultData) {
        setResult(j.resultData);
        setSelectedFileIdx(0);
        setActiveJobId(null);
      } else if (j.status === "processing" || j.status === "queued") {
        setActiveJobId(jobId);
      } else if (j.status === "failed") {
        setError(j.error || "Conversion failed");
      }
    } catch (err) {
      setError(err.response?.data?.error || err.message || "Failed to load conversion job");
    }
  }, []);

  useEffect(() => {
    if (initialJobId) loadJob(initialJobId);
  }, [initialJobId, loadJob]);

  const startConversion = async () => {
    if (!projectInput.project) return;
    setError("");
    setResult(null);
    setUploading(true);
    try {
      const file = await projectInput.getArchive();
      const res = await uploadConverterZip(file, sourceStack, targetStack);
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
    setResult(null);
    setJobMeta(null);
    setActiveJobId(null);
    setError("");
  };

  const selectedFile = result?.files?.[selectedFileIdx];

  return (
    <main className="page-shell">
      <div className="page-container">
        <Navbar />

        <div className="page-header">
          <div>
            <span className="section-label" style={{ color: "#2563eb" }}>
              MULTI-PROVIDER AI MIGRATION
            </span>
            <h1 style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <RefreshCw size={29} color="#2563eb" /> Backend Converter
            </h1>
            <p>
              Select a source backend folder or ZIP (up to 100 files), pick a target stack, validate output syntax & endpoint parity, and download the converted ZIP.
            </p>
          </div>
          {(result || activeJobId) && (
            <button className="btn btn-outline" onClick={reset}>
              <RotateCcw size={15} /> Convert Another Project
            </button>
          )}
        </div>

        {error && (
          <div className="alert alert-error">
            <AlertTriangle size={17} style={{ flexShrink: 0 }} />
            <div>{error}</div>
          </div>
        )}

        {!result && !activeJobId && (
          <div className="panel-card" style={{ maxWidth: 780, margin: "20px auto" }}>
            <ProjectPicker input={projectInput} disabled={uploading} />
            <div className="target-heading">
              <span className="target-icon"><Cpu size={20} /></span>
              <div><h2>Choose your target technology</h2><p>Select where this backend should be migrated.</p></div>
            </div>
            <div className="target-grid" role="group" aria-label="Target technology">
              {Object.entries(stacks).sort(([a], [b]) => {
                const order = ["express", "fastapi", "springboot", "gin"];
                return (order.includes(a) ? order.indexOf(a) : 99) - (order.includes(b) ? order.indexOf(b) : 99);
              }).map(([key, meta]) => (
                <button type="button" key={key} className={`target-card ${targetStack === key ? "selected" : ""}`}
                  aria-pressed={targetStack === key} disabled={uploading} onClick={() => setTargetStack(key)}>
                  <strong>{TARGET_DETAILS[key]?.title || meta.label}</strong>
                  <span>{TARGET_DETAILS[key]?.subtitle || meta.lang || "Backend"}</span>
                </button>
              ))}
            </div>
            <details className="source-details">
              <summary>Source technology</summary>
              <select aria-label="Source technology" value={sourceStack} onChange={e => setSourceStack(e.target.value)}>
                <option value="auto">Auto-detect from project</option>
                {Object.entries(stacks).map(([key, meta]) => <option key={key} value={meta.label}>{meta.label}</option>)}
              </select>
            </details>
            <div className="worker-section">
              <span>Configured AI workers</span>
              <div className="worker-chips">
                {workers.filter(w => w.configured).map(w => <span key={w.id} className="worker-chip">{w.id}</span>)}
                {!workers.some(w => w.configured) && <small>Configure providers in Settings.</small>}
              </div>
            </div>
            <div className="project-readiness">
              <div><small>Files</small><strong>{projectInput.project?.count ?? "—"}</strong></div>
              <div><small>Main stack</small><strong>{projectInput.project?.stack || "Auto-detect"}</strong></div>
              <div><small>Status</small><strong className="ready-text">{projectInput.project ? "Ready to convert" : "Select a project"}</strong></div>
            </div>
            <p className="source-details">Starting conversion may send source code to your configured AI providers.</p>
            <button className="convert-button" disabled={!projectInput.project || uploading} onClick={startConversion}>
              {uploading ? "Preparing / uploading..." : "Convert with AI workers"} <ArrowRight size={16} />
            </button>
          </div>
        )}

        {activeJobId && (
          <ProgressPanel
            jobId={activeJobId}
            mode="converter"
            initialJob={jobMeta}
            onComplete={(id) => loadJob(id)}
            onError={(msg) => {
              setError(msg);
              setActiveJobId(null);
            }}
          />
        )}

        {result && (
          <>
            {result.ai_notice && (
              <div className="alert alert-warn">
                <AlertTriangle size={17} style={{ flexShrink: 0 }} />
                <div>{result.ai_notice}</div>
              </div>
            )}

            <div className="panel-card">
              <div className="panel-title">
                <h2>
                  {result.source_stack} <ArrowRight size={17} /> {result.target_label}
                </h2>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <a
                    href={getConverterLogsDownloadUrl(result.job_id)}
                    className="btn btn-outline btn-sm"
                  >
                    <FileText size={14} /> Download Logs
                  </a>
                  <a
                    href={getConverterZipDownloadUrl(result.job_id)}
                    className="btn btn-blue btn-sm"
                  >
                    <Download size={14} /> Download Converted ZIP
                  </a>
                </div>
              </div>

              <div className="cat-grid" style={{ gridTemplateColumns: "repeat(5, minmax(0, 1fr))" }}>
                <div className="cat-card">
                  <span>Success Rate</span>
                  <strong style={{ color: "#16a34a" }}>{result.accuracy.file_success_pct}%</strong>
                </div>
                <div className="cat-card">
                  <span>Syntax Valid</span>
                  <strong style={{ color: result.accuracy.syntax_valid_pct >= 80 ? "#16a34a" : "#d97706" }}>
                    {result.accuracy.syntax_valid_pct}%
                  </strong>
                </div>
                <div className="cat-card">
                  <span>Endpoint Parity</span>
                  <strong style={{ color: result.accuracy.endpoint_parity_pct >= 80 ? "#2563eb" : "#d97706" }}>
                    {result.accuracy.endpoint_parity_pct}%
                  </strong>
                </div>
                <div className="cat-card">
                  <span>Manual Review</span>
                  <strong>{result.accuracy.manual_review_count}</strong>
                </div>
                <div className="cat-card">
                  <span>Duration</span>
                  <strong>{(result.duration_ms / 1000).toFixed(1)}s</strong>
                </div>
              </div>
            </div>

            <div className="two-col">
              {/* Endpoint Accuracy Checker */}
              <div className="panel-card">
                <div className="panel-title">
                  <h3>Conversion Accuracy Checker</h3>
                  <span className="badge badge-info">
                    {result.accuracy.matched_endpoint_count}/{result.accuracy.source_endpoint_count} matched
                  </span>
                </div>
                {result.accuracy.endpoints?.length ? (
                  <div className="data-table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Method</th>
                          <th>Path</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.accuracy.endpoints.map((ep, i) => (
                          <tr key={i}>
                            <td><span className="badge badge-info">{ep.method}</span></td>
                            <td><span className="code-chip">{ep.path}</span></td>
                            <td>
                              {ep.status === "matched" ? (
                                <span className="badge badge-ok">Matched</span>
                              ) : ep.status === "missing" ? (
                                <span className="badge badge-critical">Missing</span>
                              ) : (
                                <span className="badge badge-muted">Added</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p style={{ fontSize: 13, color: "#64748b" }}>No endpoints detected in source project.</p>
                )}
              </div>

              {/* Provider Usage */}
              <div className="panel-card">
                <div className="panel-title">
                  <h3>AI Orchestration Breakdown</h3>
                  <span className="badge badge-muted">{result.ai_mode}</span>
                </div>
                <div style={{ display: "grid", gap: 10 }}>
                  {Object.entries(result.provider_usage || {}).map(([prov, count]) => (
                    <div key={prov} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 12px", background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                      <strong style={{ fontSize: 13 }}>{prov}</strong>
                      <span className="badge badge-info">{count} file(s)</span>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 18, fontSize: 12, color: "#64748b", lineHeight: 1.6 }}>
                  Scaffolded files included in ZIP:{" "}
                  {(result.summary.scaffold_files || []).map((s) => (
                    <span key={s} className="code-chip" style={{ marginRight: 6 }}>
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* File-by-file inspector */}
            <div className="panel-card">
              <div className="panel-title">
                <h3>Converted Files ({result.files?.length || 0})</h3>
              </div>
              <div className="two-col" style={{ gridTemplateColumns: "340px 1fr" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 420, overflowY: "auto" }}>
                  {(result.files || []).map((f, idx) => (
                    <button
                      key={idx}
                      onClick={() => setSelectedFileIdx(idx)}
                      style={{
                        textAlign: "left",
                        padding: "10px 12px",
                        borderRadius: 10,
                        border: idx === selectedFileIdx ? "1.5px solid #2563eb" : "1px solid #e2e8f0",
                        background: idx === selectedFileIdx ? "#eff6ff" : "#f8fafc",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                        <strong style={{ fontSize: 12, overflowWrap: "anywhere" }}>{f.target_file}</strong>
                        {f.validation?.valid ? (
                          <CheckCircle2 size={14} color="#16a34a" />
                        ) : (
                          <XCircle size={14} color="#dc2626" />
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>
                        from {f.source_file} Â· {f.provider_id}
                      </div>
                    </button>
                  ))}
                </div>

                <div>
                  {selectedFile ? (
                    <>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
                        <span className="code-chip">{selectedFile.target_file}</span>
                        <div style={{ display: "flex", gap: 8 }}>
                          <span className={`badge ${selectedFile.status === "converted" ? "badge-ok" : "badge-medium"}`}>
                            {selectedFile.status}
                          </span>
                          <span className={`badge ${selectedFile.validation?.valid ? "badge-ok" : "badge-critical"}`}>
                            {selectedFile.validation?.valid ? "syntax valid" : "check syntax"}
                          </span>
                        </div>
                      </div>
                      {selectedFile.validation?.issues?.length > 0 && (
                        <div className="alert alert-warn" style={{ marginTop: 0 }}>
                          {selectedFile.validation.issues.join("; ")}
                        </div>
                      )}
                      <div className="code-preview">{selectedFile.preview}</div>
                    </>
                  ) : (
                    <p style={{ fontSize: 13, color: "#64748b" }}>Select a converted file to inspect its code.</p>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export default function ConverterPage() {
  return (
    <Suspense fallback={<div className="page-shell"><p style={{ padding: 40 }}>Loading converter...</p></div>}>
      <ConverterContent />
    </Suspense>
  );
}
