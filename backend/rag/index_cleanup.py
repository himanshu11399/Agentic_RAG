import logging

from rag.vector_store import get_conversation_collection

logger = logging.getLogger(__name__)


def delete_conversation_index(conversation_id: str) -> bool:
    """
    Delete all MongoDB vector chunks belonging to one conversation.

    Returns True if one or more documents were removed, or False otherwise.
    """
    if not conversation_id or not str(conversation_id).strip():
        return False

    clean_conv_id = str(conversation_id).strip()
    result = get_conversation_collection().delete_many(
        {"conversation_id": clean_conv_id}
    )

    if result.deleted_count > 0:
        logger.info(
            "Deleted %d MongoDB vector chunks for conversation %s",
            result.deleted_count,
            clean_conv_id,
        )
        return True

    return False


def delete_source_from_conversation_index(
    conversation_id: str,
    source_id: str,
) -> bool:
    """
    Remove all chunks associated with a specific source_id from a conversation's
    MongoDB collection.

    Returns True if chunks were removed, False otherwise.
    """
    if (
        not conversation_id
        or not str(conversation_id).strip()
        or not source_id
        or not str(source_id).strip()
    ):
        return False

    clean_conv_id = str(conversation_id).strip()
    clean_source_id = str(source_id).strip()

    result = get_conversation_collection().delete_many(
        {
            "conversation_id": clean_conv_id,
            "source_id": clean_source_id,
        }
    )

    if result.deleted_count > 0:
        logger.info(
            "Removed %d MongoDB vector chunks for source %s in conversation %s",
            result.deleted_count,
            clean_source_id,
            clean_conv_id,
        )
        return True

    return False
