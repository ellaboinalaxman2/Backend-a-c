from __future__ import annotations

import os
import shutil
import stat
import zipfile
from pathlib import Path, PurePosixPath
from typing import Dict, List, Tuple

from .config import (
    MAX_COMPRESSION_RATIO,
    MAX_DECOMPRESSED_BYTES,
    MAX_SINGLE_FILE_BYTES,
)

IGNORED_DIRS = {
    "node_modules",
    ".git",
    "__pycache__",
    "venv",
    ".venv",
    "env",
    ".next",
    "dist",
    "build",
    "target",
    ".idea",
    ".vscode",
    "coverage",
    ".pytest_cache",
    ".mypy_cache",
    "vendor",
    ".gradle",
    "bin",
    "obj",
}

IGNORED_FILES = {
    ".DS_Store",
    "Thumbs.db",
}

BINARY_EXTENSIONS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".tiff", ".svgz",
    ".pdf", ".zip", ".tar", ".gz", ".7z", ".rar", ".jar", ".war", ".class",
    ".pyc", ".pyo", ".so", ".dll", ".dylib", ".exe", ".bin", ".woff", ".woff2",
    ".ttf", ".eot", ".otf", ".mp3", ".mp4", ".wav", ".avi", ".mov", ".sqlite",
    ".db", ".lockb", ".wasm",
}


class ZipSafetyError(ValueError):
    """Raised when an uploaded archive violates security or size limits."""


def _is_ignored_path(rel_posix: str) -> bool:
    parts = PurePosixPath(rel_posix).parts
    if not parts:
        return True
    name = parts[-1].lower()
    if (name == ".env" or name.startswith(".env.") or
            name.endswith((".pem", ".key", ".p12", ".pfx")) or name in ("id_rsa", "id_ed25519")):
        return True
    if parts[-1] in IGNORED_FILES:
        return True
    return any(part in IGNORED_DIRS for part in parts[:-1])


def _is_symlink_info(info: zipfile.ZipInfo) -> bool:
    mode = info.external_attr >> 16
    return stat.S_ISLNK(mode)


def _normalize_member_path(name: str) -> str:
    raw = name.replace("\\", "/")
    if raw.startswith("/") or (len(raw) >= 2 and raw[1] == ":"):
        raise ZipSafetyError(f"Unsafe absolute path in ZIP: {name}")
    parts = [p for p in PurePosixPath(raw).parts if p not in ("", ".")]
    if any(p == ".." for p in parts):
        raise ZipSafetyError(f"Zip-slip path traversal detected: {name}")
    if any(":" in p or "\x00" in p or p.endswith((" ", ".")) for p in parts):
        raise ZipSafetyError(f"Unsafe archive path: {name}")
    reserved = {"CON", "PRN", "AUX", "NUL"} | {f"{prefix}{n}" for prefix in ("COM", "LPT") for n in "123456789¹²³"}
    if any(p.split(".", 1)[0].upper() in reserved for p in parts):
        raise ZipSafetyError(f"Reserved archive path: {name}")
    return "/".join(parts)


def strip_common_root(rel_paths: List[str]) -> str:
    """If all files share one top-level folder, return it so analysis stays clean."""
    top_levels = {p.split("/", 1)[0] for p in rel_paths if "/" in p}
    root_files = [p for p in rel_paths if "/" not in p]
    if not root_files and len(top_levels) == 1:
        return next(iter(top_levels))
    return ""


