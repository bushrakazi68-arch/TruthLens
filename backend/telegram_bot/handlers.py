"""
Telegram update dispatcher routing slash commands, inline keyboard callbacks,
free-text/forwarded claims, URLs, and voice messages into TruthLens services.
"""

from __future__ import annotations

from collections import deque
import os
import re
import threading
from typing import Any

from translate import LANGUAGE_NAMES as TRANSLATE_NAMES

from telegram_bot import formatters as fmt
from telegram_bot import service as svc
from telegram_bot.client import TelegramBotClient
from telegram_bot.state import UserSession, get_session

_PER_PAGE = 5
_CLAIM_ID_RE = re.compile(r"^clm-[a-z0-9]{6,20}$", re.IGNORECASE)
_URL_RE = re.compile(r"https?://\S+", re.IGNORECASE)
_VALID_SORTS = ("recent", "oldest", "severity", "confidence")
_SEEN_MSGS: deque[tuple[str, int]] = deque(maxlen=500)
_SEEN_MSGS_SET: set[tuple[str, int]] = set()
_SEEN_MSGS_LOCK = threading.Lock()


def _is_duplicate_message(chat_id: int | str, message_id: Any) -> bool:
    if not isinstance(message_id, int):
        return False
    key = (str(chat_id), message_id)
    with _SEEN_MSGS_LOCK:
        if key in _SEEN_MSGS_SET:
            return True
        if len(_SEEN_MSGS) == _SEEN_MSGS.maxlen:
            old = _SEEN_MSGS.popleft()
            _SEEN_MSGS_SET.discard(old)
        _SEEN_MSGS.append(key)
        _SEEN_MSGS_SET.add(key)
        return False


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        return max(0, int(val))
    except (TypeError, ValueError):
        return default


def _parse_id_set(env_name: str) -> set[str]:
    raw = os.getenv(env_name, "").strip()
    if not raw:
        return set()
    return {part.strip() for part in raw.split(",") if part.strip()}


def _is_chat_allowed(chat_id: int | str) -> bool:
    allowed = _parse_id_set("TELEGRAM_ALLOWED_CHAT_IDS")
    return not allowed or str(chat_id) in allowed


def _is_admin(chat_id: int | str) -> bool:
    admins = _parse_id_set("TELEGRAM_ADMIN_CHAT_IDS")
    return not admins or str(chat_id) in admins


def _looks_like_analytics_question(text: str) -> bool:
    low = (text or "").strip().lower()
    if _URL_RE.search(low):
        return False
    markers = (
        "how many",
        "total claims",
        "trend",
        "compare",
        "statistics",
        "analytics",
        "dashboard",
        "methodology",
        "which sources",
        "system status",
        "india ",
        "maharashtra",
        "telangana",
    )
    return any(m in low for m in markers) and (low.endswith("?") or len(low.split()) <= 12)


def _forwarded_attribution(msg: dict[str, Any]) -> tuple[str, str]:
    origin = msg.get("forward_origin") or {}
    chat = origin.get("chat") or msg.get("forward_from_chat") or {}
    sender = origin.get("sender_user") or msg.get("forward_from") or {}
    title = chat.get("title") or ""
    username = chat.get("username") or sender.get("username") or ""
    source = f"t.me/{username}" if username else (title or "telegram_forward")
    author = f"@{username}" if username else (title or origin.get("sender_user_name") or "")
    return source, author


# ---------------------------------------------------------------- View Dispatchers

