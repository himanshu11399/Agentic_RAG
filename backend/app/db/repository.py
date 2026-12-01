import logging
from typing import Any
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

from app.core.config import settings
from rag.index_cleanup import (
    delete_conversation_index,
    delete_source_from_conversation_index,
)

logger = logging.getLogger(__name__)


def get_connection() -> psycopg.Connection:
    if not settings.DATABASE_URL:
        raise RuntimeError("DATABASE_URL is not configured")

    return psycopg.connect(
        settings.DATABASE_URL,
        connect_timeout=10,
        row_factory=dict_row,
    )


def create_conversation(
    user_id: str,
    title: str = "New Chat",
) -> dict[str, Any]:
    conversation_id = str(uuid4())

    with get_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                INSERT INTO conversations (id, user_id, title)
                VALUES (%s, %s, %s)
                RETURNING id, user_id, title, created_at, updated_at
                """,
                (conversation_id, user_id, title),
            )
            conversation = cursor.fetchone()

    return conversation


def list_conversations(user_id: str) -> list[dict[str, Any]]:
    with get_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT id, title, created_at, updated_at
                FROM conversations
                WHERE user_id = %s
                ORDER BY updated_at DESC
                """,
                (user_id,),
            )
            return cursor.fetchall()


def get_conversation(
    user_id: str,
    conversation_id: str,
) -> dict[str, Any] | None:
    with get_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT id, title, created_at, updated_at
                FROM conversations
                WHERE id = %s AND user_id = %s
                """,
                (conversation_id, user_id),
            )
            return cursor.fetchone()


def save_message(
    user_id: str,
    conversation_id: str,
    role: str,
    content: str,
) -> dict[str, Any] | None:
    if role not in {"user", "assistant"}:
        raise ValueError("role must be 'user' or 'assistant'")

    if not content.strip():
        raise ValueError("Message content cannot be empty")

    message_id = str(uuid4())

    with get_connection() as connection:
        with connection.cursor() as cursor:
            # Insert only if the conversation belongs to this user.
            cursor.execute(
                """
                INSERT INTO messages (
                    id, conversation_id, user_id, role, content
                )
                SELECT %s, id, user_id, %s, %s
                FROM conversations
                WHERE id = %s AND user_id = %s
                RETURNING id, conversation_id, role, content, created_at
                """,
                (
                    message_id,
                    role,
                    content,
                    conversation_id,
                    user_id,
                ),
            )
            message = cursor.fetchone()

            if message is None:
                return None

            cursor.execute(
                """
                UPDATE conversations
                SET updated_at = NOW()
                WHERE id = %s AND user_id = %s
                """,
                (conversation_id, user_id),
            )

    return message


def list_messages(
    user_id: str,
    conversation_id: str,
) -> list[dict[str, Any]] | None:
    with get_connection() as connection:
        with connection.cursor() as cursor:
            # None means the conversation does not belong to this user.
            cursor.execute(
                """
                SELECT id
                FROM conversations
                WHERE id = %s AND user_id = %s
                """,
                (conversation_id, user_id),
            )

            if cursor.fetchone() is None:
                return None

            cursor.execute(
                """
                SELECT id, role, content, created_at
                FROM messages
                WHERE conversation_id = %s AND user_id = %s
                ORDER BY created_at ASC, id ASC
                """,
                (conversation_id, user_id),
            )
            return cursor.fetchall()


def delete_conversation(
    user_id: str,
    conversation_id: str,
) -> bool:
    if not user_id or not conversation_id:
        return False

    conversation_id = conversation_id.strip()
    user_id = user_id.strip()

    with get_connection() as connection:
        with connection.cursor() as cursor:
            # Delete the conversation record directly. Foreign keys with ON DELETE CASCADE
            # automatically remove associated messages and conversation_sources in Postgres.
            cursor.execute(
                """
                DELETE FROM conversations
                WHERE id = %s AND user_id = %s
                """,
                (conversation_id, user_id),
            )
            conversation_deleted = cursor.rowcount > 0

    # Only delete the persisted FAISS index files if the database record
    # actually existed and belonged to this user.
    if conversation_deleted:
        try:
            delete_conversation_index(conversation_id)
        except Exception:
            logger.exception(
                "Failed to delete FAISS index for conversation %s",
                conversation_id,
            )

    return conversation_deleted
        
        

def rename_conversation(
    user_id: str,
    conversation_id: str,
    title: str,
) -> dict | None:
    title = title.strip()

    if not title:
        raise ValueError("Title cannot be empty")

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE conversations
                SET title = %s,
                    updated_at = NOW()
                WHERE id = %s
                  AND user_id = %s
                RETURNING id, title, created_at, updated_at
                """,
                (title, conversation_id, user_id),
            )
            row = cur.fetchone()

    if row is None:
        return None

    return dict(row)


