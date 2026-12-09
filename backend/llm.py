"""
Shared Groq client with rate-limit handling.

The free tier allows 8,000 tokens per minute. A bulk ingest runs four agents
per claim, so a 20-claim batch reliably trips it and the whole request used to
die with a 429. Groq's error tells us exactly how long to wait, so honour that
instead of failing the batch.
"""

import os
import re
import threading
import time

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

# Running totals, for measuring where a pull spends its time. `call_s` is time
# spent inside Groq requests, `wait_s` is time slept between rate-limit retries.
# A pull reads these before and after each post (it analyses one post at a time).
_stats_lock = threading.Lock()
_stats = {"calls": 0, "call_s": 0.0, "wait_s": 0.0, "rate_limited": 0}


def stats_snapshot() -> dict:
    with _stats_lock:
        return dict(_stats)


def _add(**deltas) -> None:
    with _stats_lock:
        for k, v in deltas.items():
            _stats[k] += v


def _retry_after(err: Exception, attempt: int) -> float:
    """Seconds to wait, taken from Groq's message when it gives one."""
    m = re.search(r"try again in ([0-9.]+)s", str(err))
    if m:
        try:
            return min(float(m.group(1)) + 0.5, 30.0)
        except ValueError:
            pass
    return min(2.0 ** attempt, 30.0)   # 2, 4, 8, 16s


def complete(prompt: str, *, temperature: float = 0, model: str | None = None) -> str:
    """
    Run a single-turn completion, retrying through rate limits.

    Returns "" if every attempt fails, so a caller can fall back rather than
    crash the whole pipeline run.
    """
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
            if attempt == MAX_ATTEMPTS - 1:
                print(f"Groq rate limit, giving up after {MAX_ATTEMPTS} attempts")
                return ""
            wait = _retry_after(e, attempt)
            print(f"Groq rate limit; waiting {wait:.1f}s (attempt {attempt + 1}/{MAX_ATTEMPTS})")
            time.sleep(wait)
            _add(wait_s=wait)
        except Exception as e:  # pragma: no cover - network/API errors
            _add(calls=1, call_s=time.perf_counter() - started)
            if attempt == MAX_ATTEMPTS - 1:
                print(f"Groq call failed: {e}")
                return ""
            pause = min(2.0 ** attempt, 10.0)
            time.sleep(pause)
            _add(wait_s=pause)

    return ""
