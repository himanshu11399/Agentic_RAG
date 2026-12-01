import threading
import time
from unittest.mock import MagicMock, patch

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser

from app.core.config import Setting
from app.core.groq_key_manager import (
    FallbackChatGroq,
    GroqAllKeysExhaustedError,
    GroqKeyManager,
    is_auth_error,
    is_rate_limit_error,
    is_temporary_server_error,
    mask_key,
    reset_groq_key_manager,
)


class DummyRateLimitException(Exception):
    def __init__(self, message="rate_limit_exceeded: limit reached", status_code=429):
        super().__init__(message)
        self.status_code = status_code


class DummyAuthException(Exception):
    def __init__(self, message="Invalid API Key provided", status_code=401):
        super().__init__(message)
        self.status_code = status_code


# =====================================================================
# 1. Initialization & Configuration Tests
# =====================================================================

def test_mask_key():
    assert mask_key("") == "<empty>"
    assert mask_key(None) == "<empty>"
    assert mask_key("short") == "***"
    assert mask_key("gsk_1234567890abcdef") == "gsk_...cdef"


def test_groq_key_manager_initialization():
    keys = ["key-alpha", "key-beta", "key-gamma"]
    manager = GroqKeyManager(keys=keys)
    assert manager.key_count == 3
    assert set(manager.active_keys) == set(keys)


def test_groq_key_manager_deduplicates_and_ignores_empty():
    keys = ["key-alpha", "", "  ", "key-alpha", "key-beta", None]
    manager = GroqKeyManager(keys=[k for k in keys if k is not None])
    assert manager.key_count == 2
    assert manager.active_keys == ["key-alpha", "key-beta"]


def test_groq_key_manager_works_with_single_or_two_keys():
    single = GroqKeyManager(keys=["key-one"])
    assert single.key_count == 1

    double = GroqKeyManager(keys=["key-one", "key-two"])
    assert double.key_count == 2


def test_groq_key_manager_raises_if_no_keys():
    with pytest.raises(ValueError, match="No valid Groq API keys provided"):
        GroqKeyManager(keys=[])


