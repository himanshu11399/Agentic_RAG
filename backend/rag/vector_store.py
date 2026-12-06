from functools import lru_cache
import hashlib
import logging
import math
import time
from typing import Any

from bson import ObjectId
from langchain_core.documents import Document
from langchain_mongodb import MongoDBAtlasVectorSearch
from pymongo import MongoClient
from pymongo.collection import Collection
from pymongo.database import Database

from rag.config import (
    EMBEDDING_BATCH_DELAY,
    EMBEDDING_BATCH_SIZE,
    EMBEDDING_MAX_RETRIES,
    JINA_EMBEDDING_DIMENSIONS,
    JINA_EMBEDDING_MODEL,
    MONGODB_CONVERSATION_COLLECTION,
    MONGODB_DATABASE,
    MONGODB_GLOBAL_COLLECTION,
    MONGODB_VECTOR_INDEX,
    TOP_K,
    validate_jina_config,
    validate_mongodb_config,
)
from rag.ingestion import ingest_documents
from rag.jina_embeddings import JinaEmbeddings

logger = logging.getLogger(__name__)


# --------------------------------------------------
# MongoDB Connection (Lazy Singleton)
# --------------------------------------------------


@lru_cache(maxsize=1)
def get_mongo_client() -> MongoClient:
    """Create and cache the shared MongoClient connection pool."""
    uri = validate_mongodb_config()
    return MongoClient(
        uri,
        serverSelectionTimeoutMS=10000,
    )


def get_database() -> Database:
    """Return the configured MongoDB database handle."""
    return get_mongo_client()[MONGODB_DATABASE]


def get_global_collection() -> Collection:
    """Return the MongoDB collection for global RAG documents."""
    return get_database()[MONGODB_GLOBAL_COLLECTION]


def get_conversation_collection() -> Collection:
    """Return the MongoDB collection for conversation-scoped RAG documents."""
    return get_database()[MONGODB_CONVERSATION_COLLECTION]


# --------------------------------------------------
# Jina AI Embeddings (Lazy Singleton)
# --------------------------------------------------


@lru_cache(maxsize=1)
def get_embeddings() -> JinaEmbeddings:
    """Initialize and cache Jina AI cloud embeddings."""
    api_key = validate_jina_config()
    return JinaEmbeddings(
        api_key=api_key,
        model=JINA_EMBEDDING_MODEL,
        dimensions=JINA_EMBEDDING_DIMENSIONS,
        batch_size=EMBEDDING_BATCH_SIZE,
        batch_delay=EMBEDDING_BATCH_DELAY,
        max_retries=EMBEDDING_MAX_RETRIES,
    )


# --------------------------------------------------
# Vector Store & Index Configuration
# --------------------------------------------------


def get_vector_store(collection: Collection) -> MongoDBAtlasVectorSearch:
    """Create a MongoDB Atlas vector store instance for the given collection."""
    return MongoDBAtlasVectorSearch(
        collection=collection,
        embedding=get_embeddings(),
        index_name=MONGODB_VECTOR_INDEX,
        text_key="text",
        embedding_key="embedding",
        relevance_score_fn="cosine",
    )


