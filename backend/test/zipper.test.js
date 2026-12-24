const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { zipDirectory } = require("../src/services/zipper");

test("exports a project as a ZIP archive", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "bi-test-"));
  try {
    const source = path.join(temp, "source");
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, "main.py"), "print('hello')\n");
    const output = path.join(temp, "project.zip");
    const result = await zipDirectory(source, output);
    assert.ok(result.bytes > 0);
    assert.equal(fs.readFileSync(output).subarray(0, 4).toString("hex"), "504b0304");
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