def test_setting_precedence_and_validation(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY_1", "key-1")
    monkeypatch.setenv("GROQ_API_KEY_2", "key-2")
    monkeypatch.setenv("GROQ_API_KEY_3", "")
    monkeypatch.setenv("GROQ_API_KEY", "legacy-key")
    monkeypatch.setenv("GROQ_MODEL", "llama-3.3-70b-versatile")

    s = Setting()
    assert s.groq_api_keys == ["key-1", "key-2", "legacy-key"]
    s.validate_settings()
    assert s.GROQ_API_KEY == "key-1"


def test_setting_backward_compatibility_single_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY_1", raising=False)
    monkeypatch.delenv("GROQ_API_KEY_2", raising=False)
    monkeypatch.delenv("GROQ_API_KEY_3", raising=False)
    monkeypatch.setenv("GROQ_API_KEY", "only-legacy-key")
    monkeypatch.setenv("GROQ_MODEL", "llama-3.3-70b-versatile")

    s = Setting()
    assert s.groq_api_keys == ["only-legacy-key"]
    s.validate_settings()
    assert s.GROQ_API_KEY == "only-legacy-key"


# =====================================================================
# 2. Key Rotation & Thread-Safety Tests
# =====================================================================

def test_round_robin_rotation():
    manager = GroqKeyManager(keys=["key-1", "key-2", "key-3"])
    selected = [manager.get_available_key() for _ in range(6)]
    assert selected == ["key-1", "key-2", "key-3", "key-1", "key-2", "key-3"]


def test_concurrent_rotation_thread_safety():
    manager = GroqKeyManager(keys=["key-1", "key-2", "key-3"])
    results = []

    def worker():
        for _ in range(20):
            k = manager.get_available_key()
            results.append(k)

    threads = [threading.Thread(target=worker) for _ in range(5)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert len(results) == 100
    # Every key should have been distributed evenly
    assert results.count("key-1") >= 30
    assert results.count("key-2") >= 30
    assert results.count("key-3") >= 30


# =====================================================================
# 3. Error Classification & Cooldown Tests
# =====================================================================

def test_is_rate_limit_error_detection():
    # Status code 429
    is_rl, _ = is_rate_limit_error(DummyRateLimitException())
    assert is_rl is True

    # Text indicator with retry-after
    exc_text = Exception("Rate limit exceeded: please try again in 15.5s.")
    is_rl, retry_after = is_rate_limit_error(exc_text)
    assert is_rl is True
    assert retry_after == 15.5

    # Non rate limit
    is_rl, _ = is_rate_limit_error(ValueError("Bad parameter"))
    assert is_rl is False


def test_is_auth_error_detection():
    assert is_auth_error(DummyAuthException()) is True
    assert is_auth_error(Exception("Invalid API key provided")) is True
    assert is_auth_error(ValueError("Other error")) is False


def test_is_temporary_server_error_detection():
    class Dummy503(Exception):
        status_code = 503

    assert is_temporary_server_error(Dummy503()) is True
    assert is_temporary_server_error(Exception("Service Unavailable: 503")) is True
    assert is_temporary_server_error(ValueError("Normal error")) is False


def test_rate_limited_key_skipped_until_cooldown_expires():
    manager = GroqKeyManager(keys=["key-1", "key-2", "key-3"], default_cooldown=0.2)

    # Mark key-1 rate limited
    manager.mark_rate_limited("key-1", cooldown=0.2)

    # Next requests should cycle through only key-2 and key-3
    assert manager.get_available_key() == "key-2"
    assert manager.get_available_key() == "key-3"
    assert manager.get_available_key() == "key-2"

    # Wait for cooldown to expire
    time.sleep(0.25)

    # Now key-1 should be available again
    assert "key-1" in [manager.get_available_key() for _ in range(3)]


# =====================================================================
# 4. Fallback Execution Tests
# =====================================================================

def test_execute_with_fallback_recovers_on_next_key():
    manager = GroqKeyManager(keys=["key-1", "key-2", "key-3"])
    attempts = []

    def mock_operation(key: str):
        attempts.append(key)
        if key == "key-1":
            raise DummyRateLimitException("429 Too Many Requests")
        return f"success_with_{key}"

    result = manager.execute_with_fallback(mock_operation)

    assert result == "success_with_key-2"
    assert attempts == ["key-1", "key-2"]

    # Key-1 should be in cooldown, key-2 recorded success
    summary = {s["masked_key"]: s for s in manager.get_status_summary()}
    assert summary[mask_key("key-1")]["is_available"] is False
    assert summary[mask_key("key-2")]["success_count"] == 1


def test_execute_with_fallback_all_keys_exhausted():
    manager = GroqKeyManager(keys=["key-1", "key-2", "key-3"], default_cooldown=10.0)

    def fail_all(key: str):
        raise DummyRateLimitException(f"Quota exceeded for {key}")

    with pytest.raises(GroqAllKeysExhaustedError) as exc_info:
        manager.execute_with_fallback(fail_all)

    err = str(exc_info.value)
    assert "All 3 Groq API keys" in err
    assert "rate-limited" in err or "exhausted" in err
    # Confirm secret keys are not leaked in error message
    assert "key-1" not in err
    assert "key-2" not in err
    assert "key-3" not in err


def test_execute_with_fallback_sanitizes_raw_keys_in_exceptions():
    secret_key = "gsk_supersecret123456789"
    manager = GroqKeyManager(keys=[secret_key])

    def op_with_secret_leak(key: str):
        raise ValueError(f"Failed with key {key} because prompt was invalid")

    with pytest.raises(ValueError) as exc_info:
        manager.execute_with_fallback(op_with_secret_leak)

    err = str(exc_info.value)
    assert secret_key not in err
    assert mask_key(secret_key) in err


# =====================================================================
# 5. FallbackChatGroq & LangChain Integration Tests
# =====================================================================

def test_fallback_chat_groq_invoke_with_automatic_fallback():
    manager = GroqKeyManager(keys=["key-1", "key-2"])
    model = FallbackChatGroq(model_name="llama-3.3-70b-versatile", key_manager=manager)

    call_records = []

    def fake_invoke(key: str, prompt: str):
        call_records.append(key)
        if key == "key-1":
            raise DummyRateLimitException("429 rate limit exceeded")
        return AIMessage(content="Generated answer from healthy key")

    with patch.object(
        FallbackChatGroq,
        "_build_underlying_model",
    ) as mock_builder:
        mock_model_1 = MagicMock()
        mock_model_1.invoke.side_effect = DummyRateLimitException("429 rate limit")

        mock_model_2 = MagicMock()
        mock_model_2.invoke.return_value = AIMessage(content="Generated answer from healthy key")

        mock_builder.side_effect = lambda key: mock_model_1 if key == "key-1" else mock_model_2

        response = model.invoke([HumanMessage(content="Hello")])

        assert isinstance(response, AIMessage)
        assert response.content == "Generated answer from healthy key"
        assert mock_model_1.invoke.called
        assert mock_model_2.invoke.called


def test_fallback_chat_groq_bind_tools():
    manager = GroqKeyManager(keys=["key-1"])
    model = FallbackChatGroq(model_name="llama-3.3-70b-versatile", key_manager=manager)

    bound = model.bind_tools([lambda x: x], tool_choice="auto")
    assert bound.bound_tools is not None
    assert bound.tool_kwargs == {"tool_choice": "auto"}
