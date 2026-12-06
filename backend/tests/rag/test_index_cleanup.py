from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from rag.index_cleanup import (
    delete_conversation_index,
    delete_source_from_conversation_index,
)


def test_delete_conversation_index_empty_id():
    assert delete_conversation_index("") is False
    assert delete_conversation_index("   ") is False


def test_delete_conversation_index_non_existent():
    mock_collection = MagicMock()
    mock_collection.delete_many.return_value = SimpleNamespace(deleted_count=0)

    with patch(
        "rag.index_cleanup.get_conversation_collection",
        return_value=mock_collection,
    ):
        result = delete_conversation_index("non-existent-conv-id-999")

    assert result is False
    mock_collection.delete_many.assert_called_once_with(
        {"conversation_id": "non-existent-conv-id-999"}
    )


def test_delete_conversation_index_removes_existing():
    mock_collection = MagicMock()
    mock_collection.delete_many.return_value = SimpleNamespace(deleted_count=5)

    with patch(
        "rag.index_cleanup.get_conversation_collection",
        return_value=mock_collection,
    ):
        result = delete_conversation_index("conv-123")

    assert result is True
    mock_collection.delete_many.assert_called_once_with(
        {"conversation_id": "conv-123"}
    )


def test_delete_source_from_conversation_index_empty_inputs():
    assert delete_source_from_conversation_index("", "src-1") is False
    assert delete_source_from_conversation_index("conv-1", "") is False
    assert delete_source_from_conversation_index("  ", "src-1") is False


def test_delete_source_from_conversation_index_removes_only_matching_source():
    mock_collection = MagicMock()
    mock_collection.delete_many.return_value = SimpleNamespace(deleted_count=3)

    with patch(
        "rag.index_cleanup.get_conversation_collection",
        return_value=mock_collection,
    ):
        result = delete_source_from_conversation_index("conv-123", "src-1")

    assert result is True
    mock_collection.delete_many.assert_called_once_with(
        {"conversation_id": "conv-123", "source_id": "src-1"}
    )


def test_delete_source_from_conversation_index_returns_false_when_missing():
    mock_collection = MagicMock()
    mock_collection.delete_many.return_value = SimpleNamespace(deleted_count=0)

    with patch(
        "rag.index_cleanup.get_conversation_collection",
        return_value=mock_collection,
    ):
        result = delete_source_from_conversation_index("conv-123", "src-missing")

    assert result is False
