"""
Thin, dependency-free HTTPS client for the Telegram Bot API using `requests`.

Designed to run safely inside FastAPI or standalone CLI without asyncio
event-loop conflicts on Windows or small 512 MB containers.
"""

from __future__ import annotations

import json
import logging
from typing import Any

import requests

logger = logging.getLogger("truthlens.telegram")

TELEGRAM_API_BASE = "https://api.telegram.org"
MAX_MESSAGE_LEN = 3850


def split_html_chunks(text: str, max_len: int = MAX_MESSAGE_LEN) -> list[str]:
    """
    Split a long Telegram HTML message along line boundaries so chunks never
    exceed Telegram's 4096-character limit.
    """
    text = (text or "").strip()
    if not text:
        return []
    if len(text) <= max_len:
        return [text]

    chunks: list[str] = []
    current: list[str] = []
    current_len = 0

    for line in text.split("\n"):
        line_len = len(line) + 1
        if len(line) > max_len:
            if current:
                chunks.append("\n".join(current))
                current = []
                current_len = 0
            for start in range(0, len(line), max_len):
                chunks.append(line[start : start + max_len])
            continue

        if current_len + line_len > max_len and current:
            chunks.append("\n".join(current))
            current = [line]
            current_len = len(line)
        else:
            current.append(line)
            current_len += line_len

    if current:
        chunks.append("\n".join(current))

    return chunks


