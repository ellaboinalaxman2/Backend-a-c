import { Zip, ZipDeflate, ZipPassThrough } from "fflate";

self.onmessage = async ({ data }) => {
  try {
    const chunks = [];
    let bytes = 0;
    let zipError;
    let finished = false;
    const zip = new Zip((err, chunk, final) => {
      if (err) { zipError = err; return; }
      bytes += chunk.length;
      if (bytes > data.maxZipBytes) { zipError = new Error("ZIP exceeds the upload size limit."); return; }
      chunks.push(chunk);
      if (final) finished = true;
    });
    for (let i = 0; i < data.files.length; i++) {
      const { file, path } = data.files[i];
      const compressed = /\.(png|jpe?g|gif|webp|pdf|zip|woff2?|mp[34])$/i.test(path);
      const entry = compressed ? new ZipPassThrough(path) : new ZipDeflate(path, { level: 1 });
      zip.add(entry);
      entry.push(new Uint8Array(await file.arrayBuffer()), true);
      if (zipError) throw zipError;
      if (i % 25 === 0 || i === data.files.length - 1) {
        self.postMessage({ type: "progress", done: i + 1, total: data.files.length });
      }
    }
    zip.end();
    if (zipError) throw zipError;
    if (!finished) throw new Error("Unable to finish the ZIP archive.");
    self.postMessage({ type: "done", blob: new Blob(chunks, { type: "application/zip" }) });
  } catch (error) {
    self.postMessage({ type: "error", message: error.message || "Could not package the folder." });
  }
};
