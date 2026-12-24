import axios from "axios";

export const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:3100").replace(/\/$/, "");
export const AI_BASE = (import.meta.env.VITE_AI_URL || "http://localhost:8000").replace(/\/$/, "");

export function getWsUrl(jobId) {
  const wsBase = API_BASE.replace(/^http/, "ws");
  return `${wsBase}/ws?jobId=${encodeURIComponent(jobId)}`;
}

const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
  headers: { "Content-Type": "application/json" },
});

const ai = axios.create({
  baseURL: AI_BASE,
  timeout: 10000,
});

export const checkBackend = async () => (await api.get("/health")).data;
export const checkAIService = async () => (await ai.get("/health")).data;
export const getSystemStatus = async () => (await api.get("/api/status")).data;

export const uploadAnalyzerZip = async (file, onUploadProgress) => {
  const fd = new FormData();
  fd.append("file", file);
  const { data } = await api.post("/api/analyzer/upload", fd, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 120000,
    onUploadProgress,
  });
  return data;
};

export const uploadConverterZip = async (file, sourceStack, targetStack, onUploadProgress) => {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("sourceStack", sourceStack);
  fd.append("targetStack", targetStack);
  const { data } = await api.post("/api/converter/upload", fd, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 120000,
    onUploadProgress,
  });
  return data;
};

export const getJobs = async (type = null, limit = 30) => {
  const params = { limit };
  if (type) params.type = type;
  const { data } = await api.get("/api/jobs", { params });
  return data;
};

export const getJob = async (jobId, full = false) => {
  const { data } = await api.get(`/api/jobs/${jobId}`, {
    params: full ? { full: 1 } : {},
  });
  return data;
};

export const deleteJob = async (jobId) => (await api.delete(`/api/jobs/${jobId}`)).data;

export const getAnalyzerReport = async (jobId) => (await api.get(`/api/analyzer/reports/${jobId}`)).data;
export const getAnalyzerReportDownloadUrl = (jobId) => `${API_BASE}/api/analyzer/reports/${jobId}/download`;
export const getAnalyzerPdfDownloadUrl = (jobId) => `${API_BASE}/api/analyzer/reports/${encodeURIComponent(jobId)}/pdf`;
export const getConverterZipDownloadUrl = (jobId) => `${API_BASE}/api/converter/jobs/${jobId}/download`;
export const getConverterLogsDownloadUrl = (jobId) => `${API_BASE}/api/converter/jobs/${jobId}/logs`;

export const getStacks = async () => (await api.get("/api/stacks")).data;
export const getProviders = async () => (await api.get("/api/providers")).data;
export const saveProviders = async (payload) => (await api.post("/api/providers", payload)).data;
export const testProviders = async () => (await api.post("/api/providers/test", {}, { timeout: 30000 })).data;

export default api;
