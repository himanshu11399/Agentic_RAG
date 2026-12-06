from __future__ import annotations

from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import logging
import math
import random
import time
from typing import Any

import httpx
from langchain_core.embeddings import Embeddings

logger = logging.getLogger(__name__)

JINA_EMBEDDINGS_URL = "https://api.jina.ai/v1/embeddings"
_RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}
_MAX_BACKOFF_SECONDS = 60.0


class JinaAPIError(RuntimeError):
    """Error raised when Jina Embeddings API fails."""

    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


def _parse_retry_after(header_value: str | None) -> float | None:
    """Parse numeric seconds or an HTTP-date Retry-After header."""
    if not header_value or not header_value.strip():
        return None

    raw = header_value.strip()
    try:
        seconds = float(raw)
        if math.isfinite(seconds) and seconds >= 0:
            return min(120.0, max(0.5, seconds))
        return None
    except ValueError:
        pass

    try:
        retry_dt = parsedate_to_datetime(raw)
        if retry_dt.tzinfo is None:
            retry_dt = retry_dt.replace(tzinfo=timezone.utc)
        delta = (retry_dt - datetime.now(timezone.utc)).total_seconds()
        if math.isfinite(delta):
            return min(120.0, max(0.5, delta))
    except (TypeError, ValueError):
        return None

    return None


def _compute_backoff_delay(attempt: int, retry_after: float | None = None) -> float:
    """Return Retry-After duration if available, else exponential backoff with jitter."""
    if retry_after is not None:
        return retry_after

    base = min(_MAX_BACKOFF_SECONDS, 2.0**attempt)
    jitter = random.uniform(0.0, 0.5 * base)
    return base + jitter