#*************************************Sources**************************
def create_conversation_source(
    user_id: str,
    conversation_id: str,
    source_type: str,
    title: str,
    original_name: str | None = None,
    source_url: str | None = None,
) -> dict[str, Any] | None:
    """Create a source only when the conversation belongs to the user."""
    if source_type not in {"pdf", "youtube"}:
        raise ValueError("source_type must be 'pdf' or 'youtube'")

    if source_type == "pdf" and not original_name:
        raise ValueError("original_name is required for PDF sources")

    if source_type == "youtube" and not source_url:
        raise ValueError("source_url is required for YouTube sources")

    source_id = str(uuid4())

    with get_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                INSERT INTO conversation_sources (
                    id, conversation_id, user_id, source_type,
                    title, original_name, source_url
                )
                SELECT %s, c.id, c.user_id, %s, %s, %s, %s
                FROM conversations AS c
                WHERE c.id = %s AND c.user_id = %s
                RETURNING id, conversation_id, user_id, source_type,
                          title, original_name, source_url, status,
                          error_message, created_at, updated_at
                """,
                (
                    source_id,
                    source_type,
                    title,
                    original_name,
                    source_url,
                    conversation_id,
                    user_id,
                ),
            )
            return cursor.fetchone()


def list_conversation_sources(
    user_id: str,
    conversation_id: str,
) -> list[dict[str, Any]] | None:
    """Return sources, or None if the conversation is not owned by the user."""
    with get_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT id
                FROM conversations
                WHERE id = %s AND user_id = %s
                """,
                (conversation_id, user_id),
            )
            
            if cursor.fetchone() is None:
                return None

            cursor.execute(
                """
                SELECT id, conversation_id, source_type, title,
                       original_name, source_url, status, error_message,
                       created_at, updated_at
                FROM conversation_sources
                WHERE conversation_id = %s AND user_id = %s
                ORDER BY created_at DESC
                """,
                (conversation_id, user_id),
            )
            return cursor.fetchall()

def delete_conversation_source(
    user_id: str,
    conversation_id: str,
    source_id: str,
) -> bool:
    """Delete a source only if it belongs to the user's conversation."""
    if not user_id or not conversation_id or not source_id:
        return False

    conversation_id = str(conversation_id).strip()
    source_id = str(source_id).strip()
    user_id = str(user_id).strip()

    with get_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                DELETE FROM conversation_sources AS s
                USING conversations AS c
                WHERE s.id = %s
                  AND s.conversation_id = c.id
                  AND s.conversation_id = %s
                  AND s.user_id = %s
                  AND c.user_id = %s
                """,
                (
                    source_id,
                    conversation_id,
                    user_id,
                    user_id,
                ),
            )
            deleted = cursor.rowcount > 0

    # Clean up the source chunks from the conversation's FAISS index if deleted from DB
    if deleted:
        try:
            delete_source_from_conversation_index(conversation_id, source_id)
        except Exception:
            logger.exception(
                "Failed to remove source %s chunks from FAISS index for conversation %s",
                source_id,
                conversation_id,
            )

    return deleted  

def get_conversation_source(
    user_id:str,
    conversation_id:str,
    source_id:str,
)->dict[str,Any] | None:
   with get_connection() as connection:
       with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT id, conversation_id, user_id, source_type,
                   title, original_name, source_url, status,
                   error_message, created_at, updated_at
            FROM conversation_sources
            WHERE id = %s
              AND conversation_id = %s
              AND user_id = %s
            """,
            (source_id, conversation_id, user_id),
        )
        return cursor.fetchone()

def update_conversation_source_status(
    user_id:str,
    conversation_id:str,
    source_id:str,
    status:str,
    error_message:str | None=None
)->bool:
    if status not in {"pending","processing","ready","failed"}:
        raise ValueError("Invalid source status")

    with get_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                UPDATE conversation_sources AS s
                SET status = %s,
                    error_message = %s,
                    updated_at = NOW()
                FROM conversations AS c
                WHERE s.id = %s
                  AND s.conversation_id = %s
                  AND s.user_id = %s
                  AND c.id = s.conversation_id
                  AND c.user_id = %s
                """,
                (
                    status,
                    error_message,
                    source_id,
                    conversation_id,
                    user_id,
                    user_id,
                )
            )
            return cursor.rowcount>0
