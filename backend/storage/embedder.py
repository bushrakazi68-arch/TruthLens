"""
One shared, memory-lean embedder for both Chroma collections.

Chroma's stock "default" embedder (all-MiniLM-L6-v2 on ONNX Runtime) builds a new
model session on EVERY call, so each embedding reloads the ~90 MB model and then
frees it. Measured on this app, every call briefly pushed the process up by about
140 MB, which on a 512 MB host (Render's free tier) is the difference between
running and being killed for running out of memory.

This keeps the same model and the same vectors, and changes how it is run:
  * one session, built on first use and reused by every later call;
  * no scratch arena and one thread, so the runtime keeps little extra memory.

Set LEAN_EMBEDDER=0 to go back to Chroma's stock settings.
"""

import os

_FALLBACK_NOTE = "[embedder] lean settings unavailable ({why}); using Chroma's default embedder"


class _LeanOrt:
    """Proxy for the onnxruntime module whose SessionOptions() come back memory-lean."""

    def __init__(self, ort):
        self._ort = ort

    def __getattr__(self, name):
        return getattr(self._ort, name)

    def SessionOptions(self):  # noqa: N802 - mirrors the onnxruntime API
        so = self._ort.SessionOptions()
        so.enable_cpu_mem_arena = False     # return scratch memory after each call
        so.enable_mem_pattern = False       # no planned-allocation buffer sized to the input
        so.intra_op_num_threads = 1         # one worker instead of one per CPU core
        so.inter_op_num_threads = 1
        return so


def _build():
    if os.getenv("LEAN_EMBEDDER", "1") == "0":
        return None
    try:
        from chromadb.utils.embedding_functions.onnx_mini_lm_l6_v2 import ONNXMiniLM_L6_V2

        class LeanMiniLM(ONNXMiniLM_L6_V2):
            # Collections created with Chroma's default embedder record it as
            # "default"; Chroma refuses a differently named embedder on reopening
            # them. Reporting the same name and (empty) config keeps every existing
            # store working. The vectors are the same model's, so nothing is re-indexed.
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self.ort = _LeanOrt(self.ort)

            @staticmethod
            def name() -> str:
                return "default"

            def get_config(self) -> dict:
                return {}

            @staticmethod
            def build_from_config(config: dict):
                return EMBEDDER if EMBEDDER is not None else LeanMiniLM()

        return LeanMiniLM()
    except Exception as e:  # a changed Chroma internal must never take the app down
        print(_FALLBACK_NOTE.format(why=f"{type(e).__name__}: {e}"))
        return None


# Built once and shared, so the model is only ever loaded into memory once.
# None means "let Chroma choose" (the previous behaviour).
EMBEDDER = _build()


def collection_kwargs() -> dict:
    """Keyword arguments for get_or_create_collection: the lean embedder, if there is one."""
    return {"embedding_function": EMBEDDER} if EMBEDDER is not None else {}