class JinaEmbeddings(Embeddings):
    """
    LangChain-compatible embeddings client for the Jina AI Embeddings API.

    Uses task-specific LoRA adapters for asymmetric retrieval:
    - ``retrieval.passage`` for document/chunk indexing
    - ``retrieval.query`` for user search queries

    Supports sequential batching, inter-batch rate-limit delays, Retry-After
    handling, and exponential backoff with jitter on HTTP 429 / 5xx / network errors.
    """

    def __init__(
        self,
        api_key: str,
        model: str = "jina-embeddings-v5-text-small",
        dimensions: int = 1024,
        normalized: bool = True,
        batch_size: int = 16,
        batch_delay: float = 2.0,
        timeout: float = 60.0,
        max_retries: int = 5,
        api_url: str = JINA_EMBEDDINGS_URL,
    ) -> None:
        if not api_key or not api_key.strip():
            raise ValueError("JINA_API_KEY is required for JinaEmbeddings.")
        if not model or not model.strip():
            raise ValueError("JINA_EMBEDDING_MODEL must be a non-empty string.")
        if dimensions <= 0:
            raise ValueError("JINA_EMBEDDING_DIMENSIONS must be a positive integer.")
        if batch_size <= 0:
            raise ValueError("EMBEDDING_BATCH_SIZE must be a positive integer.")
        if batch_delay < 0:
            raise ValueError("EMBEDDING_BATCH_DELAY must be non-negative.")
        if max_retries < 0:
            raise ValueError("EMBEDDING_MAX_RETRIES must be non-negative.")

        self._api_key = api_key.strip()
        self.model = model.strip()
        self.dimensions = dimensions
        self.normalized = normalized
        self.batch_size = batch_size
        self.batch_delay = batch_delay
        self.max_retries = max_retries
        self.api_url = api_url
        self._client = httpx.Client(
            timeout=timeout,
            headers={
                "Authorization": f"Bearer {self._api_key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )

    def close(self) -> None:
        """Close the underlying HTTP connection pool."""
        self._client.close()

    def _post_with_retry(self, payload: dict[str, Any]) -> dict[str, Any]:
        last_error: Exception | None = None

        for attempt in range(self.max_retries + 1):
            try:
                response = self._client.post(self.api_url, json=payload)

                if response.status_code == 200:
                    return response.json()

                error_detail = self._extract_error_detail(response)

                # Never retry authentication (401/403) or invalid-request (400/422) errors.
                if response.status_code not in _RETRYABLE_STATUS_CODES:
                    raise JinaAPIError(
                        f"Jina Embeddings API error (HTTP {response.status_code}): {error_detail}",
                        status_code=response.status_code,
                    )

                if attempt >= self.max_retries:
                    raise JinaAPIError(
                        f"Jina Embeddings API error (HTTP {response.status_code}) "
                        f"after {self.max_retries + 1} attempts: {error_detail}",
                        status_code=response.status_code,
                    )

                retry_after = _parse_retry_after(
                    response.headers.get("Retry-After")
                    or response.headers.get("retry-after")
                )
                delay = _compute_backoff_delay(attempt, retry_after=retry_after)
                logger.warning(
                    "Jina API returned HTTP %d (attempt %d/%d); retrying in %.2fs.",
                    response.status_code,
                    attempt + 1,
                    self.max_retries + 1,
                    delay,
                )
                time.sleep(delay)

            except httpx.TransportError as exc:
                last_error = exc
                if attempt >= self.max_retries:
                    raise JinaAPIError(
                        f"Jina Embeddings API transport failure after "
                        f"{self.max_retries + 1} attempts: {type(exc).__name__}"
                    ) from exc

                delay = _compute_backoff_delay(attempt)
                logger.warning(
                    "Jina API transport error (%s, attempt %d/%d); retrying in %.2fs.",
                    type(exc).__name__,
                    attempt + 1,
                    self.max_retries + 1,
                    delay,
                )
                time.sleep(delay)

        raise JinaAPIError(f"Jina Embeddings API request failed: {last_error}")

    @staticmethod
    def _extract_error_detail(response: httpx.Response) -> str:
        try:
            body = response.json()
            detail = body.get("detail") or body.get("message") or body.get("error")
            if detail:
                return str(detail)[:500]
        except Exception:
            pass
        return (response.text or "Unknown error")[:500]

    def _embed_batch(self, texts: list[str], task: str) -> list[list[float]]:
        if not texts:
            return []

        payload: dict[str, Any] = {
            "model": self.model,
            "task": task,
            "dimensions": self.dimensions,
            "normalized": self.normalized,
            "input": texts,
        }

        body = self._post_with_retry(payload)
        data = body.get("data")
        if not isinstance(data, list) or len(data) != len(texts):
            raise JinaAPIError(
                "Unexpected Jina Embeddings API response format or embedding count mismatch."
            )

        sorted_items = sorted(data, key=lambda item: item.get("index", 0))
        embeddings: list[list[float]] = []
        for item in sorted_items:
            vector = item.get("embedding")
            if not isinstance(vector, list) or len(vector) != self.dimensions:
                actual_len = len(vector) if isinstance(vector, list) else None
                raise JinaAPIError(
                    f"Jina embedding dimension mismatch: expected {self.dimensions}, got {actual_len}."
                )
            embeddings.append(vector)

        return embeddings

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        """
        Embed document passages sequentially in rate-limit-aware batches using
        Jina's ``retrieval.passage`` task adapter.
        """
        if not texts:
            return []

        total_chunks = len(texts)
        total_batches = math.ceil(total_chunks / self.batch_size)
        all_embeddings: list[list[float]] = []

        for batch_index, start in enumerate(range(0, total_chunks, self.batch_size)):
            batch = texts[start : start + self.batch_size]
            all_embeddings.extend(self._embed_batch(batch, task="retrieval.passage"))

            completed = len(all_embeddings)
            remaining = total_chunks - completed
            if total_batches > 1:
                logger.info(
                    "Embedded batch %d/%d (%d/%d chunks completed, %d remaining).",
                    batch_index + 1,
                    total_batches,
                    completed,
                    total_chunks,
                    remaining,
                )

            if batch_index < total_batches - 1 and self.batch_delay > 0:
                time.sleep(self.batch_delay)

        return all_embeddings

    def embed_query(self, text: str) -> list[float]:
        """Embed a search query using Jina's ``retrieval.query`` task adapter."""
        result = self._embed_batch([text], task="retrieval.query")
        return result[0]
