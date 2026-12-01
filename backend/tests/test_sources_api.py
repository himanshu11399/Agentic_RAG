from datetime import datetime, timezone
from unittest.mock import patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.api.dependencies import get_current_user
from app.main import app

client = TestClient(app)

TEST_USER_ID = "user_test_123"

app.dependency_overrides[get_current_user] = lambda: {
    "user_id": TEST_USER_ID,
    "claims": {"sub": TEST_USER_ID},
}


@patch("app.api.sources.list_conversation_sources")
def test_get_sources_success(mock_list):
    now = datetime.now(timezone.utc)
    mock_list.return_value = [
        {
            "id": uuid4(),
            "conversation_id": "conv-1",
            "source_type": "pdf",
            "title": "sample.pdf",
            "original_name": "sample.pdf",
            "source_url": None,
            "status": "ready",
            "error_message": None,
            "created_at": now,
            "updated_at": now,
        }
    ]

    response = client.get("/api/v1/conversations/conv-1/sources")
    assert response.status_code == 200
    data = response.json()
    assert len(data) == 1
    assert data[0]["title"] == "sample.pdf"
    mock_list.assert_called_once_with(
        user_id=TEST_USER_ID,
        conversation_id="conv-1",
    )


@patch("app.api.sources.list_conversation_sources")
def test_get_sources_not_found(mock_list):
    mock_list.return_value = None

    response = client.get("/api/v1/conversations/conv-unowned/sources")
    assert response.status_code == 404
    assert response.json()["detail"] == "Conversation sources not found"


@patch("app.api.sources.delete_conversation_source")
def test_delete_source_success(mock_delete):
    mock_delete.return_value = True

    response = client.delete("/api/v1/conversations/conv-1/sources/src-1")
    assert response.status_code == 204
    mock_delete.assert_called_once_with(
        user_id=TEST_USER_ID,
        conversation_id="conv-1",
        source_id="src-1",
    )


@patch("app.api.sources.delete_conversation_source")
def test_delete_source_not_found_or_unowned(mock_delete):
    mock_delete.return_value = False

    response = client.delete("/api/v1/conversations/conv-1/sources/src-missing")
    assert response.status_code == 404
    assert response.json()["detail"] == "Source not found"
