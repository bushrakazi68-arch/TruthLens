"""
Shared Groq client with rate-limit handling.

The free tier allows 8,000 tokens per minute. A bulk ingest runs four agents
per claim, so a 20-claim batch reliably trips it and the whole request used to
die with a 429. Groq's error tells us exactly how long to wait, so honour that
instead of failing the batch.
"""

import json
import os
import re
import threading
import time
import urllib.error
import urllib.request

from dotenv import load_dotenv
from groq import Groq, RateLimitError

load_dotenv()

client = Groq(api_key=os.getenv("GROQ_API_KEY"))

MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
MAX_ATTEMPTS = int(os.getenv("GROQ_MAX_ATTEMPTS", "4"))

# gpt-oss models "think" before answering, and that thinking counts as output
# tokens: on a live run output tokens exceeded input tokens, although every agent
# here asks for a short fixed-format answer. "low" keeps that thinking brief, which
# saves quota and time. Set GROQ_REASONING_EFFORT=medium|high to restore it, or
# anything else (for example "off") to send no setting. Ignored for other models.
REASONING_EFFORT = os.getenv("GROQ_REASONING_EFFORT", "low").strip().lower()


def _reasoning_kwargs(model: str) -> dict:
    if REASONING_EFFORT in ("low", "medium", "high") and "gpt-oss" in model:
        return {"reasoning_effort": REASONING_EFFORT}
    return {}

# ── Fallback provider ────────────────────────────────────────
# Groq's free tier allows 200,000 tokens per rolling day. When it says "try again
# in 2m45s" (or longer), waiting is pointless for a pull that needs an answer now,
# so if a Gemini key is configured the call is answered by Gemini instead, and
# Groq is left alone until its quota is back. With no GEMINI_API_KEY nothing
# changes: Groq alone, as before. Google's REST API is called directly, so no
# extra package is needed.
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-flash-lite-latest").strip()
GEMINI_TIMEOUT_S = 40
# A Groq wait longer than this (seconds) switches to the fallback instead of sleeping.
FALLBACK_AFTER_WAIT_S = float(os.getenv("LLM_FALLBACK_AFTER_WAIT_S", "15"))

_GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
_SAFETY = [
    {"category": c, "threshold": "BLOCK_NONE"}
    for c in ("HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH",
              "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT")
]
_groq_blocked_until = 0.0        # time.monotonic() until which Groq is skipped


# Running totals, for measuring where a pull spends its time. `call_s` is time
# spent inside Groq requests, `wait_s` is time slept between rate-limit retries,
# `fallback_*` is what the fallback provider answered.
# A pull reads these before and after each post (it analyses one post at a time).
_stats_lock = threading.Lock()
_stats = {"calls": 0, "call_s": 0.0, "wait_s": 0.0, "rate_limited": 0,
          "fallback_calls": 0, "fallback_s": 0.0}


def stats_snapshot() -> dict:
    with _stats_lock:
        return dict(_stats)


def _add(**deltas) -> None:
    with _stats_lock:
        for k, v in deltas.items():
            _stats[k] += v


_UNIT_S = {"h": 3600.0, "m": 60.0, "s": 1.0, "ms": 0.001}


def groq_wait_seconds(err) -> float | None:
    """How long Groq says to wait, in seconds, or None when it does not say.
    Understands "7.18s", "2m45.024s", "1h2m3s" and "577ms"."""
    m = re.search(r"try again in\s+((?:\d+(?:\.\d+)?(?:ms|h|m|s))+)", str(err))
    if not m:
        return None
    return sum(float(n) * _UNIT_S[u] for n, u in re.findall(r"(\d+(?:\.\d+)?)(ms|h|m|s)", m.group(1)))


def _retry_after(err: Exception, attempt: int) -> float:
    """Seconds to sleep before retrying: Groq's own figure (capped), else backoff."""
    wait = groq_wait_seconds(err)
    if wait is not None:
        return min(wait + 0.5, 30.0)
    return min(2.0 ** attempt, 30.0)   # 2, 4, 8, 16s