def _send_claims_view(
    client: TelegramBotClient,
    chat_id: int | str,
    sess: UserSession,
    *,
    message_id: int | None = None,
) -> None:
    res = svc.list_filtered_claims(
        severity=sess.severity,
        domain=sess.domain,
        language=sess.claim_lang,
        review_status=sess.review_status,
        search_query=sess.search_query,
        sort_by=sess.sort_by,
    )
    if res.get("error"):
        text = f"<b>📰 Live Claims</b>\n\n⚠️ {fmt.esc(res['error'])}"
        kb = {"inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]}
    else:
        claims = res["claims"]
        text, kb = fmt.format_claims_list(
            claims,
            page=sess.page,
            per_page=_PER_PAGE,
            total_filtered=len(claims),
            total_all=res.get("total_all", len(claims)),
            active_filters={
                "severity": sess.severity,
                "domain": sess.domain,
                "lang": sess.claim_lang,
                "status": sess.review_status,
                "q": sess.search_query,
            },
            sort_by=sess.sort_by,
        )
    if message_id is not None:
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
    else:
        client.send_message(chat_id, text, reply_markup=kb)


def _send_evidence_view(
    client: TelegramBotClient,
    chat_id: int | str,
    sess: UserSession,
    *,
    message_id: int | None = None,
) -> None:
    store = svc.fetch_evidence_store(
        limit=300,
        source_filter=sess.ev_source_type,
        domain_filter=sess.ev_domain,
        language_filter=sess.ev_language,
        only_used=sess.ev_only_used,
        search_query=sess.ev_search,
    )
    text, kb = fmt.format_evidence_list(
        store["documents"],
        total_count=store["count"],
        by_type=store["by_type"],
        page=sess.ev_page,
        per_page=_PER_PAGE,
        source_filter=sess.ev_source_type,
        domain_filter=sess.ev_domain,
        language_filter=sess.ev_language,
        only_used=sess.ev_only_used,
        search_query=sess.ev_search,
    )
    if message_id is not None:
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
    else:
        client.send_message(chat_id, text, reply_markup=kb)


def _send_review_hub(
    client: TelegramBotClient,
    chat_id: int | str,
    *,
    message_id: int | None = None,
) -> None:
    q = svc.list_queue_items(viewer_chat_id=str(chat_id), sync_live=False)
    pending_res = svc.list_filtered_claims(review_status="pending", limit=300)
    pending_count = len(pending_res.get("claims") or [])
    text, kb = fmt.format_review_hub(pending_count, q.get("counts") or {})
    if message_id is not None:
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
    else:
        client.send_message(chat_id, text, reply_markup=kb)


def _send_queue_list_view(
    client: TelegramBotClient,
    chat_id: int | str,
    sess: UserSession,
    *,
    message_id: int | None = None,
) -> None:
    res = svc.list_queue_items(
        viewer_chat_id=str(chat_id),
        status_filter=sess.queue_filter,
        search_query=sess.queue_search,
        sync_live=False,
    )
    if res.get("error"):
        text = f"<b>🗳 Unclaimed News Desk</b>\n\n⚠️ {fmt.esc(res['error'])}"
        kb = {"inline_keyboard": [[{"text": "🛡 Hub", "callback_data": "rq:hub"}, {"text": "🏠 Menu", "callback_data": "menu:main"}]]}
    else:
        text, kb = fmt.format_queue_list(
            res["items"],
            counts=res.get("counts") or {},
            status_filter=sess.queue_filter,
            search_query=sess.queue_search,
            page=sess.queue_page,
            per_page=_PER_PAGE,
        )
    if message_id is not None:
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
    else:
        client.send_message(chat_id, text, reply_markup=kb)


def _display_name(msg_or_cb: dict[str, Any]) -> str:
    user = msg_or_cb.get("from") or {}
    first = str(user.get("first_name") or "").strip()
    last = str(user.get("last_name") or "").strip()
    uname = str(user.get("username") or "").strip()
    full = f"{first} {last}".strip()
    return full or (f"@{uname}" if uname else "Telegram User")


def _download_telegram_file(client: TelegramBotClient, file_id: str) -> tuple[bytes | None, str, str]:
    fn = getattr(client, "download_file_with_error", None)
    if callable(fn):
        return fn(file_id)
    raw, path = client.download_file(file_id)
    return raw, path, "" if raw else "Could not download file from Telegram."


def _extract_media_payload(msg: dict[str, Any]) -> tuple[str, str, str] | None:
    """Return (file_id, filename, mime_type) for photo/video/video_note/audio/document."""
    if msg.get("photo"):
        best = msg["photo"][-1]
        return str(best.get("file_id") or ""), f"photo_{msg.get('message_id', 'img')}.jpg", "image/jpeg"
    if msg.get("video"):
        v = msg["video"]
        return str(v.get("file_id") or ""), str(v.get("file_name") or "video.mp4"), str(v.get("mime_type") or "video/mp4")
    if msg.get("video_note"):
        vn = msg["video_note"]
        return str(vn.get("file_id") or ""), "video_note.mp4", "video/mp4"
    if msg.get("audio"):
        a = msg["audio"]
        return str(a.get("file_id") or ""), str(a.get("file_name") or "audio.mp3"), str(a.get("mime_type") or "audio/mpeg")
    if msg.get("document"):
        d = msg["document"]
        return str(d.get("file_id") or ""), str(d.get("file_name") or "document"), str(d.get("mime_type") or "application/octet-stream")
    return None


def _run_media_verification(
    client: TelegramBotClient,
    chat_id: int | str,
    sess: UserSession,
    file_id: str,
    filename: str,
    mime_type: str,
    *,
    caption: str = "",
    author_hint: str = "",
    reply_to_id: int | None = None,
) -> None:
    client.send_chat_action(chat_id, "typing")
    raw_bytes, file_path, err = _download_telegram_file(client, file_id)
    if not raw_bytes:
        client.send_message(
            chat_id,
            f"⚠️ {fmt.esc(err or 'Could not download media file from Telegram.')}",
            reply_to_message_id=reply_to_id,
        )
        return
    resolved_name = filename if "." in filename else (os.path.basename(file_path) or filename)
    out = svc.verify_uploaded_media(
        raw_bytes,
        filename=resolved_name,
        mime_type=mime_type,
        note=caption,
        author_hint=author_hint,
    )
    if out.get("ok") and out.get("claim_id"):
        sess.last_claim_id = str(out["claim_id"])
    text, kb = fmt.format_media_verification_result(out, user_lang=sess.lang)
    client.send_message(chat_id, text, reply_markup=kb, reply_to_message_id=reply_to_id)


def _send_claim_pdf(client: TelegramBotClient, chat_id: int | str, claim_id: str) -> None:
    detail = svc.get_claim_detail(claim_id)
    if not detail.get("data_available"):
        client.send_message(chat_id, f"⚠️ {fmt.esc(detail.get('error', 'Claim not found.'))}")
        return
    pdf_bytes = svc.build_claim_pdf(detail)
    cid = str((detail.get("brief") or {}).get("id") or claim_id)
    client.send_document(
        chat_id,
        f"TruthLens-Report-{cid}.pdf",
        pdf_bytes,
        caption=f"📑 A4 PDF Investigation Report for <code>{fmt.esc(cid)}</code>",
        mime_type="application/pdf",
    )


def _start_live_view(
    client: TelegramBotClient,
    chat_id: int | str,
    sess: UserSession,
    target: str,
    *,
    message_id: int | None = None,
) -> None:
    client.send_chat_action(chat_id, "typing")
    res = svc.start_or_get_live_investigation(target)
    if not res.get("ok"):
        text = f"⚠️ {fmt.esc(res.get('error', 'Could not start Live Investigation.'))}"
        kb = {"inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]}
    else:
        session_obj = res["session"]
        sess.active_live_session_id = str(session_obj.get("session_id") or "")
        text, kb = fmt.format_live_investigation(session_obj, tab="ov")
    if message_id is not None:
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
    else:
        client.send_message(chat_id, text, reply_markup=kb)


def _send_claim_overview_by_id(
    client: TelegramBotClient,
    chat_id: int | str,
    sess: UserSession,
    claim_id: str,
) -> None:
    detail = svc.get_claim_detail(claim_id)
    if detail.get("data_available"):
        sess.last_claim_id = str((detail.get("brief") or {}).get("id") or claim_id)
    translated = (
        svc.translate_claim_view(detail, sess.lang)
        if detail.get("data_available") and sess.lang != "en"
        else None
    )
    text, kb = fmt.format_claim_overview(detail, user_lang=sess.lang, translated_fields=translated)
    client.send_message(chat_id, text, reply_markup=kb)


def _send_analytics_reply(
    client: TelegramBotClient,
    chat_id: int | str,
    sess: UserSession,
    question: str,
    *,
    offer_fact_check: bool = False,
) -> None:
    client.send_chat_action(chat_id, "typing")
    ans = svc.answer_analytics_question(question, target_lang=sess.lang)
    sess.extra["last_analytics_q"] = question
    sess.extra["last_analytics_a"] = ans
    rows: list[list[dict[str, str]]] = []
    if offer_fact_check:
        sess.extra["last_text_check"] = question
        rows.append([{"text": "🔎 Fact-check this text instead", "callback_data": "act:checklast"}])
    rows.append([
        {"text": "🔬 Explain Methodology", "callback_data": "act:meth"},
        {"text": "📑 Analytics PDF", "callback_data": "act:anpdf"},
    ])
    rows.append([{"text": "📊 Dashboard", "callback_data": "dash:all"}, {"text": "🏠 Menu", "callback_data": "menu:main"}])
    client.send_message(
        chat_id,
        f"🤖 <b>TruthLens Analytics:</b>\n\n{fmt.esc(ans)}",
        reply_markup={"inline_keyboard": rows},
    )


def _alert_thresholds() -> tuple[bool, int, int]:
    """Read Telegram alert sound settings from environment variables."""
    sound_on = os.getenv("TELEGRAM_ALERT_SOUND_ENABLED", "1").strip() != "0"
    try:
        urgent = int(os.getenv("TELEGRAM_ALERT_URGENT_SEVERITY", "6").strip())
    except ValueError:
        urgent = 6
    try:
        critical = int(os.getenv("TELEGRAM_ALERT_CRITICAL_SEVERITY", "8").strip())
    except ValueError:
        critical = 8
    return sound_on, urgent, max(urgent, critical)


def _run_quick_detect(
    client: TelegramBotClient,
    chat_id: int | str,
    sess: UserSession,
    raw_text: str,
    *,
    reply_to_id: int | None = None,
) -> None:
    client.send_chat_action(chat_id, "typing")
    out = svc.quick_detect_only(raw_text)
    if not out.get("ok"):
        client.send_message(
            chat_id,
            f"⚠️ {fmt.esc(out.get('error', 'Claim detection failed.'))}",
            reply_markup={"inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]},
            reply_to_message_id=reply_to_id,
        )
        return

    sess.extra["last_text_check"] = raw_text
    verdict = "❌ NO — Likely Misinformation" if out.get("is_misinformation") else "✅ YES — Routine / Benign"
    desc = str(out.get("rationale") or out.get("claim") or "").strip()[:180]
    lines = [
        f"<b>🎯 Quick Claim Detector</b> · {verdict}",
        f"{fmt._sev_badge(out.get('severity'))} ({out.get('severity', 0)}/10 · {fmt._fmt_pct(out.get('confidence'), scale_100=True)})",
    ]
    if desc:
        lines.append(fmt.esc(desc))

    sev_num = int(out.get("severity") or 0)
    sound_on, urgent_sev, critical_sev = _alert_thresholds()
    is_urgent = bool(out.get("is_misinformation")) and sev_num >= urgent_sev
    if is_urgent:
        lines.insert(0, "🚨 <b>URGENT ALERT — Fact-Checker Attention</b>" if sev_num >= critical_sev else "⚠️ <b>HIGH-SEVERITY ALERT</b>")

    client.send_message(
        chat_id,
        "\n".join(lines),
        reply_markup={
            "inline_keyboard": [
                [{"text": "🔎 Run Full 4-Agent Investigation", "callback_data": "act:checklast"}],
                [{"text": "📊 Dashboard", "callback_data": "dash:all"}, {"text": "🏠 Menu", "callback_data": "menu:main"}],
            ]
        },
        reply_to_message_id=reply_to_id,
        disable_notification=not (is_urgent and sound_on),
    )


def _run_claim_investigation(
    client: TelegramBotClient,
    chat_id: int | str,
    sess: UserSession,
    raw_input: str,
    *,
    source_hint: str = "telegram_bot",
    author_hint: str = "",
    reply_to_id: int | None = None,
) -> None:
    client.send_chat_action(chat_id, "typing")
    out = svc.investigate_text_or_url(raw_input, source_hint=source_hint, author_hint=author_hint)
    if not out.get("ok"):
        client.send_message(
            chat_id,
            f"⚠️ {fmt.esc(out.get('error', 'Investigation failed.'))}",
            reply_markup={"inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]},
            reply_to_message_id=reply_to_id,
        )
        return

    if out.get("dropped"):
        desc = str(out.get("drop_reason") or out.get("rationale") or out.get("claim_tested") or "Routine / benign statement.")[:180]
        text = f"✅ <b>YES — Likely True</b> (Dropped at Claim Detector)\n{fmt.esc(desc)}"
        client.send_message(
            chat_id,
            text,
            reply_markup={"inline_keyboard": [[{"text": "📊 Dashboard", "callback_data": "dash:all"}, {"text": "🏠 Menu", "callback_data": "menu:main"}]]},
            reply_to_message_id=reply_to_id,
        )
        return

    cid = str(out.get("claim_id") or "")
    sess.last_claim_id = cid
    detail = out.get("detail") or {}
    translated = svc.translate_claim_view(detail, sess.lang) if sess.lang != "en" else None
    text, kb = fmt.format_claim_overview(detail, user_lang=sess.lang, translated_fields=translated)
    det_sev = int(detail.get("severity") or 0)
    sound_on, urgent_sev, critical_sev = _alert_thresholds()
    is_urgent = bool(detail.get("is_misinformation")) and det_sev >= urgent_sev
    if is_urgent:
        prefix = "🚨 <b>URGENT ALERT — Fact-Checker Attention</b>\n" if det_sev >= critical_sev else "⚠️ <b>HIGH-SEVERITY ALERT</b>\n"
        text = prefix + text
    client.send_message(
        chat_id,
        text,
        reply_markup=kb,
        reply_to_message_id=reply_to_id,
        disable_notification=not (is_urgent and sound_on),
    )


# ---------------------------------------------------------------- Message Handler

def handle_message(client: TelegramBotClient, msg: dict[str, Any]) -> None:
    chat_id = (msg.get("chat") or {}).get("id")
    if chat_id is None or not _is_chat_allowed(chat_id):
        if chat_id is not None:
            client.send_message(chat_id, "⛔ Access restricted by TELEGRAM_ALLOWED_CHAT_IDS.")
        return

    sess = get_session(chat_id)
    msg_id = msg.get("message_id")
    if _is_duplicate_message(chat_id, msg_id):
        return

    # Handle Voice Note input when present
    if msg.get("voice") and not (msg.get("text") or msg.get("caption")):
        file_id = str((msg.get("voice") or {}).get("file_id") or "")
        mime = str((msg.get("voice") or {}).get("mime_type") or "audio/ogg")
        client.send_chat_action(chat_id, "typing")
        audio_bytes, _ = client.download_file(file_id)
        if not audio_bytes:
            client.send_message(chat_id, "⚠️ Could not download your voice message from Telegram.")
            return
        transcript, err = svc.transcribe_telegram_voice(audio_bytes, mime_type=mime)
        if err:
            client.send_message(chat_id, f"⚠️ {fmt.esc(err)}")
            return
        client.send_message(chat_id, f"🎙 <b>Transcribed Voice Input:</b>\n<i>“{fmt.esc(transcript)}”</i>")
        if _looks_like_analytics_question(transcript):
            _send_analytics_reply(client, chat_id, sess, transcript)
            return
        _run_claim_investigation(client, chat_id, sess, transcript, source_hint="telegram_voice", reply_to_id=msg_id)
        return

    # Handle Photo / Video / Video Note / Audio / Document uploads (UploadVerifyPage parity)
    media = _extract_media_payload(msg)
    if media is not None:
        file_id, fname, mime = media
        caption = (msg.get("caption") or "").strip()
        src_hint, auth_hint = (
            _forwarded_attribution(msg)
            if (msg.get("forward_origin") or msg.get("forward_from_chat"))
            else ("telegram_upload", "")
        )
        _run_media_verification(
            client,
            chat_id,
            sess,
            file_id,
            fname,
            mime,
            caption=caption,
            author_hint=auth_hint or src_hint,
            reply_to_id=msg_id,
        )
        return

    raw_text = (msg.get("text") or msg.get("caption") or "").strip()
    if not raw_text:
        client.send_message(
            chat_id,
            "Send claim text, a public post URL, a photo/video/audio/document, a voice note, or /start to open the TruthLens menu.",
        )
        return

    # 1. Slash Commands
    if raw_text.startswith("/"):
        parts = raw_text.split(maxsplit=1)
        cmd = parts[0].split("@")[0].lower()
        arg = parts[1].strip() if len(parts) > 1 else ""

        if cmd in ("/start", "/menu"):
            sess.awaiting = ""
            sess.editing_claim_id = ""
            if cmd == "/start" and arg and _CLAIM_ID_RE.match(arg):
                _send_claim_overview_by_id(client, chat_id, sess, arg)
                return
            overview = svc.fetch_dashboard_overview()
            text, kb = fmt.format_welcome_menu(sess.lang, overview)
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/help":
            sess.awaiting = ""
            sess.editing_claim_id = ""
            text, kb = fmt.format_help_message()
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/cancel":
            sess.awaiting = ""
            sess.editing_claim_id = ""
            client.send_message(
                chat_id,
                "Cancelled pending input.",
                reply_markup={"inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]},
            )
            return

        if cmd in ("/dashboard", "/stats"):
            sess.awaiting = ""
            per = arg.lower() if arg.lower() in ("all", "24h", "7d", "30d") else sess.time_period
            sess.time_period = per
            data = svc.fetch_dashboard_overview(per)
            text, kb = fmt.format_dashboard(data, period=per)
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd in ("/check", "/verify", "/investigate"):
            if not arg:
                sess.awaiting = "check"
                client.send_message(
                    chat_id,
                    "🔎 <b>Verify a Claim or Link</b>\nPaste the claim text, forwarded post, or URL now (or /cancel):",
                )
                return
            sess.awaiting = ""
            _run_claim_investigation(client, chat_id, sess, arg, reply_to_id=msg_id)
            return

        if cmd == "/detect":
            if not arg:
                sess.awaiting = "detect"
                client.send_message(
                    chat_id,
                    "🎯 <b>Quick Claim Detector</b>\nPaste a statement or headline to score via the Claim Detector rubric (without writing to Neo4j), or /cancel:",
                )
                return
            sess.awaiting = ""
            _run_quick_detect(client, chat_id, sess, arg, reply_to_id=msg_id)
            return

        if cmd == "/upload":
            sess.awaiting = ""
            client.send_message(
                chat_id,
                "📤 <b>Media / File Verification</b>\n"
                "Send any <b>photo, video, audio file, PDF, DOCX, DOC, CSV, TSV, TXT, MD, or JSON</b> (≤20 MB) directly in this chat.\n"
                "<i>Tip: Add a caption if you want to include context!</i>",
            )
            return

        if cmd == "/live":
            if not arg:
                target = sess.last_claim_id
                if target:
                    _start_live_view(client, chat_id, sess, target)
                    return
                sess.awaiting = "live_start"
                client.send_message(
                    chat_id,
                    "📡 <b>Live Investigation Engine</b>\nSend a claim ID (<code>clm-...</code>) or breaking headline to track live sources, official confirmations, contradictions &amp; Story AI chat (or /cancel):",
                )
                return
            sess.awaiting = ""
            _start_live_view(client, chat_id, sess, arg)
            return

        if cmd in ("/queue", "/unclaimed", "/review"):
            sess.awaiting = ""
            _send_review_hub(client, chat_id)
            return

        if cmd == "/submitnews":
            if not arg:
                sess.awaiting = "queue_submit"
                client.send_message(
                    chat_id,
                    "➕ Send the breaking headline / unclaimed news item (optionally include its https:// URL) for community &amp; journalist voting (or /cancel):",
                )
                return
            sess.awaiting = ""
            res = svc.submit_queue_news(arg, source_name=_display_name(msg))
            if not res.get("ok"):
                client.send_message(chat_id, f"⚠️ {fmt.esc(res.get('error', 'Failed to submit item.'))}")
                return
            text, kb = fmt.format_queue_item(res["item"])
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/pdf":
            sess.awaiting = ""
            target = arg or sess.last_claim_id
            if not target:
                client.send_message(chat_id, "Usage: <code>/pdf clm-xxxxxxxxxx</code>")
                return
            _send_claim_pdf(client, chat_id, target)
            return

        if cmd in ("/approve", "/reject"):
            if not _is_admin(chat_id):
                client.send_message(chat_id, "⛔ Admin permission required (`TELEGRAM_ADMIN_CHAT_IDS`).")
                return
            target = arg or sess.last_claim_id
            if not target:
                client.send_message(chat_id, f"Usage: <code>{cmd} clm-xxxxxxxxxx</code>")
                return
            res = svc.review_claim_decision(target, cmd == "/approve")
            if not res.get("ok"):
                client.send_message(chat_id, f"⚠️ {fmt.esc(res.get('error', 'Could not save decision.'))}")
                return
            detail = svc.get_claim_detail(target)
            text, kb = fmt.format_claim_narrative(detail, user_lang=sess.lang, mode=sess.narrative_mode)
            client.send_message(chat_id, f"✅ Review decision saved: <b>{fmt.esc(res['status'])}</b>.")
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/publish":
            if not _is_admin(chat_id):
                client.send_message(chat_id, "⛔ Admin permission required (`TELEGRAM_ADMIN_CHAT_IDS`).")
                return
            target = arg or sess.last_claim_id
            if not target:
                client.send_message(chat_id, "Usage: <code>/publish clm-xxxxxxxxxx</code>")
                return
            res = svc.publish_claim_correction(target)
            if not res.get("ok"):
                client.send_message(chat_id, f"⚠️ {fmt.esc(res.get('error', 'Cannot publish.'))}")
                return
            client.send_message(chat_id, f"📤 Released locally to <code>{fmt.esc(res.get('channel', 'telegram_internal_register'))}</code> for <code>{fmt.esc(res.get('claim_id', target))}</code> (no external transmission).")
            return

        if cmd == "/pullreport":
            text, kb = fmt.format_pull_report(svc.pull_diagnostics_report())
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/admin":
            if not _is_admin(chat_id):
                client.send_message(chat_id, "⛔ Admin permission required (`TELEGRAM_ADMIN_CHAT_IDS`).")
                return
            text, kb = fmt.format_admin_hub(svc.fetch_admin_overview())
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/claims":
            sess.awaiting = ""
            if arg:
                sess.search_query = arg
            sess.page = 0
            _send_claims_view(client, chat_id, sess)
            return

        if cmd == "/search":
            if not arg:
                sess.awaiting = "search"
                client.send_message(chat_id, "🔍 Send keywords to search stored claims (or /cancel):")
                return
            sess.awaiting = ""
            sess.search_query = arg
            sess.page = 0
            _send_claims_view(client, chat_id, sess)
            return

        if cmd == "/claim":
            sess.awaiting = ""
            target = arg or sess.last_claim_id
            if not target:
                client.send_message(chat_id, "Usage: <code>/claim clm-xxxxxxxxxx</code>")
                return
            _send_claim_overview_by_id(client, chat_id, sess, target)
            return

        if cmd == "/evidence":
            sess.awaiting = ""
            if arg:
                sess.ev_search = arg
            sess.ev_page = 0
            _send_evidence_view(client, chat_id, sess)
            return

        if cmd == "/addevidence":
            if not _is_admin(chat_id):
                client.send_message(chat_id, "⛔ Admin permission required (`TELEGRAM_ADMIN_CHAT_IDS`).")
                return
            if not arg:
                sess.awaiting = "add_evidence"
                client.send_message(
                    chat_id,
                    "➕ Send the verified fact-check text (optionally include its source https:// URL) or /cancel:",
                )
                return
            sess.awaiting = ""
            res = svc.add_user_evidence(arg)
            msg_out = (
                f"✅ Indexed as <code>{fmt.esc(res['id'])}</code> (store total: {res['count']} docs)."
                if res.get("ok")
                else f"⚠️ {fmt.esc(res.get('error', 'Failed'))}"
            )
            client.send_message(chat_id, msg_out)
            return

        if cmd == "/pull":
            if not _is_admin(chat_id):
                client.send_message(chat_id, "⛔ Pull Live requires admin permission (`TELEGRAM_ADMIN_CHAT_IDS`).")
                return
            if not arg:
                text, kb = fmt.format_pull_menu(svc.pull_status_snapshot(), svc.pull_languages_info())
                client.send_message(chat_id, text, reply_markup=kb)
                return
            res = svc.start_pull_job(arg)
            if res.get("error"):
                client.send_message(chat_id, f"⚠️ {fmt.esc(res['error'])}")
            else:
                text, kb = fmt.format_pull_menu(res.get("job") or svc.pull_status_snapshot(), svc.pull_languages_info())
                client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/pullstatus":
            text, kb = fmt.format_pull_menu(svc.pull_status_snapshot(), svc.pull_languages_info())
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/geo":
            geo = svc.fetch_geo_analytics(arg or "india")
            text, kb = fmt.format_geo_analytics(geo)
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/trends":
            per = arg.lower() if arg.lower() in ("24h", "7d", "30d") else "7d"
            tr = svc.fetch_trend_analytics(per)
            text, kb = fmt.format_trends(tr)
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/compare":
            sess.awaiting = ""
            comp = svc.fetch_period_comparison("7d", "previous_7d")
            text, kb = fmt.format_comparison(comp)
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/ask":
            if not arg:
                sess.awaiting = "ask"
                client.send_message(
                    chat_id,
                    "🤖 Ask any question about tracked claims, regional spikes, severity distribution, or TruthLens methodology (or /cancel):",
                )
                return
            sess.awaiting = ""
            _send_analytics_reply(client, chat_id, sess, arg)
            return

        if cmd == "/lang":
            if arg and arg.lower() in TRANSLATE_NAMES:
                sess.lang = arg.lower()
                client.send_message(chat_id, f"🌐 Output language set to <b>{fmt.esc(TRANSLATE_NAMES[sess.lang])}</b>.")
                return
            text, kb = fmt.format_language_picker(sess.lang)
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/methodology":
            text, kb = fmt.format_methodology(svc.fetch_system_methodology())
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd == "/about":
            text, kb = fmt.format_about(svc.fetch_system_methodology())
            client.send_message(chat_id, text, reply_markup=kb)
            return

        if cmd in ("/sources", "/status"):
            text, kb = fmt.format_sources_and_status(svc.fetch_system_methodology())
            client.send_message(chat_id, text, reply_markup=kb)
            return

        client.send_message(chat_id, "Unknown command. Send /help for all commands or /start for the TruthLens menu.")
        return

    # 2. Awaiting interactive prompt reply
    if sess.awaiting:
        mode = sess.awaiting
        sess.awaiting = ""
        if mode == "check":
            src, auth = _forwarded_attribution(msg) if (msg.get("forward_origin") or msg.get("forward_from_chat")) else ("telegram_bot", "")
            _run_claim_investigation(client, chat_id, sess, raw_text, source_hint=src, author_hint=auth, reply_to_id=msg_id)
            return
        if mode == "detect":
            _run_quick_detect(client, chat_id, sess, raw_text, reply_to_id=msg_id)
            return
        if mode == "search":
            sess.search_query = raw_text
            sess.page = 0
            _send_claims_view(client, chat_id, sess)
            return
        if mode == "ev_search":
            sess.ev_search = raw_text
            sess.ev_page = 0
            _send_evidence_view(client, chat_id, sess)
            return
        if mode == "edit_narrative":
            cid = sess.editing_claim_id
            sess.editing_claim_id = ""
            if not _is_admin(chat_id):
                client.send_message(chat_id, "⛔ Admin permission required (`TELEGRAM_ADMIN_CHAT_IDS`).")
                return
            if not cid:
                client.send_message(chat_id, "⚠️ No claim selected for editing.")
                return
            res = svc.edit_claim_narrative(cid, raw_text)
            if not res.get("ok"):
                client.send_message(
                    chat_id,
                    f"⚠️ {fmt.esc(res.get('error', 'Failed to save edit.'))}",
                    reply_markup={"inline_keyboard": [[{"text": "◀ Back to Counter-Narrative", "callback_data": f"clm:ev:{cid}"}]]},
                )
                return
            detail = svc.get_claim_detail(cid)
            tr_fields = svc.translate_claim_view(detail, sess.lang) if sess.lang != "en" else None
            text, kb = fmt.format_claim_narrative(detail, user_lang=sess.lang, translated_fields=tr_fields)
            client.send_message(chat_id, f"✅ Counter-narrative draft saved for <code>{fmt.esc(cid)}</code>.")
            client.send_message(chat_id, text, reply_markup=kb)
            return
        if mode == "ask":
            _send_analytics_reply(client, chat_id, sess, raw_text)
            return
        if mode == "add_evidence":
            if not _is_admin(chat_id):
                client.send_message(chat_id, "⛔ Admin permission required.")
                return
            res = svc.add_user_evidence(raw_text)
            msg_out = (
                f"✅ Indexed fact-check <code>{fmt.esc(res['id'])}</code> (total docs: {res['count']})."
                if res.get("ok")
                else f"⚠️ {fmt.esc(res.get('error', 'Failed'))}"
            )
            client.send_message(
                chat_id,
                msg_out,
                reply_markup={"inline_keyboard": [[{"text": "🧾 Evidence Store", "callback_data": "ev:list:0"}, {"text": "🏠 Menu", "callback_data": "menu:main"}]]},
            )
            return
        if mode == "live_start":
            _start_live_view(client, chat_id, sess, raw_text)
            return
        if mode == "live_chat":
            sid = sess.active_live_session_id
            if not sid:
                client.send_message(chat_id, "⚠️ No active Live Investigation session. Start one via /live.")
                return
            client.send_chat_action(chat_id, "typing")
            res = svc.ask_live_investigation_chat(sid, raw_text, language=sess.lang)
            if not res.get("ok"):
                client.send_message(chat_id, f"⚠️ {fmt.esc(res.get('error', 'Chat failed.'))}")
                return
            text, kb = fmt.format_live_chat_reply(res["message"], sid)
            client.send_message(chat_id, text, reply_markup=kb)
            return
        if mode == "queue_submit":
            res = svc.submit_queue_news(raw_text, source_name=_display_name(msg))
            if not res.get("ok"):
                client.send_message(chat_id, f"⚠️ {fmt.esc(res.get('error', 'Submission failed.'))}")
                return
            text, kb = fmt.format_queue_item(res["item"])
            client.send_message(chat_id, "✅ Added to Unclaimed News voting desk.")
            client.send_message(chat_id, text, reply_markup=kb)
            return
        if mode == "queue_search":
            sess.queue_search = raw_text
            sess.queue_page = 0
            _send_queue_list_view(client, chat_id, sess)
            return
        if mode == "queue_evidence":
            nid = sess.queue_item_id
            stance = sess.queue_ev_stance or "context"
            if not nid:
                client.send_message(chat_id, "⚠️ No review item selected.")
                return
            res = svc.add_queue_evidence(nid, str(chat_id), _display_name(msg), raw_text, stance=stance)
            if not res.get("ok"):
                client.send_message(chat_id, f"⚠️ {fmt.esc(res.get('error', 'Evidence submission failed.'))}")
                return
            text, kb = fmt.format_queue_item(res["item"])
            client.send_message(chat_id, "✅ Evidence attached to review item.")
            client.send_message(chat_id, text, reply_markup=kb)
            return

    # 3. Direct Claim ID lookup (`clm-xxxxxxxxxx`)
    if _CLAIM_ID_RE.match(raw_text):
        _send_claim_overview_by_id(client, chat_id, sess, raw_text)
        return

    # 4. Analytics question shortcut when obvious question (without URL)
    if _looks_like_analytics_question(raw_text):
        _send_analytics_reply(client, chat_id, sess, raw_text, offer_fact_check=True)
        return

    # 5. Default intuitive behaviour: pasting any URL, forwarded post, or claim runs TruthLens pipeline!
    src, auth = (
        _forwarded_attribution(msg)
        if (msg.get("forward_origin") or msg.get("forward_from_chat"))
        else ("telegram_bot", "")
    )
    _run_claim_investigation(
        client,
        chat_id,
        sess,
        raw_text,
        source_hint=src,
        author_hint=auth,
        reply_to_id=msg_id,
    )


# ---------------------------------------------------------------- Callback Query Handler

def handle_callback_query(client: TelegramBotClient, cb: dict[str, Any]) -> None:
    cb_id = str(cb.get("id") or "")
    msg = cb.get("message") or {}
    chat_id = (msg.get("chat") or {}).get("id")
    message_id = msg.get("message_id")
    data = str(cb.get("data") or "")

    if chat_id is None or not _is_chat_allowed(chat_id):
        client.answer_callback_query(cb_id, "Access restricted.", show_alert=True)
        return

    sess = get_session(chat_id)
    parts = data.split(":", 2)
    ns = parts[0] if len(parts) > 0 else ""
    act = parts[1] if len(parts) > 1 else ""
    arg = parts[2] if len(parts) > 2 else ""

    if ns == "menu" and act == "main":
        client.answer_callback_query(cb_id)
        sess.awaiting = ""
        sess.editing_claim_id = ""
        text, kb = fmt.format_welcome_menu(sess.lang, svc.fetch_dashboard_overview())
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "dash":
        client.answer_callback_query(cb_id)
        per = act if act in ("all", "24h", "7d", "30d") else "all"
        sess.time_period = per
        text, kb = fmt.format_dashboard(svc.fetch_dashboard_overview(per), period=per)
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "claims":
        client.answer_callback_query(cb_id)
        if act == "dommenu":
            text, kb = fmt.format_claims_domain_picker(sess.domain)
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act == "langmenu":
            text, kb = fmt.format_claims_lang_picker(sess.claim_lang)
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act == "p":
            sess.page = _safe_int(arg, 0)
        elif act == "sev":
            sess.severity = "" if arg == "all" or sess.severity == arg else arg
            sess.page = 0
        elif act == "st":
            sess.review_status = "" if sess.review_status == arg else arg
            sess.page = 0
        elif act == "dom":
            sess.domain = "" if arg == "all" or sess.domain == arg else arg
            sess.page = 0
        elif act == "lang":
            sess.claim_lang = "" if arg == "all" or sess.claim_lang == arg else arg
            sess.page = 0
        elif act == "sort":
            sess.sort_by = arg if arg in _VALID_SORTS else "recent"
            sess.page = 0
        elif act == "clear":
            sess.clear_claim_filters()
        _send_claims_view(client, chat_id, sess, message_id=message_id)
        return

    if ns == "clm":
        cid = arg
        sess.last_claim_id = cid
        if act == "rep":
            client.answer_callback_query(cb_id, "Generating dossier…")
            detail = svc.get_claim_detail(cid)
            if not detail.get("data_available"):
                client.send_message(chat_id, f"⚠️ {fmt.esc(detail.get('error', 'Claim not found.'))}")
                return
            dossier = fmt.build_claim_dossier_text(detail)
            client.send_document(
                chat_id,
                f"truthlens-{cid}.txt",
                dossier,
                caption=f"📄 Verification &amp; Counter-Narrative Dossier for <code>{fmt.esc(cid)}</code>",
            )
            return

        if act == "pdf":
            client.answer_callback_query(cb_id, "Building A4 PDF…")
            _send_claim_pdf(client, chat_id, cid)
            return

        if act == "live":
            client.answer_callback_query(cb_id, "Opening Live Investigation…")
            _start_live_view(client, chat_id, sess, cid, message_id=message_id)
            return

        if act == "edit":
            if not _is_admin(chat_id):
                client.answer_callback_query(cb_id, "Admin permission required.", show_alert=True)
                return
            detail = svc.get_claim_detail(cid)
            if not detail.get("data_available"):
                client.answer_callback_query(cb_id, detail.get("error", "Claim not found."), show_alert=True)
                return
            if (detail.get("narrative") or {}).get("status") != "drafted":
                client.answer_callback_query(
                    cb_id,
                    "No grounded draft to edit yet. Tap Live Evidence first.",
                    show_alert=True,
                )
                return
            client.answer_callback_query(cb_id)
            sess.editing_claim_id = cid
            sess.awaiting = "edit_narrative"
            client.send_message(
                chat_id,
                f"✏️ <b>Edit Counter-Narrative Draft</b> (<code>{fmt.esc(cid)}</code>)\n"
                "Send the revised evidence-grounded counter-narrative text now (or /cancel):",
            )
            return

        if act == "ref":
            client.answer_callback_query(cb_id, "Searching live fact-checkers…")
            res = svc.refresh_claim_evidence_sync(cid)
            if not res.get("ok"):
                client.send_message(chat_id, f"⚠️ {fmt.esc(res.get('error', 'Refresh failed.'))}")
                return
            detail = svc.get_claim_detail(cid)
            tr_fields = svc.translate_claim_view(detail, sess.lang) if sess.lang != "en" else None
            text, kb = fmt.format_claim_narrative(detail, user_lang=sess.lang, translated_fields=tr_fields)
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return

        if act == "tr":
            client.answer_callback_query(cb_id, f"Translating ({sess.lang.upper()})…")
            detail = svc.get_claim_detail(cid)
            tr_fields = svc.translate_claim_view(detail, sess.lang)
            if sess.lang == "en" or not tr_fields:
                client.send_message(
                    chat_id,
                    "Select a non-English output language first via /lang to view machine translation.",
                    reply_markup=fmt.format_language_picker(sess.lang)[1],
                )
                return
            text, kb = fmt.format_claim_overview(detail, user_lang=sess.lang, translated_fields=tr_fields)
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return

        client.answer_callback_query(cb_id)
        detail = svc.get_claim_detail(cid)
        if act == "orig":
            tr_fields = svc.translate_claim_view(detail, sess.lang) if sess.lang != "en" else None
            text, kb = fmt.format_claim_origin(detail, user_lang=sess.lang, translated_fields=tr_fields)
        elif act == "spr":
            text, kb = fmt.format_claim_spread(detail, user_lang=sess.lang)
        elif act == "ev":
            tr_fields = svc.translate_claim_view(detail, sess.lang) if sess.lang != "en" else None
            text, kb = fmt.format_claim_narrative(detail, user_lang=sess.lang, translated_fields=tr_fields, mode=sess.narrative_mode)
        elif act == "aud":
            text, kb = fmt.format_claim_audit(detail, user_lang=sess.lang)
        else:
            tr_fields = svc.translate_claim_view(detail, sess.lang) if sess.lang != "en" else None
            text, kb = fmt.format_claim_overview(detail, user_lang=sess.lang, translated_fields=tr_fields)
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "nm":
        client.answer_callback_query(cb_id)
        mode = act if act in ("full", "social", "sandwich", "advisory") else "full"
        sess.narrative_mode = mode
        detail = svc.get_claim_detail(arg)
        tr_fields = svc.translate_claim_view(detail, sess.lang) if sess.lang != "en" else None
        text, kb = fmt.format_claim_narrative(detail, user_lang=sess.lang, translated_fields=tr_fields, mode=mode)
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "li":
        sid = arg
        sess.active_live_session_id = sid
        if act == "ask":
            client.answer_callback_query(cb_id)
            sess.awaiting = "live_chat"
            client.send_message(
                chat_id,
                f"💬 <b>Ask Story AI</b> (<code>{fmt.esc(sid)}</code>)\n"
                "Ask anything about THIS breaking story (official confirmations, contradictions, what's still unknown, or /cancel):",
            )
            return
        if act == "ref":
            res = svc.refresh_live_session(sid)
            client.answer_callback_query(cb_id, res.get("message", "Refresh triggered"), show_alert=not res.get("ok"))
            sess_obj = res.get("session")
            if sess_obj:
                text, kb = fmt.format_live_investigation(sess_obj, tab="ov")
                client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act == "tog":
            cur = svc.get_live_session(sid)
            if not cur.get("ok"):
                client.answer_callback_query(cb_id, cur.get("error", "Not found"), show_alert=True)
                return
            enabled = not bool(cur["session"].get("monitoring_enabled", True))
            res = svc.toggle_live_monitoring(sid, enabled)
            if res.get("ok"):
                client.answer_callback_query(cb_id, "Monitoring resumed" if enabled else "Monitoring paused")
                text, kb = fmt.format_live_investigation(res["session"], tab="ov")
                client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            else:
                client.answer_callback_query(cb_id, res.get("error", "Toggle failed"), show_alert=True)
            return
        client.answer_callback_query(cb_id)
        cur = svc.get_live_session(sid)
        if not cur.get("ok"):
            client.edit_message_text(
                chat_id,
                message_id,
                f"⚠️ {fmt.esc(cur.get('error', 'Session not found.'))}",
                reply_markup={"inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]},
            )
            return
        tab = act if act in ("ov", "src", "tl") else "ov"
        text, kb = fmt.format_live_investigation(cur["session"], tab=tab)
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "rq":
        if act == "hub":
            client.answer_callback_query(cb_id)
            _send_review_hub(client, chat_id, message_id=message_id)
            return
        if act == "pipe":
            client.answer_callback_query(cb_id)
            sess.clear_claim_filters()
            sess.review_status = "pending"
            _send_claims_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "list":
            client.answer_callback_query(cb_id)
            sess.queue_page = _safe_int(arg, 0)
            _send_queue_list_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "flt":
            client.answer_callback_query(cb_id)
            sess.queue_filter = arg if arg in ("all", "unclaimed", "marked_claim", "marked_authentic") else "all"
            sess.queue_page = 0
            _send_queue_list_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "clr":
            client.answer_callback_query(cb_id)
            sess.clear_queue_filters()
            _send_queue_list_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "srch":
            client.answer_callback_query(cb_id)
            sess.awaiting = "queue_search"
            client.send_message(chat_id, "🔍 Send keywords to search unclaimed news items (or /cancel):")
            return
        if act == "add":
            client.answer_callback_query(cb_id)
            sess.awaiting = "queue_submit"
            client.send_message(chat_id, "➕ Send a breaking headline or unclaimed topic (optionally with an https:// URL), or /cancel:")
            return
        if act == "sync":
            res = svc.sync_queue_live_news()
            client.answer_callback_query(
                cb_id,
                f"Synced {res.get('synced', 0)} live headline(s)." if res.get("ok") else res.get("error", "Sync failed"),
                show_alert=not res.get("ok"),
            )
            _send_queue_list_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "open":
            client.answer_callback_query(cb_id)
            res = svc.get_queue_item(arg, viewer_chat_id=str(chat_id))
            if not res.get("ok"):
                client.edit_message_text(chat_id, message_id, f"⚠️ {fmt.esc(res.get('error', 'Not found.'))}")
                return
            sess.queue_item_id = arg
            text, kb = fmt.format_queue_item(res["item"])
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act in ("vc", "va", "vn"):
            vote = {"vc": "claim", "va": "authentic", "vn": "needs_review"}[act]
            res = svc.vote_queue_item(arg, str(chat_id), _display_name(cb), vote)
            if not res.get("ok"):
                client.answer_callback_query(cb_id, res.get("error", "Vote failed"), show_alert=True)
                return
            client.answer_callback_query(cb_id, f"Recorded vote: {vote}")
            text, kb = fmt.format_queue_item(res["item"])
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act == "ev":
            client.answer_callback_query(cb_id)
            sess.queue_item_id = arg
            text, kb = fmt.format_queue_stance_picker(arg)
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act == "st":
            client.answer_callback_query(cb_id)
            if ":" in arg:
                st_code, nid = arg.split(":", 1)
            else:
                st_code, nid = "cx", arg
            stance_map = {"sc": "supports_claim", "sa": "supports_authentic", "cx": "context"}
            sess.queue_item_id = nid
            sess.queue_ev_stance = stance_map.get(st_code, "context")
            sess.awaiting = "queue_evidence"
            client.send_message(
                chat_id,
                f"📎 Send your evidence summary (min 12 chars, optionally with a verified https:// link) [{fmt.esc(sess.queue_ev_stance)}], or /cancel:",
            )
            return

    if ns == "adm":
        if not _is_admin(chat_id):
            client.answer_callback_query(cb_id, "Admin permission required.", show_alert=True)
            return
        if act == "hub":
            client.answer_callback_query(cb_id)
            text, kb = fmt.format_admin_hub(svc.fetch_admin_overview())
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act in ("dc", "da"):
            verdict = "marked_claim" if act == "dc" else "marked_authentic"
            res = svc.draft_queue_report(arg, verdict=verdict)
            if not res.get("ok"):
                client.answer_callback_query(cb_id, res.get("error", "Draft failed"), show_alert=True)
                return
            client.answer_callback_query(cb_id, "Draft ready")
            sess.admin_draft = res["draft"]
            text, kb = fmt.format_admin_draft_preview(res["draft"])
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act == "pub":
            draft = sess.admin_draft or {}
            if not draft or str(draft.get("news_id") or "") != arg:
                res_d = svc.draft_queue_report(arg, verdict="marked_claim")
                if not res_d.get("ok"):
                    client.answer_callback_query(cb_id, res_d.get("error", "No draft available"), show_alert=True)
                    return
                draft = res_d["draft"]
            res = svc.finalize_queue_item(arg, str(draft.get("verdict") or "marked_claim"), draft, admin_label=_display_name(cb))
            if not res.get("ok"):
                client.answer_callback_query(cb_id, res.get("error", "Publish failed"), show_alert=True)
                return
            sess.admin_draft = {}
            client.answer_callback_query(cb_id, "Verdict published!")
            text, kb = fmt.format_queue_item(res["item"])
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return

    if ns == "rev":
        if not _is_admin(chat_id):
            client.answer_callback_query(cb_id, "Admin permission required.", show_alert=True)
            return
        cid = arg
        if act in ("app", "rej"):
            approved = act == "app"
            res = svc.review_claim_decision(cid, approved)
            if res.get("ok"):
                client.answer_callback_query(cb_id, f"Saved: {res['status']}")
                detail = svc.get_claim_detail(cid)
                text, kb = fmt.format_claim_narrative(detail, user_lang=sess.lang)
                client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            else:
                client.answer_callback_query(cb_id, res.get("error", "Error"), show_alert=True)
            return
        if act == "pub":
            res = svc.publish_claim_correction(cid)
            if res.get("ok"):
                client.answer_callback_query(cb_id, "Recorded in local register.")
                detail = svc.get_claim_detail(cid)
                text, kb = fmt.format_claim_overview(detail, user_lang=sess.lang)
                client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            else:
                client.answer_callback_query(cb_id, res.get("error", "Cannot publish"), show_alert=True)
            return

    if ns == "ev":
        if act == "list":
            client.answer_callback_query(cb_id)
            sess.ev_page = _safe_int(arg, 0)
            _send_evidence_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "flt":
            client.answer_callback_query(cb_id)
            sess.ev_source_type = "" if arg == "all" else arg
            sess.ev_page = 0
            _send_evidence_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "dommenu":
            client.answer_callback_query(cb_id)
            text, kb = fmt.format_evidence_domain_picker(sess.ev_domain)
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act == "dom":
            client.answer_callback_query(cb_id)
            sess.ev_domain = "" if arg == "all" or sess.ev_domain == arg else arg
            sess.ev_page = 0
            _send_evidence_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "langmenu":
            client.answer_callback_query(cb_id)
            text, kb = fmt.format_evidence_lang_picker(sess.ev_language)
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act == "lang":
            client.answer_callback_query(cb_id)
            sess.ev_language = "" if arg == "all" or sess.ev_language == arg else arg
            sess.ev_page = 0
            _send_evidence_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "used":
            client.answer_callback_query(cb_id)
            sess.ev_only_used = not sess.ev_only_used
            sess.ev_page = 0
            _send_evidence_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "refall":
            if not _is_admin(chat_id):
                client.answer_callback_query(cb_id, "Admin permission required.", show_alert=True)
                return
            res = svc.start_bulk_evidence_refresh(all_claims=True)
            msg_alert = (
                f"Started live evidence refresh for ALL {res.get('total', 0)} claims."
                if res.get("started")
                else res.get("error") or "Already running."
            )
            client.answer_callback_query(cb_id, msg_alert, show_alert=True)
            return
        if act == "search":
            client.answer_callback_query(cb_id)
            sess.awaiting = "ev_search"
            client.send_message(
                chat_id,
                "🔍 Send keywords to search indexed evidence sources (or /cancel):",
            )
            return
        if act == "clear":
            client.answer_callback_query(cb_id)
            sess.clear_evidence_filters()
            _send_evidence_view(client, chat_id, sess, message_id=message_id)
            return
        if act == "add":
            if not _is_admin(chat_id):
                client.answer_callback_query(cb_id, "Admin permission required.", show_alert=True)
                return
            client.answer_callback_query(cb_id)
            sess.awaiting = "add_evidence"
            client.send_message(
                chat_id,
                "➕ Send the verified fact-check statement (include a source https:// URL if available), or /cancel:",
            )
            return
        if act == "ref":
            if not _is_admin(chat_id):
                client.answer_callback_query(cb_id, "Admin permission required.", show_alert=True)
                return
            res = svc.start_bulk_evidence_refresh()
            msg_alert = (
                f"Started live evidence search for {res.get('total', 0)} claims."
                if res.get("started")
                else res.get("error") or "Already running or all claims already have evidence."
            )
            client.answer_callback_query(cb_id, msg_alert, show_alert=True)
            return
        if act == "refst":
            st = svc.evidence_refresh_status()
            summary = (
                f"State: {st.get('state', 'idle')} · "
                f"{st.get('done', 0)}/{st.get('total', 0)} checked · "
                f"{st.get('drafted', 0)} drafted · {st.get('failed', 0)} failed"
            )
            client.answer_callback_query(cb_id, summary, show_alert=True)
            return

    if ns == "pull":
        if act in ("menu", "status"):
            client.answer_callback_query(cb_id)
            text, kb = fmt.format_pull_menu(svc.pull_status_snapshot(), svc.pull_languages_info())
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if act == "report":
            client.answer_callback_query(cb_id)
            text, kb = fmt.format_pull_report(svc.pull_diagnostics_report())
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        if not _is_admin(chat_id):
            client.answer_callback_query(cb_id, "Admin permission required to pull.", show_alert=True)
            return
        spec = arg if act == "l" else act
        res = svc.start_pull_job(spec)
        if res.get("error"):
            client.answer_callback_query(cb_id, res["error"], show_alert=True)
            return
        client.answer_callback_query(cb_id, f"Pull started ({spec})" if res.get("started") else "Pull already running")
        text, kb = fmt.format_pull_menu(res.get("job") or svc.pull_status_snapshot(), svc.pull_languages_info())
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "geo":
        client.answer_callback_query(cb_id)
        text, kb = fmt.format_geo_analytics(svc.fetch_geo_analytics(act or "india"))
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "trends":
        client.answer_callback_query(cb_id)
        text, kb = fmt.format_trends(svc.fetch_trend_analytics(act or "7d"))
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "comp":
        client.answer_callback_query(cb_id)
        text, kb = fmt.format_comparison(svc.fetch_period_comparison("7d", "previous_7d"))
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "lang":
        if act == "set" and arg in TRANSLATE_NAMES:
            sess.lang = arg
            client.answer_callback_query(cb_id, f"Language: {TRANSLATE_NAMES[arg]}")
            text, kb = fmt.format_language_picker(sess.lang)
            client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
            return
        client.answer_callback_query(cb_id)
        text, kb = fmt.format_language_picker(sess.lang)
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "sys":
        client.answer_callback_query(cb_id)
        info = svc.fetch_system_methodology()
        if act == "meth":
            text, kb = fmt.format_methodology(info)
        elif act == "about":
            text, kb = fmt.format_about(info)
        else:
            text, kb = fmt.format_sources_and_status(info)
        client.edit_message_text(chat_id, message_id, text, reply_markup=kb)
        return

    if ns == "act":
        if act == "anpdf":
            client.answer_callback_query(cb_id, "Building Analytics PDF…")
            q = str(sess.extra.get("last_analytics_q") or "TruthLens Analytics Brief")
            a = str(sess.extra.get("last_analytics_a") or "Run /ask <question> first to generate an analytics answer.")
            pdf_bytes = svc.build_analytics_pdf(q, a)
            client.send_document(
                chat_id,
                "TruthLens-Analytics-Brief.pdf",
                pdf_bytes,
                caption="📑 TruthLens Analytics Brief (A4 PDF)",
                mime_type="application/pdf",
            )
            return
        client.answer_callback_query(cb_id)
        if act == "meth":
            text, kb = fmt.format_methodology(svc.fetch_system_methodology())
            client.send_message(chat_id, text, reply_markup=kb)
            return
        if act == "upload":
            client.send_message(
                chat_id,
                "📤 <b>Media / File Verification</b>\n"
                "Send any photo, video, audio file, PDF, DOCX, DOC, CSV, TSV, TXT, MD, or JSON (≤20 MB) directly in this chat.\n"
                "<i>Tip: Add a caption for extra context!</i>",
            )
            return
        if act == "live":
            sess.awaiting = "live_start"
            client.send_message(
                chat_id,
                "📡 <b>Live Investigation Engine</b>\nSend a claim ID (<code>clm-...</code>) or breaking headline to monitor live sources &amp; Story AI chat (or /cancel):",
            )
            return
        if act == "checklast":
            last = sess.extra.get("last_text_check") or ""
            if last:
                _run_claim_investigation(client, chat_id, sess, last)
            return
        if act in ("check", "detect", "search", "ask"):
            sess.awaiting = act
            prompts = {
                "check": "🔎 Paste the claim text, forwarded post, or public URL to investigate (or /cancel):",
                "detect": "🎯 Paste statement text to score via Claim Detector without saving to Neo4j (or /cancel):",
                "search": "🔍 Enter search keywords for stored claims (or /cancel):",
                "ask": "🤖 Type your analytics or platform question (or /cancel):",
            }
            client.send_message(chat_id, prompts[act])
            return

    client.answer_callback_query(cb_id)


def handle_update(client: TelegramBotClient, update: dict[str, Any]) -> None:
    if not isinstance(update, dict):
        return
    if "callback_query" in update:
        handle_callback_query(client, update["callback_query"])
    elif "message" in update:
        handle_message(client, update["message"])
    elif "edited_message" in update:
        handle_message(client, update["edited_message"])
