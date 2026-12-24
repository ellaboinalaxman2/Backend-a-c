from __future__ import annotations

import asyncio
import json
import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx

from .config import BASE_DIR, OLLAMA_BASE_URL, OLLAMA_MODEL

PROVIDERS_FILE = Path(os.getenv("PROVIDERS_FILE", str(BASE_DIR / ".env.providers.json")))


def _mask_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 10:
        return "*" * len(key)
    return f"{key[:6]}...{key[-4:]}"


def _safe_error(exc: Exception) -> str:
    match = re.search(r"HTTP (\d{3})", str(exc))
    if match:
        return f"HTTP {match.group(1)}"
    if "Rate limited" in str(exc):
        return "Rate limited (429)"
    return type(exc).__name__


@dataclass
class ProviderSlot:
    id: str
    provider: str
    label: str
    api_key: str = ""
    base_url: str = ""
    model: str = ""
    enabled: bool = True
    cooldown_until: float = 0.0
    success_count: int = 0
    error_count: int = 0
    rate_limit_hits: int = 0
    last_latency_ms: float = 0.0
    last_error: str = ""
    last_used_at: float = 0.0
    in_flight: int = 0
    extra: Dict[str, Any] = field(default_factory=dict)

    @property
    def configured(self) -> bool:
        if self.provider == "ollama":
            return bool(self.base_url and self.model and self.enabled)
        return bool(self.api_key and self.enabled)

    @property
    def available(self) -> bool:
        return self.configured and time.time() >= self.cooldown_until

    def to_public_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "provider": self.provider,
            "label": self.label,
            "model": self.model,
            "base_url": self.base_url,
            "enabled": self.enabled,
            "configured": self.configured,
            "available": self.available,
            "masked_key": _mask_key(self.api_key) if self.provider != "ollama" else "local",
            "cooldown_remaining_sec": max(0, round(self.cooldown_until - time.time(), 1)),
            "success_count": self.success_count,
            "error_count": self.error_count,
            "rate_limit_hits": self.rate_limit_hits,
            "last_latency_ms": round(self.last_latency_ms, 1),
            "last_error": self.last_error,
        }


