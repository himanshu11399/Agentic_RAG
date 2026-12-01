import hashlib
import os
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.runnables import RunnableConfig

from app.agent.graph import (
    is_document_specific_question,
    is_youtube_notes_question,
    is_youtube_transcript_question,
    tools,
)
from app.tools.github_repository import analyze_github_repository
from app.tools.send_email import is_explicitly_confirmed, send_email
from app.tools.tavily_search import tavily_search
from app.tools.weather import get_weather
from app.tools.youtube_notes import (
    create_pdf,
    extract_video_id,
    fetch_transcript,
    get_user_notes_dir,
    youtube_notes,
    youtube_transcript,
)
from rag.rag_tool import rag_tool


# =====================================================================
# 1. Registration & Schema Tests
# =====================================================================

def test_all_seven_tools_registered():
    """Verify that all 7 expected tools are registered in the LangGraph agent tools list."""
    registered_names = {t.name for t in tools}
    expected_names = {
        "rag_tool",
        "Youtube_Notes",
        "Youtube_Transcript",
        "analyze_github_repository",
        "get_weather",
        "tavily_search",
        "send_email",
    }
    assert expected_names.issubset(registered_names), (
        f"Missing tools in graph: {expected_names - registered_names}"
    )


def test_tool_argument_schemas_exclude_injected_parameters():
    """Verify that runtime/injected arguments (RunnableConfig, InjectedState) are not exposed in LLM schemas."""
    tools_by_name = {t.name: t for t in tools}

    # rag_tool only exposes 'question', not 'config'
    assert list(tools_by_name["rag_tool"].args.keys()) == ["question"]

    # Youtube_Notes only exposes 'youtube_url' and 'language', not 'config'
    assert set(tools_by_name["Youtube_Notes"].args.keys()) == {"youtube_url", "language"}

    # Youtube_Transcript only exposes 'youtube_url'
    assert list(tools_by_name["Youtube_Transcript"].args.keys()) == ["youtube_url"]

    # analyze_github_repository only exposes 'repo_url'
    assert list(tools_by_name["analyze_github_repository"].args.keys()) == ["repo_url"]

    # get_weather only exposes 'location'
    assert list(tools_by_name["get_weather"].args.keys()) == ["location"]

    # tavily_search only exposes 'query'
    assert list(tools_by_name["tavily_search"].args.keys()) == ["query"]

    # send_email only exposes 'to', 'subject', 'body', not 'state' or 'config'
    assert set(tools_by_name["send_email"].args.keys()) == {"to", "subject", "body"}


# =====================================================================
# 2. RAG Tool Tests
# =====================================================================

def test_rag_tool_returns_retrieval_and_sources():
    """Verify RAG tool invokes the underlying RAG graph and returns expected structure."""
    with patch("rag.rag_tool.get_rag_app") as mock_get_app:
        mock_app = MagicMock()
        mock_doc = SimpleNamespace(metadata={"source": "resume.pdf", "page": 0})
        mock_app.invoke.return_value = {
            "answer": "John is a senior backend engineer.",
            "documents": [mock_doc],
            "answer_verdict": "supported",
        }
        mock_get_app.return_value = mock_app

        config = {"configurable": {"conversation_id": "conv_123"}}
        result = rag_tool.invoke({"question": "What is John's experience?"}, config=config)

        assert result["answer"] == "John is a senior backend engineer."
        assert result["sources"] == ["resume.pdf, page 1"]
        assert result["answer_verdict"] == "supported"


def test_rag_tool_handles_retrieval_errors_gracefully():
    """Verify RAG tool catches unexpected exceptions during retrieval and returns safe verdict."""
    with patch("rag.rag_tool.get_rag_app") as mock_get_app:
        mock_app = MagicMock()
        mock_app.invoke.side_effect = RuntimeError("FAISS index missing")
        mock_get_app.return_value = mock_app

        result = rag_tool.invoke({"question": "Any documents?"})
        assert "Retrieval failed" in result["answer"]
        assert result["sources"] == []
        assert result["answer_verdict"] == "abstained"


# =====================================================================
# 3. YouTube Notes & Transcript Tests
# =====================================================================