def ensure_vector_search_index(
    collection: Collection,
    filters: list[str] | None = None,
    wait_until_complete: float | None = 30.0,
) -> None:
    """
    Verify or create the Atlas vector search index for a collection.

    Never deletes or modifies existing indexes; raises or logs clearly if an
    existing index has incompatible vector dimensions or missing filter fields.
    """
    try:
        existing_indexes = list(collection.list_search_indexes(MONGODB_VECTOR_INDEX))
    except Exception as exc:
        logger.warning(
            "Unable to inspect search indexes on collection %s: %s",
            collection.name,
            exc,
        )
        return

    if existing_indexes:
        index_meta = existing_indexes[0]
        definition = (
            index_meta.get("latestDefinition")
            or index_meta.get("definition")
            or {}
        )
        fields = definition.get("fields", [])
        for field in fields:
            if field.get("type") == "vector" and field.get("path") == "embedding":
                dims = field.get("numDimensions")
                if dims is not None and dims != JINA_EMBEDDING_DIMENSIONS:
                    logger.warning(
                        "Vector index %s on %s has numDimensions=%s, expected %s.",
                        MONGODB_VECTOR_INDEX,
                        collection.name,
                        dims,
                        JINA_EMBEDDING_DIMENSIONS,
                    )
        if filters:
            indexed_filters = {
                field.get("path")
                for field in fields
                if field.get("type") == "filter"
            }
            missing = [f for f in filters if f not in indexed_filters]
            if missing:
                logger.warning(
                    "Vector index %s on %s is missing filter fields: %s",
                    MONGODB_VECTOR_INDEX,
                    collection.name,
                    missing,
                )
        return

    try:
        vector_store = get_vector_store(collection)
        vector_store.create_vector_search_index(
            dimensions=JINA_EMBEDDING_DIMENSIONS,
            filters=filters or [],
            wait_until_complete=wait_until_complete,
        )
        logger.info(
            "Created vector search index %s on collection %s (dimensions=%d, filters=%s).",
            MONGODB_VECTOR_INDEX,
            collection.name,
            JINA_EMBEDDING_DIMENSIONS,
            filters or [],
        )
    except Exception as exc:
        logger.warning(
            "Could not auto-create vector index %s on %s: %s",
            MONGODB_VECTOR_INDEX,
            collection.name,
            exc,
        )


# --------------------------------------------------
# Rate-Limit-Aware Batch Indexing Helper
# --------------------------------------------------


def _deterministic_chunk_id(
    namespace: str,
    source_id: str,
    chunk_index: int,
) -> str:
    """Build a deterministic 24-hex-char ObjectId string for idempotent upserts."""
    digest = hashlib.sha256(
        f"{namespace}:{source_id}:{chunk_index}".encode("utf-8")
    ).hexdigest()
    return digest[:24]


def _find_already_embedded_ids(
    collection: Collection,
    documents: list[Document],
    chunk_ids: list[str],
    extra_filter: dict[str, Any] | None = None,
) -> set[str]:
    """
    Identify deterministic chunk IDs that are already persisted in MongoDB
    with matching text and valid embedding dimensions so retries never
    re-embed completed chunks.
    """
    if not chunk_ids:
        return set()

    expected_text_by_oid = {
        cid: doc.page_content for doc, cid in zip(documents, chunk_ids, strict=True)
    }
    query: dict[str, Any] = {
        "_id": {"$in": [ObjectId(cid) for cid in chunk_ids]},
    }
    if extra_filter:
        query.update(extra_filter)

    already_embedded: set[str] = set()
    for record in collection.find(query, {"_id": 1, "text": 1, "embedding": 1}):
        oid_str = str(record.get("_id"))
        embedding = record.get("embedding")
        if (
            record.get("text") == expected_text_by_oid.get(oid_str)
            and isinstance(embedding, list)
            and len(embedding) == JINA_EMBEDDING_DIMENSIONS
        ):
            already_embedded.add(oid_str)

    return already_embedded


