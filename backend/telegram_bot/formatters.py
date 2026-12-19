"""
HTML formatters and Telegram inline keyboards for every TruthLens view.

All dynamic strings are escaped via `html.escape` and formatted strictly from
verified backend payloads (never invented defaults).
"""

from __future__ import annotations

import html
from typing import Any

from language import LANGUAGE_NAMES as PULL_LANG_NAMES, PULL_ORDER
from translate import LANGUAGE_NAMES as TRANSLATE_LANG_NAMES

DOMAIN_LABELS = {
    "public_health": "Public health",
    "elections_civic": "Elections & civic",
    "emergency_disaster": "Emergency & disaster",
    "financial_panic": "Finance & markets",
    "geopolitics": "Geopolitics",
    "science_tech": "Science & tech",
    "other": "Other",
}

SORT_LABELS = {
    "recent": "Newest",
    "oldest": "Oldest",
    "severity": "Severity",
    "confidence": "Confidence",
}


def esc(value: Any) -> str:
    return html.escape(str(value if value is not None else ""), quote=True)


def _fmt_num(n: Any) -> str:
    try:
        v = int(n)
        return f"{v:,}"
    except (TypeError, ValueError):
        return "0"


def _fmt_pct(value: Any, scale_100: bool = False) -> str:
    try:
        v = float(value)
        if scale_100 and v <= 1.0:
            v *= 100.0
        return f"{v:.0f}%"
    except (TypeError, ValueError):
        return "n/a"


def _sev_badge(severity: Any, band: str = "") -> str:
    b = (band or "").lower()
    if not b:
        try:
            s = int(severity or 0)
            if s >= 8:
                b = "critical"
            elif s >= 6:
                b = "high"
            elif s >= 4:
                b = "medium"
            else:
                b = "low"
        except (TypeError, ValueError):
            b = "medium"
    icons = {
        "critical": "🔴 CRITICAL",
        "high": "🟠 HIGH",
        "medium": "🟡 MEDIUM",
        "low": "🟢 LOW",
    }
    return icons.get(b, "🟡 MEDIUM")


def _safe_http_url(url: str) -> str:
    u = (url or "").strip()
    if u.startswith("http://") or u.startswith("https://"):
        return u
    return ""


def _lang_name(code: str) -> str:
    c = (code or "en").lower()
    return PULL_LANG_NAMES.get(c) or TRANSLATE_LANG_NAMES.get(c) or c.upper()


# ---------------------------------------------------------------- Main Menu & Help

def format_welcome_menu(lang: str = "en", overview: dict[str, Any] | None = None) -> tuple[str, dict]:
    metrics = (overview or {}).get("metrics") or {}
    db_ok = (overview or {}).get("db_reachable", True)
    status_line = (
        f"Tracked claims: <b>{_fmt_num(metrics.get('total_claims', 0))}</b> · "
        f"Evidence docs: <b>{_fmt_num(metrics.get('indexed_evidence_docs', 0))}</b>"
        if db_ok
        else "Graph database currently unreachable — check Neo4j credentials or network."
    )

    text = (
        "<b>👁 TruthLens</b> — <i>Detect → Trace → Counter</i>\n"
        f"{status_line} · Lang: <b>{esc(_lang_name(lang))}</b>\n\n"
        "Paste any claim, link, photo, video, file, or voice note to verify."
    )

    keyboard = {
        "inline_keyboard": [
            [
                {"text": "📊 Dashboard", "callback_data": "dash:all"},
                {"text": "🔎 Verify Claim / URL", "callback_data": "act:check"},
            ],
            [
                {"text": "📤 Upload Media / File", "callback_data": "act:upload"},
                {"text": "📡 Live Investigation", "callback_data": "act:live"},
            ],
            [
                {"text": "📰 Live Claims", "callback_data": "claims:p:0"},
                {"text": "🛡 Review Queue", "callback_data": "rq:hub"},
            ],
            [
                {"text": "🧾 Evidence Store", "callback_data": "ev:list:0"},
                {"text": "🔄 Pull Live Feeds", "callback_data": "pull:menu"},
            ],
            [
                {"text": "🤖 Ask Analytics AI", "callback_data": "act:ask"},
                {"text": "🗺 Geo Breakdown", "callback_data": "geo:india"},
            ],
            [
                {"text": "📈 Trends & Compare", "callback_data": "trends:7d"},
                {"text": f"🌐 Language ({lang.upper()})", "callback_data": "lang:menu"},
            ],
            [
                {"text": "🔬 Methodology", "callback_data": "sys:meth"},
                {"text": "🛠 Admin Hub", "callback_data": "adm:hub"},
            ],
            [
                {"text": "ℹ️ About & Specs", "callback_data": "sys:about"},
                {"text": "⚡ System Status", "callback_data": "sys:src"},
            ],
        ]
    }
    return text, keyboard


def format_help_message() -> tuple[str, dict]:
    text = (
        "<b>📖 TruthLens Bot Commands (@TruthLBot)</b>\n"
        "<i>Full portal parity inside Telegram — no login needed to check, browse, upload, or investigate:</i>\n\n"
        "<b>Verification, Media &amp; Breaking News</b>\n"
        "• <code>/check &lt;text or URL&gt;</code> — Full 4-agent LangGraph investigation\n"
        "• <code>/detect &lt;text&gt;</code> — Quick Claim Detector rubric check (no DB write)\n"
        "• <code>/upload</code> — Send photo, video, audio, PDF, DOCX, DOC, CSV, TXT or JSON (≤20 MB)\n"
        "• <code>/live &lt;clm-id or headline&gt;</code> — Live Investigation Engine + Story AI chat\n"
        "• <i>Or paste/forward any post, link, photo, video, file, or voice note directly!</i>\n\n"
        "<b>Dashboard, Claims &amp; Reports</b>\n"
        "• <code>/dashboard [24h|7d|30d]</code> — Live KPI overview &amp; severity counts\n"
        "• <code>/claims</code> — Paginated claims feed with Topic, Lang, Severity &amp; Sort filters\n"
        "• <code>/search &lt;keywords&gt;</code> — Search stored claims &amp; keywords\n"
        "• <code>/claim &lt;clm-id&gt;</code> — Origin, Spread, Live, Counter Variants, Audit &amp; Reports\n"
        "• <code>/pdf [clm-id]</code> — Download formatted A4 PDF investigation report\n\n"
        "<b>Human Review Queue &amp; Moderation</b>\n"
        "• <code>/queue</code> (alias <code>/unclaimed</code>, <code>/review</code>) — Review Hub &amp; Unclaimed News voting\n"
        "• <code>/submitnews &lt;headline + optional URL&gt;</code> — Submit unclaimed news for voting\n"
        "• <code>/approve &lt;clm-id&gt;</code> · <code>/reject &lt;clm-id&gt;</code> · <code>/publish &lt;clm-id&gt;</code>\n\n"
        "<b>Evidence, Pull Live &amp; Admin</b>\n"
        "• <code>/evidence</code> — Search &amp; filter by Source, Topic, Language &amp; Cited-Only\n"
        "• <code>/addevidence &lt;statement + URL&gt;</code> — Index a verified fact-check\n"
        "• <code>/pull [core|auto|bn,ta]</code> · <code>/pullstatus</code> · <code>/pullreport</code>\n"
        "• <code>/admin</code> — Admin hub, unclaimed verdicts &amp; user/role counts\n\n"
        "<b>Analytics, Translation &amp; Platform</b>\n"
        "• <code>/ask &lt;question&gt;</code> — Grounded Analytics AI Q&amp;A + PDF/Methodology\n"
        "• <code>/geo [region]</code> · <code>/trends [24h|7d|30d]</code> · <code>/compare</code>\n"
        "• <code>/lang [code]</code> — Translate outputs across 22 languages\n"
        "• <code>/methodology</code> · <code>/about</code> · <code>/status</code> · <code>/cancel</code>"
    )
    return text, {"inline_keyboard": [[{"text": "🏠 Main Menu", "callback_data": "menu:main"}]]}


# ---------------------------------------------------------------- Dashboard

