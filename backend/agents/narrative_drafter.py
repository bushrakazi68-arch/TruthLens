import os
import re

from dotenv import load_dotenv

from llm import complete
from dataclasses import dataclass, field
from storage.vector_store import search_documents, get_documents
from text_utils import normalize_text

load_dotenv()

# How much of one evidence item goes into the prompt.
MAX_EVIDENCE_CHARS = 500


@dataclass
class NarrativeResult:
    narrative: str
    confidence: float
    status: str
    sources: list = field(default_factory=list)      # evidence texts the narrative relied on
    source_ids: list = field(default_factory=list)   # their Chroma ids
    source_meta: list = field(default_factory=list)  # publisher / url / language / date per source


def _label(item: dict) -> str:
    """'fact-check, BOOM Hindi, hi' - tells the model what kind of source it is reading."""
    kind = {"fact_check": "fact-check", "news": "news report"}.get(item.get("kind") or "", "")
    parts = [p for p in (kind, item.get("publisher"), item.get("language")) if p]
    return ", ".join(parts)


_USED_LINE = re.compile(r"\s*USED\s*:\s*([^\n]*)\n?(.*)", re.IGNORECASE | re.DOTALL)


def _parse_used(answer: str, count: int):
    """
    Split the model's answer into (indexes of evidence used, narrative).

    The model is asked to begin with `USED: 1,3` (or `USED: none`). An answer
    without that line is treated as having used everything, which is how the
    drafter behaved before it was asked to choose.
    """
    text = (answer or "").strip()
    m = _USED_LINE.match(text)
    if not m:
        return list(range(count)), text
    line, rest = m.group(1), m.group(2).strip()
    if re.search(r"\bnone\b", line, re.IGNORECASE):
        return [], ""
    used = sorted({int(n) - 1 for n in re.findall(r"\d+", line) if 0 < int(n) <= count})
    return (used or list(range(count))), rest


def draft_narrative(claim: str, live_evidence: list | None = None) -> NarrativeResult:
    """
    Retrieve supporting information and generate a counter-narrative.

    Evidence is the live evidence fetched for this claim (fact-checks and news
    in any of the four languages) plus the closest documents already in the
    vector store. The model sees all of it, ignores what is about some other
    claim, and says which items it used; only those are returned as sources.
    """
    items: list[dict] = []
    seen: set[str] = set()

    for ev in live_evidence or []:
        if ev["id"] in seen:
            continue
        seen.add(ev["id"])
        items.append({
            "id": ev["id"], "text": ev["text"], "publisher": ev.get("publisher", ""),
            "url": ev.get("url", ""), "language": ev.get("language", ""),
            "published": ev.get("published", ""), "kind": ev.get("kind", ""),
            "source_type": "live",
        })

    results = search_documents(claim, limit=3)
    documents = results.get("documents", [[]])[0]
    document_ids = results.get("ids", [[]])[0]
    stored = get_documents([i for i in document_ids if i not in seen]) if documents else {}
    for doc_id, text in zip(document_ids, documents):
        if doc_id in seen:
            continue
        seen.add(doc_id)
        meta = stored.get(doc_id, {})
        items.append({
            "id": doc_id, "text": text, "publisher": meta.get("publisher", ""),
            "url": meta.get("url", ""), "language": meta.get("language", ""),
            "published": meta.get("published", ""), "kind": "",
            "source_type": meta.get("source_type", "seed"),
        })

    if not items:
        return NarrativeResult(
            narrative="No supporting information found.",
            confidence=0.0,
            status="no_evidence"
        )

    supporting_information = "\n".join(
        f"[{n}] ({_label(it)}) {it['text'][:MAX_EVIDENCE_CHARS]}" if _label(it)
        else f"[{n}] {it['text'][:MAX_EVIDENCE_CHARS]}"
        for n, it in enumerate(items, 1)
    )

    prompt = f"""
You are a responsible misinformation response agent.

The following claim may contain misinformation:

CLAIM:
{claim}

Use ONLY the following retrieved evidence:

EVIDENCE:
{supporting_information}

Evidence items may be written in an Indian language (Hindi, Marathi, Telugu, Bengali, Tamil,
Kannada, Malayalam, Gujarati, Punjabi or Urdu); always write in English.
Some items may be about a different claim: ignore any item that does not directly
address THIS claim. A news report that merely repeats the claim is not evidence
against it.

Write a short, factual counter-narrative that:
- Corrects the misleading claim.
- Uses only the provided evidence.
- Does not invent facts.
- Repeats names, dates and numbers exactly as written in the evidence, and follows the evidence's own verdict.
- Does not exaggerate.
- Uses a neutral and respectful tone.

Answer in exactly this format:
USED: the numbers of the evidence items you relied on, comma separated (or "none" if no item addresses this claim)
then, on the next line, only the counter-narrative (leave it empty if USED is none).
"""

    used, narrative = _parse_used(complete(prompt), len(items))
    narrative = normalize_text(narrative)

    if not used or not narrative:
        return NarrativeResult(
            narrative="No supporting information found.",
            confidence=0.0,
            status="no_evidence"
        )

    chosen = [items[i] for i in used]
    return NarrativeResult(
        narrative=narrative,
        confidence=0.8,
        status="drafted",
        sources=[c["text"] for c in chosen],
        source_ids=[c["id"] for c in chosen],
        source_meta=[
            {k: c[k] for k in ("id", "publisher", "url", "language", "published", "kind", "source_type")}
            for c in chosen
        ],
    )
