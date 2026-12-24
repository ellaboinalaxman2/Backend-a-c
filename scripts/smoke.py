"""Local end-to-end smoke test. Run with the AI service virtualenv Python."""
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import zipfile
import httpx

root = Path(__file__).resolve().parents[1]
env = dict(os.environ, PORT="13100", AI_SERVICE_URL="http://127.0.0.1:18000",
           BACKEND_CALLBACK_URL="http://127.0.0.1:13100", AI_CLOUD_ENABLED="false",
           AI_LOCAL_ENABLED="false", NO_PROXY="localhost,127.0.0.1")
flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
processes = []
with tempfile.TemporaryFile() as logs:
    try:
        for cmd, cwd in [
            ([sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "18000"], root / "ai-service"),
            (["node", "backend/src/server.js"], root),
        ]:
            processes.append(subprocess.Popen(cmd, cwd=cwd, env=env, stdout=logs, stderr=logs, creationflags=flags))
        with httpx.Client(base_url="http://127.0.0.1:13100", timeout=5, trust_env=False) as client:
            for _ in range(60):
                try:
                    if client.get("/health").is_success and httpx.get("http://127.0.0.1:18000/health", trust_env=False).is_success:
                        break
                except httpx.HTTPError:
                    pass
                time.sleep(0.5)
            else:
                raise RuntimeError("Services did not start")
            buffer = io.BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("main.py", "from fastapi import FastAPI\napp=FastAPI()\n@app.get('/health')\ndef health(): return {'ok': True}\n")
            for kind in ("analyzer", "converter"):
                response = client.post(f"/api/{kind}/upload", files={"file": ("sample.zip", buffer.getvalue(), "application/zip")},
                                       data={"targetStack": "express"})
                response.raise_for_status()
                job = response.json()["jobId"]
                try:
                    for _ in range(120):
                        info = client.get(f"/api/jobs/{job}", params={"full": 1}).json()["job"]
                        if info["status"] in ("completed", "failed"):
                            break
                        time.sleep(0.5)
                    assert info["status"] == "completed", info.get("error")
                    assert info["resultData"]
                    if kind == "converter":
                        download = client.get(f"/api/converter/jobs/{job}/download")
                        download.raise_for_status()
                        with zipfile.ZipFile(io.BytesIO(download.content)) as archive:
                            assert "conversion-report.json" in archive.namelist()
                    print(kind, "completed")
                finally:
                    client.delete(f"/api/jobs/{job}")
    except Exception:
        logs.seek(0)
        print(logs.read().decode(errors="replace")[-3000:])
        raise
    finally:
        for process in reversed(processes):
            process.terminate()
        for process in processes:
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
