import { useRef, useState } from "react";
import { FolderOpen, FileArchive, UploadCloud, CheckCircle2 } from "lucide-react";

export default function ProjectPicker({ input, disabled = false, accent = "blue" }) {
  const folderRef = useRef(null);
  const zipRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const { project, inputError, packing, selectFolder, selectZip } = input;
  return (
    <section className="project-picker">
      <div className={`project-drop ${accent} ${dragging ? "dragging" : ""}`}
        onDragOver={e => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => {
          e.preventDefault(); setDragging(false);
          if (!disabled) selectZip(e.dataTransfer.files?.[0]);
        }}>
        <UploadCloud size={30} />
        <strong>Select your backend project</strong>
        <span>Choose a folder or drop a ZIP archive here.</span>
        <div className="picker-actions">
          <button type="button" className="btn btn-blue" disabled={disabled} onClick={() => folderRef.current?.click()}>
            <FolderOpen size={17} /> Browse folders
          </button>
          <button type="button" className="btn btn-outline" disabled={disabled} onClick={() => zipRef.current?.click()}>
            <FileArchive size={17} /> Choose ZIP
          </button>
        </div>
        <input ref={folderRef} type="file" webkitdirectory="" multiple hidden
          onChange={e => { selectFolder(e.target.files); e.target.value = ""; }} />
        <input ref={zipRef} type="file" accept=".zip,application/zip" hidden
          onChange={e => { selectZip(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {inputError && <div role="alert" className="alert alert-error">{inputError}</div>}
      {project && <div className="project-selected">
        <CheckCircle2 size={20} />
        <div><strong>{project.name}</strong>
          <small>{project.kind === "folder"
            ? `${project.count} ${project.count === 1 ? "file" : "files"} · ${project.stack}${project.skipped ? ` · ${project.skipped} skipped` : ""}`
            : `${(project.totalBytes / 1024 / 1024).toFixed(1)} MB ZIP`}</small>
        </div>
      </div>}
      {packing && <p role="status">Preparing folder · {packing.done}/{packing.total} files</p>}
    </section>
  );
}
