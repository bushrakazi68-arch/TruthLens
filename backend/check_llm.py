"""
Check the language-model providers without running a pull.

    python check_llm.py            # test Groq and the Gemini fallback with one tiny request each
    python check_llm.py --models   # also list the Gemini models your key can call

Keys are read from backend/.env and are never printed.
"""

import json
import sys
import urllib.error
import urllib.request

import llm


def check_groq() -> bool:
    try:
        r = llm.client.chat.completions.create(
            model=llm.MODEL, messages=[{"role": "user", "content": "Reply with OK."}],
            max_tokens=300, **llm._reasoning_kwargs(llm.MODEL))
        print(f"Groq     OK   model={llm.MODEL} (answered: {(r.choices[0].message.content or '').strip()[:20]!r})")
        return True
    except llm.RateLimitError as e:
        wait = llm.groq_wait_seconds(e)
        print(f"Groq     LIMIT reached" + (f"; Groq says try again in {wait/60:.1f} minutes" if wait else ""))
    except Exception as e:
        print(f"Groq     FAILED {type(e).__name__}")
    return False


def check_gemini() -> bool:
    if not llm.GEMINI_API_KEY:
        print("Gemini   NOT CONFIGURED (add GEMINI_API_KEY to backend/.env to enable the fallback)")
        return False
    text = llm._gemini_complete("Reply with OK.", 0)
    if text.strip():
        print(f"Gemini   OK   model={llm.GEMINI_MODEL} (answered: {text.strip()[:20]!r})")
        return True
    print(f"Gemini   FAILED model={llm.GEMINI_MODEL}; see the message above. "
          "If the model name is wrong, run with --models and set GEMINI_MODEL in backend/.env")
    return False


def list_gemini_models() -> None:
    if not llm.GEMINI_API_KEY:
        return
    req = urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
                                 headers={"x-goog-api-key": llm.GEMINI_API_KEY})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            models = json.loads(resp.read().decode("utf-8")).get("models", [])
    except urllib.error.HTTPError as e:
        print(f"Could not list models: HTTP {e.code}")
        return
    print("\nGemini models that support generateContent:")
    for m in models:
        if "generateContent" in m.get("supportedGenerationMethods", []):
            print("  ", m["name"].removeprefix("models/"))


if __name__ == "__main__":
    groq_ok = check_groq()
    gem_ok = check_gemini()
    if "--models" in sys.argv:
        list_gemini_models()
    print()
    if groq_ok or gem_ok:
        print("At least one provider works, so pulls can run.")
    else:
        print("No provider is usable right now.")
    sys.exit(0 if (groq_ok or gem_ok) else 1)
