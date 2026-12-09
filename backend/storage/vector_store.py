import os

import chromadb

from storage.embedder import collection_kwargs


client = chromadb.PersistentClient(
    # Configurable so a container can point this at a mounted volume.
    # Defaults to the original relative path for local development.
    path=os.getenv("CHROMA_PATH", "./chroma_db")
)


collection = client.get_or_create_collection(
    name="misinformation_knowledge",
    **collection_kwargs(),   # shared, memory-lean embedder (see storage/embedder.py)
)


# Keyword -> domain map, shared with the claim taxonomy in
# agents/claim_detector.VALID_CATEGORIES so evidence and claims can be
# grouped under the same headings in the UI.
_DOMAIN_KEYWORDS = {
    "public_health": ["vaccine", "vaccination", "covid", "virus", "disease",
                      "cancer", "measles", "health", "who ", "cdc", "drug",
                      "medicine", "outbreak", "patient", "doctor", "autism"],
    "elections_civic": ["election", "ballot", "vote", "voter", "poll",
                        "candidate", "congress", "senate", "campaign"],
    "emergency_disaster": ["earthquake", "flood", "hurricane", "wildfire",
                           "evacuat", "disaster", "shooting", "attack",
                           "explosion", "storm"],
    "financial_panic": ["bank", "currency", "market", "stock", "tariff",
                        "inflation", "scam", "crypto", "dividend", "economy"],
    "geopolitics": ["war", "russia", "ukraine", "israel", "gaza", "china",
                    "nato", "troops", "military", "sanction", "border"],
    "science_tech": ["climate", "5g", "nasa", "space", "asteroid", "ai ",
                     "artificial intelligence", "chemtrail", "solar", "energy"],
}


def classify_domain(text: str) -> str:
    """Cheap keyword vote for which subject domain a snippet belongs to."""
    lowered = (text or "").lower()
    best, best_hits = "other", 0
    for domain, words in _DOMAIN_KEYWORDS.items():
        hits = sum(1 for w in words if w in lowered)
        if hits > best_hits:
            best, best_hits = domain, hits
    return best


# Where an evidence document came from. Shown on the Evidence page so a reader
# can tell a snippet fetched for a claim minutes ago from one a person typed in.
SOURCE_SEED = "seed"    # indexed once from the fact-check feeds / topic searches
SOURCE_LIVE = "live"    # fetched on demand for a specific claim
SOURCE_USER = "user"    # injected by a person on the Evidence page


def add_document(document_id: str, text: str, publisher: str = "", domain: str = "",
                 *, source_type: str = SOURCE_SEED, url: str = "", language: str = "",
                 published: str = "", fetched_at: str = "", origin: str = ""):
    """
    Index one evidence document. Idempotent: the same id overwrites itself, so
    fetching the same article for two claims never creates a duplicate.
    Chroma metadata must be flat strings, hence the empty-string defaults.
    """
    meta = {
        "publisher": publisher or document_id.split("-")[0],
        "domain": domain or classify_domain(text),
        "source_type": source_type,
        "url": url or "",
        "language": language or "",
        "published": published or "",
        "fetched_at": fetched_at or "",
        "origin": origin or "",
    }
    collection.upsert(ids=[document_id], documents=[text], metadatas=[meta])


def get_documents(ids: list[str]) -> dict[str, dict]:
    """Fetch specific documents by id (id -> {text, ...metadata}). Missing ids are skipped."""
    if not ids:
        return {}
    try:
        got = collection.get(ids=list(ids))
    except Exception:
        return {}
    out = {}
    for i, d, m in zip(got.get("ids") or [], got.get("documents") or [], got.get("metadatas") or []):
        out[i] = {"text": d, **(m or {})}
    return out


def count_documents() -> int:
    try:
        return collection.count()
    except Exception:
        return 0


def list_documents(limit: int = 1000) -> list[dict]:
    """
    Return the documents currently indexed in the RAG store, newest live
    evidence first (Chroma returns insertion order, so without this the
    freshly fetched documents would sit beyond the limit).
    """
    try:
        got = collection.get(limit=max(limit, 1) if limit else None)
    except Exception:
        return []
    ids = got.get("ids", []) or []
    docs = got.get("documents", []) or []
    metas = got.get("metadatas", []) or [{}] * len(ids)
    out = []
    for i, d, m in zip(ids, docs, metas):
        m = m or {}
        out.append({
            "id": i,
            "text": d,
            "publisher": m.get("publisher") or i.split("-")[0],
            "domain": m.get("domain") or classify_domain(d),
            "source_type": m.get("source_type") or SOURCE_SEED,
            "url": m.get("url") or "",
            "language": m.get("language") or "",
            "published": m.get("published") or "",
            "fetched_at": m.get("fetched_at") or "",
            "origin": m.get("origin") or "",
        })
    out.sort(key=lambda d: d["fetched_at"], reverse=True)   # "" (seed) sorts last
    return out


# Chroma's default embedding (all-MiniLM-L6-v2) reports squared-L2 distance.
# Empirically on this collection: ~0.3 = near-verbatim restatement,
# ~0.8-1.2 = same topic and genuinely relevant, >1.5 = unrelated.
# The old 0.6 cutoff only accepted near-duplicates, so relevant evidence was
# thrown away and the Narrative Drafter almost always returned "no_evidence".
RELEVANCE_MAX_DISTANCE = float(os.getenv("RAG_MAX_DISTANCE", "1.2"))


def search_documents(query: str, limit: int = 3):
    results = collection.query(
        query_texts=[query],
        n_results=limit
    )

    documents = results.get("documents", [[]])[0]
    distances = results.get("distances", [[]])[0]
    ids = results.get("ids", [[]])[0]

    keep = [
        (doc_id, document)
        for doc_id, document, distance in zip(ids, documents, distances)
        if distance <= RELEVANCE_MAX_DISTANCE
    ]

    results["documents"] = [[d for _, d in keep]]
    results["ids"] = [[i for i, _ in keep]]

    return results