#!/usr/bin/env bash
# Boot both TruthLens processes inside one container.
#
# The Express adapter is the public face. It is started FIRST so the container
# opens its port within a second: hosts such as Render fail a deploy with
# "Port scan timeout reached, no open ports detected" if nothing is listening
# soon enough, and a cold start of the API can take a while on a small CPU.
# FastAPI stays on loopback. If either process dies the container exits, so the
# platform restarts the whole thing rather than leaving a half-running app.
#
# Evidence seeding is NOT done here. With an ephemeral disk the vector store is
# empty on every boot, so the API seeds it itself in a background thread once it
# is serving (see maybe_start_seeding in backend/main.py). That keeps seeding off
# the critical path and avoids a third process competing for memory.

set -euo pipefail

# ── 1. Web server: open the public port immediately ──────────
cd /app
echo "[start] launching the web client on 0.0.0.0:${PORT:-7860}"
node dist/server.cjs &
WEB_PID=$!

# ── 2. API on loopback ───────────────────────────────────────
cd /app/backend
echo "[start] launching FastAPI on 127.0.0.1:8000"
python -m uvicorn main:app --host 127.0.0.1 --port 8000 &
API_PID=$!

# ── 3. Log when the API is ready (informational) ─────────────
# Requests that arrive before this will see the offline banner and succeed on a
# reload; the port itself is already open.
for i in $(seq 1 180); do
  if curl -sf http://127.0.0.1:8000/health > /dev/null 2>&1; then
    echo "[start] API healthy after ${i}s"
    break
  fi
  if ! kill -0 "$API_PID" 2>/dev/null; then
    echo "[start] FATAL: the API exited during startup" >&2
    exit 1
  fi
  if ! kill -0 "$WEB_PID" 2>/dev/null; then
    echo "[start] FATAL: the web server exited during startup" >&2
    exit 1
  fi
  sleep 1
done

# Exit as soon as either process stops, so the platform can restart cleanly.
wait -n "$API_PID" "$WEB_PID"
echo "[start] a process exited; shutting the container down" >&2
exit 1
