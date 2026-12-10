"""
Background "pull live" job.

Pulling live content runs every selected post through four agents, which on a
small free-tier CPU takes minutes. Doing that inside one HTTP request meant the
connection between the browser and the server (Vercel -> Render's edge) gave up
long before the work finished, and the page reported a failure even though the
server kept going.

Instead the request now only STARTS a job and returns at once; the page then
polls `snapshot()` for progress and shows claims as they land in Neo4j.

State lives in memory, which is correct here: the API runs as one process. If
that process restarts mid-job (for example it is out-of-memory killed) the state
resets to "idle" with a lower run_id, and the client reports the pull as
interrupted instead of waiting forever.
"""

import threading
import time
from datetime import datetime, timezone
from typing import Callable


class PullError(Exception):
    """A failure whose message is safe and useful to show the user."""


class PullJob:
    def __init__(self):
        self._lock = threading.Lock()
        self._s = self._fresh(run_id=0)

    @staticmethod
    def _fresh(run_id: int) -> dict:
        return {
            "state": "idle",      # idle | running | done | error
            "phase": "",          # human-readable step while running
            "selected": 0,        # posts chosen for analysis (fixed-batch pulls)
            "processed": 0,       # posts that went through the pipeline
            "failed": 0,          # posts whose pipeline run raised
            # Per-language pulls keep analysing until each language has its
            # share of claims, so progress is counted in claims, not posts.
            "target": 0,          # claims wanted in total (0 = fixed-batch pull)
            "kept": 0,            # claims stored so far (the detector drops the rest)
            "by_language": {},    # {"te": {"kept": 3, "target": 5, "tried": 6}, ...}
            "languages": [],      # the languages this pull covers, in order
            "mode": "",           # how they were chosen: "auto" (rotation) | "core" | "custom"
            # Diagnostics: where the time went, and why posts were rejected.
            # `timing` holds running sums; the snapshot turns them into averages.
            "timing": {"posts": 0, "total_s": 0.0, "llm_s": 0.0, "wait_s": 0.0,
                       "llm_calls": 0, "rate_limited": 0, "fallback_s": 0.0,
                       "fallback_calls": 0, "nodes": {}},
            "drop_reasons": {},   # {"not_misinformation": 14, "low_confidence_low_severity": 3}
            "drops": [],          # latest rejected posts with their reason (see report())
            "error": None,
            "run_id": run_id,
            "_started": None,
            "_finished": None,
        }

    # ── reading ───────────────────────────────────────────────
    def _snapshot_locked(self) -> dict:
        s = dict(self._s)
        s["by_language"] = {k: dict(v) for k, v in self._s["by_language"].items()}
        s["drop_reasons"] = dict(self._s["drop_reasons"])
        s["timing"] = self._timing_view_locked()
        s.pop("drops")                       # long; served by report()
        started, finished = s.pop("_started"), s.pop("_finished")
        end = finished if finished is not None else time.time()
        s["started_at"] = (
            datetime.fromtimestamp(started, tz=timezone.utc).isoformat() if started else None
        )
        s["finished_at"] = (
            datetime.fromtimestamp(finished, tz=timezone.utc).isoformat() if finished else None
        )
        s["elapsed_s"] = round(end - started, 1) if started else 0.0
        return s

    def snapshot(self) -> dict:
        with self._lock:
            return self._snapshot_locked()

    def _timing_view_locked(self) -> dict:
        t = self._s["timing"]
        n = t["posts"]
        avg = lambda total: round(total / n, 2) if n else 0.0
        return {
            "posts": n,
            "avg_post_s": avg(t["total_s"]),
            "avg_groq_s": avg(t["llm_s"]),            # inside Groq requests
            "avg_rate_limit_wait_s": avg(t["wait_s"]),  # sleeping between retries
            "avg_fallback_s": avg(t["fallback_s"]),     # answered by the fallback provider
            # Everything else: Neo4j, vector search, embeddings, CPU.
            "avg_other_s": avg(t["total_s"] - t["llm_s"] - t["wait_s"] - t["fallback_s"]),
            "groq_calls": t["llm_calls"],
            "fallback_calls": t["fallback_calls"],
            "rate_limited": t["rate_limited"],
            "avg_node_s": {k: round(v[0] / v[1], 2) for k, v in t["nodes"].items()},
        }

    def report(self) -> dict:
        """The full diagnostics: timing summary, reason counts and the latest drops."""
        with self._lock:
            return {
                "run_id": self._s["run_id"],
                "state": self._s["state"],
                "timing": self._timing_view_locked(),
                "drop_reasons": dict(self._s["drop_reasons"]),
                "drops": [dict(d) for d in self._s["drops"]],
            }

    def record_post(self, language: str, post: dict, result: dict | None,
                    elapsed_s: float, groq: dict) -> None:
        """
        Log one analysed post: how long it took (and how much of that was Groq
        and rate-limit waiting, from `groq` = the change in llm.stats_snapshot())
        and, if the detector rejected it, why.
        """
        result = result or {}
        with self._lock:
            t = self._s["timing"]
            t["posts"] += 1
            t["total_s"] += elapsed_s
            t["llm_s"] += groq.get("call_s", 0.0)
            t["wait_s"] += groq.get("wait_s", 0.0)
            t["llm_calls"] += groq.get("calls", 0)
            t["rate_limited"] += groq.get("rate_limited", 0)
            t["fallback_s"] += groq.get("fallback_s", 0.0)
            t["fallback_calls"] += groq.get("fallback_calls", 0)
            for name, secs in (result.get("timings") or {}).items():
                acc = t["nodes"].setdefault(name, [0.0, 0])
                acc[0] += secs
                acc[1] += 1

            if result.get("detection_status") == "dropped":
                code = result.get("detection_drop_code") or "unknown"
                self._s["drop_reasons"][code] = self._s["drop_reasons"].get(code, 0) + 1
                drops = self._s["drops"]
                drops.append({
                    "language": language,
                    "source": post.get("source", ""),
                    "text": (post.get("text") or "")[:140],
                    "code": code,
                    "reason": result.get("detection_drop_reason", ""),
                    "model_rationale": (result.get("detection_rationale") or "")[:200],
                })
                del drops[:-60]                       # keep the latest 60

    # ── updates (called from the runner) ──────────────────────
    def set(self, **fields) -> None:
        with self._lock:
            self._s.update(fields)

    def bump(self, key: str) -> None:
        with self._lock:
            self._s[key] = self._s.get(key, 0) + 1

    # ── lifecycle ─────────────────────────────────────────────
    def start(self, runner: Callable[["PullJob"], None]) -> tuple[bool, dict]:
        """
        Begin a run on a background thread. Returns (started, snapshot).
        If a run is already in progress nothing new is started.
        """
        with self._lock:
            if self._s["state"] == "running":
                return False, self._snapshot_locked()
            run_id = self._s["run_id"] + 1
            self._s = self._fresh(run_id)
            self._s.update(state="running", phase="starting", _started=time.time())
            snap = self._snapshot_locked()

        threading.Thread(
            target=self._run, args=(runner, run_id), name=f"pull-{run_id}", daemon=True
        ).start()
        return True, snap

    def _run(self, runner: Callable[["PullJob"], None], run_id: int) -> None:
        error = None
        try:
            runner(self)
        except PullError as e:
            error = str(e)
        except Exception as e:  # never let a worker thread die silently
            print(f"[pull] unexpected failure: {type(e).__name__}: {e}")
            error = "The pull stopped unexpectedly. Claims processed so far are saved."

        with self._lock:
            if self._s["run_id"] != run_id:      # a newer run replaced this one
                return
            self._s["_finished"] = time.time()
            self._s["phase"] = ""
            if error:
                self._s.update(state="error", error=error)
            else:
                self._s["state"] = "done"