def test_extract_video_id_valid_and_invalid():
    """Verify video ID extraction for various YouTube URL forms."""
    assert extract_video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ") == "dQw4w9WgXcQ"
    assert extract_video_id("https://youtu.be/dQw4w9WgXcQ") == "dQw4w9WgXcQ"
    assert extract_video_id("https://youtube.com/shorts/dQw4w9WgXcQ") == "dQw4w9WgXcQ"

    with pytest.raises(ValueError, match="valid YouTube video URL"):
        extract_video_id("https://example.com/not-youtube")

    with pytest.raises(ValueError, match="valid YouTube video URL"):
        extract_video_id("https://youtube.com/watch?v=short")


def test_youtube_transcript_tool_success():
    """Verify valid YouTube URL returns unmodified transcript text."""
    with patch("app.tools.youtube_notes.fetch_transcript", return_value="Hello and welcome to this tutorial."):
        result = youtube_transcript.invoke({"youtube_url": "https://youtu.be/dQw4w9WgXcQ"})
        assert result == "Hello and welcome to this tutorial."


def test_youtube_transcript_tool_handles_invalid_url():
    """Verify invalid YouTube URL returns understandable error string instead of crashing."""
    result = youtube_transcript.invoke({"youtube_url": "not-a-valid-url"})
    assert "Could not retrieve transcript" in result or "Please provide a valid" in result


def test_youtube_transcript_fetch_multilingual():
    """Verify fetch_transcript does not reject non-English (Hindi/Hinglish) captions."""
    mock_snippet_1 = SimpleNamespace(text="नमस्ते दोस्तों")
    mock_snippet_2 = SimpleNamespace(text="इस वीडियो में हम बात करेंगे")
    mock_transcript = MagicMock()
    mock_transcript.language_code = "hi"
    mock_transcript.language = "Hindi"
    mock_transcript.fetch.return_value = [mock_snippet_1, mock_snippet_2]

    with patch("app.tools.youtube_notes.YouTubeTranscriptApi") as mock_api_cls:
        mock_api = MagicMock()
        mock_api.list.return_value = [mock_transcript]
        mock_api_cls.return_value = mock_api

        # Fetch in Hindi
        text = fetch_transcript("dQw4w9WgXcQ", preferred_language="Hindi")
        assert "नमस्ते दोस्तों" in text
        assert "इस वीडियो में हम बात करेंगे" in text


def test_youtube_notes_tool_flow(tmp_path, monkeypatch):
    """Verify full YouTube Notes tool execution: fetching captions, generating notes, and creating PDF."""
    monkeypatch.setattr("app.tools.youtube_notes.OUTPUT_DIR", tmp_path)

    with patch("app.tools.youtube_notes.fetch_transcript", return_value="Topic 1: Variables. Topic 2: Loops."), \
         patch("app.tools.youtube_notes.generate_notes", return_value="# Study Notes\n\n- Variables\n- Loops"):

        config = {"configurable": {"user_id": "test_user_42"}}
        res = youtube_notes.invoke(
            {"youtube_url": "https://youtu.be/dQw4w9WgXcQ", "language": "English"},
            config=config,
        )

        assert res["success"] is True
        assert res["filename"].startswith("youtube_notes_dQw4w9WgXcQ_")
        assert res["filename"].endswith(".pdf")
        assert Path(res["pdf_path"]).exists()

        # Verify user isolation: PDF must be inside user's hashed directory
        user_dir = get_user_notes_dir("test_user_42")
        assert Path(res["pdf_path"]).parent == user_dir


# =====================================================================
# 4. GitHub Repository Analyzer Tests
# =====================================================================

def test_github_repository_valid():
    """Verify valid GitHub repository URL returns summary, directory structure, and preview."""
    with patch("app.tools.github_repository.ingest") as mock_ingest:
        mock_ingest.return_value = (
            "Repository summary: A LangGraph agentic RAG system.",
            "backend/\nfrontend/\nRag/\n",
            "def main(): pass",
        )

        result = analyze_github_repository.invoke({"repo_url": "https://github.com/owner/my-repo"})
        assert "## Repository Summary" in result
        assert "Repository summary: A LangGraph agentic RAG system." in result
        assert "## Directory Structure" in result
        assert "backend/" in result
        assert "## Source Code Preview" in result