def safe_extract_zip(
    zip_path: str | Path,
    dest_dir: str | Path,
    max_files: int,
    max_decompressed_bytes: int = MAX_DECOMPRESSED_BYTES,
    max_single_file_bytes: int = MAX_SINGLE_FILE_BYTES,
) -> Dict:
    """Safely extract a ZIP archive with zip-slip, zip-bomb, and file count guards."""
    zip_path = Path(zip_path)
    dest_dir = Path(dest_dir).resolve()

    if not zip_path.exists():
        raise ZipSafetyError(f"ZIP file not found: {zip_path}")
    if not zipfile.is_zipfile(zip_path):
        raise ZipSafetyError("Uploaded file is not a valid ZIP archive.")

    dest_dir.mkdir(parents=True, exist_ok=True)
    if any(dest_dir.iterdir()):
        raise ZipSafetyError("Extraction directory must be empty.")

    valid_entries: List[Tuple[zipfile.ZipInfo, str]] = []
    skipped_ignored = 0
    skipped_symlinks = 0
    skipped_oversized = 0
    skipped_binary = 0
    declared_total = 0

    with zipfile.ZipFile(zip_path, "r") as zf:
        entries = zf.infolist()
        if len(entries) > max(10000, max_files * 10):
            raise ZipSafetyError("Archive contains too many entries.")
        seen = set()
        for info in entries:
            if info.is_dir():
                continue
            if _is_symlink_info(info):
                skipped_symlinks += 1
                continue

            norm = _normalize_member_path(info.filename)
            if not norm or _is_ignored_path(norm):
                skipped_ignored += 1
                continue

            folded = norm.casefold()
            if folded in seen:
                raise ZipSafetyError(f"Duplicate archive path: {norm}")
            seen.add(folded)
            if info.file_size > max_single_file_bytes:
                skipped_oversized += 1
                continue

            if info.compress_size > 0:
                ratio = info.file_size / max(info.compress_size, 1)
                if ratio > MAX_COMPRESSION_RATIO and info.file_size > 1024 * 1024:
                    raise ZipSafetyError(
                        f"Suspicious compression ratio ({ratio:.1f}x) detected in {norm}."
                    )

            declared_total += info.file_size
            if declared_total > max_decompressed_bytes:
                raise ZipSafetyError(
                    f"Decompressed archive exceeds limit ({max_decompressed_bytes // (1024 * 1024)} MB)."
                )

            valid_entries.append((info, norm))

        if len(valid_entries) == 0:
            raise ZipSafetyError("No analyzable source files found in archive.")

        if len(valid_entries) > max_files:
            raise ZipSafetyError(
                f"Archive contains {len(valid_entries)} files, exceeding the limit of {max_files} files."
            )

        common_root = strip_common_root([norm for _, norm in valid_entries])
        extracted_files: List[Dict] = []
        actual_total = 0
        safe_directories = {dest_dir}

        for info, norm in valid_entries:
            rel_path = norm
            if common_root and rel_path.startswith(common_root + "/"):
                rel_path = rel_path[len(common_root) + 1 :]
            if not rel_path:
                continue

            target = dest_dir / rel_path
            parent = target.parent
            if parent not in safe_directories:
                parent.mkdir(parents=True, exist_ok=True)
                resolved_parent = parent.resolve()
                if not resolved_parent.is_relative_to(dest_dir):
                    raise ZipSafetyError(f"Path escape blocked for entry: {norm}")
                safe_directories.add(parent)
            bytes_written = 0
            with zf.open(info, "r") as src, open(target, "xb") as dst:
                while True:
                    chunk = src.read(65536)
                    if not chunk:
                        break
                    bytes_written += len(chunk)
                    actual_total += len(chunk)
                    if bytes_written > max_single_file_bytes:
                        raise ZipSafetyError(f"File exceeded max size while extracting: {rel_path}")
                    if actual_total > max_decompressed_bytes:
                        raise ZipSafetyError("Archive exceeded max decompressed size while extracting.")
                    dst.write(chunk)

            ext = target.suffix.lower()
            is_binary = ext in BINARY_EXTENSIONS
            if is_binary:
                skipped_binary += 1
            extracted_files.append(
                {
                    "rel_path": rel_path,
                    "abs_path": str(target),
                    "size": bytes_written,
                    "ext": ext,
                    "is_binary": is_binary,
                }
            )

    return {
        "dest_dir": str(dest_dir),
        "common_root": common_root,
        "files": extracted_files,
        "stats": {
            "total_extracted": len(extracted_files),
            "total_bytes": actual_total,
            "skipped_ignored": skipped_ignored,
            "skipped_symlinks": skipped_symlinks,
            "skipped_oversized": skipped_oversized,
            "skipped_binary": skipped_binary,
        },
    }


def is_probably_text(path: str | Path) -> bool:
    p = Path(path)
    if p.suffix.lower() in BINARY_EXTENSIONS:
        return False
    try:
        with open(p, "rb") as f:
            sample = f.read(2048)
        return b"\x00" not in sample
    except OSError:
        return False


def cleanup_directory(path: str | Path | None) -> bool:
    if not path:
        return False
    p = Path(path)
    if p.exists():
        shutil.rmtree(p, ignore_errors=True)
        return True
    return False
