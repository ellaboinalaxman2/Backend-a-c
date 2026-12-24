import { useCallback, useEffect, useRef, useState } from "react";

const ignored = new Set(["node_modules", ".git", ".next", "dist", "build", "target", "venv",
  ".venv", "__pycache__", "coverage", ".idea", ".vscode", "vendor", ".pytest_cache", "bin", "obj"]);
const MAX_FILE = 2 * 1024 * 1024;
const MAX_EXPANDED = 500 * 1024 * 1024;
const MAX_ZIP = 100 * 1024 * 1024;

export function prepareFolder(fileList, limit) {
  const entries = [];
  let skipped = 0;
  let totalBytes = 0;
  let root = "";
  const languages = {};
  for (const file of Array.from(fileList)) {
    const parts = (file.webkitRelativePath || file.name).replaceAll("\\", "/").split("/");
    if (!root) root = parts.length > 1 ? parts[0] : "project";
    const relative = parts.length > 1 ? parts.slice(1) : parts;
    const name = (relative.at(-1) || "").toLowerCase();
    if (relative.some(p => !p || p === "." || p === "..") ||
        relative.slice(0, -1).some(p => ignored.has(p.toLowerCase())) ||
        name === ".env" || name.startsWith(".env.") || /\.(pem|key|p12|pfx)$/i.test(name) ||
        ["id_rsa", "id_ed25519"].includes(name) || file.size > MAX_FILE) {
      skipped++;
      continue;
    }
    entries.push({ file, path: relative.join("/") });
    totalBytes += file.size;
    const ext = name.split(".").at(-1);
    const lang = ({ js: "JavaScript/TypeScript", jsx: "JavaScript/TypeScript", ts: "JavaScript/TypeScript",
      tsx: "JavaScript/TypeScript", py: "Python", java: "Java", go: "Go", cs: "C#", php: "PHP" })[ext];
    if (lang) languages[lang] = (languages[lang] || 0) + 1;
  }
  if (!entries.length) throw new Error("No supported files found in this folder.");
  if (entries.length > limit) throw new Error(`This folder has ${entries.length} included files. The limit is ${limit}.`);
  if (totalBytes > MAX_EXPANDED) throw new Error("The folder exceeds the 500 MB expanded size limit.");
  const stack = Object.entries(languages).sort((a, b) => b[1] - a[1])[0]?.[0] || "Undetected";
  return { kind: "folder", name: root, entries, count: entries.length, skipped, totalBytes, stack };
}

export function useProjectInput(limit) {
  const [project, setProject] = useState(null);
  const [inputError, setInputError] = useState("");
  const [packing, setPacking] = useState(null);
  const workerRef = useRef(null);
  useEffect(() => () => workerRef.current?.terminate(), []);

  const selectFolder = useCallback((files) => {
    if (!files?.length) return;
    setInputError("");
    try { setProject(prepareFolder(files, limit)); }
    catch (error) { setProject(null); setInputError(error.message); }
  }, [limit]);

  const selectZip = useCallback((file) => {
    if (!file) return;
    setInputError("");
    if (!file.name.toLowerCase().endsWith(".zip") || file.size > MAX_ZIP) {
      setProject(null);
      setInputError("Select a ZIP archive smaller than 100 MB.");
      return;
    }
    setProject({ kind: "zip", name: file.name, file, totalBytes: file.size });
  }, []);

  const reset = useCallback(() => {
    setProject(null); setInputError(""); setPacking(null);
  }, []);

  const getArchive = useCallback(async () => {
    if (!project) throw new Error("Select a project first.");
    if (project.kind === "zip") return project.file;
    setPacking({ done: 0, total: project.count });
    try {
      const blob = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL("../workers/folderZip.js", import.meta.url), { type: "module" });
        workerRef.current = worker;
        worker.onmessage = ({ data }) => {
          if (data.type === "progress") setPacking({ done: data.done, total: data.total });
          if (data.type === "done") { worker.terminate(); workerRef.current = null; resolve(data.blob); }
          if (data.type === "error") { worker.terminate(); workerRef.current = null; reject(new Error(data.message)); }
        };
        worker.onerror = () => { worker.terminate(); workerRef.current = null; reject(new Error("Folder packaging failed.")); };
        worker.postMessage({ files: project.entries, maxZipBytes: MAX_ZIP });
      });
      return new File([blob], `${project.name}.zip`, { type: "application/zip" });
    } finally { setPacking(null); }
  }, [project]);

  return { project, inputError, packing, selectFolder, selectZip, reset, getArchive };
}
