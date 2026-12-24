"""Syntax validation only. Uploaded code is never executed."""
import ast
import subprocess
import tempfile
from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI()

class Check(BaseModel):
    language: str
    code: str = Field(max_length=100000)

@app.get("/health")
def health():
    return {"status": "ready"}

@app.post("/check")
def check(req: Check):
    if req.language == "python":
        try:
            ast.parse(req.code)
            return {"status": "checked", "valid": True, "issues": []}
        except SyntaxError as exc:
            return {"status": "checked", "valid": False, "issues": [f"Syntax error at line {exc.lineno}"]}
    if req.language == "javascript":
        try:
            p = subprocess.run(["node", "--check", "--input-type=module"], input=req.code,
                               capture_output=True, text=True, timeout=2, env={"PATH": "/usr/local/bin:/usr/bin:/bin"})
            return {"status": "checked", "valid": p.returncode == 0,
                    "issues": [] if p.returncode == 0 else ["JavaScript syntax error"]}
        except (OSError, subprocess.TimeoutExpired):
            return {"status": "error", "valid": False, "issues": ["Syntax check unavailable"]}
    return {"status": "unsupported", "valid": False, "issues": ["Unsupported language"]}
