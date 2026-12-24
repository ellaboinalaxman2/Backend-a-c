from __future__ import annotations

import os
import re
from pathlib import Path
import time
from typing import Any, Dict, Optional

import httpx
from fastapi import Body, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .ai_orchestrator import orchestrator
from .analyzer import analyze_project_zip
from .config import (
    BACKEND_CALLBACK_URL,
    STORAGE_DIR,
    MAX_ANALYZE_FILES,
    MAX_CONVERT_FILES,
    MAX_DECOMPRESSED_BYTES,
    MAX_SINGLE_FILE_BYTES,
    MAX_ZIP_BYTES,
    OLLAMA_BASE_URL,
    OLLAMA_MODEL,
)
from .converter import TARGET_STACKS, convert_project_zip
from .pdf_report import render_report
from .zip_safety import ZipSafetyError

app = FastAPI(title="Backend Intelligence AI Service", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3100",
        "http://127.0.0.1:3100",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)

START = time.time()


class AnalyzeRequest(BaseModel):
    job_id: str
    zip_path: str
    callback_url: Optional[str] = None


class ConvertRequest(BaseModel):
    job_id: str
    zip_path: str
    output_dir: str
    source_stack: str = "auto"
    target_stack: str = "express"
    concurrency: int = Field(default=12, ge=1, le=12)
    callback_url: Optional[str] = None


def _validate_paths(job_id: str, zip_path: str, output_dir: str | None = None):
    if not re.fullmatch(r"(?:an|cv)_[a-f0-9]{12}", job_id):
        raise HTTPException(status_code=400, detail="Invalid job ID")
    upload_root = (STORAGE_DIR / "uploads").resolve()
    if not Path(zip_path).resolve().is_relative_to(upload_root):
        raise HTTPException(status_code=400, detail="Invalid upload path")
    if output_dir is not None:
        expected = (STORAGE_DIR / "converted" / f"job_{job_id}").resolve()
        if Path(output_dir).resolve() != expected:
            raise HTTPException(status_code=400, detail="Invalid output path")


def _make_progress_cb(job_id: str, callback_url: Optional[str]):
    base = BACKEND_CALLBACK_URL
    url = f"{base}/api/internal/jobs/{job_id}/progress"

    async def send(progress, stage, message):
        try:
            async with httpx.AsyncClient(timeout=0.7) as client:
                await client.post(url, json={"progress": progress, "stage": stage, "message": message})
        except httpx.HTTPError:
            pass

    async def cb(progress: int, stage: str, message: str) -> None:
        # Progress delivery must never hold up processing.
        import asyncio
        asyncio.create_task(send(progress, stage, message))

    return cb


@app.get("/health")
async def health():
    status = orchestrator.get_status()
    return {
        "success": True,
        "service": "AI Processing Service",
        "status": "running",
        "uptime_sec": round(time.time() - START, 1),
        "ollama_url": os.getenv("OLLAMA_BASE_URL", OLLAMA_BASE_URL),
        "model": os.getenv("OLLAMA_MODEL", OLLAMA_MODEL),
        "providers": {
            "total_slots": status["total_slots"],
            "configured_slots": status["configured_slots"],
            "available_slots": status["available_slots"],
            "cloud_configured": status["cloud_configured"],
        },
        "limits": {
            "max_zip_bytes": MAX_ZIP_BYTES,
            "max_decompressed_bytes": MAX_DECOMPRESSED_BYTES,
            "max_analyze_files": MAX_ANALYZE_FILES,
            "max_convert_files": MAX_CONVERT_FILES,
            "max_single_file_bytes": MAX_SINGLE_FILE_BYTES,
        },
    }


@app.get("/providers/status")
async def providers_status():
    status = orchestrator.get_status()
    ollama = await orchestrator.probe_ollama()
    return {"success": True, **status, "ollama_probe": ollama}


@app.post("/providers/reload")
async def providers_reload():
    orchestrator.reload()
    return {"success": True, **orchestrator.get_status()}


@app.post("/providers/test")
async def providers_test():
    res = await orchestrator.test_all()
    return {"success": True, **res}


@app.get("/stacks")
def get_stacks():
    return {"success": True, "stacks": TARGET_STACKS}


@app.post("/reports/pdf")
def report_pdf(report: Dict[str, Any] = Body(...)):
    return Response(content=render_report(report), media_type="application/pdf")


@app.post("/analyze")
async def analyze(req: AnalyzeRequest):
    _validate_paths(req.job_id, req.zip_path)
    try:
        cb = _make_progress_cb(req.job_id, req.callback_url)
        report = await analyze_project_zip(req.zip_path, req.job_id, progress_cb=cb)
        return {"success": True, "report": report}
    except ZipSafetyError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Analysis failed: {exc}")


@app.post("/convert")
async def convert(req: ConvertRequest):
    _validate_paths(req.job_id, req.zip_path, req.output_dir)
    try:
        cb = _make_progress_cb(req.job_id, req.callback_url)
        result = await convert_project_zip(
            zip_path=req.zip_path,
            job_id=req.job_id,
            source_stack=req.source_stack,
            target_stack=req.target_stack,
            output_dir=req.output_dir,
            concurrency=req.concurrency,
            progress_cb=cb,
        )
        return {"success": True, "result": result}
    except (ZipSafetyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Conversion failed: {exc}")
