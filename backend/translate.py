"""
On-demand & batch translation of TruthLens UI strings, claims, news posts,
and evidence into English or the user's selected display language.

Translations are cached in memory so repeated strings resolve immediately.
"""

import hashlib
import json
import re

import llm as llm_client
from llm import complete
from text_utils import normalize_text

LANGUAGE_NAMES = {
    "en": "English",
    "hi": "Hindi (Devanagari script)",
    "mr": "Marathi (Devanagari script)",
    "te": "Telugu (Telugu script)",
    "gu": "Gujarati (Gujarati script)",
    "bn": "Bengali (Bengali script)",
    "ta": "Tamil (Tamil script)",
    "kn": "Kannada (Kannada script)",
    "ml": "Malayalam (Malayalam script)",
    "pa": "Punjabi (Gurmukhi script)",
    "ur": "Urdu (Perso-Arabic script)",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "ar": "Arabic",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Chinese (Simplified)",
    "pt": "Portuguese",
    "ru": "Russian",
}

# key -> translated text. Bounded so a long session cannot grow without limit.
_cache: dict[str, str] = {}
_MAX_CACHE = 3000

_NON_LATIN_RE = re.compile(r"[^\u0000-\u024F\u2000-\u206F\s]")


def _key(text: str, target: str) -> str:
    return target + ":" + hashlib.md5(text.encode("utf-8")).hexdigest()


def _needs_translation(text: str, target: str) -> bool:
    if not text or target not in LANGUAGE_NAMES:
        return False
    if target == "en":
        # Only translate into English when the text actually contains non-Latin script
        return bool(_NON_LATIN_RE.search(text))
    return True


def _run_batch_llm(prompt: str) -> str:
    """Prefer Gemini REST for batch UI/news translation when configured, else complete()."""
    if llm_client.GEMINI_API_KEY:
        ans = llm_client._gemini_complete(prompt, 0)
        if ans and ans.strip():
            return ans
    return complete(prompt)


def translate_text(text: str, target: str) -> str:
    """
    Translate one passage into `target` (including translating non-English
    news/evidence into English when `target == 'en'`).
    """
    text = (text or "").strip()
    if not _needs_translation(text, target):
        return text

    cached = _cache.get(_key(text, target))
    if cached is not None:
        return cached

    prompt = f"""Translate the text below into {LANGUAGE_NAMES[target]}.

Rules:
- Translate meaning naturally, not word for word.
- Keep proper nouns, organisation names, URLs, claim IDs and numbers unchanged.
- Keep any percentages, scores and dates exactly as they appear.
- Do not add, remove, soften or explain anything.
- Return ONLY the translation, with no preamble or quotation marks.

TEXT:
{text}"""

    out = normalize_text(complete(prompt).strip())
    if not out:
        return text

    if len(_cache) >= _MAX_CACHE:
        _cache.clear()
    _cache[_key(text, target)] = out
    return out


def translate_fields(fields: dict, target: str) -> dict:
    """Translate every non-empty string value in a flat dict."""
    if not isinstance(fields, dict):
        return {}
    if target == "en":
        return {
            k: translate_text(v, "en") if isinstance(v, str) and _needs_translation(v, "en") else v
            for k, v in fields.items()
        }
    return {
        k: translate_text(v, target) if isinstance(v, str) and v.strip() else v
        for k, v in fields.items()
    }


def translate_batch(texts: list[str], target: str) -> list[str]:
    """
    Translate a list of strings in minimal LLM round-trips using JSON arrays
    and the shared translation cache.
    """
    if not isinstance(texts, list) or target not in LANGUAGE_NAMES:
        return list(texts or [])

    results = list(texts)
    missing_indices: list[int] = []
    missing_texts: list[str] = []
    seen_missing: dict[str, int] = {}

    for idx, raw in enumerate(texts):
        s = (raw or "").strip() if isinstance(raw, str) else ""
        if not _needs_translation(s, target):
            continue
        cached = _cache.get(_key(s, target))
        if cached is not None:
            results[idx] = cached
            continue
        if s not in seen_missing:
            seen_missing[s] = len(missing_texts)
            missing_texts.append(s)
        missing_indices.append(idx)

    if not missing_texts:
        return results

    # Translate uncached unique strings in chunks of 25
    translated_unique = list(missing_texts)
    chunk_size = 25
    for start in range(0, len(missing_texts), chunk_size):
        chunk = missing_texts[start:start + chunk_size]
        payload = json.dumps(chunk, ensure_ascii=False)
        prompt = f"""Translate every string in the JSON array below into {LANGUAGE_NAMES[target]}.

Rules:
- Return ONLY a valid JSON array of strings of the EXACT SAME length ({len(chunk)}) and order.
- Keep claim IDs (clm-...), URLs, numbers, percentages, and technical acronyms (AI, RAG, Neo4j, SEIR, R0, SHA-256) intact.
- For UI labels/buttons, use concise natural phrasing in {LANGUAGE_NAMES[target]}.
- Do not add commentary or markdown code fences.

INPUT JSON:
{payload}"""
        raw_out = _run_batch_llm(prompt).strip()
        # Strip accidental markdown fences if present
        raw_out = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_out, flags=re.IGNORECASE).strip()
        parsed = None
        try:
            cand = json.loads(raw_out)
            if isinstance(cand, list) and len(cand) == len(chunk):
                parsed = [normalize_text(str(x).strip()) or orig for x, orig in zip(cand, chunk)]
        except ValueError:
            parsed = None

        if parsed is None:
            # Fallback to single-item translation for this chunk
            parsed = [translate_text(orig, target) for orig in chunk]

        if len(_cache) >= _MAX_CACHE:
            _cache.clear()
        for offset, (orig, trans) in enumerate(zip(chunk, parsed)):
            translated_unique[start + offset] = trans
            _cache[_key(orig, target)] = trans

    for idx in missing_indices:
        orig = (texts[idx] or "").strip()
        u_idx = seen_missing.get(orig)
        if u_idx is not None:
            results[idx] = translated_unique[u_idx]

    return results
