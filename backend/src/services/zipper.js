const fs = require("node:fs");
const path = require("node:path");
const { ZipFile } = require("yazl");

async function zipDirectory(sourceDir, outputZipPath) {
  await fs.promises.mkdir(path.dirname(outputZipPath), { recursive: true });
  const root = path.resolve(sourceDir);
  const entries = [];
  async function collect(directory) {
    for (const entry of await fs.promises.readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isDirectory()) await collect(absolute);
      else if (entry.isFile()) entries.push({ absolute, relative });
    }
  }
  await collect(root);
  return new Promise((resolve, reject) => {
    const archive = new ZipFile();
    const output = fs.createWriteStream(outputZipPath);
    archive.on("error", err => { output.destroy(); reject(err); });
    output.on("error", reject);
    output.on("close", () => {
      if (output.writableFinished) {
        resolve({ zipPath: outputZipPath, bytes: fs.statSync(outputZipPath).size });
      }
    });
    archive.outputStream.pipe(output);
    for (const entry of entries) archive.addFile(entry.absolute, entry.relative);
    archive.end();
  });
}

module.exports = { zipDirectory };
