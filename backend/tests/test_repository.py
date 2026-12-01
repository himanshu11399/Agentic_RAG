from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest

from app.db.repository import (
    create_conversation,
    delete_conversation,
    delete_conversation_source,
    get_conversation,
    get_conversation_source,
    list_conversations,
    list_conversation_sources,
    list_messages,
    rename_conversation,
    save_message,
    update_conversation_source_status,
)


def test_delete_conversation_does_not_delete_faiss_if_unowned():
    with patch("app.db.repository.get_connection") as mock_conn:
        mock_cursor = MagicMock()
        mock_cursor.rowcount = 0  # 0 rows deleted because conversation belongs to someone else
        mock_conn.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value = mock_cursor

        with patch("app.db.repository.delete_conversation_index") as mock_delete_index:
            result = delete_conversation(user_id="user_attacker", conversation_id="conv_victim")

            assert result is False
            # Crucial security test: FAISS files of victim must NOT be deleted!
            mock_delete_index.assert_not_called()


def test_delete_conversation_deletes_faiss_when_owned_and_deleted():
    with patch("app.db.repository.get_connection") as mock_conn:
        mock_cursor = MagicMock()
        mock_cursor.rowcount = 1  # Successfully deleted
        mock_conn.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value = mock_cursor

        with patch("app.db.repository.delete_conversation_index") as mock_delete_index:
            result = delete_conversation(user_id="user_owner", conversation_id="conv_123")

            assert result is True
            mock_delete_index.assert_called_once_with("conv_123")


def test_delete_conversation_source_triggers_faiss_cleanup_when_deleted():
    with patch("app.db.repository.get_connection") as mock_conn:
        mock_cursor = MagicMock()
        mock_cursor.rowcount = 1  # Successfully deleted
        mock_conn.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value = mock_cursor

        with patch("app.db.repository.delete_source_from_conversation_index") as mock_cleanup_source:
            result = delete_conversation_source(
                user_id="user_owner",
                conversation_id="conv_123",
                source_id="src_456",
            )

            assert result is True
            mock_cleanup_source.assert_called_once_with("conv_123", "src_456")


def test_delete_conversation_source_does_not_trigger_faiss_cleanup_if_unowned():
    with patch("app.db.repository.get_connection") as mock_conn:
        mock_cursor = MagicMock()
        mock_cursor.rowcount = 0  # Unowned or not found
        mock_conn.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value = mock_cursor

        with patch("app.db.repository.delete_source_from_conversation_index") as mock_cleanup_source:
            result = delete_conversation_source(
                user_id="user_attacker",
                conversation_id="conv_123",
                source_id="src_456",
            )

            assert result is False
            mock_cleanup_source.assert_not_called()


def test_rename_conversation_rejects_empty_title():
    with pytest.raises(ValueError, match="Title cannot be empty"):
        rename_conversation(user_id="user_1", conversation_id="c1", title="   ")


def test_save_message_rejects_invalid_role():
    with pytest.raises(ValueError, match="role must be 'user' or 'assistant'"):
        save_message(user_id="u1", conversation_id="c1", role="admin", content="hello")


def test_save_message_rejects_empty_content():
    with pytest.raises(ValueError, match="Message content cannot be empty"):
        save_message(user_id="u1", conversation_id="c1", role="user", content="   ")


def test_update_conversation_source_status_rejects_invalid_status():
    with pytest.raises(ValueError, match="Invalid source status"):
        update_conversation_source_status(
            user_id="u1",
            conversation_id="c1",
            source_id="s1",
            status="invalid_status",
        )
