from functools import lru_cache

from langchain_core.documents import Document
from sentence_transformers import CrossEncoder

RERANKER_MODEL = "cross-encoder/ms-marco-MiniLM-L-6-v2"


@lru_cache(maxsize=1)
def get_reranker() -> CrossEncoder:
    """Load and cache the cross-encoder reranker on CPU."""
    return CrossEncoder(
        RERANKER_MODEL,
        device="cpu",
    )


def rerank_documents(
    question: str,
    documents: list[Document],
    reranker: CrossEncoder,
    top_n: int = 4,
) -> list[Document]:
    """
    Score each question-document pair and return the
    highest-scoring documents.
    """
    if not documents or not question or not question.strip() or top_n <= 0:
        return []

    pairs = [(question, doc.page_content) for doc in documents]
    scores = reranker.predict(pairs)

    ranked = sorted(
        zip(documents, scores),
        key=lambda item: float(item[1]),
        reverse=True,
    )

    result: list[Document] = []
    for doc, score in ranked[:top_n]:
        ranked_doc = Document(
            page_content=doc.page_content,
            metadata={
                **doc.metadata,
                "rerank_score": float(score),
            },
        )
        result.append(ranked_doc)

    return result
