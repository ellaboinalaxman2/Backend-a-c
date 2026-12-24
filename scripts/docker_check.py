"""Run inside the AI container while the Compose stack is running."""
import asyncio
import io
from pathlib import Path
import tempfile
import time
import zipfile
import httpx
from app.static_tools import run_static_tools, sandbox_check

with tempfile.TemporaryDirectory(dir="/app/storage/tmp") as temp:
    root = Path(temp)
    (root / "sample.py").write_text("value = eval('1')\n")
    (root / "sample.js").write_text("const value = eval('1');\n")
    files = [{"abs_path": str(root / n), "rel_path": n, "ext": Path(n).suffix}
             for n in ("sample.py", "sample.js")]
    results = asyncio.run(run_static_tools(files, 20))
    print("static tools", {k: v["status"] for k, v in results.items()})
    assert all(v["status"] == "checked" for v in results.values())
    result = asyncio.run(sandbox_check("x = 1", ".py", 3))
    print("sandbox", result["status"], result.get("valid"))
    assert result.get("valid")
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("main.py", "from fastapi import FastAPI\napp=FastAPI()\n@app.get('/health')\ndef health(): return {}\n")
    with httpx.Client(base_url="http://api:3100", timeout=30, trust_env=False) as client:
        for _ in range(60):
            try:
                if client.get("/health").is_success:
                    break
            except httpx.HTTPError:
                pass
            time.sleep(.5)
        for kind in ("analyzer", "converter"):
            response = client.post(f"/api/{kind}/upload", files={"file": ("sample.zip", archive.getvalue(), "application/zip")},
                                   data={"targetStack": "express"})
            response.raise_for_status()
            job = response.json()["jobId"]
            try:
                for _ in range(120):
                    info = client.get(f"/api/jobs/{job}", params={"full": 1}).json()["job"]
                    if info["status"] in ("completed", "failed"):
                        break
                    time.sleep(.5)
                assert info["status"] == "completed", info.get("error")
                print(kind, info["status"])
                if kind == "converter":
                    client.get(f"/api/converter/jobs/{job}/download").raise_for_status()
            finally:
                client.delete(f"/api/jobs/{job}")

