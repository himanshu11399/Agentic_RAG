"""
Shared Groq API Key Manager with automatic rotation, rate-limit cooldown,
and intelligent fallback handling.

Features:
- Supports up to N Groq API keys (configured via GROQ_API_KEY_1, GROQ_API_KEY_2, GROQ_API_KEY_3,
  with backward-compatible GROQ_API_KEY fallback).
- Thread-safe round-robin selection among healthy keys.
- Automatic detection of rate limit (HTTP 429), quota exhaustion, and server errors.
- Automatic cooldown tracking with retry-after parsing.
- Seamless LangChain integration via FallbackChatGroq (a BaseChatModel drop-in replacement).
- Complete secret sanitization (raw keys are never logged, exposed in exceptions, or printed).
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import logging
import re
import threading
import time
from typing import (
    Any,
    Awaitable,
    Callable,
    Optional,
    Sequence,
    TypeVar,
)

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import BaseMessage
from langchain_core.outputs import ChatResult
from langchain_core.runnables import RunnableConfig
from pydantic import ConfigDict, Field

try:
    import groq
    from groq import RateLimitError as GroqRateLimitError
    from groq import APIStatusError as GroqAPIStatusError
    from groq import AuthenticationError as GroqAuthenticationError
except ImportError:
    groq = None
    GroqRateLimitError = None
    GroqAPIStatusError = None
    GroqAuthenticationError = None

try:
    from langchain_groq import ChatGroq
except ImportError:
    ChatGroq = None

logger = logging.getLogger(__name__)

T = TypeVar("T")


def mask_key(key: str | None) -> str:
    """Safely mask a Groq API key for logging without exposing the raw secret."""
    if not key:
        return "<empty>"
    clean = str(key).strip()
    if len(clean) <= 8:
        return "***"
    return f"{clean[:4]}...{clean[-4:]}"


def _extract_retry_after(exc: Exception) -> float | None:
    """Extract retry-after cooldown from response headers, exception attributes, or text."""
    # 1. From response headers
    response = getattr(exc, "response", None)
    if response is not None:
        headers = getattr(response, "headers", None)
        if headers:
            retry_header = headers.get("retry-after") or headers.get("Retry-After")
            if retry_header:
                try:
                    val = float(retry_header)
                    if val > 0:
                        return min(300.0, max(5.0, val))
                except ValueError:
                    pass

    # 2. From exception attribute
    attr_retry = getattr(exc, "retry_after", None)
    if attr_retry is not None:
        try:
            val = float(attr_retry)
            if val > 0:
                return min(300.0, max(5.0, val))
        except (ValueError, TypeError):
            pass

    # 3. Regex parse from error message
    text = str(exc)
    match_s = re.search(r"try again in ([\d\.]+)\s*s", text, re.IGNORECASE)
    if match_s:
        try:
            return min(300.0, max(5.0, float(match_s.group(1))))
        except ValueError:
            pass

    match_m = re.search(r"try again in ([\d\.]+)\s*m", text, re.IGNORECASE)
    if match_m:
        try:
            return min(300.0, max(5.0, float(match_m.group(1)) * 60.0))
        except ValueError:
            pass

    return None


def is_rate_limit_error(exc: Exception | None) -> tuple[bool, float | None]:
    """
    Determine if an exception is a rate limit or quota exhaustion (HTTP 429),
    and extract the retry-after duration if present.
    """
    if exc is None:
        return False, None

    if GroqRateLimitError is not None and isinstance(exc, GroqRateLimitError):
        return True, _extract_retry_after(exc)

    status_code = getattr(exc, "status_code", None)
    if status_code is None:
        response = getattr(exc, "response", None)
        if response is not None:
            status_code = getattr(response, "status_code", None)

    if status_code == 429:
        return True, _extract_retry_after(exc)

    # HTTP 413 indicates a single request exceeded the model's ITPM payload size limit;
    # do not cool down all API keys for smaller requests.
    if status_code == 413:
        return False, None

    err_str = f"{type(exc).__name__}: {str(exc)}".lower()
    rate_limit_indicators = (
        "rate_limit_exceeded",
        "rate limit reached",
        "rate limit exceeded",
        "rate_limit",
        "rate-limit",
        "too many requests",
        "429",
        "tokens per minute",
        "requests per minute",
        "requests per day",
        "tokens per day",
        "quota exceeded",
        "resource has been exhausted",
        "resource_exhausted",
        "tpm limit",
        "rpm limit",
        "rpd limit",
        "tpd limit",
    )

    for indicator in rate_limit_indicators:
        if indicator in err_str:
            return True, _extract_retry_after(exc)

    return False, None


def is_auth_error(exc: Exception | None) -> bool:
    """Determine if an exception indicates invalid/unauthorized API key (401/403)."""
    if exc is None:
        return False
    if GroqAuthenticationError is not None and isinstance(exc, GroqAuthenticationError):
        return True
    status_code = getattr(exc, "status_code", None)
    if status_code is None:
        response = getattr(exc, "response", None)
        if response is not None:
            status_code = getattr(response, "status_code", None)
    if status_code in (401, 403):
        return True
    err_str = str(exc).lower()
    return (
        "invalid api key" in err_str
        or "invalid_api_key" in err_str
        or "unauthorized" in err_str
        or "authentication failed" in err_str
    )


def is_temporary_server_error(exc: Exception | None) -> bool:
    """Determine if an exception is a temporary server outage (500, 502, 503, 504)."""
    if exc is None:
        return False
    status_code = getattr(exc, "status_code", None)
    if status_code is None:
        response = getattr(exc, "response", None)
        if response is not None:
            status_code = getattr(response, "status_code", None)
    if status_code in (500, 502, 503, 504):
        return True
    err_str = str(exc).lower()
    return (
        "service unavailable" in err_str
        or "bad gateway" in err_str
        or "gateway timeout" in err_str
        or "connection reset" in err_str
    )


class GroqAllKeysExhaustedError(RuntimeError):
    """Raised when all configured Groq API keys are rate-limited, disabled, or failed."""

    def __init__(self, message: str, wait_time: float = 0.0, total_keys: int = 0):
        super().__init__(message)
        self.wait_time = wait_time
        self.total_keys = total_keys


@dataclass
class KeyStatus:
    """Represents runtime state for a single Groq API key."""

    key: str
    masked_key: str
    rate_limited_until: float = 0.0
    is_disabled: bool = False
    failure_count: int = 0
    success_count: int = 0
    consecutive_rate_limits: int = 0
    last_used_at: float = 0.0
    last_error: str | None = None

    @property
    def is_available(self) -> bool:
        if self.is_disabled:
            return False
        return time.time() >= self.rate_limited_until

    @property
    def remaining_cooldown(self) -> float:
        return max(0.0, self.rate_limited_until - time.time())


class GroqKeyManager:
    """
    Thread-safe Groq API Key Manager providing:
    - Round-robin key selection among healthy keys.
    - Rate limit (429) cooldown tracking.
    - Automatic fallback and bounded retries.
    - Masking of secrets in logs and exceptions.
    """

    def __init__(
        self,
        keys: list[str] | None = None,
        default_cooldown: float = 60.0,
        default_model: str = "llama-3.3-70b-versatile",
    ):
        if keys is None:
            from app.core.config import settings

            keys = settings.groq_api_keys

        clean_keys = []
        for k in keys:
            if k and str(k).strip():
                clean_k = str(k).strip()
                if clean_k not in clean_keys:
                    clean_keys.append(clean_k)

        if not clean_keys:
            raise ValueError(
                "Cannot initialize GroqKeyManager: No valid Groq API keys provided."
            )

        self._keys: list[KeyStatus] = [
            KeyStatus(key=k, masked_key=mask_key(k)) for k in clean_keys
        ]
        self.default_cooldown = default_cooldown
        self.default_model = default_model
        self._current_index = 0
        self._lock = threading.Lock()
        self._client_cache: dict[tuple, Any] = {}

        logger.info(
            "Initialized GroqKeyManager with %d configured key(s): %s",
            len(self._keys),
            ", ".join(k.masked_key for k in self._keys),
        )

    @property
    def key_count(self) -> int:
        return len(self._keys)

    @property
    def active_keys(self) -> list[str]:
        with self._lock:
            return [k.key for k in self._keys if k.is_available]

    def sanitize_text(self, text: str) -> str:
        """Replace any raw configured key found in text with its masked representation."""
        if not text:
            return text
        sanitized = text
        for k in self._keys:
            if k.key and k.key in sanitized:
                sanitized = sanitized.replace(k.key, k.masked_key)
        return sanitized

    def _sanitize_exception(self, exc: Exception) -> Exception:
        sanitized_msg = self.sanitize_text(str(exc))
        if sanitized_msg != str(exc):
            try:
                return type(exc)(sanitized_msg)
            except Exception:
                return RuntimeError(sanitized_msg)
        return exc

    def get_available_key(self, exclude_keys: set[str] | None = None) -> str | None:
        """
        Select an available key in round-robin order.
        Returns None if all (non-excluded) keys are currently rate-limited or disabled.
        """
        exclude = exclude_keys or set()
        with self._lock:
            now = time.time()
            total = len(self._keys)

            for i in range(total):
                idx = (self._current_index + i) % total
                candidate = self._keys[idx]

                if candidate.key in exclude:
                    continue

                if candidate.is_available:
                    self._current_index = (idx + 1) % total
                    candidate.last_used_at = now
                    return candidate.key

            return None

    def mark_rate_limited(
        self,
        key: str,
        cooldown: float | None = None,
        error: str | None = None,
    ) -> None:
        """Mark a key as temporarily unavailable due to rate limits (HTTP 429)."""
        duration = cooldown if (cooldown and cooldown > 0) else self.default_cooldown
        duration = min(300.0, max(5.0, duration))
        with self._lock:
            for k in self._keys:
                if k.key == key:
                    k.rate_limited_until = time.time() + duration
                    k.consecutive_rate_limits += 1
                    k.failure_count += 1
                    k.last_error = self.sanitize_text(error) if error else "Rate limited"
                    logger.warning(
                        "Groq key %s marked rate-limited for %.1fs (consecutive: %d)",
                        k.masked_key,
                        duration,
                        k.consecutive_rate_limits,
                    )
                    break

    def record_success(self, key: str) -> None:
        """Record successful request for a key and reset consecutive failure counters."""
        with self._lock:
            for k in self._keys:
                if k.key == key:
                    k.success_count += 1
                    k.consecutive_rate_limits = 0
                    k.last_error = None
                    break

    def mark_disabled(self, key: str, error: str | None = None) -> None:
        """Mark an invalid or revoked key as disabled for the session."""
        with self._lock:
            for k in self._keys:
                if k.key == key:
                    k.is_disabled = True
                    k.failure_count += 1
                    k.last_error = self.sanitize_text(error) if error else "Disabled / Invalid"
                    logger.error(
                        "Groq key %s marked disabled: %s",
                        k.masked_key,
                        k.last_error,
                    )
                    break

    def get_min_wait_time(self) -> float:
        """Calculate seconds until the earliest rate-limited key becomes available."""
        with self._lock:
            available_keys = [k for k in self._keys if not k.is_disabled]
            if not available_keys:
                return 60.0
            min_wait = min(k.remaining_cooldown for k in available_keys)
            return max(1.0, min_wait)

    def get_status_summary(self) -> list[dict[str, Any]]:
        """Return a safe status snapshot of all managed keys for monitoring."""
        with self._lock:
            return [
                {
                    "masked_key": k.masked_key,
                    "is_available": k.is_available,
                    "is_disabled": k.is_disabled,
                    "remaining_cooldown_sec": round(k.remaining_cooldown, 1),
                    "success_count": k.success_count,
                    "failure_count": k.failure_count,
                    "consecutive_rate_limits": k.consecutive_rate_limits,
                    "last_error": k.last_error,
                }
                for k in self._keys
            ]

    def get_cached_chatgroq_client(
        self,
        api_key: str,
        model_name: str,
        temperature: float,
        timeout: float | None = None,
        **kwargs: Any,
    ) -> Any:
        """Thread-safe retrieval or instantiation of a ChatGroq client for a specific key."""
        if ChatGroq is None:
            raise ImportError(
                "langchain-groq is required to instantiate ChatGroq clients."
            )
        cache_key = (
            api_key,
            model_name,
            temperature,
            timeout,
            tuple(sorted(kwargs.items())),
        )
        with self._lock:
            if cache_key not in self._client_cache:
                self._client_cache[cache_key] = ChatGroq(
                    model=model_name,
                    api_key=api_key,
                    temperature=temperature,
                    timeout=timeout,
                    max_retries=0,  # KeyManager handles retries across keys
                    **kwargs,
                )
            return self._client_cache[cache_key]

    def execute_with_fallback(
        self,
        operation: Callable[[str], T],
        max_attempts: int | None = None,
    ) -> T:
        """
        Execute an operation with automatic fallback across configured Groq keys.

        - Rotates through available keys.
        - Catches rate limit (HTTP 429) errors, marks affected keys in cooldown, and retries.
        - Catches temporary server errors (500/502/503/504) and retries on alternate key.
        - Sanitizes all exception messages to ensure raw keys are never leaked.
        """
        tried_keys: set[str] = set()
        attempts_allowed = max_attempts or len(self._keys)
        last_error: Exception | None = None

        for attempt in range(1, attempts_allowed + 1):
            key = self.get_available_key(exclude_keys=tried_keys)

            if key is None:
                # All eligible keys are currently rate-limited
                wait_time = self.get_min_wait_time()
                if wait_time <= 1.5:
                    logger.info("Brief key cooldown wait of %.1fs...", wait_time)
                    time.sleep(wait_time)
                    key = self.get_available_key(exclude_keys=tried_keys)

                if key is None:
                    error_msg = (
                        f"All {len(self._keys)} Groq API keys are currently rate-limited or unavailable. "
                        f"Earliest key will recover in approximately {wait_time:.1f} seconds."
                    )
                    logger.error(error_msg)
                    raise GroqAllKeysExhaustedError(
                        error_msg, wait_time=wait_time, total_keys=len(self._keys)
                    )

            tried_keys.add(key)
            masked = mask_key(key)

            try:
                result = operation(key)
                self.record_success(key)
                return result
            except Exception as exc:
                last_error = exc
                is_rl, retry_after = is_rate_limit_error(exc)
                if is_rl:
                    cooldown = retry_after or self.default_cooldown
                    self.mark_rate_limited(key, cooldown=cooldown, error=str(exc))
                    remaining = len(self._keys) - len(tried_keys)
                    logger.warning(
                        "Groq key %s rate-limited (attempt %d/%d). Remaining candidate keys: %d.",
                        masked,
                        attempt,
                        attempts_allowed,
                        remaining,
                    )
                    continue

                if is_auth_error(exc):
                    self.mark_disabled(key, error=str(exc))
                    remaining = len(self._keys) - len(tried_keys)
                    logger.error(
                        "Groq key %s failed authentication (attempt %d/%d). Remaining keys: %d.",
                        masked,
                        attempt,
                        attempts_allowed,
                        remaining,
                    )
                    continue

                if is_temporary_server_error(exc):
                    self.mark_rate_limited(key, cooldown=10.0, error=str(exc))
                    logger.warning(
                        "Groq key %s encountered temporary server error (%s). Retrying next key.",
                        masked,
                        exc,
                    )
                    continue

                # Non-retryable error (e.g. bad user prompt, model validation error)
                sanitized_exc = self._sanitize_exception(exc)
                raise sanitized_exc from exc

        # All attempts exhausted
        wait_time = self.get_min_wait_time()
        final_msg = (
            f"All {len(self._keys)} Groq API keys exhausted after {attempts_allowed} attempts. "
            f"Last error: {self.sanitize_text(str(last_error))}"
        )
        logger.error(final_msg)
        raise GroqAllKeysExhaustedError(
            final_msg, wait_time=wait_time, total_keys=len(self._keys)
        ) from last_error

    async def aexecute_with_fallback(
        self,
        operation: Callable[[str], Awaitable[T]],
        max_attempts: int | None = None,
    ) -> T:
        """Asynchronous version of execute_with_fallback."""
        tried_keys: set[str] = set()
        attempts_allowed = max_attempts or len(self._keys)
        last_error: Exception | None = None

        for attempt in range(1, attempts_allowed + 1):
            key = self.get_available_key(exclude_keys=tried_keys)

            if key is None:
                wait_time = self.get_min_wait_time()
                if wait_time <= 1.5:
                    await asyncio.sleep(wait_time)
                    key = self.get_available_key(exclude_keys=tried_keys)

                if key is None:
                    error_msg = (
                        f"All {len(self._keys)} Groq API keys are currently rate-limited. "
                        f"Earliest recovery in {wait_time:.1f} seconds."
                    )
                    raise GroqAllKeysExhaustedError(
                        error_msg, wait_time=wait_time, total_keys=len(self._keys)
                    )

            tried_keys.add(key)
            masked = mask_key(key)

            try:
                result = await operation(key)
                self.record_success(key)
                return result
            except Exception as exc:
                last_error = exc
                is_rl, retry_after = is_rate_limit_error(exc)
                if is_rl:
                    cooldown = retry_after or self.default_cooldown
                    self.mark_rate_limited(key, cooldown=cooldown, error=str(exc))
                    continue

                if is_auth_error(exc):
                    self.mark_disabled(key, error=str(exc))
                    continue

                if is_temporary_server_error(exc):
                    self.mark_rate_limited(key, cooldown=10.0, error=str(exc))
                    continue

                sanitized_exc = self._sanitize_exception(exc)
                raise sanitized_exc from exc

        wait_time = self.get_min_wait_time()
        final_msg = (
            f"All {len(self._keys)} Groq API keys exhausted after {attempts_allowed} async attempts."
        )
        raise GroqAllKeysExhaustedError(
            final_msg, wait_time=wait_time, total_keys=len(self._keys)
        ) from last_error


class FallbackChatGroq(BaseChatModel):
    """
    Drop-in replacement for LangChain's ChatGroq supporting multi-key rotation
    and automatic rate-limit fallback.
    """

    model_name: str = "llama-3.3-70b-versatile"
    temperature: float = 0.7
    max_retries: int = 0
    timeout: Optional[float] = 60.0
    bound_tools: Optional[list] = None
    tool_kwargs: dict = Field(default_factory=dict)
    extra_kwargs: dict = Field(default_factory=dict)
    key_manager: Any = None

    model_config = ConfigDict(arbitrary_types_allowed=True)

    @property
    def _llm_type(self) -> str:
        return "groq-fallback"

    def _get_manager(self) -> GroqKeyManager:
        return self.key_manager or get_groq_key_manager()

    def _build_underlying_model(self, api_key: str) -> Any:
        manager = self._get_manager()
        base_model = manager.get_cached_chatgroq_client(
            api_key=api_key,
            model_name=self.model_name,
            temperature=self.temperature,
            timeout=self.timeout,
            **self.extra_kwargs,
        )
        if self.bound_tools:
            return base_model.bind_tools(self.bound_tools, **(self.tool_kwargs or {}))
        return base_model

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        def _call(api_key: str) -> ChatResult:
            underlying = self._build_underlying_model(api_key)
            return underlying._generate(
                messages,
                stop=stop,
                run_manager=run_manager,
                **kwargs,
            )

        return self._get_manager().execute_with_fallback(_call)

    async def _agenerate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        async def _acall(api_key: str) -> ChatResult:
            underlying = self._build_underlying_model(api_key)
            return await underlying._agenerate(
                messages,
                stop=stop,
                run_manager=run_manager,
                **kwargs,
            )

        return await self._get_manager().aexecute_with_fallback(_acall)

    def invoke(
        self,
        input: Any,
        config: Optional[RunnableConfig] = None,
        **kwargs: Any,
    ) -> Any:
        def _call(api_key: str) -> Any:
            underlying = self._build_underlying_model(api_key)
            return underlying.invoke(input, config=config, **kwargs)

        return self._get_manager().execute_with_fallback(_call)

    async def ainvoke(
        self,
        input: Any,
        config: Optional[RunnableConfig] = None,
        **kwargs: Any,
    ) -> Any:
        async def _acall(api_key: str) -> Any:
            underlying = self._build_underlying_model(api_key)
            return await underlying.ainvoke(input, config=config, **kwargs)

        return await self._get_manager().aexecute_with_fallback(_acall)

    def bind_tools(
        self,
        tools: Sequence[Any],
        **kwargs: Any,
    ) -> "FallbackChatGroq":
        merged_tools = list(self.bound_tools or []) + list(tools)
        merged_kwargs = {**(self.tool_kwargs or {}), **kwargs}
        return FallbackChatGroq(
            model_name=self.model_name,
            temperature=self.temperature,
            max_retries=self.max_retries,
            timeout=self.timeout,
            key_manager=self.key_manager,
            bound_tools=merged_tools,
            tool_kwargs=merged_kwargs,
            extra_kwargs=self.extra_kwargs,
        )


_global_key_manager: GroqKeyManager | None = None
_global_manager_lock = threading.Lock()


def get_groq_key_manager(keys: list[str] | None = None) -> GroqKeyManager:
    """Get or initialize the shared singleton GroqKeyManager."""
    global _global_key_manager
    with _global_manager_lock:
        if _global_key_manager is None or keys is not None:
            _global_key_manager = GroqKeyManager(keys=keys)
        return _global_key_manager


def reset_groq_key_manager(keys: list[str] | None = None) -> GroqKeyManager:
    """Reset the singleton GroqKeyManager instance (useful for unit testing)."""
    global _global_key_manager
    with _global_manager_lock:
        _global_key_manager = GroqKeyManager(keys=keys)
        return _global_key_manager


def get_groq_chat_model(
    model: str | None = None,
    temperature: float = 0.7,
    timeout: float = 60.0,
    **kwargs: Any,
) -> FallbackChatGroq:
    """
    Factory function returning a FallbackChatGroq instance backed by
    the shared GroqKeyManager.
    """
    from app.core.config import settings

    selected_model = model or settings.GROQ_MODEL
    return FallbackChatGroq(
        model_name=selected_model,
        temperature=temperature,
        timeout=timeout,
        key_manager=get_groq_key_manager(),
        extra_kwargs=kwargs,
    )