def test_github_repository_invalid_url():
    """Verify non-GitHub or malformed URLs return understandable validation errors."""
    r1 = analyze_github_repository.invoke({"repo_url": "https://gitlab.com/owner/repo"})
    assert "Please provide a valid GitHub repository URL" in r1

    r2 = analyze_github_repository.invoke({"repo_url": "https://github.com"})
    assert "Please provide a complete GitHub repository URL" in r2

    r3 = analyze_github_repository.invoke({"repo_url": ""})
    assert "Please provide a valid GitHub repository URL" in r3


def test_github_repository_inaccessible():
    """Verify inaccessible or private repositories return understandable error."""
    with patch("app.tools.github_repository.ingest", side_effect=RuntimeError("Repository not found (404)")):
        result = analyze_github_repository.invoke({"repo_url": "https://github.com/owner/private-repo"})
        assert "Unable to analyze this repository" in result
        assert "404" in result


# =====================================================================
# 5. Weather Tool Tests
# =====================================================================

def test_weather_success():
    """Verify weather tool returns formatted conditions from mocked Open-Meteo responses."""
    mock_geo_resp = MagicMock()
    mock_geo_resp.json.return_value = {
        "results": [{"name": "Tokyo", "country": "Japan", "latitude": 35.6762, "longitude": 139.6503}]
    }

    mock_weather_resp = MagicMock()
    mock_weather_resp.json.return_value = {
        "current": {
            "temperature_2m": 18.5,
            "apparent_temperature": 17.8,
            "relative_humidity_2m": 55,
            "precipitation": 0.0,
            "wind_speed_10m": 12.3,
        }
    }

    with patch("requests.get", side_effect=[mock_geo_resp, mock_weather_resp]):
        res = get_weather.invoke({"location": "Tokyo"})
        assert "Tokyo, Japan" in res
        assert "Temperature: 18.5°C" in res
        assert "Feels like: 17.8°C" in res
        assert "Humidity: 55%" in res
        assert "Precipitation: 0.0 mm" in res
        assert "Wind speed: 12.3 km/h" in res


def test_weather_unknown_and_empty_location():
    """Verify unknown location and empty location are handled safely."""
    # Empty
    assert "Please provide a valid location name" in get_weather.invoke({"location": "   "})

    # Unknown location from geocoding
    mock_geo_resp = MagicMock()
    mock_geo_resp.json.return_value = {"results": []}
    with patch("requests.get", return_value=mock_geo_resp):
        res = get_weather.invoke({"location": "AtlantisXYZ"})
        assert "Could not find the location: AtlantisXYZ" in res


# =====================================================================
# 6. Tavily Search Tool Tests
# =====================================================================

def test_tavily_search_success(monkeypatch):
    """Verify Tavily search formats search result titles, URLs, and snippets."""
    monkeypatch.setenv("TAVILY_API_KEY", "tvly-mock-key")

    mock_client = MagicMock()
    mock_client.search.return_value = {
        "results": [
            {
                "title": "LangGraph Documentation",
                "url": "https://langchain-ai.github.io/langgraph/",
                "content": "LangGraph is a library for building stateful multi-actor applications.",
            }
        ]
    }

    with patch("app.tools.tavily_search.TavilyClient", return_value=mock_client):
        res = tavily_search.invoke({"query": "LangGraph tutorial"})
        assert "### Result 1" in res
        assert "LangGraph Documentation" in res
        assert "https://langchain-ai.github.io/langgraph/" in res
        assert "LangGraph is a library" in res


def test_tavily_search_missing_key_and_empty_query(monkeypatch):
    """Verify missing key and empty queries produce clear messages."""
    assert "Search query cannot be empty" in tavily_search.invoke({"query": "  "})

    monkeypatch.delenv("TAVILY_API_KEY", raising=False)
    res = tavily_search.invoke({"query": "What's new in AI?"})
    assert "Tavily API key is missing" in res


# =====================================================================
# 7. Resend Email Tool & Confirmation Enforcement Tests
# =====================================================================

