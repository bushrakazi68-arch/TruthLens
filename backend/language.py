"""
Language tagging for ingested posts.

The pipeline reasons in English (the evidence corpus and the claim-matching
embeddings are English), so every post is tagged with the language it was
written in. That lets the UI show the original wording next to the English
claim, and lets the ranking apply the right vocabulary.

Detection is by Unicode script, not by a model: every language here has its own
script (or shares one in a way a hint can settle), so it is exact, free, instant,
needs no memory and cannot fail. Devanagari is shared by Hindi and Marathi, and
Arabic script by Urdu and Arabic/Persian; a feed can supply a hint, and the notes
on `detect_language` say how those two ties are settled.
"""

import re

# Letters only: digits, underscores and punctuation do not vote.
_LETTER = re.compile(r"[^\W\d_]", re.UNICODE)

# Every language the system can read, in the order a pull works through them.
# The first four are the "core" set a pull always covered; the rest were added
# later and are picked up by the rotating pull (see main._choose_pull_languages).
CORE_LANGUAGES = ("te", "hi", "en", "mr")
EXTRA_LANGUAGES = ("bn", "ta", "kn", "ml", "gu", "pa", "ur")
PULL_ORDER = CORE_LANGUAGES + EXTRA_LANGUAGES
SUPPORTED = ("en", "hi", "mr", "te") + EXTRA_LANGUAGES

LANGUAGE_NAMES = {
    "en": "English", "hi": "Hindi", "mr": "Marathi", "te": "Telugu",
    "bn": "Bengali", "ta": "Tamil", "kn": "Kannada", "ml": "Malayalam",
    "gu": "Gujarati", "pa": "Punjabi", "ur": "Urdu",
}

# A post counts as non-English when this share of its letters is in that
# script. Posts often mix scripts (a Telugu headline with "COVID-19" or a
# brand name in Latin), so a single Telugu character is not enough.
_MIN_SHARE = 0.30

# Unicode blocks are 128 code points wide, so `ord(ch) >> 7` names the block.
_DEVANAGARI = "deva"
_ARABIC = "arabic"
_SCRIPT_OF_BLOCK = {
    0x0600 >> 7: _ARABIC, 0x0680 >> 7: _ARABIC,      # Arabic script (Urdu, Arabic, Persian)
    0x0900 >> 7: _DEVANAGARI,                         # Hindi, Marathi
    0x0980 >> 7: "bn",                                # Bengali
    0x0A00 >> 7: "pa",                                # Gurmukhi (Punjabi)
    0x0A80 >> 7: "gu",                                # Gujarati
    0x0B80 >> 7: "ta",                                # Tamil
    0x0C00 >> 7: "te",                                # Telugu
    0x0C80 >> 7: "kn",                                # Kannada
    0x0D00 >> 7: "ml",                                # Malayalam
}

# Letters Urdu uses that Arabic and Persian do not (ٹ ڈ ڑ ں ھ ہ ے). Arabic-script
# text with none of them and no feed hint is not called Urdu.
_URDU_ONLY = re.compile("[ٹڈڑںھہےۓ]")


def detect_language(text: str, hint: str | None = None) -> str:
    """
    Return the language code of `text`: "te", "hi", "mr", "bn", "ta", "kn", "ml",
    "gu", "pa", "ur", or "en" (also the answer for any script not listed).

    `hint` only settles the two ties a script cannot: Hindi/Marathi (both
    Devanagari: "mr" if the feed says so) and Urdu/Arabic ("ur" if the feed says
    so). It never overrides what the script says (an English post from a feed
    labelled "hi" is still English).
    """
    if not text:
        return "en"

    letters = _LETTER.findall(text)
    if not letters:
        return "en"
    total = len(letters)

    counts: dict[str, int] = {}
    for ch in letters:
        script = _SCRIPT_OF_BLOCK.get(ord(ch) >> 7)
        if script:
            counts[script] = counts.get(script, 0) + 1
    if not counts:
        return "en"

    # The script with most letters wins (Telugu on an exact tie, as before).
    script, n = max(counts.items(), key=lambda kv: (kv[1], kv[0] == "te"))
    if n / total < _MIN_SHARE:
        return "en"
    if script == _DEVANAGARI:
        return "mr" if hint == "mr" else "hi"
    if script == _ARABIC:
        return "ur" if (hint == "ur" or _URDU_ONLY.search(text)) else "en"
    return script
