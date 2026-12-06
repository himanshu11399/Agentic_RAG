from __future__ import annotations

import logging
import math
import time
from typing import Any

from langchain_core.embeddings import Embeddings

from rag.jina_client import (
    JinaAPIError,
    build_jina_http_client,
    post_jina_with_retry,
)

logger = logging.getLogger(__name__)

JINA_EMBEDDINGS_URL = "https://api.jina.ai/v1/embeddings"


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
        self._client = build_jina_http_client(self._api_key, timeout=timeout)

    def close(self) -> None:
        """Close the underlying HTTP connection pool."""
        self._client.close()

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

        body = post_jina_with_retry(
            client=self._client,
            api_url=self.api_url,
            payload=payload,
            max_retries=self.max_retries,
            service_name="Jina Embeddings API",
        )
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
