"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, CheckCircle2, XCircle, Radio } from "lucide-react";
import { API_BASE, getJob, getWsUrl } from "@/lib/api";

export default function ProgressPanel({ jobId, mode = "analyzer", initialJob = null, onComplete, onError }) {
  const [progress, setProgress] = useState(initialJob?.progress ?? 2);
  const [stage, setStage] = useState(initialJob?.stage ?? "queued");
  const [message, setMessage] = useState(initialJob?.message ?? "Job queued...");
  const [status, setStatus] = useState(initialJob?.status ?? "queued");
  const [logs, setLogs] = useState(initialJob?.logs ?? []);
  const [channel, setChannel] = useState("connecting");
  const [elapsed, setElapsed] = useState(0);
  const doneRef = useRef(false);

  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (!doneRef.current) {
        setElapsed(Math.floor((Date.now() - start) / 1000));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [jobId]);

  useEffect(() => {
    if (!jobId) return;
    doneRef.current = false;

    const pushLog = (entry) => {
      setLogs((prev) => {
        if (prev.length && prev[prev.length - 1]?.message === entry.message && prev[prev.length - 1]?.progress === entry.progress) {
          return prev;
        }
        return [...prev, entry].slice(-80);
      });
    };

    const handleEvent = (data) => {
      if (!data) return;
      if (typeof data.progress === "number") setProgress((p) => Math.max(p, data.progress));
      if (data.stage) setStage(data.stage);
      if (data.message) {
        setMessage(data.message);
        pushLog({ ts: data.ts || new Date().toISOString(), progress: data.progress, stage: data.stage, message: data.message });
      }
      if (data.status === "completed" || data.stage === "completed") {
        if (!doneRef.current) {
          doneRef.current = true;
          setStatus("completed");
          setProgress(100);
          onComplete?.(jobId);
        }
      } else if (data.status === "failed" || data.type === "failed" || data.stage === "failed") {
        if (!doneRef.current) {
          doneRef.current = true;
          setStatus("failed");
          onError?.(data.error || data.message || "Job failed");
        }
      } else if (data.status === "processing") {
        setStatus("processing");
      }
    };

    let ws;
    let es;
    let pollId;

    // 1. Primary: WebSocket
    try {
      ws = new WebSocket(getWsUrl(jobId));
      ws.onopen = () => setChannel("websocket");
      ws.onmessage = (evt) => {
        try {
          handleEvent(JSON.parse(evt.data));
        } catch {}
      };
      ws.onerror = () => {
        // 2. Fallback: SSE
        try {
          es = new EventSource(`${API_BASE}/api/jobs/${encodeURIComponent(jobId)}/events`);
          es.onopen = () => setChannel("sse");
          es.onmessage = (evt) => {
            try {
              handleEvent(JSON.parse(evt.data));
            } catch {}
          };
        } catch {}
      };
    } catch {}

    // 3. Safety polling every 2s so completion is never missed
    pollId = setInterval(async () => {
      if (doneRef.current) return;
      try {
        const res = await getJob(jobId, false);
        const j = res?.job;
        if (!j) return;
        if (typeof j.progress === "number") setProgress((p) => Math.max(p, j.progress));
        if (j.stage) setStage(j.stage);
        if (j.message) setMessage(j.message);
        if (Array.isArray(j.logs) && j.logs.length) setLogs(j.logs.slice(-80));
        if (j.status === "completed") {
          doneRef.current = true;
          setStatus("completed");
          setProgress(100);
          onComplete?.(jobId);
        } else if (j.status === "failed") {
          doneRef.current = true;
          setStatus("failed");
          onError?.(j.error || j.message || "Job failed");
        }
      } catch {}
    }, 2000);

    return () => {
      ws?.close();
      es?.close();
      clearInterval(pollId);
    };
  }, [jobId, onComplete, onError]);

  const accent = mode === "converter" ? "#2563eb" : "#16a34a";

  return (
    <div className="progress-card">
      <div className="progress-header">
        <div className="progress-title">
          {status === "completed" ? (
            <CheckCircle2 size={20} color="#16a34a" />
          ) : status === "failed" ? (
            <XCircle size={20} color="#dc2626" />
          ) : (
            <Loader2 size={20} color={accent} className="spin" />
          )}
          <div>
            <strong>{status === "completed" ? "Completed" : status === "failed" ? "Failed" : `Processing (${stage.replace(/_/g, " ")})`}</strong>
            <div className="progress-sub">{message}</div>
          </div>
        </div>
        <div className="progress-meta">
          <span className="channel-badge">
            <Radio size={12} /> {channel}
          </span>
          <span className="elapsed-badge">{elapsed}s</span>
          <strong style={{ color: accent }}>{progress}%</strong>
        </div>
      </div>

      <div className="progress-track">
        <div
          className="progress-fill"
          style={{
            width: `${Math.min(100, Math.max(2, progress))}%`,
            background: status === "failed" ? "#dc2626" : accent,
          }}
        />
      </div>

      {logs.length > 0 && (
        <div className="progress-logs">
          {logs.slice(-10).map((entry, idx) => (
            <div key={idx} className="log-line">
              <span className="log-stage">[{entry.stage || "info"}]</span>
              <span>{entry.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
