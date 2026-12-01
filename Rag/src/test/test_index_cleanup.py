import shutil
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from langchain_core.documents import Document

from rag.index_cleanup import (
    CONVERSATION_INDEXES_ROOT,
    delete_conversation_index,
    delete_source_from_conversation_index,
)


def test_delete_conversation_index_non_existent():
    # Non-existent conversation ID should return False cleanly
    result = delete_conversation_index("non-existent-conv-id-999")
    assert result is False


def test_delete_conversation_index_empty_id():
    assert delete_conversation_index("") is False
    assert delete_conversation_index("   ") is False


def test_delete_conversation_index_removes_existing(tmp_path):
    conv_id = "test-conv-for-deletion"
    from rag.vector_store import get_conversation_index_dir

    target_dir = get_conversation_index_dir(conv_id)
    target_dir.mkdir(parents=True, exist_ok=True)
    (target_dir / "index.faiss").write_bytes(b"dummy faiss data")

    assert target_dir.exists()
    result = delete_conversation_index(conv_id)
    assert result is True
    assert not target_dir.exists()


def test_delete_source_from_conversation_index_all_docs_removes_dir():
    conv_id = "test-conv-single-source"
    source_id = "src-only"

    from rag.vector_store import get_conversation_index_dir

    mock_doc = Document(page_content="some content", metadata={"source_id": source_id})
    mock_vs = MagicMock()
    mock_vs.docstore._dict = {"doc1": mock_doc}

    with patch("rag.index_cleanup.get_conversation_vector_store", return_value=mock_vs):
        with patch("rag.index_cleanup.delete_conversation_index", return_value=True) as mock_del_conv:
            res = delete_source_from_conversation_index(conv_id, source_id)
            assert res is True
            mock_del_conv.assert_called_once_with(conv_id)


def test_delete_source_from_conversation_index_partial_removal():
    conv_id = "test-conv-multi-source"
    source_id_to_remove = "src-1"
    source_id_to_keep = "src-2"

    mock_doc1 = Document(page_content="content 1", metadata={"source_id": source_id_to_remove})
    mock_doc2 = Document(page_content="content 2", metadata={"source_id": source_id_to_keep})

    mock_vs = MagicMock()
    mock_vs.docstore._dict = {"doc1": mock_doc1, "doc2": mock_doc2}

    with patch("rag.index_cleanup.get_conversation_vector_store", return_value=mock_vs):
        with patch("rag.index_cleanup.get_conversation_index_dir") as mock_get_dir:
            mock_dir = MagicMock()
            mock_get_dir.return_value = mock_dir

            res = delete_source_from_conversation_index(conv_id, source_id_to_remove)

            assert res is True
            mock_vs.delete.assert_called_once_with(["doc1"])
            mock_vs.save_local.assert_called_once_with(str(mock_dir))