def test_send_email_blocked_without_explicit_confirmation():
    """Verify that email sending is strictly BLOCKED if the user has not confirmed."""
    with patch("resend.Emails.send") as mock_resend:
        # User message is an initial request, not a confirmation of a reviewed draft
        state = {
            "messages": [
                HumanMessage(content="Send an email to boss@company.com saying I will be late.")
            ]
        }
        res = send_email.invoke(
            {"to": "boss@company.com", "subject": "Late", "body": "I will be late."},
            state=state,
        )

        assert "Email sending was blocked: Explicit user confirmation is required" in res
        mock_resend.assert_not_called()


def test_send_email_succeeds_with_explicit_user_confirmation(monkeypatch):
    """Verify email is sent after explicit user confirmation following a reviewed draft."""
    monkeypatch.setenv("RESEND_API_KEY", "re_mock_key")
    monkeypatch.setenv("RESEND_FROM_EMAIL", "bot@agenticrag.com")

    with patch("resend.Emails.send") as mock_resend:
        mock_resend.return_value = {"id": "email_xyz123"}

        state = {
            "messages": [
                HumanMessage(content="Send an email to boss@company.com about the project."),
                AIMessage(content="Here is the draft:\nRecipient: boss@company.com\nSubject: Project Update\nBody: All done.\n\nPlease confirm to send."),
                HumanMessage(content="Yes, please send it!"),
            ]
        }

        res = send_email.invoke(
            {"to": "boss@company.com", "subject": "Project Update", "body": "All done."},
            state=state,
        )

        assert "Email accepted by Resend for boss@company.com" in res
        assert "email_xyz123" in res
        mock_resend.assert_called_once()
        sent_call = mock_resend.call_args[0][0]
        assert sent_call["to"] == ["boss@company.com"]
        assert sent_call["subject"] == "Project Update"
        assert "<p>All done.</p>" in sent_call["html"]


def test_send_email_handles_missing_configuration_and_invalid_inputs(monkeypatch):
    """Verify configuration errors and invalid email inputs return proper errors."""
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("RESEND_FROM_EMAIL", raising=False)

    # Valid confirmation provided
    state = {"tool_approval": True}

    res_missing_config = send_email.invoke(
        {"to": "test@example.com", "subject": "Hello", "body": "World"},
        state=state,
    )
    assert "Email configuration is incomplete" in res_missing_config

    monkeypatch.setenv("RESEND_API_KEY", "re_123")
    monkeypatch.setenv("RESEND_FROM_EMAIL", "onboarding@resend.dev")

    # Invalid recipient
    res_invalid_to = send_email.invoke(
        {"to": "not-an-email", "subject": "Hello", "body": "World"},
        state=state,
    )
    assert "Please provide a valid recipient email address" in res_invalid_to


# =====================================================================
# 8. Agent Routing Tests
# =====================================================================

def test_routing_youtube_transcript_vs_notes():
    """Verify that requests for transcripts route to Youtube_Transcript, while notes route to Youtube_Notes."""
    url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"

    # Transcript queries
    assert is_youtube_transcript_question(f"Can you give me the transcript of {url}")
    assert is_youtube_transcript_question(f"Extract captions from {url}")
    assert not is_youtube_notes_question(f"Extract captions from {url}")

    # Notes queries
    assert is_youtube_notes_question(f"Generate study notes from {url}")
    assert is_youtube_notes_question(f"Create a summary and PDF for {url}")
    assert not is_youtube_transcript_question(f"Create a summary and PDF for {url}")


def test_routing_rag_vs_general_knowledge():
    """Verify document-specific queries trigger RAG, while general knowledge queries do not."""
    # Document queries -> RAG
    assert is_document_specific_question("What does my resume say about Python?")
    assert is_document_specific_question("Summarize my uploaded PDF document.")
    assert is_document_specific_question("Find the standard working hours in my files.")

    # General knowledge -> Direct response without RAG
    assert not is_document_specific_question("What is the difference between a list and a tuple in Python?")
    assert not is_document_specific_question("How does quicksort work?")
    assert not is_document_specific_question("What is the capital of France?")
