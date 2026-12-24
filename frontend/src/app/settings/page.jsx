"use client";

import { useEffect, useState } from "react";
import {
  Cpu,
  Save,
  Zap,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Server,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import { getProviders, getSystemStatus, saveProviders, testProviders } from "@/lib/api";

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState(null);
  const [sys, setSys] = useState(null);
  const [maskedCfg, setMaskedCfg] = useState(null);
  const [testResults, setTestResults] = useState(null);

  // Form values (empty string means keep existing unless clear checkbox used)
  const [orKey, setOrKey] = useState("__KEEP__");
  const [orModel, setOrModel] = useState("qwen/qwen-2.5-coder-32b-instruct");
  const [groqModel, setGroqModel] = useState("llama-3.3-70b-versatile");
  const [groqKeys, setGroqKeys] = useState(["__KEEP__", "__KEEP__", "__KEEP__", "__KEEP__", "__KEEP__"]);
  const [geminiModel, setGeminiModel] = useState("gemini-2.0-flash");
  const [geminiKeys, setGeminiKeys] = useState(["__KEEP__", "__KEEP__", "__KEEP__"]);
  const [deepseekModel, setDeepseekModel] = useState("deepseek-chat");
  const [deepseekKeys, setDeepseekKeys] = useState(["__KEEP__", "__KEEP__", "__KEEP__"]);
  const [ollamaUrl, setOllamaUrl] = useState("http://localhost:11434");
  const [ollamaModel, setOllamaModel] = useState("qwen2.5:3b");

  const load = async () => {
    setLoading(true);
    try {
      const [pRes, sRes] = await Promise.all([getProviders(), getSystemStatus()]);
      setMaskedCfg(pRes.config);
      setSys(sRes);
      if (pRes.config) {
        setDeepseekModel(pRes.config.deepseek_model || "deepseek-chat");
        setOrModel(pRes.config.openrouter?.model || "qwen/qwen-2.5-coder-32b-instruct");
        setGroqModel(pRes.config.groq_model || "llama-3.3-70b-versatile");
        setGeminiModel(pRes.config.gemini_model || "gemini-2.0-flash");
        setOllamaUrl(pRes.config.ollama?.base_url || "http://localhost:11434");
        setOllamaModel(pRes.config.ollama?.model || "qwen2.5:3b");
      }
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.error || err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const payload = {
        openrouter: { api_key: orKey, model: orModel, enabled: true },
        groq_model: groqModel,
        groq_keys: groqKeys,
        gemini_model: geminiModel,
        gemini_keys: geminiKeys,
        deepseek_model: deepseekModel,
        deepseek_keys: deepseekKeys,
        ollama: { base_url: ollamaUrl, model: ollamaModel, enabled: true },
      };
      const res = await saveProviders(payload);
      setMaskedCfg(res.config);
      setOrKey("__KEEP__");
      setDeepseekKeys(["__KEEP__", "__KEEP__", "__KEEP__"]);
      setGroqKeys(["__KEEP__", "__KEEP__", "__KEEP__", "__KEEP__", "__KEEP__"]);
      setGeminiKeys(["__KEEP__", "__KEEP__", "__KEEP__"]);
      setMsg({ type: "success", text: "Provider configuration saved securely and reloaded on AI Service." });
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.error || err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setMsg(null);
    try {
      const res = await testProviders();
      setTestResults(res);
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.error || err.message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <main className="page-shell">
      <div className="page-container">
        <Navbar />

        <div className="page-header">
          <div>
            <span className="section-label">MULTI-AI ORCHESTRATION</span>
            <h1 style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Cpu size={28} color="#2563eb" /> Provider & System Settings
            </h1>
            <p>Configure 5 Groq, 3 Gemini, 3 DeepSeek, and 1 local Ollama Qwen 2.5 instance. OpenRouter is an optional extra. Keys are masked on display and never returned in full.</p>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <button className="btn btn-outline" disabled={testing} onClick={handleTest}>
              <Zap size={15} /> {testing ? "Testing Pool..." : "Test Provider Pool"}
            </button>
            <button className="btn btn-blue" disabled={saving} onClick={handleSave}>
              <Save size={15} /> {saving ? "Saving..." : "Save Configuration"}
            </button>
          </div>
        </div>

        <section className="panel-card">
          <h3>DeepSeek</h3>
          <label>Model <input value={deepseekModel} onChange={e => setDeepseekModel(e.target.value)} /></label>
          {[0, 1, 2].map(i => <label key={i}>API key {i + 1}
            <input type="password" autoComplete="new-password"
              placeholder={maskedCfg?.deepseek_keys?.[i]?.masked_key || "Enter key"}
              value={deepseekKeys[i] === "__KEEP__" ? "" : deepseekKeys[i]}
              onChange={e => setDeepseekKeys(keys => keys.map((k, n) => n === i ? e.target.value : k))} />
          </label>)}
        </section>
        {msg && (
          <div className={`alert ${msg.type === "success" ? "alert-success" : "alert-error"}`}>
            {msg.type === "success" ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
            <div>{msg.text}</div>
          </div>
        )}

        {testResults && (
          <div className="panel-card">
            <div className="panel-title">
              <h3>Live Provider Test Results</h3>
              <span className="badge badge-ok">{testResults.ready_count} ready</span>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Slot</th>
                    <th>Status</th>
                    <th>Latency</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {testResults.results?.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.label}</strong></td>
                      <td>
                        <span
                          className={`badge ${
                            r.status === "ready"
                              ? "badge-ok"
                              : r.status === "unconfigured"
                              ? "badge-muted"
                              : "badge-critical"
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td>{r.latency_ms ? `${r.latency_ms} ms` : "—"}</td>
                      <td style={{ fontSize: 12, color: "#475569" }}>{r.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {loading ? (
          <p style={{ color: "#64748b", fontSize: 13 }}>Loading configuration...</p>
        ) : (
          <div className="two-col">
            <div>
              {/* OpenRouter */}
              <div className="panel-card">
                <div className="panel-title">
                  <h3>OpenRouter (1 Slot)</h3>
                  <span className={`badge ${maskedCfg?.openrouter?.configured ? "badge-ok" : "badge-muted"}`}>
                    {maskedCfg?.openrouter?.configured ? maskedCfg.openrouter.masked_key : "not set"}
                  </span>
                </div>
                <div className="field-grid">
                  <div className="field">
                    <label>API Key (leave blank to keep)</label>
                    <input
                      className="input-field"
                      type="password"
                      placeholder={maskedCfg?.openrouter?.configured ? "•••••••• (configured)" : "sk-or-v1-..."}
                      onChange={(e) => setOrKey(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>Model</label>
                    <input className="input-field" value={orModel} onChange={(e) => setOrModel(e.target.value)} />
                  </div>
                </div>
              </div>

              {/* Groq 5x */}
              <div className="panel-card">
                <div className="panel-title">
                  <h3>Groq Pool (5 Slots)</h3>
                  <span className="badge badge-info">
                    {(maskedCfg?.groq_keys || []).filter((k) => k.configured).length}/5 set
                  </span>
                </div>
                <div className="field" style={{ marginBottom: 12 }}>
                  <label>Groq Model</label>
                  <input className="input-field" value={groqModel} onChange={(e) => setGroqModel(e.target.value)} />
                </div>
                <div style={{ display: "grid", gap: 8 }}>
                  {[0, 1, 2, 3, 4].map((idx) => {
                    const meta = maskedCfg?.groq_keys?.[idx];
                    return (
                      <div key={idx} className="field" style={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: 10, alignItems: "center" }}>
                        <label style={{ margin: 0 }}>Groq Key #{idx + 1}</label>
                        <input
                          className="input-field"
                          type="password"
                          placeholder={meta?.configured ? `Configured (${meta.masked_key})` : "gsk_..."}
                          onChange={(e) => {
                            const copy = [...groqKeys];
                            copy[idx] = e.target.value;
                            setGroqKeys(copy);
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              {/* Gemini 3x */}
              <div className="panel-card">
                <div className="panel-title">
                  <h3>Gemini Pool (3 Slots)</h3>
                  <span className="badge badge-info">
                    {(maskedCfg?.gemini_keys || []).filter((k) => k.configured).length}/3 set
                  </span>
                </div>
                <div className="field" style={{ marginBottom: 12 }}>
                  <label>Gemini Model</label>
                  <input className="input-field" value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)} />
                </div>
                <div style={{ display: "grid", gap: 8 }}>
                  {[0, 1, 2].map((idx) => {
                    const meta = maskedCfg?.gemini_keys?.[idx];
                    return (
                      <div key={idx} className="field" style={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: 10, alignItems: "center" }}>
                        <label style={{ margin: 0 }}>Gemini Key #{idx + 1}</label>
                        <input
                          className="input-field"
                          type="password"
                          placeholder={meta?.configured ? `Configured (${meta.masked_key})` : "AIza..."}
                          onChange={(e) => {
                            const copy = [...geminiKeys];
                            copy[idx] = e.target.value;
                            setGeminiKeys(copy);
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Ollama */}
              <div className="panel-card">
                <div className="panel-title">
                  <h3>Local Ollama (1 Slot)</h3>
                  <span className="badge badge-ok">Local</span>
                </div>
                <div className="field-grid">
                  <div className="field">
                    <label>Base URL</label>
                    <input className="input-field" value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Model</label>
                    <input className="input-field" value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)} />
                  </div>
                </div>
                <div style={{ fontSize: 12, color: "#64748b", marginTop: 10 }}>
                  Tip: run <span className="code-chip">ollama pull {ollamaModel}</span> to enable local offline inference.
                </div>
              </div>

              {/* Active Limits */}
              <div className="panel-card">
                <div className="panel-title">
                  <h3><Server size={16} /> Active Safety Limits & Storage</h3>
                  <ShieldCheck size={16} color="#16a34a" />
                </div>
                <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748b" }}>Analyzer max files</span>
                    <strong>{sys?.limits?.maxAnalyzeFiles?.toLocaleString() ?? 5000}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748b" }}>Converter max files</span>
                    <strong>{sys?.limits?.maxConvertFiles ?? 100}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748b" }}>Max ZIP upload size</span>
                    <strong>{Math.round((sys?.limits?.maxZipBytes || 104857600) / (1024 * 1024))} MB</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748b" }}>Max decompressed size</span>
                    <strong>{Math.round((sys?.limits?.maxDecompressedBytes || 524288000) / (1024 * 1024))} MB</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748b" }}>Database mode</span>
                    <span className="badge badge-muted">{sys?.mongodb?.mode || "unknown"}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748b" }}>Queue mode</span>
                    <span className="badge badge-muted">{sys?.redis?.mode || "unknown"}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
