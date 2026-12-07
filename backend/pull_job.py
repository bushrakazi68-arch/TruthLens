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
            "error": None,
            "run_id": run_id,
            "_started": None,
            "_finished": None,
        }

    # ── reading ───────────────────────────────────────────────
    def _snapshot_locked(self) -> dict:
        s = dict(self._s)
        s["by_language"] = {k: dict(v) for k, v in self._s["by_language"].items()}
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
