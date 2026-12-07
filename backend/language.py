"""
Language tagging for ingested posts.

The pipeline reasons in English (the evidence corpus and the claim-matching
embeddings are English), so every post is tagged with the language it was
written in. That lets the UI show the original wording next to the English
claim, and lets the ranking apply the right vocabulary.

Detection is by Unicode script, not by a model: Telugu and Devanagari are
unambiguous, free, instant, and cannot fail. Script cannot tell Hindi from
Marathi (both use Devanagari), so a feed can supply a hint.
"""

import re

_TELUGU = re.compile(r"[ఀ-౿]")
_DEVANAGARI = re.compile(r"[ऀ-ॿ]")
_LETTER = re.compile(r"[^\W\d_]", re.UNICODE)

SUPPORTED = ("en", "hi", "mr", "te")

# A post counts as non-English when this share of its letters is in that
# script. Posts often mix scripts (a Telugu headline with "COVID-19" or a
# brand name in Latin), so a single Telugu character is not enough.
_MIN_SHARE = 0.30


def detect_language(text: str, hint: str | None = None) -> str:
    """
    Return "te", "hi", "mr" or "en".

    `hint` only breaks the Hindi/Marathi tie for Devanagari text; it never
    overrides what the script says (an English post from a feed labelled
    "hi" is still English).
    """
    if not text:
        return "en"

    letters = _LETTER.findall(text)
    if not letters:
        return "en"
    total = len(letters)

    telugu = len(_TELUGU.findall(text))
    devanagari = len(_DEVANAGARI.findall(text))

    if telugu / total >= _MIN_SHARE and telugu >= devanagari:
        return "te"
    if devanagari / total >= _MIN_SHARE:
        return "mr" if hint == "mr" else "hi"
    return "en"