class MultiAIOrchestrator:
    """
    Orchestrates 12 configurable provider slots with failover.
    Handles cooldowns, rate-limit backoff, least-busy selection, and automatic failover.
    """

    def __init__(self) -> None:
        self.slots: List[ProviderSlot] = []
        self._rr_index = 0
        self._lock = asyncio.Lock()
        self.reload()

    def _load_file_overrides(self) -> Dict[str, Any]:
        if PROVIDERS_FILE.exists():
            try:
                return json.loads(PROVIDERS_FILE.read_text(encoding="utf-8"))
            except Exception:
                return {}
        return {}

    def reload(self) -> None:
        overrides = self._load_file_overrides()
        slots: List[ProviderSlot] = []

        # 1x OpenRouter
        or_cfg = overrides.get("openrouter", {})
        slots.append(
            ProviderSlot(
                id="openrouter-1",
                provider="openrouter",
                label="OpenRouter (Primary Router)",
                api_key=or_cfg.get("api_key") or os.getenv("OPENROUTER_API_KEY", ""),
                base_url=or_cfg.get("base_url") or os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1"),
                model=or_cfg.get("model") or os.getenv("OPENROUTER_MODEL", "qwen/qwen-2.5-coder-32b-instruct"),
                enabled=bool(or_cfg.get("enabled", True)),
            )
        )

        # 5x Groq
        groq_keys_override = overrides.get("groq_keys", [])
        groq_model = overrides.get("groq_model") or os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")
        for i in range(1, 6):
            override_key = groq_keys_override[i - 1] if i - 1 < len(groq_keys_override) else ""
            env_key = os.getenv(f"GROQ_API_KEY_{i}", "")
            if i == 1 and not env_key:
                env_key = os.getenv("GROQ_API_KEY", "")
            slots.append(
                ProviderSlot(
                    id=f"groq-{i}",
                    provider="groq",
                    label=f"Groq Key #{i}",
                    api_key=(override_key if i <= len(groq_keys_override) else env_key).strip(),
                    base_url="https://api.groq.com/openai/v1",
                    model=groq_model,
                    enabled=True,
                )
            )

        # 3x Gemini
        gemini_keys_override = overrides.get("gemini_keys", [])
        gemini_model = overrides.get("gemini_model") or os.getenv("GEMINI_MODEL", "gemini-2.0-flash")
        for i in range(1, 4):
            override_key = gemini_keys_override[i - 1] if i - 1 < len(gemini_keys_override) else ""
            env_key = os.getenv(f"GEMINI_API_KEY_{i}", "")
            if i == 1 and not env_key:
                env_key = os.getenv("GEMINI_API_KEY", "")
            slots.append(
                ProviderSlot(
                    id=f"gemini-{i}",
                    provider="gemini",
                    label=f"Gemini Key #{i}",
                    api_key=(override_key if i <= len(gemini_keys_override) else env_key).strip(),
                    base_url="https://generativelanguage.googleapis.com/v1beta",
                    model=gemini_model,
                    enabled=True,
                )
            )

        # 3x DeepSeek (OpenAI-compatible API)
        deepseek_keys = overrides.get("deepseek_keys", [])
        for i in range(1, 4):
            key = deepseek_keys[i - 1] if i <= len(deepseek_keys) else os.getenv(f"DEEPSEEK_API_KEY_{i}", "")
            if i == 1 and not key and i > len(deepseek_keys):
                key = os.getenv("DEEPSEEK_API_KEY", "")
            slots.append(ProviderSlot(
                id=f"deepseek-{i}", provider="deepseek", label=f"DeepSeek Key #{i}",
                api_key=key.strip(), base_url="https://api.deepseek.com",
                model=overrides.get("deepseek_model") or os.getenv("DEEPSEEK_MODEL", "deepseek-chat"),
            ))

        # 1x Local Ollama (Qwen 2.5 3B)
        ol_cfg = overrides.get("ollama", {})
        slots.append(
            ProviderSlot(
                id="ollama-local",
                provider="ollama",
                label="Local Ollama (Qwen 2.5 3B)",
                base_url=(ol_cfg.get("base_url") or OLLAMA_BASE_URL).rstrip("/"),
                model=ol_cfg.get("model") or OLLAMA_MODEL,
                enabled=bool(ol_cfg.get("enabled", True)),
            )
        )

        if os.getenv("AI_CLOUD_ENABLED", "true").lower() in ("false", "0"):
            for slot in slots:
                if slot.provider != "ollama":
                    slot.enabled = False
        if os.getenv("AI_LOCAL_ENABLED", "true").lower() in ("false", "0"):
            for slot in slots:
                if slot.provider == "ollama":
                    slot.enabled = False
        slots = [slot for slot in slots if slot.provider != "openrouter" or slot.configured]
        self.slots = slots

    def configured_slots(self, prefer_cloud: bool = True) -> List[ProviderSlot]:
        items = [s for s in self.slots if s.configured]
        if prefer_cloud:
            cloud = [s for s in items if s.provider != "ollama"]
            local = [s for s in items if s.provider == "ollama"]
            return cloud + local
        return items

    def get_status(self) -> Dict[str, Any]:
        counts = {"openrouter": 0, "groq": 0, "gemini": 0, "deepseek": 0, "ollama": 0}
        for s in self.slots:
            if s.configured:
                counts[s.provider] += 1
        return {
            "total_slots": len(self.slots),
            "configured_slots": sum(1 for s in self.slots if s.configured),
            "available_slots": sum(1 for s in self.slots if s.available),
            "configured_by_provider": counts,
            "cloud_configured": sum(1 for s in self.slots if s.configured and s.provider != "ollama"),
            "providers": [s.to_public_dict() for s in self.slots],
        }

    async def _pick_next_slot(self, exclude_ids: set[str], prefer_cloud: bool = True) -> Optional[ProviderSlot]:
        async with self._lock:
            candidates = [
                s for s in self.slots
                if s.available and s.id not in exclude_ids
            ]
            if not candidates:
                return None

            if prefer_cloud:
                cloud = [s for s in candidates if s.provider != "ollama"]
                if cloud:
                    candidates = cloud

            # Sort primarily by in-flight load, tie-break with round-robin for spreading quotas
            candidates.sort(key=lambda s: (s.in_flight, s.last_used_at))
            chosen = candidates[0]
            chosen.in_flight += 1
            chosen.last_used_at = time.time()
            return chosen

    async def _call_openai_compatible(
        self, slot: ProviderSlot, system_prompt: str, user_prompt: str, temperature: float, timeout: float
    ) -> str:
        url = f"{slot.base_url.rstrip('/')}/chat/completions"
        headers = {
            "Authorization": f"Bearer {slot.api_key}",
            "Content-Type": "application/json",
        }
        if slot.provider == "openrouter":
            headers["HTTP-Referer"] = "http://localhost:3000"
            headers["X-Title"] = "Backend Intelligence"

        payload = {
            "model": slot.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": temperature,
        }
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 429:
                slot.rate_limit_hits += 1
                slot.cooldown_until = time.time() + 45
                raise RuntimeError(f"Rate limited (429) on {slot.id}")
            if resp.status_code >= 400:
                raise RuntimeError(f"HTTP {resp.status_code} on {slot.id}")
            data = resp.json()
            choice = data["choices"][0]
            if choice.get("finish_reason") == "length":
                raise RuntimeError("Provider output was truncated")
            return choice["message"]["content"]

    async def _call_gemini(
        self, slot: ProviderSlot, system_prompt: str, user_prompt: str, temperature: float, timeout: float
    ) -> str:
        url = f"{slot.base_url}/models/{slot.model}:generateContent?key={slot.api_key}"
        payload = {
            "system_instruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {"temperature": temperature},
        }
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code == 429:
                slot.rate_limit_hits += 1
                slot.cooldown_until = time.time() + 45
                raise RuntimeError(f"Rate limited (429) on {slot.id}")
            if resp.status_code >= 400:
                raise RuntimeError(f"HTTP {resp.status_code} on {slot.id}")
            data = resp.json()
            candidates = data.get("candidates") or []
            if not candidates:
                raise RuntimeError(f"Empty Gemini response on {slot.id}")
            if candidates[0].get("finishReason") == "MAX_TOKENS":
                raise RuntimeError("Provider output was truncated")
            parts = candidates[0].get("content", {}).get("parts", [])
            return "".join(p.get("text", "") for p in parts)

    async def _call_ollama(
        self, slot: ProviderSlot, system_prompt: str, user_prompt: str, temperature: float, timeout: float
    ) -> str:
        url = f"{slot.base_url}/api/chat"
        payload = {
            "model": slot.model,
            "stream": False,
            "options": {"temperature": temperature},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code >= 400:
                raise RuntimeError(f"Ollama HTTP {resp.status_code}")
            data = resp.json()
            if data.get("done_reason") == "length":
                raise RuntimeError("Provider output was truncated")
            return data.get("message", {}).get("content", "")

    async def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.2,
        max_attempts: int = 4,
        timeout: float = 35.0,
        prefer_cloud: bool = True,
        only_slot_id: str | None = None,
    ) -> Dict[str, Any]:
        """Run a prompt across available providers with automatic failover."""
        exclude: set[str] = {s.id for s in self.slots if only_slot_id and s.id != only_slot_id}
        errors: List[str] = []

        for attempt in range(max_attempts):
            slot = await self._pick_next_slot(exclude, prefer_cloud=prefer_cloud)
            if slot is None:
                break
            exclude.add(slot.id)
            t0 = time.perf_counter()
            try:
                if slot.provider in ("openrouter", "groq", "deepseek"):
                    text = await self._call_openai_compatible(slot, system_prompt, user_prompt, temperature, timeout)
                elif slot.provider == "gemini":
                    text = await self._call_gemini(slot, system_prompt, user_prompt, temperature, timeout)
                elif slot.provider == "ollama":
                    text = await self._call_ollama(slot, system_prompt, user_prompt, temperature, min(timeout, 25.0))
                else:
                    raise RuntimeError(f"Unknown provider: {slot.provider}")

                latency_ms = (time.perf_counter() - t0) * 1000
                slot.success_count += 1
                slot.last_latency_ms = latency_ms
                slot.last_error = ""
                if not text.strip():
                    raise RuntimeError(f"Empty output from {slot.id}")
                return {
                    "ok": True,
                    "content": text,
                    "provider_id": slot.id,
                    "provider": slot.provider,
                    "model": slot.model,
                    "latency_ms": round(latency_ms, 1),
                    "attempts": attempt + 1,
                }
            except Exception as exc:
                latency_ms = (time.perf_counter() - t0) * 1000
                slot.error_count += 1
                slot.last_latency_ms = latency_ms
                slot.last_error = _safe_error(exc)
                if slot.provider == "ollama":
                    # Avoid stalling batch jobs on unreachable local Ollama
                    slot.cooldown_until = time.time() + 30
                elif slot.cooldown_until < time.time():
                    slot.cooldown_until = time.time() + 10
                errors.append(f"{slot.id}: {_safe_error(exc)}")
            finally:
                slot.in_flight = max(0, slot.in_flight - 1)

        return {
            "ok": False,
            "content": "",
            "provider_id": None,
            "provider": None,
            "model": None,
            "latency_ms": 0.0,
            "errors": errors or ["No AI providers configured or currently available."],
        }

    async def evaluate_pool(self, system_prompt: str, user_prompt: str, budget: float) -> list[dict]:
        """Request complementary reviews from configured slots within one deadline."""
        focuses = ("security", "code quality", "architecture", "performance", "dependencies",
                   "maintainability", "API design", "testing", "observability", "reliability",
                   "data access", "deployment")
        slots = [slot for slot in self.slots if slot.available]
        async def review(slot, focus):
            try:
                result = await asyncio.wait_for(self.generate(
                    system_prompt=system_prompt,
                    user_prompt=user_prompt + "\nFocus on " + focus + ". Use only the supplied evidence.",
                    temperature=0.2, max_attempts=1, timeout=budget, only_slot_id=slot.id,
                ), timeout=budget)
                return {**result, "focus": focus, "slot_id": slot.id}
            except asyncio.TimeoutError:
                return {"ok": False, "focus": focus, "slot_id": slot.id}
        tasks = [asyncio.create_task(review(slot, focuses[i % len(focuses)]))
                 for i, slot in enumerate(slots)]
        if not tasks:
            return []
        deadline = time.monotonic() + budget
        pending = set(tasks)
        completed = {}
        while pending:
            done, pending = await asyncio.wait(pending, timeout=max(0, deadline - time.monotonic()),
                                               return_when=asyncio.FIRST_COMPLETED)
            if not done:
                break
            for task in done:
                if not task.cancelled() and task.exception() is None:
                    result = task.result()
                    completed[result["slot_id"]] = result
                    if result.get("ok"):
                        deadline = min(deadline, time.monotonic() + 1.5)
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        return [completed.get(slot.id, {"ok": False, "slot_id": slot.id,
                "focus": focuses[i % len(focuses)]}) for i, slot in enumerate(slots)]

    async def probe_ollama(self) -> Dict[str, Any]:
        slot = next((s for s in self.slots if s.provider == "ollama"), None)
        if not slot or not slot.base_url:
            return {"reachable": False, "models": [], "error": "Ollama URL not configured"}
        t0 = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                r = await client.get(f"{slot.base_url}/api/tags")
                r.raise_for_status()
                models = [m.get("name") for m in r.json().get("models", [])]
                return {
                    "reachable": True,
                    "base_url": slot.base_url,
                    "configured_model": slot.model,
                    "model_installed": any(slot.model in (m or "") for m in models),
                    "models": models,
                    "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                }
        except Exception as exc:
            return {
                "reachable": False,
                "base_url": slot.base_url,
                "configured_model": slot.model,
                "model_installed": False,
                "models": [],
                "error": str(exc)[:180],
            }

    async def test_all(self) -> Dict[str, Any]:
        self.reload()
        results: List[Dict[str, Any]] = []

        async def _test_slot(slot: ProviderSlot) -> Dict[str, Any]:
            if not slot.configured:
                return {
                    "id": slot.id,
                    "provider": slot.provider,
                    "label": slot.label,
                    "status": "unconfigured",
                    "latency_ms": 0,
                    "message": "No API key configured",
                }
            if slot.provider == "ollama":
                info = await self.probe_ollama()
                return {
                    "id": slot.id,
                    "provider": slot.provider,
                    "label": slot.label,
                    "status": "ready" if info["reachable"] else "offline",
                    "latency_ms": info.get("latency_ms", 0),
                    "message": (
                        f"Model '{slot.model}' installed" if info.get("model_installed")
                        else (f"Reachable; pull model '{slot.model}'" if info["reachable"] else info.get("error", "Offline"))
                    ),
                    "models": info.get("models", []),
                }

            t0 = time.perf_counter()
            try:
                if slot.provider in ("openrouter", "groq", "deepseek"):
                    await self._call_openai_compatible(slot, "Reply OK.", "Ping", 0.0, 10.0)
                elif slot.provider == "gemini":
                    await self._call_gemini(slot, "Reply OK.", "Ping", 0.0, 10.0)
                return {
                    "id": slot.id,
                    "provider": slot.provider,
                    "label": slot.label,
                    "status": "ready",
                    "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                    "message": f"Connected ({slot.model})",
                }
            except Exception as exc:
                return {
                    "id": slot.id,
                    "provider": slot.provider,
                    "label": slot.label,
                    "status": "error",
                    "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                    "message": _safe_error(exc),
                }

        results = await asyncio.gather(*(_test_slot(s) for s in self.slots))
        return {
            "tested_at": time.time(),
            "ready_count": sum(1 for r in results if r["status"] == "ready"),
            "results": list(results),
        }


orchestrator = MultiAIOrchestrator()
