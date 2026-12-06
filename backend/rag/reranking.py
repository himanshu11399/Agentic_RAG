from __future__ import annotations

from functools import lru_cache
from typing import Any

from langchain_core.documents import Document

from rag.config import (
    EMBEDDING_MAX_RETRIES,
    JINA_RERANK_MODEL,
    validate_jina_config,
)
from rag.jina_client import (
    JinaAPIError,
    build_jina_http_client,
    post_jina_with_retry,
)

JINA_RERANK_URL = "https://api.jina.ai/v1/rerank"
RERANKER_MODEL = JINA_RERANK_MODEL


class JinaReranker:
    """Hosted reranker client backed by Jina AI's ``/v1/rerank`` API."""

    def __init__(
        self,
        api_key: str,
        model: str = JINA_RERANK_MODEL,
        max_retries: int = EMBEDDING_MAX_RETRIES,
        timeout: float = 30.0,
        api_url: str = JINA_RERANK_URL,
    ) -> None:
        if not api_key or not api_key.strip():
            raise ValueError("JINA_API_KEY is required for JinaReranker.")
        if not model or not model.strip():
            raise ValueError("JINA_RERANK_MODEL must be a non-empty string.")
        if max_retries < 0:
            raise ValueError("max_retries must be non-negative.")

        self._api_key = api_key.strip()
        self.model = model.strip()
        self.max_retries = max_retries
        self.api_url = api_url
        self._client = build_jina_http_client(self._api_key, timeout=timeout)

    def close(self) -> None:
        """Close the underlying HTTP connection pool."""
        self._client.close()

    def rerank(
        self,
        query: str,
        texts: list[str],
        top_n: int = 4,
    ) -> list[tuple[int, float]]:
        """
        Rank ``texts`` against ``query`` and return ``(original_index, score)``
        tuples sorted by descending relevance score.
        """
        if not texts or not query or not query.strip() or top_n <= 0:
            return []

        effective_top_n = min(top_n, len(texts))
        payload: dict[str, Any] = {
            "model": self.model,
            "query": query,
            "documents": texts,
            "top_n": effective_top_n,
            "return_documents": False,
        }

        body = post_jina_with_retry(
            client=self._client,
            api_url=self.api_url,
            payload=payload,
            max_retries=self.max_retries,
            service_name="Jina Rerank API",
        )

        results = body.get("results")
        if not isinstance(results, list):
            raise JinaAPIError("Unexpected Jina Rerank API response format.")

        ranked: list[tuple[int, float]] = []
        for item in results:
            idx = item.get("index")
            score = item.get("relevance_score")
            if (
                not isinstance(idx, int)
                or idx < 0
                or idx >= len(texts)
                or score is None
            ):
                raise JinaAPIError("Invalid result entry in Jina Rerank API response.")
            ranked.append((idx, float(score)))

        ranked.sort(key=lambda pair: pair[1], reverse=True)
        return ranked[:effective_top_n]


@lru_cache(maxsize=1)
def get_reranker() -> JinaReranker:
    """Create and cache the hosted Jina AI reranker client."""
    api_key = validate_jina_config()
    return JinaReranker(
        api_key=api_key,
        model=JINA_RERANK_MODEL,
        max_retries=EMBEDDING_MAX_RETRIES,
    )


def rerank_documents(
    question: str,
    documents: list[Document],
    reranker: JinaReranker,
    top_n: int = 4,
) -> list[Document]:
    """
    Score candidate documents against the question via Jina Rerank API
    and return the highest-scoring documents with preserved metadata.
    """
    if not documents or not question or not question.strip() or top_n <= 0:
        return []

    texts = [doc.page_content for doc in documents]
    ranked_indices = reranker.rerank(query=question, texts=texts, top_n=top_n)

    result: list[Document] = []
    for idx, score in ranked_indices:
        doc = documents[idx]
        result.append(
            Document(
                page_content=doc.page_content,
                metadata={
                    **doc.metadata,
                    "rerank_score": float(score),
                },
            )
        )

    return result