def _index_documents_in_batches(
    vector_store: MongoDBAtlasVectorSearch,
    collection: Collection,
    documents: list[Document],
    chunk_ids: list[str],
    label: str,
    extra_filter: dict[str, Any] | None = None,
) -> int:
    """
    Embed and upsert documents sequentially in configurable batches, skipping
    chunks already persisted with valid embeddings and pausing between batches.
    """
    already_done = _find_already_embedded_ids(
        collection=collection,
        documents=documents,
        chunk_ids=chunk_ids,
        extra_filter=extra_filter,
    )

    pending = [
        (doc, cid)
        for doc, cid in zip(documents, chunk_ids, strict=True)
        if cid not in already_done
    ]

    total_chunks = len(documents)
    skipped = len(already_done)
    if skipped:
        logger.info(
            "Skipping %d/%d already-embedded chunks for %s.",
            skipped,
            total_chunks,
            label,
        )

    if not pending:
        return total_chunks

    pending_total = len(pending)
    total_batches = math.ceil(pending_total / EMBEDDING_BATCH_SIZE)
    processed_pending = 0

    for batch_idx, start in enumerate(range(0, pending_total, EMBEDDING_BATCH_SIZE)):
        batch_pairs = pending[start : start + EMBEDDING_BATCH_SIZE]
        batch_docs = [doc for doc, _ in batch_pairs]
        batch_ids = [cid for _, cid in batch_pairs]

        # Passing batch_size=len(batch_docs) ensures each batch is immediately
        # embedded (1 API call) and upserted into MongoDB before advancing.
        vector_store.add_documents(
            batch_docs,
            ids=batch_ids,
            batch_size=len(batch_docs),
        )

        processed_pending += len(batch_docs)
        remaining = pending_total - processed_pending
        logger.info(
            "Ingestion progress [%s]: batch %d/%d complete "
            "(%d/%d chunks processed, %d remaining).",
            label,
            batch_idx + 1,
            total_batches,
            skipped + processed_pending,
            total_chunks,
            remaining,
        )

        if batch_idx < total_batches - 1 and EMBEDDING_BATCH_DELAY > 0:
            time.sleep(EMBEDDING_BATCH_DELAY)

    return total_chunks


# --------------------------------------------------
# Global Document Vector Store
# --------------------------------------------------


def create_vector_store() -> MongoDBAtlasVectorSearch:
    """
    Ingest global documents, generate Jina AI embeddings in rate-limit-aware
    batches, and store them in MongoDB Atlas.
    """
    chunks = ingest_documents()

    if not chunks:
        raise ValueError("No document chunks found. Add files to data/documents.")

    global_collection = get_global_collection()
    existing_count = global_collection.count_documents({})

    if existing_count > 0:
        raise ValueError(
            f"Global collection already contains {existing_count} "
            "documents. Clear or migrate the collection before "
            "performing a fresh full ingestion."
        )

    ensure_vector_search_index(global_collection)

    chunk_ids = [
        _deterministic_chunk_id(
            "global",
            str(chunk.metadata.get("source", "global")),
            idx,
        )
        for idx, chunk in enumerate(chunks)
    ]

    vector_store = get_vector_store(global_collection)
    _index_documents_in_batches(
        vector_store=vector_store,
        collection=global_collection,
        documents=chunks,
        chunk_ids=chunk_ids,
        label="global_documents",
    )

    logger.info("Indexed %d global chunks in MongoDB Atlas.", len(chunks))
    return vector_store


def load_vector_store() -> MongoDBAtlasVectorSearch:
    """Connect to the existing global MongoDB vector store."""
    return get_vector_store(get_global_collection())


# --------------------------------------------------
# Global Retriever
# --------------------------------------------------


def get_retriever(vector_store: MongoDBAtlasVectorSearch, top_k: int = TOP_K):
    """Return a semantic search retriever."""
    return vector_store.as_retriever(
        search_type="similarity",
        search_kwargs={"k": top_k},
    )


# --------------------------------------------------
# Conversation-Specific Vector Store
# --------------------------------------------------


def get_conversation_vector_store(
    conversation_id: str,
) -> MongoDBAtlasVectorSearch | None:
    """
    Return the conversation vector store if documents exist.
    Never falls back to the global collection.
    """
    if not conversation_id or not conversation_id.strip():
        raise ValueError("A valid conversation ID is required.")

    clean_conv_id = conversation_id.strip()
    conversation_collection = get_conversation_collection()

    # MongoDBAtlasVectorSearch stores document metadata at top-level fields.
    exists = conversation_collection.find_one(
        {"conversation_id": clean_conv_id},
        {"_id": 1},
    )

    if exists is None:
        return None

    return get_vector_store(conversation_collection)