def format_dashboard(analytics: dict[str, Any], period: str = "all") -> tuple[str, dict]:
    if analytics.get("error"):
        text = f"<b>📊 TruthLens Dashboard</b>\n\n⚠️ {esc(analytics['error'])}"
        return text, {"inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]}

    m = analytics.get("metrics") or {}
    sev = m.get("severity_distribution") or {}
    rev = m.get("review_breakdown") or {}
    top = analytics.get("top_claims") or []
    period_label = {"24h": "Last 24 Hours", "7d": "Last 7 Days", "30d": "Last 30 Days"}.get(
        period, "All Stored Claims"
    )

    lines = [
        f"<b>📊 Dashboard</b> · <i>{esc(period_label)}</i>",
        f"Claims: <b>{_fmt_num(analytics.get('sample_size', 0))}</b> (total {_fmt_num(analytics.get('total_stored_claims', 0))}) · Flagged: <b>{_fmt_num(m.get('flagged_high_critical', 0))}</b>",
        f"Review: <b>{_fmt_num(rev.get('pending', 0))}</b> open · ✅ {_fmt_num(rev.get('approved', 0))} · ❌ {_fmt_num(rev.get('rejected', 0))}",
        f"Evidence: <b>{_fmt_num(m.get('indexed_evidence_docs', 0))}</b> docs · Grounded: <b>{m.get('grounded_evidence_rate_pct', 0)}%</b>",
        f"Severity: 🔴 {sev.get('critical', 0)} · 🟠 {sev.get('high', 0)} · 🟡 {sev.get('medium', 0)} · 🟢 {sev.get('low', 0)}",
    ]
    if m.get("avg_pipeline_latency_s") is not None:
        lines.append(f"Avg Latency: <b>{m['avg_pipeline_latency_s']}s</b>")

    if top:
        lines.append("\n<b>Top Signals:</b>")
        for c in top[:3]:
            cid = c.get("id") or ""
            claim_txt = (c.get("claim") or "")[:75]
            lines.append(
                f"• <code>{esc(cid)}</code> {_sev_badge(c.get('severity'), c.get('severity_band'))} — {esc(claim_txt)}"
            )
    else:
        lines.append("")
        lines.append("<i>No claims match this timeframe yet. Try Pull Live Feeds or submit a claim.</i>")

    rows: list[list[dict[str, str]]] = [
        [
            {"text": "• All" if period == "all" else "All", "callback_data": "dash:all"},
            {"text": "• 24h" if period == "24h" else "24h", "callback_data": "dash:24h"},
            {"text": "• 7d" if period == "7d" else "7d", "callback_data": "dash:7d"},
            {"text": "• 30d" if period == "30d" else "30d", "callback_data": "dash:30d"},
        ]
    ]
    for c in top[:3]:
        cid = str(c.get("id") or "")
        if cid:
            rows.append([{"text": f"🔍 Inspect {cid}", "callback_data": f"clm:ov:{cid}"}])
    rows.append([
        {"text": "📰 Live Claims", "callback_data": "claims:p:0"},
        {"text": "⚖ Compare 7d", "callback_data": "comp:7d"},
        {"text": "🏠 Menu", "callback_data": "menu:main"},
    ])
    return "\n".join(lines), {"inline_keyboard": rows}


# ---------------------------------------------------------------- Live Claims & Filters

def format_claims_list(
    claims: list[dict[str, Any]],
    *,
    page: int,
    per_page: int,
    total_filtered: int,
    total_all: int,
    active_filters: dict[str, str],
    sort_by: str = "recent",
) -> tuple[str, dict]:
    filter_tags = [f"{k}={v}" for k, v in active_filters.items() if v]
    filter_str = ", ".join(filter_tags) if filter_tags else "none"
    total_pages = max(1, (total_filtered + per_page - 1) // per_page)
    safe_page = max(0, min(page, total_pages - 1))
    page_items = claims[safe_page * per_page : (safe_page + 1) * per_page]

    lines = [
        f"<b>📰 Live Claims</b> · Showing <b>{len(page_items)}</b> of <b>{total_filtered}</b> (corpus: {total_all})",
        f"<i>Filters: {esc(filter_str)} · Sort: {esc(SORT_LABELS.get(sort_by, sort_by))} · Page {safe_page + 1}/{total_pages}</i>",
        "",
    ]

    if not page_items:
        lines.append("<i>No claims match these filters. Clear filters, pull live feeds, or send a claim to check.</i>")
    else:
        for idx, c in enumerate(page_items, 1 + safe_page * per_page):
            cid = str(c.get("id") or "")
            claim_txt = (c.get("claim") or c.get("original_text") or "")[:125]
            sev = _sev_badge(c.get("severity"))
            conf = _fmt_pct(c.get("detection_confidence"), scale_100=True)
            lang = str(c.get("language") or "en").upper()
            dom = DOMAIN_LABELS.get(str(c.get("category") or "other"), str(c.get("category") or "other"))
            src = str(c.get("post_source") or c.get("platform") or c.get("source") or "feed")
            rev = str(c.get("review_status") or "pending")
            lines.append(
                f"{idx}. <b><code>{esc(cid)}</code></b> · {sev}\n"
                f"   “{esc(claim_txt)}”\n"
                f"   <i>{esc(dom)} · {esc(src)} · {esc(lang)} · conf {conf} · {esc(rev)}</i>"
            )

    rows: list[list[dict[str, str]]] = []
    claim_btns = [
        {"text": f"🔍 {c.get('id')}", "callback_data": f"clm:ov:{c.get('id')}"}
        for c in page_items
        if c.get("id")
    ]
    for i in range(0, len(claim_btns), 2):
        rows.append(claim_btns[i : i + 2])

    next_sort = {"recent": "severity", "severity": "confidence", "confidence": "oldest", "oldest": "recent"}.get(
        sort_by, "recent"
    )
    rows.append([
        {"text": "All Sev", "callback_data": "claims:sev:all"},
        {"text": "🔴 Crit", "callback_data": "claims:sev:critical"},
        {"text": "🟠 High", "callback_data": "claims:sev:high"},
        {"text": "⏳ Pending", "callback_data": "claims:st:pending"},
    ])
    rows.append([
        {"text": "🏷 Topic", "callback_data": "claims:dommenu"},
        {"text": "🌐 Claim Lang", "callback_data": "claims:langmenu"},
        {"text": f"↕ {SORT_LABELS.get(sort_by, sort_by)}", "callback_data": f"claims:sort:{next_sort}"},
    ])
    rows.append([
        {"text": "🔍 Search", "callback_data": "act:search"},
        {"text": "✖ Clear", "callback_data": "claims:clear"},
    ])

    nav_row: list[dict[str, str]] = []
    if safe_page > 0:
        nav_row.append({"text": "◀ Prev", "callback_data": f"claims:p:{safe_page - 1}"})
    if safe_page + 1 < total_pages:
        nav_row.append({"text": "Next ▶", "callback_data": f"claims:p:{safe_page + 1}"})
    nav_row.append({"text": "🏠 Menu", "callback_data": "menu:main"})
    rows.append(nav_row)

    return "\n".join(lines), {"inline_keyboard": rows}


def format_claims_domain_picker(current_domain: str) -> tuple[str, dict]:
    text = f"<b>🏷 Filter Live Claims by Subject</b>\nCurrent: <b>{esc(DOMAIN_LABELS.get(current_domain, 'All subjects'))}</b>"
    rows: list[list[dict[str, str]]] = [[{"text": "All Subjects", "callback_data": "claims:dom:all"}]]
    btns = [
        {
            "text": f"{'• ' if k == current_domain else ''}{lbl}",
            "callback_data": f"claims:dom:{k}",
        }
        for k, lbl in DOMAIN_LABELS.items()
    ]
    for i in range(0, len(btns), 2):
        rows.append(btns[i : i + 2])
    rows.append([{"text": "◀ Back to Claims", "callback_data": "claims:p:0"}])
    return text, {"inline_keyboard": rows}


def format_claims_lang_picker(current_lang: str) -> tuple[str, dict]:
    cur_label = "All Languages" if not current_lang else ("All Regional (non-EN)" if current_lang == "reg" else _lang_name(current_lang))
    text = f"<b>🌐 Filter Live Claims by Post Language</b>\nCurrent: <b>{esc(cur_label)}</b>"
    rows: list[list[dict[str, str]]] = [
        [
            {"text": "All Languages", "callback_data": "claims:lang:all"},
            {"text": "🇮🇳 Regional (non-EN)", "callback_data": "claims:lang:reg"},
        ]
    ]
    btns = [
        {
            "text": f"{'• ' if code == current_lang else ''}{code.upper()} ({PULL_LANG_NAMES.get(code, code)})",
            "callback_data": f"claims:lang:{code}",
        }
        for code in PULL_ORDER
    ]
    for i in range(0, len(btns), 2):
        rows.append(btns[i : i + 2])
    rows.append([{"text": "◀ Back to Claims", "callback_data": "claims:p:0"}])
    return text, {"inline_keyboard": rows}


# ---------------------------------------------------------------- Single Claim Views

def _claim_action_keyboard(claim_id: str, active_tab: str, user_lang: str) -> dict:
    def tab_btn(tab: str, label: str) -> dict[str, str]:
        prefix = "• " if tab == active_tab else ""
        return {"text": f"{prefix}{label}", "callback_data": f"clm:{tab}:{claim_id}"}

    rows: list[list[dict[str, str]]] = [
        [
            tab_btn("ov", "Overview"),
            tab_btn("orig", "Origin"),
            tab_btn("spr", "Spread"),
        ],
        [
            tab_btn("ev", "Counter & Evidence"),
            {"text": "📡 Live Mode", "callback_data": f"clm:live:{claim_id}"},
            tab_btn("aud", "Audit"),
        ],
        [
            {"text": f"🌐 Translate ({user_lang.upper()})", "callback_data": f"clm:tr:{claim_id}"},
            {"text": "🔄 Live Evidence", "callback_data": f"clm:ref:{claim_id}"},
            {"text": "✏️ Edit Draft", "callback_data": f"clm:edit:{claim_id}"},
        ],
        [
            {"text": "✅ Approve", "callback_data": f"rev:app:{claim_id}"},
            {"text": "❌ Reject", "callback_data": f"rev:rej:{claim_id}"},
            {"text": "📤 Publish", "callback_data": f"rev:pub:{claim_id}"},
        ],
        [
            {"text": "📑 PDF Report", "callback_data": f"clm:pdf:{claim_id}"},
            {"text": "📄 TXT Dossier", "callback_data": f"clm:rep:{claim_id}"},
        ],
        [
            {"text": "📰 Claims List", "callback_data": "claims:p:0"},
            {"text": "🏠 Menu", "callback_data": "menu:main"},
        ],
    ]
    return {"inline_keyboard": rows}


def format_claim_overview(
    detail: dict[str, Any],
    *,
    user_lang: str = "en",
    translated_fields: dict[str, str] | None = None,
) -> tuple[str, dict]:
    if not detail.get("data_available"):
        return f"⚠️ {esc(detail.get('error', 'Claim not found.'))}", {
            "inline_keyboard": [[{"text": "📰 Claims List", "callback_data": "claims:p:0"}]]
        }

    brief = detail["brief"]
    det = detail["detector"]
    cid = str(brief.get("id") or "")
    claim_text = (translated_fields or {}).get("claim") or brief.get("claim") or ""
    rationale = (translated_fields or {}).get("rationale") or det.get("rationale") or ""
    harm = (translated_fields or {}).get("harm") or det.get("harm") or ""

    domain = DOMAIN_LABELS.get(str(brief.get("domain") or "other"), str(brief.get("domain") or "other"))
    conf = _fmt_pct(det.get("confidence"), scale_100=True)
    techs = ", ".join(det.get("techniques") or []) or "none listed"
    kws = ", ".join(det.get("keywords") or []) or "none"

    lines = [
        f"<b>🔍 <code>{esc(cid)}</code></b> · {_sev_badge(det.get('severity'), brief.get('severity_band'))} ({det.get('severity')}/10 · {conf})",
        f"<b>“{esc(claim_text)}”</b>",
    ]
    if translated_fields:
        lines.append(f"<i>({esc(_lang_name(user_lang))} machine translation)</i>")
    if rationale:
        lines.append(esc(rationale[:200]))
    if harm:
        lines.append(f"<b>Harm:</b> {esc(harm[:120])}")
    meta_line = f"{esc(domain)} · {esc(brief.get('source') or 'unknown')} · {esc(str(brief.get('language', 'en')).upper())} · {esc(brief.get('review_status', 'pending'))}"
    lines.append(f"<i>{meta_line}</i>")
    if det.get("techniques"):
        lines.append(f"<i>Tags: {esc(', '.join(det['techniques'][:3]))}</i>")
    if brief.get("published_at"):
        lines.append(f"📢 Released locally: {esc(str(brief['published_at'])[:19])}")

    return "\n".join(lines), _claim_action_keyboard(cid, "ov", user_lang)


def format_claim_origin(
    detail: dict[str, Any],
    *,
    user_lang: str = "en",
    translated_fields: dict[str, str] | None = None,
) -> tuple[str, dict]:
    if not detail.get("data_available"):
        return f"⚠️ {esc(detail.get('error', 'Claim not found.'))}", {
            "inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]
        }

    brief = detail["brief"]
    orig = detail["origin"]
    cid = str(brief.get("id") or "")
    timeline = orig.get("timeline") or []
    aliases = orig.get("aliases") or []
    summary = (translated_fields or {}).get("origin_summary") or orig.get("summary") or ""

    lines = [
        f"<b>🕸 Origin · <code>{esc(cid)}</code></b>",
        f"Earliest: <b>{esc(orig.get('source') or 'None recorded')}</b> ({esc(str(orig.get('first_seen') or 'undated')[:10])}) · {_fmt_num(orig.get('outlet_count', len(timeline)))} outlets · {_fmt_pct(orig.get('confidence'), scale_100=True)}",
    ]
    if summary:
        lines.append(esc(summary[:220]))
        if translated_fields and translated_fields.get("origin_summary"):
            lines.append(f"<i>({esc(_lang_name(user_lang))} translation)</i>")

    if timeline:
        lines.append("\n<b>Sightings Timeline:</b>")
        for item in timeline[:5]:
            outlet = item.get("outlet") or item.get("platform") or "Outlet"
            ts = str(item.get("published_at") or item.get("timestamp") or "undated")[:10]
            url = _safe_http_url(str(item.get("url") or ""))
            link_part = f' (<a href="{esc(url)}">link</a>)' if url else ""
            lines.append(f"• <code>{esc(ts)}</code> {esc(outlet)}{link_part}")
    else:
        lines.append("<i>No cross-platform chain recorded yet.</i>")

    if aliases:
        lines.append(f"<i>Aliases: {esc('; '.join(a[:60] for a in aliases[:2]))}</i>")

    return "\n".join(lines), _claim_action_keyboard(cid, "orig", user_lang)


def format_claim_spread(detail: dict[str, Any], *, user_lang: str = "en") -> tuple[str, dict]:
    if not detail.get("data_available"):
        return f"⚠️ {esc(detail.get('error', 'Claim not found.'))}", {
            "inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]
        }

    brief = detail["brief"]
    spr = detail["spread"]
    cid = str(brief.get("id") or "")
    drivers = spr.get("drivers") or []

    risk_pct = _fmt_pct(spr.get("risk_score"), scale_100=True)
    lines = [
        f"<b>📡 Spread · <code>{esc(cid)}</code></b>",
        f"<b>Propagation Risk Score:</b> {risk_pct} · <b>R0:</b> {spr.get('r0', 'n/a')} · {spr.get('velocity_outlets_per_day', 0)}/day",
        f"Reach: ~{_fmt_num(spr.get('current_reach', 0))} → 6h: ~{_fmt_num(spr.get('projected_6h_uncontained', 0))} (contained: ~{_fmt_num(spr.get('projected_6h_contained', 0))}, -{spr.get('reduction_pct', 0)}%)",
    ]
    if drivers:
        lines.append("\n<b>Top Drivers:</b>")
        for drv in drivers[:3]:
            lines.append(f"• {esc(drv)}")

    return "\n".join(lines), _claim_action_keyboard(cid, "spr", user_lang)


def format_claim_narrative(
    detail: dict[str, Any],
    *,
    user_lang: str = "en",
    translated_fields: dict[str, str] | None = None,
    mode: str = "full",
) -> tuple[str, dict]:
    if not detail.get("data_available"):
        return f"⚠️ {esc(detail.get('error', 'Claim not found.'))}", {
            "inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]
        }

    brief = detail["brief"]
    nar = detail["narrative"]
    cid = str(brief.get("id") or "")
    status = nar.get("status") or "no_evidence"
    evidence = nar.get("evidence") or []
    rebuttal = (translated_fields or {}).get("rebuttal") or nar.get("text") or ""
    claim_txt = (translated_fields or {}).get("claim") or str(brief.get("claim") or "")
    cur_mode = mode if mode in ("full", "social", "sandwich", "advisory") else "full"

    header = (
        "✅ <b>Evidence-Grounded Counter-Narrative</b>"
        if status == "drafted" and evidence
        else "🛑 <b>No Grounded Evidence — Refusal Gate Active</b>"
    )

    lines = [
        f"<b>🛡 Counter Narrative · <code>{esc(cid)}</code></b> ({esc(cur_mode.title())} · {esc(brief.get('review_status', 'pending'))})",
        header,
    ]
    if status == "drafted" and evidence:
        if cur_mode == "social":
            short = (rebuttal[:237] + "…") if len(rebuttal) > 240 else rebuttal
            lines.append(f"<b>Social Reply (≤240 chars):</b>\n{esc(short)}")
        elif cur_mode == "sandwich":
            first_sent = (rebuttal.split(". ")[0].strip().rstrip(".") + ".") if rebuttal else ""
            lines.append(
                "<b>Truth Sandwich:</b>\n"
                f"1. {esc(rebuttal[:260])}\n"
                f"2. Myth: “{esc(claim_txt[:140])}”\n"
                f"3. {esc(first_sent[:160])}"
            )
        elif cur_mode == "advisory":
            lines.append(
                f"<b>Press / Moderation Advisory:</b>\n"
                f"CLAIM: {esc(claim_txt[:140])}\n"
                f"FACT: {esc(rebuttal[:260])}"
            )
        else:
            lines.append(esc(rebuttal[:500]))
        if translated_fields:
            lines.append(f"<i>({esc(_lang_name(user_lang))} translation)</i>")
    else:
        lines.append("TruthLens refused to generate a counter-narrative (no matching fact-check yet).")

    if evidence:
        lines.append(f"\n<b>Sources ({len(evidence)}):</b>")
        for i, item in enumerate(evidence[:3], 1):
            pub = item.get("publisher") or "Source"
            url = _safe_http_url(str(item.get("url") or ""))
            link_tag = f' — <a href="{esc(url)}">link</a>' if url else ""
            lines.append(f"{i}. <b>{esc(pub)}</b>{link_tag}")

    base_kb = _claim_action_keyboard(cid, "ev", user_lang)
    mode_row = [
        {"text": "• Full" if cur_mode == "full" else "Full", "callback_data": f"nm:full:{cid}"},
        {"text": "• Social" if cur_mode == "social" else "Social", "callback_data": f"nm:social:{cid}"},
        {"text": "• Sandwich" if cur_mode == "sandwich" else "Sandwich", "callback_data": f"nm:sandwich:{cid}"},
        {"text": "• Advisory" if cur_mode == "advisory" else "Advisory", "callback_data": f"nm:advisory:{cid}"},
    ]
    kb = {"inline_keyboard": [mode_row, *base_kb["inline_keyboard"]]}
    return "\n".join(lines), kb


def format_claim_audit(detail: dict[str, Any], *, user_lang: str = "en") -> tuple[str, dict]:
    if not detail.get("data_available"):
        return f"⚠️ {esc(detail.get('error', 'Claim not found.'))}", {
            "inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]
        }

    brief = detail["brief"]
    meth = detail["methodology"]
    cid = str(brief.get("id") or "")
    chain = meth.get("audit_chain_integrity") or {}
    trail = meth.get("audit_trail") or []

    cstatus = str(chain.get("status") or ("intact" if chain.get("verified") else "not_chained"))
    chain_line = {
        "intact": f"🔐 <b>SHA-256 Chain Intact</b> ({chain.get('events_chained', 0)} events · tip <code>{esc(str(chain.get('tip_hash') or '')[:16])}…</code>)",
        "broken": f"🚨 <b>AUDIT CHAIN BROKEN</b> at event #{chain.get('broken_at_seq')}: {esc(chain.get('reason'))}",
    }.get(cstatus, f"ℹ️ <b>Not Chained</b> ({chain.get('events_unchained_legacy', 0)} legacy events)")

    lines = [
        f"<b>🔐 Audit Trail · <code>{esc(cid)}</code></b>",
        f"“{esc(str(brief.get('claim') or '')[:140])}”",
        chain_line,
        "",
        "<b>LangGraph Agents Executed:</b> " + (esc(", ".join(meth.get("langgraph_stages_executed") or [])) or "n/a"),
        "",
        "<b>Recorded Neo4j Audit Events:</b>",
    ]
    if not trail:
        lines.append("<i>No audit events recorded.</i>")
    else:
        for ev in trail[-12:]:
            ts = str(ev.get("timestamp") or "")[:19]
            act = ev.get("action") or ""
            det = str(ev.get("details") or "")[:140]
            lines.append(f"• <code>{esc(ts)}</code> <b>{esc(act)}</b>\n  {esc(det)}")

    return "\n".join(lines), _claim_action_keyboard(cid, "aud", user_lang)


def build_claim_dossier_text(detail: dict[str, Any]) -> str:
    brief = detail.get("brief") or {}
    det = detail.get("detector") or {}
    orig = detail.get("origin") or {}
    spr = detail.get("spread") or {}
    nar = detail.get("narrative") or {}
    meth = detail.get("methodology") or {}
    evidence = nar.get("evidence") or []

    return "\n".join(
        [
            "TRUTHLENS VERIFICATION & COUNTER-NARRATIVE DOSSIER",
            "=" * 64,
            f"Claim ID    : {brief.get('id', 'n/a')}",
            f"Domain      : {brief.get('domain', 'other')}",
            f"Language    : {brief.get('language', 'en')}",
            f"Review Gate : {brief.get('review_status', 'pending')}",
            "",
            "CLAIM",
            "-" * 64,
            str(brief.get("claim") or ""),
            "",
            "DETECTION ASSESSMENT",
            "-" * 64,
            f"Severity    : {det.get('severity', 'n/a')}/10 ({brief.get('severity_band', 'n/a')})",
            f"Confidence  : {det.get('confidence', 'n/a')}",
            f"Rationale   : {det.get('rationale', 'n/a')}",
            f"Harm        : {det.get('harm') or 'none recorded'}",
            f"Techniques  : {', '.join(det.get('techniques') or []) or 'none'}",
            "",
            "ORIGIN TRACING",
            "-" * 64,
            f"Earliest    : {orig.get('source', 'n/a')} ({orig.get('first_seen', 'undated')})",
            f"Outlets     : {orig.get('outlet_count', 0)}",
            str(orig.get("summary") or "No provenance narrative."),
            "",
            "SPREAD PROJECTION",
            "-" * 64,
            f"Risk Score  : {spr.get('risk_score', 'n/a')} | R0: {spr.get('r0', 'n/a')}",
            f"Current     : ~{spr.get('current_reach', 0)} | 6h Uncontained: ~{spr.get('projected_6h_uncontained', 0)} | Contained: ~{spr.get('projected_6h_contained', 0)}",
            "",
            "COUNTER-NARRATIVE",
            "-" * 64,
            str(nar.get("text") or "No supporting evidence retrieved."),
            "",
            "SOCIAL REPLY (<=240 CHARS)",
            "-" * 64,
            (str(nar.get("text") or "")[:237] + "...") if len(str(nar.get("text") or "")) > 240 else (str(nar.get("text") or "") or "None."),
            "",
            "TRUTH SANDWICH",
            "-" * 64,
            f"Verified Fact    : {nar.get('text') or 'None.'}",
            f"Myth Under Review: {brief.get('claim', '')}",
            f"Reinforcing Fact : {(str(nar.get('text') or '').split('. ')[0].strip().rstrip('.') + '.') if nar.get('text') else 'None.'}",
            "",
            f"EVIDENCE ({len(evidence)})",
            "-" * 64,
            *(
                [f"[{i + 1}] {e.get('publisher', 'source')} ({e.get('url', '')}): {e.get('excerpt', '')}" for i, e in enumerate(evidence)]
                or ["None."]
            ),
            "",
            "AUDIT CHAIN",
            "-" * 64,
            *(
                [f"{e.get('timestamp', '')[:19]}  {e.get('action', '')}  {e.get('details', '')}" for e in (meth.get("audit_trail") or [])]
                or ["None."]
            ),
        ]
    )


# ---------------------------------------------------------------- Evidence Store

def format_evidence_list(
    docs: list[dict[str, Any]],
    *,
    total_count: int,
    by_type: dict[str, int],
    page: int,
    per_page: int,
    source_filter: str,
    domain_filter: str = "",
    language_filter: str = "",
    only_used: bool = False,
    search_query: str = "",
) -> tuple[str, dict]:
    total_pages = max(1, (len(docs) + per_page - 1) // per_page)
    safe_page = max(0, min(page, total_pages - 1))
    page_items = docs[safe_page * per_page : (safe_page + 1) * per_page]

    filter_parts = [
        p
        for p in (
            source_filter,
            DOMAIN_LABELS.get(domain_filter, domain_filter),
            f"lang={language_filter.upper()}" if language_filter else "",
            "cited-only" if only_used else "",
            f"q={search_query}" if search_query else "",
        )
        if p
    ]
    filter_desc = ", ".join(filter_parts) if filter_parts else "all"

    lines = [
        f"<b>🧾 Evidence Store</b> · <b>{_fmt_num(total_count)}</b> total documents in ChromaDB",
        f"<i>Live: {by_type.get('live', 0)} · User-added: {by_type.get('user', 0)} · Curated seed: {by_type.get('seed', 0)}</i>",
        f"<i>Showing {len(docs)} matching · Filter: {esc(filter_desc)} · Page {safe_page + 1}/{total_pages}</i>",
        "",
    ]

    if not page_items:
        lines.append("<i>No evidence documents match this filter.</i>")
    else:
        for i, doc in enumerate(page_items, 1 + safe_page * per_page):
            pub = doc.get("publisher") or "Source"
            stype = doc.get("source_type") or "seed"
            dlang = str(doc.get("language") or "en").upper()
            txt = str(doc.get("text") or "")[:150]
            url = _safe_http_url(str(doc.get("url") or ""))
            used = len(doc.get("used_by") or [])
            link_tag = f' · <a href="{esc(url)}">read</a>' if url else ""
            used_tag = f" · Rebuts {used}" if used else ""
            lines.append(
                f"{i}. <b>{esc(pub)}</b> [{esc(stype)} · {esc(dlang)}{used_tag}]{link_tag}\n"
                f"   <i>{esc(txt)}</i>"
            )

    rows: list[list[dict[str, str]]] = [
        [
            {"text": "• All" if not source_filter else "All", "callback_data": "ev:flt:all"},
            {"text": "• Live" if source_filter == "live" else "Live", "callback_data": "ev:flt:live"},
            {"text": "• Added" if source_filter == "user" else "Added", "callback_data": "ev:flt:user"},
            {"text": "• Seed" if source_filter == "seed" else "Seed", "callback_data": "ev:flt:seed"},
        ],
        [
            {"text": "🔍 Search", "callback_data": "ev:search"},
            {"text": "🏷 Topic", "callback_data": "ev:dommenu"},
            {"text": "🌐 Lang", "callback_data": "ev:langmenu"},
            {"text": "• Cited" if only_used else "Cited Only", "callback_data": "ev:used"},
        ],
        [
            {"text": "➕ Index Fact-Check", "callback_data": "ev:add"},
            {"text": "✖ Clear Filters", "callback_data": "ev:clear"},
        ],
        [
            {"text": "🔄 Unresolved", "callback_data": "ev:ref"},
            {"text": "♻ Refresh All", "callback_data": "ev:refall"},
            {"text": "📡 Status", "callback_data": "ev:refst"},
        ],
    ]
    nav: list[dict[str, str]] = []
    if safe_page > 0:
        nav.append({"text": "◀ Prev", "callback_data": f"ev:list:{safe_page - 1}"})
    if safe_page + 1 < total_pages:
        nav.append({"text": "Next ▶", "callback_data": f"ev:list:{safe_page + 1}"})
    nav.append({"text": "🏠 Menu", "callback_data": "menu:main"})
    rows.append(nav)

    return "\n".join(lines), {"inline_keyboard": rows}


def format_evidence_lang_picker(current_lang: str) -> tuple[str, dict]:
    cur = "All Languages" if not current_lang else _lang_name(current_lang)
    text = f"<b>🌐 Filter Evidence Corpus by Language</b>\nCurrent: <b>{esc(cur)}</b>"
    rows: list[list[dict[str, str]]] = [[{"text": "All Languages", "callback_data": "ev:lang:all"}]]
    btns = [
        {"text": f"{'• ' if code == current_lang else ''}{code.upper()}", "callback_data": f"ev:lang:{code}"}
        for code in PULL_ORDER
    ]
    for i in range(0, len(btns), 4):
        rows.append(btns[i : i + 4])
    rows.append([{"text": "◀ Back to Evidence", "callback_data": "ev:list:0"}])
    return text, {"inline_keyboard": rows}


def format_evidence_domain_picker(current_domain: str) -> tuple[str, dict]:
    text = f"<b>🏷 Filter Evidence Corpus by Subject</b>\nCurrent: <b>{esc(DOMAIN_LABELS.get(current_domain, 'All subjects'))}</b>"
    rows: list[list[dict[str, str]]] = [[{"text": "All Subjects", "callback_data": "ev:dom:all"}]]
    btns = [
        {"text": f"{'• ' if k == current_domain else ''}{lbl}", "callback_data": f"ev:dom:{k}"}
        for k, lbl in DOMAIN_LABELS.items()
    ]
    for i in range(0, len(btns), 2):
        rows.append(btns[i : i + 2])
    rows.append([{"text": "◀ Back to Evidence", "callback_data": "ev:list:0"}])
    return text, {"inline_keyboard": rows}


# ---------------------------------------------------------------- Pull Live

def format_pull_menu(snapshot: dict[str, Any], langs_info: dict[str, Any]) -> tuple[str, dict]:
    state = snapshot.get("state") or "idle"
    phase = snapshot.get("phase") or ""
    kept = snapshot.get("kept", 0)
    target = snapshot.get("target", 0)
    processed = snapshot.get("processed", 0)
    auto_next = ", ".join(langs_info.get("auto_next") or [])

    lines = [
        "<b>🔄 Pull Live Misinformation Signals</b>",
        f"• <b>Job State:</b> <code>{esc(state)}</code>" + (f" ({esc(phase)})" if phase else ""),
    ]
    if state in ("running", "done"):
        lines.append(
            f"• <b>Progress:</b> Kept <b>{kept}/{target}</b> claims · Analysed <b>{processed}</b> posts · Failed: {snapshot.get('failed', 0)}"
        )
        by_lang = snapshot.get("by_language") or {}
        if by_lang:
            split_txt = ", ".join(f"{k.upper()}: {v.get('kept', 0)}/{v.get('target', 0)}" for k, v in by_lang.items())
            lines.append(f"• <b>By Language:</b> {esc(split_txt)}")
    if snapshot.get("error"):
        lines.append(f"⚠️ <b>Error:</b> {esc(snapshot['error'])}")
    if auto_next:
        lines.append(f"• <b>Next Auto-Rotate Batch:</b> {esc(auto_next.upper())}")

    lines.append("\nChoose which language pool to ingest:")
    rows = [
        [
            {"text": "▶ Core (TE/HI/EN/MR)", "callback_data": "pull:core"},
            {"text": "🔁 Auto Rotate (11 langs)", "callback_data": "pull:auto"},
        ],
        [
            {"text": "EN", "callback_data": "pull:l:en"},
            {"text": "HI", "callback_data": "pull:l:hi"},
            {"text": "MR", "callback_data": "pull:l:mr"},
            {"text": "TE", "callback_data": "pull:l:te"},
        ],
        [
            {"text": "BN", "callback_data": "pull:l:bn"},
            {"text": "TA", "callback_data": "pull:l:ta"},
            {"text": "KN", "callback_data": "pull:l:kn"},
            {"text": "ML", "callback_data": "pull:l:ml"},
        ],
        [
            {"text": "GU", "callback_data": "pull:l:gu"},
            {"text": "PA", "callback_data": "pull:l:pa"},
            {"text": "UR", "callback_data": "pull:l:ur"},
        ],
        [
            {"text": "📡 Refresh Status", "callback_data": "pull:status"},
            {"text": "📋 Pull Report", "callback_data": "pull:report"},
            {"text": "🏠 Menu", "callback_data": "menu:main"},
        ],
    ]
    return "\n".join(lines), {"inline_keyboard": rows}


def format_pull_report(report: dict[str, Any]) -> tuple[str, dict]:
    snap = report.get("snapshot") or report
    timing = snap.get("timing") or {}
    drops = report.get("drops") or []
    drop_reasons = snap.get("drop_reasons") or {}

    lines = [
        "<b>📋 Latest Pull Diagnostics Report</b>",
        f"• State: <code>{esc(snap.get('state', 'idle'))}</code> · Elapsed: {snap.get('elapsed_s', 0)}s",
        f"• Posts Analysed: <b>{timing.get('posts', 0)}</b> · Avg/post: <b>{timing.get('avg_post_s', 0)}s</b>",
        f"  (Groq avg: {timing.get('avg_groq_s', 0)}s · Fallback avg: {timing.get('avg_fallback_s', 0)}s · Wait: {timing.get('avg_rate_limit_wait_s', 0)}s)",
    ]
    if drop_reasons:
        lines.append("• <b>Drop Reasons:</b> " + esc(", ".join(f"{k}={v}" for k, v in drop_reasons.items())))
    if drops:
        lines.append("\n<b>Latest Dropped Posts:</b>")
        for d in drops[:5]:
            lines.append(f"• [{esc(d.get('reason', ''))}] <i>{esc(str(d.get('text', ''))[:90])}</i>")

    return "\n".join(lines), {
        "inline_keyboard": [
            [{"text": "◀ Back to Pull", "callback_data": "pull:menu"}, {"text": "🏠 Menu", "callback_data": "menu:main"}]
        ]
    }


# ---------------------------------------------------------------- Geo, Trends, Comparison & Languages

def format_geo_analytics(geo: dict[str, Any]) -> tuple[str, dict]:
    pri = geo.get("primary") or {}
    m = pri.get("metrics") or {}
    mb = pri.get("match_breakdown") or {}
    top = pri.get("top_claims") or []

    lines = [
        f"<b>🗺 Geographic Intelligence · {esc(pri.get('region', 'Region'))}</b>",
        f"• <b>Matched Claims:</b> {_fmt_num(pri.get('sample_size', 0))} of {_fmt_num(pri.get('denominator', 0))} ({pri.get('share_of_period_claims_pct', 0)}%)",
        f"  (Explicit mentions: {mb.get('explicit_location_or_global_matches', 0)} · Regional outlet/lang proxy: {mb.get('regional_outlet_or_language_proxy_matches', 0)})",
        f"• <b>High / Critical Flagged:</b> {_fmt_num(m.get('flagged_high_critical', 0))}",
    ]
    if geo.get("india_vs_total_in_window"):
        iv = geo["india_vs_total_in_window"]
        lines.append(f"• <b>India Share in Window:</b> {iv.get('india_matched_claims', 0)} / {iv.get('total_window_claims', 0)}")
    if top:
        lines.append("\n<b>Notable Regional Signals:</b>")
        for c in top[:4]:
            lines.append(f"• <code>{esc(c.get('id', ''))}</code> — {esc(str(c.get('claim', ''))[:95])}")
    else:
        lines.append("\n<i>No claims currently matched this geographic filter.</i>")

    lines.append("\n<i>Note: Derived from claim keywords and regional feed/language metadata (no GPS data).</i>")
    return "\n".join(lines), {
        "inline_keyboard": [
            [
                {"text": "🇮🇳 India", "callback_data": "geo:india"},
                {"text": "🌍 Global", "callback_data": "geo:global"},
                {"text": "Maharashtra", "callback_data": "geo:maharashtra"},
            ],
            [
                {"text": "Telangana", "callback_data": "geo:telangana"},
                {"text": "Delhi", "callback_data": "geo:delhi"},
                {"text": "Karnataka", "callback_data": "geo:karnataka"},
            ],
            [{"text": "📊 Dashboard", "callback_data": "dash:all"}, {"text": "🏠 Menu", "callback_data": "menu:main"}],
        ]
    }


def format_trends(tr: dict[str, Any]) -> tuple[str, dict]:
    buckets = tr.get("buckets") or []
    lines = [
        f"<b>📈 Claim Velocity Trends ({esc(tr.get('time_period', '7d'))})</b>",
        f"• <b>Total in Window:</b> {_fmt_num(tr.get('total_in_window', 0))} · Direction: <b>{esc(tr.get('trend_direction', 'n/a'))}</b>",
        "",
    ]
    max_c = max([int(b.get("count", 0)) for b in buckets] or [1])
    for b in buckets:
        cnt = int(b.get("count", 0))
        hi = int(b.get("high_critical_count", 0))
        bar = "█" * max(1, round((cnt / max(1, max_c)) * 8)) if cnt > 0 else "·"
        lines.append(f"<code>{esc(b.get('label', '')):>10}</code>  {bar} <b>{cnt}</b> (⚠ {hi})")

    return "\n".join(lines), {
        "inline_keyboard": [
            [
                {"text": "24 Hours", "callback_data": "trends:24h"},
                {"text": "7 Days", "callback_data": "trends:7d"},
                {"text": "30 Days", "callback_data": "trends:30d"},
            ],
            [
                {"text": "⚖ Compare 7d vs Prior", "callback_data": "comp:7d"},
                {"text": "📊 Dashboard", "callback_data": "dash:all"},
                {"text": "🏠 Menu", "callback_data": "menu:main"},
            ],
        ]
    }


def format_comparison(comp: dict[str, Any]) -> tuple[str, dict]:
    if comp.get("error"):
        return f"<b>⚖ Window Comparison</b>\n\n⚠️ {esc(comp['error'])}", {
            "inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]
        }
    pa = comp.get("period_a") or {}
    pb = comp.get("period_b") or {}
    ma = pa.get("metrics") or {}
    mb = pb.get("metrics") or {}
    delta = comp.get("delta") or {}
    pct = delta.get("total_claims_pct_change")
    pct_str = f" ({pct:+.1f}%)" if isinstance(pct, (int, float)) else ""

    lines = [
        f"<b>⚖ Period Comparison ({esc(comp.get('geographic_scope', 'Global'))})</b>",
        f"• <b>Current Window:</b> {_fmt_num(ma.get('total_claims', 0))} claims · High/Crit: {_fmt_num(ma.get('flagged_high_critical', 0))}",
        f"• <b>Previous Window:</b> {_fmt_num(mb.get('total_claims', 0))} claims · High/Crit: {_fmt_num(mb.get('flagged_high_critical', 0))}",
        f"• <b>Net Change:</b> {delta.get('total_claims_diff', 0):+d} claims{esc(pct_str)} · High/Crit: {delta.get('high_critical_diff', 0):+d}",
    ]
    for lim in comp.get("limitations") or []:
        lines.append(f"<i>• {esc(lim)}</i>")

    return "\n".join(lines), {
        "inline_keyboard": [
            [{"text": "📈 Trends", "callback_data": "trends:7d"}, {"text": "📊 Dashboard", "callback_data": "dash:all"}, {"text": "🏠 Menu", "callback_data": "menu:main"}]
        ]
    }


def format_language_picker(current_lang: str) -> tuple[str, dict]:
    text = (
        f"<b>🌐 Select TruthLens Output Language</b>\n"
        f"Current setting: <b>{esc(_lang_name(current_lang))}</b>\n\n"
        "Claims are analysed in English over vetted English &amp; regional fact-checks, then "
        "translated on demand across 20 supported languages."
    )
    rows: list[list[dict[str, str]]] = []
    btns = [
        {
            "text": f"{'• ' if code == current_lang else ''}{code.upper()} ({name.split(' (')[0]})",
            "callback_data": f"lang:set:{code}",
        }
        for code, name in TRANSLATE_LANG_NAMES.items()
    ]
    for i in range(0, len(btns), 3):
        rows.append(btns[i : i + 3])
    rows.append([{"text": "🏠 Back to Menu", "callback_data": "menu:main"}])
    return text, {"inline_keyboard": rows}


# ---------------------------------------------------------------- Methodology, About & Status

def format_methodology(sys_info: dict[str, Any]) -> tuple[str, dict]:
    arch = sys_info.get("pipeline_architecture") or []
    ev = sys_info.get("evidence_store") or {}
    lines = [
        "<b>🔬 TruthLens Verification Methodology</b>",
        "<i>Constrained Multi-Agent Pipeline (Detect → Trace → Predict → Counter)</i>",
        "",
        *[f"• {esc(step)}" for step in arch],
        "",
        "<b>Core Integrity Safeguards:</b>",
        "• <b>Zero-Fabrication Refusal Gate:</b> If no fact-check passes the semantic distance threshold, Narrative Drafter refuses (`no_evidence`) rather than inventing citations.",
        "• <b>SHA-256 Tamper-Evident Audit Chain:</b> Every Neo4j `:AuditEvent` chains its digest to the prior event and mirrors tips outside the DB (`audit_chain_tips.log`).",
        "• <b>Human-in-the-Loop Publish Gate:</b> High-severity claims hold for human review before simulated local register publication.",
        f"\n<b>Evidence Store:</b> {_fmt_num(ev.get('total_documents', 0))} documents ({_fmt_num(ev.get('documents_cited_in_rebuttals', 0))} cited in rebuttals).",
    ]
    return "\n".join(lines), {
        "inline_keyboard": [
            [{"text": "ℹ️ About & Specs", "callback_data": "sys:about"}, {"text": "⚡ System Status", "callback_data": "sys:src"}],
            [{"text": "🏠 Menu", "callback_data": "menu:main"}],
        ]
    }


def format_about(sys_info: dict[str, Any], bot_url: str = "https://t.me/TruthLBot") -> tuple[str, dict]:
    llm = sys_info.get("llm_pipeline") or {}
    pri = (llm.get("primary") or {})
    fb = (llm.get("fallback") or {})
    lines = [
        "<b>ℹ️ About TruthLens</b>",
        "TruthLens compresses misinformation triage into one transparent, inspectable workflow for analysts, newsrooms, and verification responders.",
        "",
        "<b>Architecture Stack:</b>",
        f"• <b>Primary LLM:</b> {esc(pri.get('provider', 'groq'))} (<code>{esc(pri.get('model', ''))}</code>)",
        f"• <b>Fallback LLM:</b> {'Gemini (' + esc(fb.get('model', '')) + ')' if fb.get('configured') else 'Not configured'}",
        "• <b>Vector Store:</b> ChromaDB (`all-MiniLM-L6-v2` embeddings)",
        "• <b>Provenance Graph:</b> Neo4j Aura (`:Claim`, `:Source`, `:Review`, `:AuditEvent`)",
        f"• <b>Telegram Portal:</b> <a href=\"{esc(bot_url)}\">{esc(bot_url.replace('https://', ''))}</a>",
        "",
        "<b>Explicit Scope &amp; Limitations:</b>",
        "• Spread projection uses weighted observed features &amp; platform proxies, not live impression tracking.",
        "• Publication (`Publish`) logs locally to the Neo4j audit trail; it never posts externally.",
        "• Supports 11 ingestion languages and 20 translation languages anchored in English verification.",
    ]
    return "\n".join(lines), {
        "inline_keyboard": [
            [{"text": "🔬 Methodology", "callback_data": "sys:meth"}, {"text": "⚡ System Status", "callback_data": "sys:src"}],
            [{"text": "🏠 Menu", "callback_data": "menu:main"}],
        ]
    }


def format_sources_and_status(sys_info: dict[str, Any]) -> tuple[str, dict]:
    sources = sys_info.get("ingestion_sources") or []
    llm = sys_info.get("llm_pipeline") or {}
    totals = llm.get("totals") or {}
    ev = (sys_info.get("evidence_store") or {})
    live_ev = ev.get("live_evidence_sources") or {}

    lines = [
        "<b>⚡ TruthLens System &amp; Ingestion Status</b>",
        f"• <b>LLM Calls:</b> {totals.get('calls', 0)} Groq · {totals.get('fallback_calls', 0)} fallback · paused: {llm.get('primary_paused_for_s', 0)}s",
        f"• <b>ChromaDB Docs:</b> {_fmt_num(ev.get('total_documents', 0))} · Google Fact Check API: {'✅' if (live_ev.get('factcheck_api') or {}).get('configured') else '⚪ Not set'}",
        "",
        "<b>Ingestion Connectors:</b>",
    ]
    for s in sources:
        icon = "🟢" if s.get("configured") and s.get("live") else ("🟡" if s.get("configured") else "⚪")
        lines.append(f"{icon} <b>{esc(s.get('label', s.get('id')))}</b> — {esc(s.get('description', ''))}")

    return "\n".join(lines), {
        "inline_keyboard": [
            [{"text": "🔬 Methodology", "callback_data": "sys:meth"}, {"text": "🔄 Pull Live", "callback_data": "pull:menu"}],
            [{"text": "🏠 Menu", "callback_data": "menu:main"}],
        ]
    }


# ---------------------------------------------------------------- Media Upload Verification

def format_media_verification_result(out: dict[str, Any], *, user_lang: str = "en") -> tuple[str, dict]:
    if not out.get("ok"):
        return f"⚠️ {esc(out.get('error', 'Could not verify this file.'))}", {
            "inline_keyboard": [[{"text": "🏠 Menu", "callback_data": "menu:main"}]]
        }

    ex = out.get("extraction") or {}
    auth = str(ex.get("authenticity_status") or "uncertain")
    indicators = [str(x).strip() for x in (ex.get("ai_indicators") or []) if str(x).strip()]
    summary = str(ex.get("visual_and_audio_summary") or "").strip()

    def _short_desc(primary: str, fallback: str) -> str:
        txt = (primary or fallback or "").strip().split("\n")[0].strip()
        if len(txt) > 180:
            txt = txt[:177].rstrip() + "..."
        return txt

    if auth == "ai_generated_or_manipulated":
        verdict_line = "❌ <b>NO — False (AI-Generated or Manipulated)</b>"
        desc = _short_desc(
            "; ".join(indicators[:2]) if indicators else summary,
            str(out.get("claim_tested") or ""),
        )
        lines = [verdict_line]
        if desc:
            lines.append(esc(desc))
        cid = str(out.get("claim_id") or "")
        if cid:
            lines.append(f"<i>ID: <code>{esc(cid)}</code></i>")
            return "\n".join(lines), _claim_action_keyboard(cid, "ov", user_lang)
        return "\n".join(lines), {
            "inline_keyboard": [[{"text": "📤 Check Another", "callback_data": "act:upload"}, {"text": "🏠 Menu", "callback_data": "menu:main"}]]
        }

    if out.get("dropped"):
        desc = _short_desc(
            str(out.get("claim_tested") or ""),
            summary or str(out.get("rationale") or "No false or misleading claims detected."),
        )
        lines = ["✅ <b>YES — Likely True</b>"]
        if desc:
            lines.append(esc(desc))
        return "\n".join(lines), {
            "inline_keyboard": [[{"text": "📤 Check Another", "callback_data": "act:upload"}, {"text": "🏠 Menu", "callback_data": "menu:main"}]]
        }

    # Flagged misinformation or high-severity review
    cid = str(out.get("claim_id") or "")
    detail = out.get("detail") or {}
    det = detail.get("detector") or {}
    verdict_raw = str(out.get("verdict") or "misinformation_flagged")
    verdict_line = (
        "❌ <b>NO — False / Misleading</b>"
        if verdict_raw == "misinformation_flagged"
        else "⚠️ <b>NO / UNVERIFIED — Likely Misleading</b>"
    )
    desc = _short_desc(
        str(det.get("rationale") or ""),
        str((detail.get("brief") or {}).get("claim") or summary),
    )
    lines = [verdict_line]
    if desc:
        lines.append(esc(desc))
    if cid:
        lines.append(f"<i>ID: <code>{esc(cid)}</code></i>")
    return "\n".join(lines), _claim_action_keyboard(cid, "ov", user_lang)


# ---------------------------------------------------------------- Live Investigation Engine

def format_live_investigation(session: dict[str, Any], tab: str = "ov") -> tuple[str, dict]:
    sid = str(session.get("session_id") or "")
    cid = str(session.get("claim_id") or "")
    headline = str(session.get("headline") or "")[:160]
    status = str(session.get("status") or "idle")
    monitoring = bool(session.get("monitoring_enabled", True))
    formal = session.get("formal_status") or {}
    buckets = session.get("evidence_buckets") or {}
    findings = session.get("findings") or []
    timeline = session.get("timeline") or []

    off = buckets.get("officially_confirmed") or []
    sup = buckets.get("supporting") or []
    con = buckets.get("contradicting") or []
    soc = buckets.get("unverified_social") or []
    gaps = buckets.get("missing_information") or []

    mon_badge = "🟢 ON" if monitoring else "⏸ PAUSED"
    formal_txt = "Done" if formal.get("completed") else "Preliminary"

    lines = [
        f"<b>📡 Live Investigation · <code>{esc(sid)}</code></b>",
        f"“{esc(headline[:120])}”",
        f"{mon_badge} · {esc(formal_txt)} · Off:{len(off)} Sup:{len(sup)} Con:{len(con)} Soc:{len(soc)}",
    ]

    if tab == "src":
        lines.append(f"\n<b>Retrieved Live Sources ({len(findings)}):</b>")
        if not findings:
            lines.append("<i>No matches yet.</i>")
        else:
            for i, f in enumerate(findings[:5], 1):
                pub = f.get("publisher") or "Source"
                fhead = str(f.get("headline") or "")[:90]
                url = _safe_http_url(str(f.get("url") or ""))
                lnk = f' (<a href="{esc(url)}">open</a>)' if url else ""
                lines.append(f"{i}. <b>{esc(pub)}</b>{lnk}: {esc(fhead)}")
    elif tab == "tl":
        lines.append("\n<b>Timeline:</b>")
        if not timeline:
            lines.append("<i>No events yet.</i>")
        else:
            for ev in timeline[-6:]:
                ts = str(ev.get("created_at") or ev.get("timestamp") or "")[11:19]
                lines.append(f"• <code>{esc(ts)}</code> {esc(ev.get('title') or ev.get('event_type') or '')}")
    else:
        if off:
            lines.append(f"\n<b>Official:</b> {esc(str(off[0].get('publisher', '')))} — {esc(str(off[0].get('headline', ''))[:90])}")
        if con:
            lines.append(f"<b>Contradicting:</b> {esc(str(con[0].get('publisher', '')))} — {esc(str(con[0].get('headline', ''))[:90])}")
        if sup:
            lines.append(f"<b>Supporting:</b> {esc(str(sup[0].get('publisher', '')))} — {esc(str(sup[0].get('headline', ''))[:90])}")
        if gaps:
            lines.append(f"<i>Gap: {esc(str(gaps[0])[:120])}</i>")

    rows: list[list[dict[str, str]]] = [
        [
            {"text": "• Buckets" if tab == "ov" else "Buckets", "callback_data": f"li:ov:{sid}"},
            {"text": "• Sources" if tab == "src" else "Sources", "callback_data": f"li:src:{sid}"},
            {"text": "• Timeline" if tab == "tl" else "Timeline", "callback_data": f"li:tl:{sid}"},
        ],
        [
            {"text": "🔄 Refresh", "callback_data": f"li:ref:{sid}"},
            {"text": "⏸ Pause" if monitoring else "▶ Resume", "callback_data": f"li:tog:{sid}"},
            {"text": "💬 Ask Story AI", "callback_data": f"li:ask:{sid}"},
        ],
    ]
    nav_row: list[dict[str, str]] = []
    if cid:
        nav_row.append({"text": "◀ Back to Claim", "callback_data": f"clm:ov:{cid}"})
    nav_row.append({"text": "🏠 Menu", "callback_data": "menu:main"})
    rows.append(nav_row)
    return "\n".join(lines), {"inline_keyboard": rows}


def format_live_chat_reply(msg: dict[str, Any], session_id: str) -> tuple[str, dict]:
    content = str(msg.get("content") or "").strip()
    citations = msg.get("citations") or []
    lines = [
        f"<b>💬 Story AI · <code>{esc(session_id)}</code></b>",
        "",
        esc(content[:3000]),
    ]
    if citations:
        lines.append("\n<b>Sources referenced:</b>")
        for c in citations[:5]:
            url = _safe_http_url(str(c.get("url") or ""))
            lbl = esc(str(c.get("label") or url)[:85])
            if url:
                lines.append(f'• <a href="{esc(url)}">{lbl}</a>')
    return "\n".join(lines), {
        "inline_keyboard": [
            [
                {"text": "💬 Follow-up", "callback_data": f"li:ask:{session_id}"},
                {"text": "📡 Live View", "callback_data": f"li:ov:{session_id}"},
            ],
            [{"text": "🏠 Menu", "callback_data": "menu:main"}],
        ]
    }


# ---------------------------------------------------------------- Human Review Hub & Unclaimed News Desk

def format_review_hub(pipeline_pending: int, queue_counts: dict[str, int]) -> tuple[str, dict]:
    text = (
        "<b>🛡 Human Review Hub</b>\n"
        "<i>Open in Telegram — no website login required to inspect, submit, vote, or add evidence.</i>\n\n"
        f"• <b>Live Unclaimed News:</b> {_fmt_num(queue_counts.get('all', 0))} items "
        f"({_fmt_num(queue_counts.get('unclaimed', 0))} open · "
        f"{_fmt_num(queue_counts.get('marked_claim', 0))} marked claim · "
        f"{_fmt_num(queue_counts.get('marked_authentic', 0))} authentic)\n"
        f"• <b>Pipeline Review Queue:</b> {_fmt_num(pipeline_pending)} claims awaiting decision"
    )
    kb = {
        "inline_keyboard": [
            [
                {"text": f"🗳 Unclaimed News ({queue_counts.get('unclaimed', 0)})", "callback_data": "rq:list:0"},
                {"text": f"⏳ Pipeline Pending ({pipeline_pending})", "callback_data": "rq:pipe"},
            ],
            [
                {"text": "➕ Submit Unclaimed News", "callback_data": "rq:add"},
                {"text": "🔄 Sync Live Feeds", "callback_data": "rq:sync"},
            ],
            [{"text": "🏠 Menu", "callback_data": "menu:main"}],
        ]
    }
    return text, kb


def format_queue_list(
    items: list[dict[str, Any]],
    *,
    counts: dict[str, int],
    status_filter: str,
    search_query: str,
    page: int,
    per_page: int = 5,
) -> tuple[str, dict]:
    total_pages = max(1, (len(items) + per_page - 1) // per_page)
    safe_page = max(0, min(page, total_pages - 1))
    page_items = items[safe_page * per_page : (safe_page + 1) * per_page]
    filt_label = f"{status_filter}" + (f", q={search_query}" if search_query else "")

    lines = [
        f"<b>🗳 Unclaimed News Voting Desk</b> · <b>{len(items)}</b> matching (total: {counts.get('all', len(items))})",
        f"<i>Filter: {esc(filt_label)} · Page {safe_page + 1}/{total_pages}</i>",
        "",
    ]
    if not page_items:
        lines.append("<i>No unclaimed news items match. Tap Sync Live or Submit News to add one.</i>")
    else:
        for i, it in enumerate(page_items, 1 + safe_page * per_page):
            st = str(it.get("status") or "unclaimed")
            badge = {"marked_claim": "🚩 CLAIM", "marked_authentic": "✅ AUTHENTIC"}.get(st, "⏳ OPEN")
            vc = it.get("vote_counts") or {}
            lines.append(
                f"{i}. {badge} · <b>{esc(str(it.get('headline') or '')[:115])}</b>\n"
                f"   <i>{esc(it.get('topic') or 'General')} · Votes: C={vc.get('claim', 0)} A={vc.get('authentic', 0)} R={vc.get('needs_review', 0)} · Ev={it.get('evidence_count', 0)}</i>"
            )

    rows: list[list[dict[str, str]]] = []
    open_btns = [
        {"text": f"#{1 + safe_page * per_page + idx} Inspect", "callback_data": f"rq:open:{it.get('id')}"}
        for idx, it in enumerate(page_items)
        if it.get("id")
    ]
    for i in range(0, len(open_btns), 2):
        rows.append(open_btns[i : i + 2])

    rows.append([
        {"text": "• All" if status_filter == "all" else "All", "callback_data": "rq:flt:all"},
        {"text": "• Open" if status_filter == "unclaimed" else "Open", "callback_data": "rq:flt:unclaimed"},
        {"text": "• Claim" if status_filter == "marked_claim" else "Claim", "callback_data": "rq:flt:marked_claim"},
        {"text": "• Auth" if status_filter == "marked_authentic" else "Auth", "callback_data": "rq:flt:marked_authentic"},
    ])
    rows.append([
        {"text": "➕ Submit", "callback_data": "rq:add"},
        {"text": "🔍 Search", "callback_data": "rq:srch"},
        {"text": "🔄 Sync Live", "callback_data": "rq:sync"},
        {"text": "✖ Clear", "callback_data": "rq:clr"},
    ])
    nav: list[dict[str, str]] = []
    if safe_page > 0:
        nav.append({"text": "◀ Prev", "callback_data": f"rq:list:{safe_page - 1}"})
    if safe_page + 1 < total_pages:
        nav.append({"text": "Next ▶", "callback_data": f"rq:list:{safe_page + 1}"})
    nav.append({"text": "🛡 Hub", "callback_data": "rq:hub"})
    nav.append({"text": "🏠 Menu", "callback_data": "menu:main"})
    rows.append(nav)
    return "\n".join(lines), {"inline_keyboard": rows}


def format_queue_item(item: dict[str, Any]) -> tuple[str, dict]:
    nid = str(item.get("id") or "")
    st = str(item.get("status") or "unclaimed")
    badge = {"marked_claim": "🚩 Admin Marked: CLAIM", "marked_authentic": "✅ Admin Marked: AUTHENTIC"}.get(st, "⏳ Live Unclaimed")
    vc = item.get("vote_counts") or {}
    my_vote = str(item.get("viewer_vote") or "")
    url = _safe_http_url(str(item.get("url") or ""))
    evs = item.get("evidences") or []
    report = item.get("admin_report")

    lines = [
        f"<b>🗳 Review Item · <code>{esc(nid)}</code></b>",
        f"<b>{badge}</b> · Topic: <b>{esc(item.get('topic') or 'General')}</b>",
        f"Source: <b>{esc(item.get('source') or 'Desk')}</b>" + (f' · <a href="{esc(url)}">Open link</a>' if url else ""),
        "",
        f"“{esc(str(item.get('headline') or ''))}”",
        "",
        f"<b>Votes ({vc.get('total', 0)}):</b> 🚩 Claim: <b>{vc.get('claim', 0)}</b> · ✅ Authentic: <b>{vc.get('authentic', 0)}</b> · 🤔 Needs Check: <b>{vc.get('needs_review', 0)}</b>"
        + (f"\n<i>Your vote: {esc(my_vote)}</i>" if my_vote else ""),
    ]

    if evs:
        lines.append(f"\n<b>Submitted Evidence ({len(evs)}):</b>")
        for i, ev in enumerate(evs[:5], 1):
            ev_url = _safe_http_url(str(ev.get("source_url") or ""))
            lnk = f' (<a href="{esc(ev_url)}">src</a>)' if ev_url else ""
            lines.append(
                f"{i}. <b>{esc(ev.get('author_name') or 'Contributor')}</b> [{esc(ev.get('stance') or 'context')}]{lnk}\n"
                f"   <i>{esc(str(ev.get('summary') or '')[:180])}</i>"
            )
    if report:
        lines.append(f"\n<b>📋 Admin Official Report:</b>\n<b>{esc(report.get('title') or '')}</b>\n{esc(str(report.get('summary') or '')[:260])}")

    rows = [
        [
            {"text": f"{'• ' if my_vote == 'claim' else ''}🚩 Claim", "callback_data": f"rq:vc:{nid}"},
            {"text": f"{'• ' if my_vote == 'authentic' else ''}✅ Authentic", "callback_data": f"rq:va:{nid}"},
            {"text": f"{'• ' if my_vote == 'needs_review' else ''}🤔 Check", "callback_data": f"rq:vn:{nid}"},
        ],
        [
            {"text": "📎 Add Evidence", "callback_data": f"rq:ev:{nid}"},
        ],
        [
            {"text": "📝 Draft Claim (Admin)", "callback_data": f"adm:dc:{nid}"},
            {"text": "📝 Draft Auth (Admin)", "callback_data": f"adm:da:{nid}"},
        ],
        [
            {"text": "◀ Queue List", "callback_data": "rq:list:0"},
            {"text": "🏠 Menu", "callback_data": "menu:main"},
        ],
    ]
    return "\n".join(lines), {"inline_keyboard": rows}


def format_queue_stance_picker(news_id: str) -> tuple[str, dict]:
    text = (
        "<b>📎 Choose Evidence Stance</b>\n"
        "Select how your finding relates to this unclaimed news item, then send your evidence summary (optionally with an https:// URL):"
    )
    kb = {
        "inline_keyboard": [
            [{"text": "🚩 Supports Misinformation Claim", "callback_data": f"rq:st:sc:{news_id}"}],
            [{"text": "✅ Supports Authenticity", "callback_data": f"rq:st:sa:{news_id}"}],
            [{"text": "ℹ️ Neutral Context / Field Check", "callback_data": f"rq:st:cx:{news_id}"}],
            [{"text": "◀ Back to Item", "callback_data": f"rq:open:{news_id}"}],
        ]
    }
    return text, kb


# ---------------------------------------------------------------- Admin Hub

def format_admin_hub(overview: dict[str, Any]) -> tuple[str, dict]:
    users_line = (
        f"{_fmt_num(overview['users_total'])} users · {_fmt_num(overview.get('roles_total', 0))} roles · "
        f"{_fmt_num(overview.get('journalists_pending', 0))} journalists pending verification"
        if overview.get("users_total") is not None
        else "User/Role directory unavailable right now"
    )
    text = (
        "<b>🛠 TruthLens Admin Hub</b>\n"
        f"• <b>Database:</b> {'🟢 Reachable' if overview.get('db_ok') else '🔴 Unreachable'}\n"
        f"• <b>Pipeline Claims:</b> {_fmt_num(overview.get('pipeline_pending', 0))} pending / {_fmt_num(overview.get('pipeline_total', 0))} total\n"
        f"• <b>Unclaimed News Desk:</b> {_fmt_num(overview.get('queue_unclaimed', 0))} open / {_fmt_num(overview.get('queue_total', 0))} total\n"
        f"• <b>RBAC Directory:</b> {esc(users_line)}\n\n"
        "<i>Note: User role/ID-card editing remains in the web Admin Console (/admin) for security. "
        "News verdicts, bulk pulls, and evidence refreshes run directly here.</i>"
    )
    kb = {
        "inline_keyboard": [
            [
                {"text": "⏳ Pipeline Pending", "callback_data": "rq:pipe"},
                {"text": "🗳 Unclaimed Queue", "callback_data": "rq:list:0"},
            ],
            [
                {"text": "🔄 Pull Live Menu", "callback_data": "pull:menu"},
                {"text": "📋 Pull Report", "callback_data": "pull:report"},
            ],
            [
                {"text": "♻ Refresh All Evidence", "callback_data": "ev:refall"},
                {"text": "⚡ System Status", "callback_data": "sys:src"},
            ],
            [{"text": "🏠 Menu", "callback_data": "menu:main"}],
        ]
    }
    return text, kb


def format_admin_draft_preview(draft: dict[str, Any]) -> tuple[str, dict]:
    nid = str(draft.get("news_id") or "")
    verdict = str(draft.get("verdict") or "marked_claim")
    text = (
        f"<b>📋 Admin Verdict Draft · <code>{esc(nid)}</code></b>\n"
        f"Proposed Verdict: <b>{esc(verdict)}</b>\n\n"
        f"<b>{esc(draft.get('report_title') or '')}</b>\n"
        f"<i>{esc(draft.get('report_summary') or '')}</i>\n\n"
        f"{esc(str(draft.get('report_body') or '')[:1800])}"
    )
    kb = {
        "inline_keyboard": [
            [{"text": "🚀 Confirm & Publish Verdict", "callback_data": f"adm:pub:{nid}"}],
            [{"text": "◀ Cancel / Back to Item", "callback_data": f"rq:open:{nid}"}],
        ]
    }
    return text, kb
