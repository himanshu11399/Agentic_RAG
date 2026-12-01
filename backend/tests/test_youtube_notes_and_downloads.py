import hashlib
import os
import tempfile
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from app.agent.graph import is_youtube_notes_question
from app.api import chat as chat_module
from app.api.dependencies import get_current_user
from app.api.downloads import get_download_user
from app.main import app
from app.tools.youtube_notes import clean_llm_response, get_user_notes_dir

client = TestClient(app)


def test_clean_llm_response():
    raw_with_think = "<think>\nLet's analyze this video...\nKey points: 1, 2\n</think>\n\n# Video Notes\n\n- Key takeaway 1\n- Key takeaway 2"
    cleaned = clean_llm_response(raw_with_think)
    assert "<think>" not in cleaned
    assert "Let's analyze this video" not in cleaned
    assert "# Video Notes" in cleaned
    assert "- Key takeaway 1" in cleaned

    raw_with_thought = "<thought>Thinking about it</thought>Final Answer"
    assert clean_llm_response(raw_with_thought) == "Final Answer"

    plain = "# Pure Notes\nContent without thinking tags."
    assert clean_llm_response(plain) == plain


def test_user_notes_dir_isolation(tmp_path, monkeypatch):
    monkeypatch.setattr("app.tools.youtube_notes.OUTPUT_DIR", tmp_path)

    dir_user_1 = get_user_notes_dir("user_1")
    dir_user_2 = get_user_notes_dir("user_2")

    assert dir_user_1 != dir_user_2
    assert dir_user_1.exists()
    assert dir_user_2.exists()
    assert dir_user_1.name == hashlib.sha256("user_1".encode()).hexdigest()


def test_is_youtube_notes_question():
    assert is_youtube_notes_question("Generate notes for https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    assert is_youtube_notes_question("Summarize this video: https://youtu.be/dQw4w9WgXcQ")
    assert is_youtube_notes_question("Give me study notes from https://youtube.com/shorts/xyz123")
    
    # Negative cases
    assert not is_youtube_notes_question("What is in my uploaded PDF?")
    assert not is_youtube_notes_question("Hello, how are you?")
    assert not is_youtube_notes_question("Just a plain link https://example.com")


def test_downloads_path_traversal_and_validation(tmp_path, monkeypatch):
    monkeypatch.setattr("app.tools.youtube_notes.OUTPUT_DIR", tmp_path)

    # Override download user to user_alice
    app.dependency_overrides[get_download_user] = lambda: {"user_id": "user_alice"}

    try:
        # Invalid filenames / extensions
        r1 = client.get("/api/v1/downloads/notes.txt")
        assert r1.status_code == 400

        # Traversal attempts
        r2 = client.get("/api/v1/downloads/../notes.pdf")
        assert r2.status_code in (400, 404)

        r3 = client.get("/api/v1/downloads/%2e%2e%2fnotes.pdf")
        assert r3.status_code in (400, 404)

        # File does not exist
        r4 = client.get("/api/v1/downloads/youtube_notes_missing.pdf")
        assert r4.status_code == 404
    finally:
        app.dependency_overrides.pop(get_download_user, None)


def test_downloads_user_isolation(tmp_path, monkeypatch):
    monkeypatch.setattr("app.tools.youtube_notes.OUTPUT_DIR", tmp_path)

    alice_dir = get_user_notes_dir("user_alice")
    bob_dir = get_user_notes_dir("user_bob")

    # Put a generated PDF in Alice's directory
    alice_file = alice_dir / "youtube_notes_alice123.pdf"
    alice_file.write_bytes(b"%PDF-1.4 Mock PDF Content for Alice")

    # Bob attempts to download Alice's file
    app.dependency_overrides[get_download_user] = lambda: {"user_id": "user_bob"}
    try:
        r_bob = client.get(f"/api/v1/downloads/{alice_file.name}")
        # Bob must get 404 because the file does not exist in Bob's directory
        assert r_bob.status_code == 404
    finally:
        app.dependency_overrides.pop(get_download_user, None)

    # Alice downloads her file
    app.dependency_overrides[get_download_user] = lambda: {"user_id": "user_alice"}
    try:
        r_alice = client.get(f"/api/v1/downloads/{alice_file.name}")
        assert r_alice.status_code == 200
        assert r_alice.headers["content-type"] == "application/pdf"
        assert 'attachment; filename="youtube_notes_alice123.pdf"' in r_alice.headers["content-disposition"]
        assert r_alice.content == b"%PDF-1.4 Mock PDF Content for Alice"
    finally:
        app.dependency_overrides.pop(get_download_user, None)


def test_chat_endpoint_extracts_youtube_download(monkeypatch):
    app.dependency_overrides[get_current_user] = lambda: {
        "user_id": "user_tester",
        "claims": {"sub": "user_tester"},
    }

    class FakeYoutubeNotesGraph:
        def invoke(self, state, config=None):
            return {
                "messages": [
                    HumanMessage(content="Give me notes for https://youtu.be/test1234"),
                    AIMessage(
                        content="",
                        tool_calls=[{"name": "Youtube_Notes", "args": {"url": "https://youtu.be/test1234"}, "id": "call_1"}],
                    ),
                    ToolMessage(
                        name="Youtube_Notes",
                        tool_call_id="call_1",
                        content='{"status": "success", "file_name": "youtube_notes_test1234.pdf", "pdf_path": "/fake/path/youtube_notes_test1234.pdf"}',
                    ),
                    AIMessage(content="Here are your structured notes for the video!"),
                ]
            }

    monkeypatch.setattr(chat_module, "chatbot_graph", FakeYoutubeNotesGraph())

    try:
        response = client.post(
            "/api/v1/chat",
            json={"message": "Give me notes for https://youtu.be/test1234", "history": []},
        )
        assert response.status_code == 200
        data = response.json()
        assert data["download_url"] == "/api/v1/downloads/youtube_notes_test1234.pdf"
        assert data["download_filename"] == "youtube_notes_test1234.pdf"
        assert "📥 **[Download YouTube Notes PDF](/api/v1/downloads/youtube_notes_test1234.pdf)**" in data["reply"]
    finally:
        app.dependency_overrides[get_current_user] = lambda: {
            "user_id": "user_test_123",
            "claims": {"sub": "user_test_123"},
        }
