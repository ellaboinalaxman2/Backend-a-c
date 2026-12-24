"use client";

import { useEffect, useState } from "react";
import Link from "@/lib/navigation";
import {
  History,
  Trash2,
  ExternalLink,
  Download,
  RefreshCw,
  ScanSearch,
  AlertTriangle,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import { deleteJob, getConverterZipDownloadUrl, getJobs } from "@/lib/api";

export default function HistoryPage() {
  const [jobs, setJobs] = useState([]);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await getJobs(filter === "all" ? null : filter, 50);
      setJobs(res.jobs || []);
    } catch (err) {
      setError(err.response?.data?.error || err.message || "Failed to load job history");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [filter]);

  const handleDelete = async (jobId) => {
    try {
      await deleteJob(jobId);
      setJobs((prev) => prev.filter((j) => j.jobId !== jobId));
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    }
  };

  return (
    <main className="page-shell">
      <div className="page-container">
        <Navbar />

        <div className="page-header">
          <div>
            <span className="section-label">REPORTS & ARTIFACTS</span>
            <h1 style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <History size={28} color="#334155" /> Job History
            </h1>
            <p>View completed analysis reports, re-open conversion results, download ZIPs, or remove expired artifacts.</p>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <select className="input-field" style={{ width: 160 }} value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">All Jobs</option>
              <option value="analyzer">Analyzer Only</option>
              <option value="converter">Converter Only</option>
            </select>
            <button className="btn btn-outline" onClick={load}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert-error">
            <AlertTriangle size={16} /> {error}
          </div>
        )}

        <div className="panel-card">
          {loading ? (
            <p style={{ color: "#64748b", fontSize: 13 }}>Loading job history...</p>
          ) : jobs.length === 0 ? (
            <p style={{ color: "#64748b", fontSize: 13 }}>
              No jobs yet. Upload a project in{" "}
              <Link href="/analyzer" style={{ color: "#15803d", fontWeight: 600 }}>
                Analyzer
              </Link>{" "}
              or{" "}
              <Link href="/converter" style={{ color: "#2563eb", fontWeight: 600 }}>
                Converter
              </Link>
              .
            </p>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Archive</th>
                    <th>Status</th>
                    <th>Summary</th>
                    <th>Queue</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((j) => (
                    <tr key={j.jobId}>
                      <td>
                        <span className={`badge ${j.type === "analyzer" ? "badge-ok" : "badge-info"}`} style={{ gap: 4 }}>
                          {j.type === "analyzer" ? <ScanSearch size={11} /> : <RefreshCw size={11} />}
                          {j.type}
                        </span>
                      </td>
                      <td>
                        <strong style={{ fontSize: 13 }}>{j.originalFilename || j.jobId}</strong>
                        <div style={{ fontSize: 11, color: "#64748b" }}>
                          {j.createdAt ? new Date(j.createdAt).toLocaleString() : ""}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            j.status === "completed"
                              ? "badge-ok"
                              : j.status === "failed"
                              ? "badge-critical"
                              : "badge-medium"
                          }`}
                        >
                          {j.status}
                        </span>
                      </td>
                      <td style={{ fontSize: 12, color: "#334155" }}>
                        {j.type === "analyzer" && j.reportSummary ? (
                          <>
                            Score <strong>{j.reportSummary.overall_score}/100 ({j.reportSummary.grade})</strong> Â·{" "}
                            {j.reportSummary.total_files} files Â· {j.reportSummary.finding_count} findings
                          </>
                        ) : j.type === "converter" && j.reportSummary ? (
                          <>
                            {j.reportSummary.target_label} Â·{" "}
                            <strong>{j.reportSummary.file_success_pct}%</strong> success Â·{" "}
                            {j.reportSummary.endpoint_parity_pct}% parity
                          </>
                        ) : (
                          j.message
                        )}
                      </td>
                      <td>
                        <span className="badge badge-muted">{j.queueMode || "memory"}</span>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <Link
                            href={
                              j.type === "analyzer"
                                ? `/analyzer?jobId=${j.jobId}`
                                : `/converter?jobId=${j.jobId}`
                            }
                            className="btn btn-outline btn-sm"
                          >
                            <ExternalLink size={13} /> Open
                          </Link>
                          {j.type === "converter" && j.status === "completed" && (
                            <a href={getConverterZipDownloadUrl(j.jobId)} className="btn btn-blue btn-sm">
                              <Download size={13} /> ZIP
                            </a>
                          )}
                          <button
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDelete(j.jobId)}
                            title="Delete job & cleanup files"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