def _gemini_complete(prompt: str, temperature: float) -> str:
    """One Gemini answer as plain text, or "" on any failure. Never raises and
    never logs the key (it travels in a header, not the URL)."""
    body = json.dumps({
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": temperature},
        "safetySettings": _SAFETY,
    }).encode("utf-8")
    req = urllib.request.Request(
        _GEMINI_URL.format(model=GEMINI_MODEL), data=body, method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY},
    )
    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=GEMINI_TIMEOUT_S) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            parts = data["candidates"][0]["content"]["parts"]
            return "".join(p.get("text", "") for p in parts)
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 503) and attempt == 0:
                time.sleep(2.0)                      # one short retry for a busy moment
                continue
            print(f"Gemini fallback failed: HTTP {e.code} ({GEMINI_MODEL})")
            return ""
        except (KeyError, IndexError, ValueError, TypeError):
            print("Gemini fallback returned no usable text (blocked or empty answer)")
            return ""
        except Exception as e:  # network / timeout
            print(f"Gemini fallback failed: {type(e).__name__}")
            return ""
    return ""


def _fallback(prompt: str, temperature: float) -> str:
    started = time.perf_counter()
    text = _gemini_complete(prompt, temperature)
    _add(fallback_calls=1, fallback_s=time.perf_counter() - started)
    return text


def _groq_blocked() -> bool:
    return time.monotonic() < _groq_blocked_until


def llm_status() -> dict:
    """What the diagnostics endpoint shows. Contains no secrets."""
    left = max(0.0, _groq_blocked_until - time.monotonic())
    return {
        "primary": {"provider": "groq", "model": MODEL, "reasoning_effort": REASONING_EFFORT},
        "fallback": {"configured": bool(GEMINI_API_KEY),
                     "provider": "gemini" if GEMINI_API_KEY else None,
                     "model": GEMINI_MODEL if GEMINI_API_KEY else None},
        "primary_paused_for_s": round(left),
        "totals": stats_snapshot(),
    }


def complete(prompt: str, *, temperature: float = 0, model: str | None = None) -> str:
    """
    Run a single-turn completion, retrying through rate limits.

    Groq is tried first. If it asks for a long wait (its daily quota) and a Gemini
    key is configured, Gemini answers instead and Groq is skipped until the wait is
    over; short per-minute waits are slept through as before. If Groq still fails
    after every attempt, the fallback gets one try too.

    Returns "" if everything fails, so a caller can handle it rather than crash
    the whole pipeline run.
    """
    global _groq_blocked_until
    has_fallback = bool(GEMINI_API_KEY)

    if has_fallback and _groq_blocked():
        return _fallback(prompt, temperature)

    for attempt in range(MAX_ATTEMPTS):
        started = time.perf_counter()
        try:
            response = client.chat.completions.create(
                model=model or MODEL,
                messages=[{"role": "user", "content": prompt}],
                temperature=temperature,
                **_reasoning_kwargs(model or MODEL),
            )
            _add(calls=1, call_s=time.perf_counter() - started)
            return response.choices[0].message.content or ""
        except RateLimitError as e:
            _add(calls=1, call_s=time.perf_counter() - started, rate_limited=1)
            asked = groq_wait_seconds(e)
            if has_fallback and asked is not None and asked > FALLBACK_AFTER_WAIT_S:
                _groq_blocked_until = time.monotonic() + min(asked, 3600.0)
                print(f"Groq asks for {asked:.0f}s; using the fallback provider until then")
                return _fallback(prompt, temperature)
            if attempt == MAX_ATTEMPTS - 1:
                print(f"Groq rate limit, giving up after {MAX_ATTEMPTS} attempts")
                return _fallback(prompt, temperature) if has_fallback else ""
            wait = _retry_after(e, attempt)
            print(f"Groq rate limit; waiting {wait:.1f}s (attempt {attempt + 1}/{MAX_ATTEMPTS})")
            time.sleep(wait)
            _add(wait_s=wait)
        except Exception as e:  # pragma: no cover - network/API errors
            _add(calls=1, call_s=time.perf_counter() - started)
            if attempt == MAX_ATTEMPTS - 1:
                print(f"Groq call failed: {e}")
                return _fallback(prompt, temperature) if has_fallback else ""
            pause = min(2.0 ** attempt, 10.0)
            time.sleep(pause)
            _add(wait_s=pause)

    return ""
