from unittest.mock import MagicMock, patch

from langchain_core.messages import AIMessage, HumanMessage
import pytest

from app.agent import graph as agent_graph
from app.core.groq_key_manager import FallbackChatGroq, GroqAllKeysExhaustedError


def test_get_chat_model_uses_groq_as_primary():
    model = agent_graph.get_chat_model()
    assert isinstance(model, FallbackChatGroq)


def test_chatbot_node_uses_groq_first_without_calling_meta(monkeypatch):
    mock_groq_bound = MagicMock()
    mock_groq_bound.invoke.return_value = AIMessage(content="Groq response")

    mock_groq = MagicMock()
    mock_groq.bind_tools.return_value = mock_groq_bound

    monkeypatch.setattr(agent_graph, "llm", mock_groq)

    with patch.object(agent_graph, "get_meta_fallback_model") as mock_meta_factory:
        result = agent_graph.Chatbot_node({"messages": [HumanMessage(content="Hello")]})

    assert result["messages"][0].content == "Groq response"
    mock_groq.bind_tools.assert_called_once()
    mock_meta_factory.assert_not_called()


def test_chatbot_node_switches_to_meta_when_groq_rate_limited(monkeypatch):
    mock_groq_bound = MagicMock()
    mock_groq_bound.invoke.side_effect = GroqAllKeysExhaustedError(
        "All keys rate limited", wait_time=15.0, total_keys=3
    )
    mock_groq = MagicMock()
    mock_groq.bind_tools.return_value = mock_groq_bound

    mock_meta_bound = MagicMock()
    mock_meta_bound.invoke.return_value = AIMessage(content="Meta fallback response")
    mock_meta = MagicMock()
    mock_meta.bind_tools.return_value = mock_meta_bound

    monkeypatch.setattr(agent_graph, "llm", mock_groq)
    monkeypatch.setattr(agent_graph, "get_meta_fallback_model", lambda: mock_meta)

    result = agent_graph.Chatbot_node(
        {"messages": [HumanMessage(content="Summarize my PDF resume")]}
    )

    assert result["messages"][0].content == "Meta fallback response"
    # Groq receives named 'rag_tool' tool_choice; Meta fallback receives tool_choice='auto' (no tool_choice arg).
    assert mock_groq.bind_tools.call_args.kwargs == {"tool_choice": "rag_tool"}
    assert mock_meta.bind_tools.call_args.kwargs == {}


def test_chatbot_node_reraises_groq_error_if_meta_fallback_fails(monkeypatch):
    groq_err = GroqAllKeysExhaustedError("All keys rate limited", wait_time=10.0, total_keys=3)
    mock_groq_bound = MagicMock()
    mock_groq_bound.invoke.side_effect = groq_err
    mock_groq = MagicMock()
    mock_groq.bind_tools.return_value = mock_groq_bound

    mock_meta_bound = MagicMock()
    mock_meta_bound.invoke.side_effect = RuntimeError("404 model not found")
    mock_meta = MagicMock()
    mock_meta.bind_tools.return_value = mock_meta_bound

    monkeypatch.setattr(agent_graph, "llm", mock_groq)
    monkeypatch.setattr(agent_graph, "get_meta_fallback_model", lambda: mock_meta)

    with pytest.raises(GroqAllKeysExhaustedError):
        agent_graph.Chatbot_node({"messages": [HumanMessage(content="Hello")]})


def test_413_payload_too_large_triggers_meta_without_cooling_groq_keys(monkeypatch):
    from app.core.groq_key_manager import GroqKeyManager

    class Dummy413(Exception):
        status_code = 413

    manager = GroqKeyManager(keys=["key-1", "key-2"])
    with pytest.raises(Dummy413):
        manager.execute_with_fallback(lambda _k: (_ for _ in ()).throw(Dummy413("Payload too large")))

    # All keys remain available for smaller requests (e.g. rag_tool grading/generation).
    assert len(manager.active_keys) == 2

    mock_groq_bound = MagicMock()
    mock_groq_bound.invoke.side_effect = Dummy413("413 Payload Too Large")
    mock_groq = MagicMock()
    mock_groq.bind_tools.return_value = mock_groq_bound

    mock_meta_bound = MagicMock()
    mock_meta_bound.invoke.return_value = AIMessage(content="Meta handled large prompt")
    mock_meta = MagicMock()
    mock_meta.bind_tools.return_value = mock_meta_bound

    monkeypatch.setattr(agent_graph, "llm", mock_groq)
    monkeypatch.setattr(agent_graph, "get_meta_fallback_model", lambda: mock_meta)

    result = agent_graph.Chatbot_node({"messages": [HumanMessage(content="Hello")]})
    assert result["messages"][0].content == "Meta handled large prompt"
