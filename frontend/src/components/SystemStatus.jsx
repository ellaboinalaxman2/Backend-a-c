"use client";

import { useEffect, useState } from "react";
import { Activity, CheckCircle2, AlertCircle, Database, Cpu, Layers, Server } from "lucide-react";
import { getSystemStatus } from "@/lib/api";

function Pill({ icon: Icon, label, state, detail }) {
  const tone =
    state === "ok" ? "status-ok" : state === "warn" ? "status-warn" : "status-off";
  return (
    <div className={`status-item ${tone}`} title={detail || label}>
      <Icon size={14} />
      <span>{label}</span>
      <span className="status-dot" />
    </div>
  );
}

export default function SystemStatus() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const data = await getSystemStatus();
        if (active) setStatus(data);
      } catch {
        if (active) setStatus(null);
      } finally {
        if (active) setLoading(false);
      }
    };
    poll();
    const id = setInterval(poll, 15000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  if (loading && !status) {
    return (
      <div className="system-status">
        <span className="status-title">
          <Activity size={14} /> Checking infrastructure...
        </span>
      </div>
    );
  }

  const backendOk = Boolean(status?.backend?.running);
  const aiOk = Boolean(status?.aiService?.running);
  const mongoConnected = Boolean(status?.mongodb?.connected);
  const redisConnected = Boolean(status?.redis?.connected);
  const configuredAI = status?.aiService?.providers?.configured_slots ?? 0;

  return (
    <div className="system-status">
      <span className="status-title">
        {backendOk && aiOk ? (
          <CheckCircle2 size={14} color="#16a34a" />
        ) : (
          <AlertCircle size={14} color="#d97706" />
        )}
        <strong>System</strong>
      </span>
      <Pill
        icon={Server}
        label={backendOk ? "API Ready" : "API Offline"}
        state={backendOk ? "ok" : "off"}
        detail={backendOk ? `Express API :${status.backend.port}` : "Start backend on port 3100"}
      />
      <Pill
        icon={Cpu}
        label={aiOk ? "AI Service" : "AI Offline"}
        state={aiOk ? "ok" : "off"}
        detail={aiOk ? `${configuredAI} provider slot(s) configured` : "Start FastAPI service on port 8000"}
      />
      <Pill
        icon={Database}
        label={mongoConnected ? "MongoDB" : "Local Store"}
        state={mongoConnected ? "ok" : backendOk ? "warn" : "off"}
        detail={mongoConnected ? "MongoDB connected" : "Using JSON fallback until MongoDB is started"}
      />
      <Pill
        icon={Layers}
        label={redisConnected ? "BullMQ + Redis" : "Memory Queue"}
        state={redisConnected ? "ok" : backendOk ? "warn" : "off"}
        detail={redisConnected ? "Distributed Redis queue active" : "Using in-memory async fallback until Redis is started"}
      />
    </div>
  );
}
