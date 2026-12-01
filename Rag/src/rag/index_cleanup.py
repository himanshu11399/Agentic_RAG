import logging
from pathlib import Path
import shutil

from rag.config import PROJECT_ROOT
from rag.vector_store import (
    get_conversation_index_dir,
    get_conversation_vector_store,
)

logger = logging.getLogger(__name__)

CONVERSATION_INDEXES_ROOT = (
    PROJECT_ROOT / "data" / "conversation_indexes"
).resolve()


def delete_conversation_index(conversation_id: str) -> bool:
    """
    Delete the persisted FAISS index for one conversation.

    Returns True if an index was removed, or False if it did not exist.
    """
    if not conversation_id or not conversation_id.strip():
        return False

    index_dir = get_conversation_index_dir(conversation_id).resolve()

    # Ensure the target cannot escape the configured index directory.
    if index_dir.parent != CONVERSATION_INDEXES_ROOT:
        raise ValueError("Invalid conversation index path")

    if not index_dir.exists():
        return False

    if not index_dir.is_dir():
        raise ValueError("Expected a FAISS index directory")

    shutil.rmtree(index_dir)
    logger.info("Deleted FAISS index for conversation %s at %s", conversation_id, index_dir)
    return True


def delete_source_from_conversation_index(
    conversation_id: str,
    source_id: str,
) -> bool:
    """
    Remove all chunks associated with a specific source_id from the
    conversation's FAISS index.

    If no documents remain after removal, deletes the entire conversation
    index directory.
    Returns True if chunks were removed, False otherwise.
    """
    if not conversation_id or not source_id:
        return False

    vector_store = get_conversation_vector_store(conversation_id)
    if vector_store is None:
        return False

    # Identify document IDs associated with this source_id
    doc_ids_to_remove = [
        doc_id
        for doc_id, doc in vector_store.docstore._dict.items()
        if str(doc.metadata.get("source_id")) == str(source_id)
    ]

    if not doc_ids_to_remove:
        return False

    # If all indexed chunks belong to this source, remove the index directory entirely
    if len(doc_ids_to_remove) >= len(vector_store.docstore._dict):
        return delete_conversation_index(conversation_id)

    # Remove the specific document embeddings and docstore entries
    vector_store.delete(doc_ids_to_remove)
    index_dir = get_conversation_index_dir(conversation_id)
    vector_store.save_local(str(index_dir))
    logger.info(
        "Removed %d chunks for source %s from conversation %s FAISS index",
        len(doc_ids_to_remove),
        source_id,
        conversation_id,
    )
    return True