class TelegramBotClient:
    """Thread-safe wrapper over Telegram Bot API endpoints."""

    def __init__(self, token: str, timeout_s: float = 20.0):
        self.token = (token or "").strip()
        self.timeout_s = timeout_s
        self._session = requests.Session()

    @property
    def configured(self) -> bool:
        return bool(self.token)

    def _url(self, method: str) -> str:
        return f"{TELEGRAM_API_BASE}/bot{self.token}/{method}"

    def call(
        self,
        method: str,
        payload: dict[str, Any] | None = None,
        *,
        timeout: float | None = None,
        files: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if not self.configured:
            return {"ok": False, "description": "TELEGRAM_BOT_TOKEN is not configured"}

        try:
            if files:
                resp = self._session.post(
                    self._url(method),
                    data=payload or {},
                    files=files,
                    timeout=timeout or self.timeout_s,
                )
            else:
                resp = self._session.post(
                    self._url(method),
                    json=payload or {},
                    timeout=timeout or self.timeout_s,
                )
            data = resp.json()
            if not isinstance(data, dict):
                return {"ok": False, "description": f"Unexpected response ({resp.status_code})"}
            return data
        except requests.RequestException as exc:
            logger.warning("Telegram API %s request error: %s", method, exc)
            return {"ok": False, "description": str(exc)}
        except ValueError:
            return {"ok": False, "description": "Invalid JSON returned by Telegram API"}

    def get_me(self) -> dict[str, Any]:
        return self.call("getMe", timeout=10.0)

    def get_updates(
        self,
        *,
        offset: int | None = None,
        timeout_s: int = 25,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        payload: dict[str, Any] = {
            "timeout": timeout_s,
            "limit": limit,
            "allowed_updates": ["message", "callback_query"],
        }
        if offset is not None:
            payload["offset"] = offset
        res = self.call("getUpdates", payload, timeout=timeout_s + 10.0)
        if res.get("ok") and isinstance(res.get("result"), list):
            return res["result"]
        if not res.get("ok"):
            desc = res.get("description", "")
            if desc:
                logger.warning("getUpdates failed: %s", desc)
                if "conflict" in desc.lower():
                    import time as _time
                    _time.sleep(5.0)
        return []

    def send_chat_action(self, chat_id: int | str, action: str = "typing") -> None:
        self.call("sendChatAction", {"chat_id": chat_id, "action": action}, timeout=5.0)

    def send_message(
        self,
        chat_id: int | str,
        text: str,
        *,
        reply_markup: dict[str, Any] | None = None,
        parse_mode: str = "HTML",
        disable_web_page_preview: bool = True,
        reply_to_message_id: int | None = None,
        disable_notification: bool = False,
    ) -> dict[str, Any]:
        chunks = split_html_chunks(text)
        if not chunks:
            return {"ok": False, "description": "Empty message"}

        last_res: dict[str, Any] = {"ok": False}
        for idx, chunk in enumerate(chunks):
            is_last = idx == len(chunks) - 1
            payload: dict[str, Any] = {
                "chat_id": chat_id,
                "text": chunk,
                "disable_web_page_preview": disable_web_page_preview,
            }
            if disable_notification:
                payload["disable_notification"] = True
            if parse_mode:
                payload["parse_mode"] = parse_mode
            if is_last and reply_markup is not None:
                payload["reply_markup"] = reply_markup
            if idx == 0 and reply_to_message_id is not None:
                payload["reply_to_message_id"] = reply_to_message_id

            res = self.call("sendMessage", payload)
            # If Telegram rejects HTML markup due to unexpected entities, retry as plain text.
            if not res.get("ok") and parse_mode and "parse entities" in str(res.get("description", "")).lower():
                payload.pop("parse_mode", None)
                res = self.call("sendMessage", payload)
            last_res = res
        return last_res

    def edit_message_text(
        self,
        chat_id: int | str,
        message_id: int,
        text: str,
        *,
        reply_markup: dict[str, Any] | None = None,
        parse_mode: str = "HTML",
        disable_web_page_preview: bool = True,
    ) -> dict[str, Any]:
        chunks = split_html_chunks(text)
        if not chunks:
            return {"ok": False, "description": "Empty message"}

        # Edit existing message with the primary chunk; send overflow cleanly if needed.
        payload: dict[str, Any] = {
            "chat_id": chat_id,
            "message_id": message_id,
            "text": chunks[0],
            "disable_web_page_preview": disable_web_page_preview,
        }
        if parse_mode:
            payload["parse_mode"] = parse_mode
        if len(chunks) == 1 and reply_markup is not None:
            payload["reply_markup"] = reply_markup

        res = self.call("editMessageText", payload)
        if not res.get("ok"):
            desc = str(res.get("description", "")).lower()
            if "message is not modified" in desc:
                return {"ok": True, "unchanged": True}
            if parse_mode and "parse entities" in desc:
                payload.pop("parse_mode", None)
                res = self.call("editMessageText", payload)
            if not res.get("ok"):
                return self.send_message(
                    chat_id,
                    text,
                    reply_markup=reply_markup,
                    parse_mode=parse_mode,
                    disable_web_page_preview=disable_web_page_preview,
                )

        if len(chunks) > 1:
            for idx, extra in enumerate(chunks[1:]):
                is_last = idx == len(chunks) - 2
                self.send_message(
                    chat_id,
                    extra,
                    reply_markup=reply_markup if is_last else None,
                    parse_mode=parse_mode,
                    disable_web_page_preview=disable_web_page_preview,
                )
        return res

    def answer_callback_query(
        self,
        callback_query_id: str,
        text: str = "",
        show_alert: bool = False,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"callback_query_id": callback_query_id}
        if text:
            payload["text"] = text[:190]
        if show_alert:
            payload["show_alert"] = True
        return self.call("answerCallbackQuery", payload, timeout=8.0)

    def send_document(
        self,
        chat_id: int | str,
        filename: str,
        content: bytes | str,
        *,
        caption: str = "",
        mime_type: str = "text/plain",
    ) -> dict[str, Any]:
        raw = content.encode("utf-8") if isinstance(content, str) else content
        payload: dict[str, Any] = {"chat_id": str(chat_id)}
        if caption:
            payload["caption"] = caption[:1000]
            payload["parse_mode"] = "HTML"
        return self.call(
            "sendDocument",
            payload,
            files={"document": (filename, raw, mime_type)},
            timeout=30.0,
        )

    def download_file_with_error(
        self,
        file_id: str,
        max_bytes: int = 20 * 1024 * 1024,
    ) -> tuple[bytes | None, str, str]:
        info = self.call("getFile", {"file_id": file_id}, timeout=12.0)
        if not info.get("ok"):
            desc = str(info.get("description") or "Telegram getFile failed")
            if "too big" in desc.lower():
                return None, "", "File exceeds Telegram Bot API's 20 MB download limit. Please send a smaller clip/file or paste a public URL."
            return None, "", desc
        result = info.get("result") or {}
        file_size = int(result.get("file_size") or 0)
        if file_size and file_size > max_bytes:
            return None, "", "File exceeds Telegram Bot API's 20 MB download limit. Please send a smaller file or paste a public URL."
        file_path = str(result.get("file_path") or "")
        if not file_path:
            return None, "", "Telegram did not return a download path for that file."
        url = f"{TELEGRAM_API_BASE}/file/bot{self.token}/{file_path}"
        try:
            resp = self._session.get(url, timeout=45.0)
            if resp.status_code == 200:
                if len(resp.content) > max_bytes:
                    return None, "", "File exceeds Telegram Bot API's 20 MB download limit."
                return resp.content, file_path, ""
            return None, "", f"Telegram file download returned HTTP {resp.status_code}."
        except requests.RequestException as exc:
            logger.warning("Failed to download Telegram file %s: %s", file_id, exc)
            return None, "", str(exc)

    def download_file(self, file_id: str) -> tuple[bytes | None, str]:
        raw, path, _ = self.download_file_with_error(file_id)
        return raw, path

    def set_webhook(self, url: str, secret_token: str = "") -> dict[str, Any]:
        payload: dict[str, Any] = {
            "url": url,
            "allowed_updates": ["message", "callback_query"],
        }
        if secret_token:
            payload["secret_token"] = secret_token
        return self.call("setWebhook", payload, timeout=15.0)

    def delete_webhook(self, drop_pending_updates: bool = False) -> dict[str, Any]:
        return self.call(
            "deleteWebhook",
            {"drop_pending_updates": drop_pending_updates},
            timeout=10.0,
        )

    def configure_bot_profile(self) -> dict[str, Any]:
        """Set official display name (`TruthLens`), descriptions, and slash menu."""
        commands = [
            {"command": "start", "description": "Open TruthLens portal & main menu"},
            {"command": "dashboard", "description": "Live misinformation telemetry & KPIs"},
            {"command": "check", "description": "Verify a claim text, forwarded post, or URL"},
            {"command": "detect", "description": "Quick Claim Detector rubric check only"},
            {"command": "upload", "description": "Verify image, video, audio, PDF, DOCX or CSV"},
            {"command": "live", "description": "Breaking-news Live Investigation & Story AI"},
            {"command": "claims", "description": "Browse, filter & sort live claims feed"},
            {"command": "search", "description": "Search stored claims by keyword"},
            {"command": "claim", "description": "Open full investigation by clm-ID"},
            {"command": "pdf", "description": "Download A4 PDF verification report"},
            {"command": "queue", "description": "Human Review Hub & Unclaimed News voting"},
            {"command": "submitnews", "description": "Submit headline to Unclaimed News desk"},
            {"command": "approve", "description": "Approve a claim review decision"},
            {"command": "reject", "description": "Reject a claim review decision"},
            {"command": "publish", "description": "Publish approved draft to local register"},
            {"command": "evidence", "description": "Browse, search & filter fact-check corpus"},
            {"command": "addevidence", "description": "Index a verified fact-check source"},
            {"command": "pull", "description": "Pull live multilingual news & RSS feeds"},
            {"command": "pullstatus", "description": "Live pull progress & status"},
            {"command": "pullreport", "description": "Latest pull timing & drop diagnostics"},
            {"command": "ask", "description": "Ask TruthLens Analytics AI"},
            {"command": "geo", "description": "Geographic & India state breakdown"},
            {"command": "trends", "description": "24h / 7d / 30d claim velocity trends"},
            {"command": "compare", "description": "Compare 7d vs previous 7d activity"},
            {"command": "lang", "description": "Choose output translation language"},
            {"command": "admin", "description": "Admin hub, verdicts & user/role overview"},
            {"command": "methodology", "description": "Pipeline agents & grounding rules"},
            {"command": "about", "description": "Platform architecture & limitations"},
            {"command": "status", "description": "Sources, LLM providers & system health"},
            {"command": "help", "description": "Full TruthLens Telegram command guide"},
        ]
        res_cmds = self.call("setMyCommands", {"commands": commands}, timeout=10.0)
        res_short = self.call(
            "setMyShortDescription",
            {
                "short_description": (
                    "TruthLens — Multi-agent AI to detect, trace origin, "
                    "model spread & counter online misinformation."
                )[:120]
            },
            timeout=10.0,
        )
        res_desc = self.call(
            "setMyDescription",
            {
                "description": (
                    "TruthLens (Misinformation Intelligence Platform) lets you verify claims, "
                    "links, forwarded posts, and voice notes directly in Telegram.\n\n"
                    "Features:\n"
                    "- Multi-agent verification (Detect -> Origin Trace -> Spread R0 -> Counter-Narrative)\n"
                    "- Dashboard KPIs, trends & India/regional analytics\n"
                    "- ChromaDB evidence corpus & human review gate\n"
                    "- SHA-256 Neo4j audit chain & downloadable dossiers\n"
                    "- Multilingual support across 11+ languages"
                )[:512]
            },
            timeout=10.0,
        )
        res_name = self.call("setMyName", {"name": "TruthLens"}, timeout=10.0)
        return {
            "commands": res_cmds.get("ok"),
            "short_description": res_short.get("ok"),
            "description": res_desc.get("ok"),
            "name": res_name.get("ok"),
        }