# --------------------------------------------------
# Add Documents to a Conversation
# --------------------------------------------------


def add_document_to_conversation_index(
    conversation_id: str,
    source_id: str,
    documents: list[Document],
) -> int:
    """
    Embed and store documents under a conversation safely, idempotently, and
    in rate-limit-aware batches.

    Each completed batch is persisted immediately so retries resume without
    re-embedding already stored chunks or inserting duplicates.
    """
    if not conversation_id or not str(conversation_id).strip():
        raise ValueError("A valid conversation ID is required.")

    if not source_id or not str(source_id).strip():
        raise ValueError("A valid source ID is required.")

    if not documents:
        raise ValueError("No document chunks were provided.")

    clean_conv_id = str(conversation_id).strip()
    clean_source_id = str(source_id).strip()

    prepared_docs: list[Document] = []
    chunk_ids: list[str] = []

    for idx, document in enumerate(documents):
        metadata: dict[str, Any] = {
            **document.metadata,
            "conversation_id": clean_conv_id,
            "source_id": clean_source_id,
            "chunk_index": idx,
        }
        prepared_docs.append(
            Document(
                page_content=document.page_content,
                metadata=metadata,
            )
        )
        chunk_ids.append(
            _deterministic_chunk_id(clean_conv_id, clean_source_id, idx)
        )

    conversation_collection = get_conversation_collection()
    ensure_vector_search_index(
        conversation_collection,
        filters=["conversation_id", "source_id"],
    )

    vector_store = get_vector_store(conversation_collection)
    _index_documents_in_batches(
        vector_store=vector_store,
        collection=conversation_collection,
        documents=prepared_docs,
        chunk_ids=chunk_ids,
        label=f"conv={clean_conv_id}/source={clean_source_id}",
        extra_filter={
            "conversation_id": clean_conv_id,
            "source_id": clean_source_id,
        },
    )

    # Remove any trailing chunks from a previous larger ingestion of this source.
    new_oids = [ObjectId(cid) for cid in chunk_ids]
    conversation_collection.delete_many(
        {
            "conversation_id": clean_conv_id,
            "source_id": clean_source_id,
            "_id": {"$nin": new_oids},
        }
    )

    return len(prepared_docs)


# --------------------------------------------------
# Search Conversation Documents
# --------------------------------------------------


def search_conversation_documents(
    conversation_id: str,
    question: str,
    top_k: int = 10,
    source_ids: list[str] | None = None,
) -> list[Document]:
    """
    Search only documents belonging to a conversation.

    Optional source_ids restrict retrieval to selected sources.
    """
    if not conversation_id or not conversation_id.strip():
        raise ValueError("A valid conversation ID is required.")

    if not question or not question.strip():
        return []

    clean_conv_id = conversation_id.strip()
    vector_store = get_conversation_vector_store(clean_conv_id)

    if vector_store is None:
        return []

    filter_dict: dict[str, Any] = {"conversation_id": {"$eq": clean_conv_id}}

    if source_ids:
        normalized_sources = [
            str(sid).strip() for sid in source_ids if sid and str(sid).strip()
        ]
        if not normalized_sources:
            return []
        filter_dict["source_id"] = {"$in": normalized_sources}

    return vector_store.similarity_search(
        question,
        k=top_k,
        pre_filter=filter_dict,
    )


# --------------------------------------------------
# Connection Smoke Test
# --------------------------------------------------

if __name__ == "__main__":
    get_mongo_client().admin.command("ping")
    print("MongoDB connection successful!")

    embeddings = get_embeddings()
    test_vector = embeddings.embed_query("What is retrieval augmented generation?")

    print("Jina AI connection successful!")
    print("Embedding dimensions:", len(test_vector))
