from collections import defaultdict
from typing import Any

from langchain_community.retrievers import BM25Retriever
from langchain_core.documents import Document
from pymongo.collection import Collection

from rag.config import TOP_K
from rag.vector_store import (
    get_conversation_collection,
    get_global_collection,
    get_vector_store,
    load_vector_store,
)

# Metadata keys added dynamically by vector search or reranking that should not
# prevent RRF from deduplicating and fusing identical document chunks.
_TRANSIENT_METADATA_KEYS = {"_id", "score", "rerank_score"}


def _rrf_doc_key(doc: Document) -> tuple[str, tuple[tuple[str, str], ...]]:
    stable_meta = tuple(
        sorted(
            (key, repr(value))
            for key, value in doc.metadata.items()
            if key not in _TRANSIENT_METADATA_KEYS
        )
    )
    return (doc.page_content, stable_meta)


def reciprocal_rank_fusion(
    ranked_lists: list[list[Document]],
    k: int = 60,
    top_n: int = 4,
) -> list[Document]:
    """Combine ranked document lists using Reciprocal Rank Fusion."""
    if top_n <= 0:
        return []

    scores: dict[tuple[str, tuple[tuple[str, str], ...]], float] = defaultdict(float)
    documents_by_id: dict[tuple[str, tuple[tuple[str, str], ...]], Document] = {}

    for ranked_docs in ranked_lists:
        for rank, doc in enumerate(ranked_docs, start=1):
            doc_id = _rrf_doc_key(doc)
            scores[doc_id] += 1.0 / (k + rank)
            documents_by_id.setdefault(doc_id, doc)

    fused_ids = sorted(
        scores,
        key=lambda doc_id: scores[doc_id],
        reverse=True,
    )

    return [documents_by_id[doc_id] for doc_id in fused_ids[:top_n]]


def load_documents_from_mongodb(
    collection: Collection,
    mongo_filter: dict[str, Any] | None = None,
) -> list[Document]:
    """
    Load stored document chunks from MongoDB (excluding vector embeddings)
    and convert them into LangChain Documents.
    """
    query = mongo_filter or {}

    # Exclude the large embedding vector from network transfer.
    records = collection.find(query, {"embedding": 0})

    documents: list[Document] = []
    for record in records:
        page_content = record.get("text")
        if not page_content:
            continue

        metadata = {
            key: value
            for key, value in record.items()
            if key not in {"_id", "text", "embedding"}
        }

        documents.append(
            Document(
                page_content=page_content,
                metadata=metadata,
            )
        )

    return documents


def build_hybrid_retriever() -> tuple[Any, BM25Retriever]:
    """Build global dense and BM25 retrievers backed by MongoDB Atlas."""
    vector_store = load_vector_store()
    documents = load_documents_from_mongodb(get_global_collection())

    if not documents:
        raise ValueError(
            "MongoDB global collection contains no documents. "
            "Run document ingestion first."
        )

    dense_retriever = vector_store.as_retriever(
        search_type="similarity",
        search_kwargs={"k": TOP_K},
    )

    bm25_retriever = BM25Retriever.from_documents(
        documents,
        k=TOP_K,
    )

    return dense_retriever, bm25_retriever


def build_conversation_hybrid_retriever(
    conversation_id: str,
    source_ids: list[str] | None = None,
) -> tuple[Any, BM25Retriever]:
    """
    Build dense and BM25 retrievers strictly isolated to one conversation
    (and optionally restricted to selected source_ids).
    """
    if not conversation_id or not conversation_id.strip():
        raise ValueError("A valid conversation ID is required.")

    clean_conv_id = conversation_id.strip()
    conversation_collection = get_conversation_collection()

    mongo_filter: dict[str, Any] = {"conversation_id": clean_conv_id}
    pre_filter: dict[str, Any] = {"conversation_id": {"$eq": clean_conv_id}}

    normalized_sources: list[str] | None = None
    if source_ids is not None:
        normalized_sources = [
            str(sid).strip() for sid in source_ids if sid and str(sid).strip()
        ]
        if not normalized_sources:
            raise FileNotFoundError(
                f"No valid source IDs provided for conversation {clean_conv_id!r}."
            )
        mongo_filter["source_id"] = {"$in": normalized_sources}
        pre_filter["source_id"] = {"$in": normalized_sources}

    documents = load_documents_from_mongodb(
        conversation_collection,
        mongo_filter=mongo_filter,
    )

    if not documents:
        raise FileNotFoundError(
            f"No documents found for conversation {clean_conv_id!r}."
        )

    # Strict tenant/conversation isolation verification.
    for document in documents:
        if document.metadata.get("conversation_id") != clean_conv_id:
            raise ValueError("Conversation retrieval contains mismatched metadata.")
        if normalized_sources is not None:
            if document.metadata.get("source_id") not in normalized_sources:
                raise ValueError("Conversation retrieval contains unrequested source_id.")

    vector_store = get_vector_store(conversation_collection)

    dense_retriever = vector_store.as_retriever(
        search_type="similarity",
        search_kwargs={
            "k": TOP_K,
            "pre_filter": pre_filter,
        },
    )

    bm25_retriever = BM25Retriever.from_documents(
        documents,
        k=TOP_K,
    )

    return dense_retriever, bm25_retriever


def hybrid_search(
    question: str,
    dense_retriever: Any,
    bm25_retriever: Any,
    top_n: int = 4,
) -> list[Document]:
    """
    Execute dense and keyword retrieval,
    then combine the results using RRF.
    """
    if not question or not question.strip():
        return []

    dense_docs = dense_retriever.invoke(question)
    keyword_docs = bm25_retriever.invoke(question)

    return reciprocal_rank_fusion(
        ranked_lists=[dense_docs, keyword_docs],
        top_n=top_n,
    )
