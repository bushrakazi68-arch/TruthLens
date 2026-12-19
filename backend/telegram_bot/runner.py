"""
Lifecycle runner (long-polling thread or FastAPI webhook) and REST endpoints
for the TruthLens Telegram Bot module.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from collections import deque
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Request

from telegram_bot.client import TelegramBotClient
from telegram_bot.handlers import handle_update
from telegram_bot.service import register_runtime_hooks

logger = logging.getLogger("truthlens.telegram")

BOT_NAME = "TruthLens"

_STATE_LOCK = threading.Lock()
_BOT_CLIENT: TelegramBotClient | None = None
_POLL_THREAD: threading.Thread | None = None
_STOP_EVENT = threading.Event()
_SEEN_UPDATES: deque[int] = deque(maxlen=500)
_SEEN_UPDATES_SET: set[int] = set()
_SEEN_LOCK = threading.Lock()
_RUNTIME_INFO: dict[str, Any] = {
    "bot_name": BOT_NAME,
    "configured": False,
    "enabled": True,
    "mode": "disabled",
    "running": False,
    "username": "",
    "updates_handled": 0,
    "last_error": "",
}


def get_bot_client() -> TelegramBotClient:
    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    with _STATE_LOCK:
        global _BOT_CLIENT
        if _BOT_CLIENT is None or _BOT_CLIENT.token != token:
            _BOT_CLIENT = TelegramBotClient(token=token)
        return _BOT_CLIENT


def bot_status() -> dict[str, Any]:
    client = get_bot_client()
    bot_username = os.getenv("TELEGRAM_BOT_USERNAME", "").strip()
    bot_url = os.getenv("TELEGRAM_BOT_URL", "").strip()
    with _STATE_LOCK:
        username = _RUNTIME_INFO.get("username") or bot_username
        return {
            **_RUNTIME_INFO,
            "username": username,
            "bot_url": bot_url or (f"https://t.me/{username}" if username else ""),
            "configured": client.configured,
            "enabled": os.getenv("TELEGRAM_BOT_ENABLED", "1").strip() != "0",
            "webhook_url": bool(os.getenv("TELEGRAM_WEBHOOK_URL", "").strip()),
        }


def _mark_update_seen(update_id: Any) -> bool:
    """Return True if this update_id is new, False if already handled (dedup guard)."""
    if not isinstance(update_id, int):
        return True
    with _SEEN_LOCK:
        if update_id in _SEEN_UPDATES_SET:
            return False
        if len(_SEEN_UPDATES) == _SEEN_UPDATES.maxlen:
            old = _SEEN_UPDATES.popleft()
            _SEEN_UPDATES_SET.discard(old)
        _SEEN_UPDATES.append(update_id)
        _SEEN_UPDATES_SET.add(update_id)
        return True


def _polling_loop(client: TelegramBotClient) -> None:
    offset: int | None = None
    # Ensure no lingering webhook blocks getUpdates
    client.delete_webhook(drop_pending_updates=False)
    me = client.get_me()
    if me.get("ok"):
        username = str((me.get("result") or {}).get("username") or "")
        with _STATE_LOCK:
            _RUNTIME_INFO["username"] = username
            _RUNTIME_INFO["last_error"] = ""
        client.configure_bot_profile()
        logger.info("TruthLens Telegram Bot polling active as @%s", username or "TruthLens")
    else:
        with _STATE_LOCK:
            _RUNTIME_INFO["last_error"] = str(me.get("description") or "getMe failed")
        logger.warning("TruthLens Telegram Bot getMe warning: %s", _RUNTIME_INFO["last_error"])

    with _STATE_LOCK:
        _RUNTIME_INFO["running"] = True

    while not _STOP_EVENT.is_set():
        try:
            updates = client.get_updates(offset=offset, timeout_s=25, limit=50)
            for upd in updates:
                uid = upd.get("update_id")
                if isinstance(uid, int):
                    offset = uid + 1
                if not _mark_update_seen(uid):
                    continue
                try:
                    handle_update(client, upd)
                    with _STATE_LOCK:
                        _RUNTIME_INFO["updates_handled"] += 1
                except Exception as exc:
                    logger.exception("Error handling Telegram update %s: %s", uid, exc)
                    with _STATE_LOCK:
                        _RUNTIME_INFO["last_error"] = f"{type(exc).__name__}: {exc}"[:200]
            # Avoid tight spin loops when Telegram returns 409 Conflict from another poller.
            if not updates:
                with _STATE_LOCK:
                    last_err = str(_RUNTIME_INFO.get("last_error") or "")
                time.sleep(1.5 if "conflict" in last_err.lower() else 0.1)
        except Exception as exc:
            logger.warning("Telegram polling error: %s", exc)
            with _STATE_LOCK:
                _RUNTIME_INFO["last_error"] = f"{type(exc).__name__}: {exc}"[:200]
            time.sleep(4.0)

    with _STATE_LOCK:
        _RUNTIME_INFO["running"] = False


def maybe_start_telegram_bot(**hooks: Any) -> bool:
    """
    Start the TruthLens Telegram Bot cleanly during FastAPI startup (when
    TELEGRAM_BOT_TOKEN is present and TELEGRAM_BOT_ENABLED != 0).

    - If TELEGRAM_WEBHOOK_URL is set, configures the webhook instead of polling.
    - Otherwise spawns a background daemon thread executing long-polling.
    """
    if hooks:
        register_runtime_hooks(**hooks)

    enabled = os.getenv("TELEGRAM_BOT_ENABLED", "1").strip() != "0"
    client = get_bot_client()
    if not enabled or not client.configured:
        with _STATE_LOCK:
            _RUNTIME_INFO["configured"] = client.configured
            _RUNTIME_INFO["enabled"] = enabled
            _RUNTIME_INFO["mode"] = "disabled" if not enabled else "unconfigured"
            _RUNTIME_INFO["running"] = False
        return False

    webhook_url = os.getenv("TELEGRAM_WEBHOOK_URL", "").strip()
    if webhook_url:
        secret = os.getenv("TELEGRAM_WEBHOOK_SECRET", "").strip()
        res = client.set_webhook(webhook_url, secret_token=secret)
        me = client.get_me()
        client.configure_bot_profile()
        with _STATE_LOCK:
            _RUNTIME_INFO["configured"] = True
            _RUNTIME_INFO["mode"] = "webhook"
            _RUNTIME_INFO["running"] = bool(res.get("ok"))
            _RUNTIME_INFO["username"] = str(((me.get("result") or {}).get("username")) or "")
            _RUNTIME_INFO["last_error"] = "" if res.get("ok") else str(res.get("description") or "")
        return bool(res.get("ok"))

    with _STATE_LOCK:
        global _POLL_THREAD
        if _POLL_THREAD is not None and _POLL_THREAD.is_alive():
            return True
        _STOP_EVENT.clear()
        _RUNTIME_INFO["configured"] = True
        _RUNTIME_INFO["mode"] = "polling"
        _POLL_THREAD = threading.Thread(
            target=_polling_loop,
            args=(client,),
            name="truthlens-telegram-bot",
            daemon=True,
        )
        _POLL_THREAD.start()
        return True


def stop_telegram_bot() -> None:
    _STOP_EVENT.set()


def run_polling_blocking(**hooks: Any) -> None:
    """Standalone CLI entrypoint (`python -m telegram_bot`)."""
    if hooks:
        register_runtime_hooks(**hooks)
    client = get_bot_client()
    if not client.configured:
        raise RuntimeError(
            "TELEGRAM_BOT_TOKEN is not set in backend/.env. "
            "Create a bot named TruthLens via @BotFather and add TELEGRAM_BOT_TOKEN=<token>."
        )
    _STOP_EVENT.clear()
    with _STATE_LOCK:
        _RUNTIME_INFO["configured"] = True
        _RUNTIME_INFO["mode"] = "standalone_polling"
    _polling_loop(client)


# ---------------------------------------------------------------- FastAPI Router

telegram_router = APIRouter(prefix="/api/telegram", tags=["telegram-bot"])


@telegram_router.get("/status")
def telegram_bot_status():
    """Return whether the TruthLens Telegram Bot is configured, active, and handling updates."""
    return bot_status()


@telegram_router.post("/webhook")
async def telegram_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: str | None = Header(default=None),
):
    """Receive Telegram Bot API updates when running in webhook mode."""
    expected_secret = os.getenv("TELEGRAM_WEBHOOK_SECRET", "").strip()
    if expected_secret and x_telegram_bot_api_secret_token != expected_secret:
        raise HTTPException(status_code=403, detail="Invalid Telegram webhook secret token.")

    client = get_bot_client()
    if not client.configured:
        raise HTTPException(status_code=503, detail="TELEGRAM_BOT_TOKEN is not configured.")

    update = await request.json()
    if not _mark_update_seen(update.get("update_id")):
        return {"ok": True, "deduplicated": True}
    try:
        handle_update(client, update)
        with _STATE_LOCK:
            _RUNTIME_INFO["updates_handled"] += 1
        return {"ok": True}
    except Exception as exc:
        logger.exception("Telegram webhook dispatch error: %s", exc)
        with _STATE_LOCK:
            _RUNTIME_INFO["last_error"] = f"{type(exc).__name__}: {exc}"[:200]
        return {"ok": False, "error": str(exc)}
