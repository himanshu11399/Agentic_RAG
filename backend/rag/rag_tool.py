from functools import lru_cache
import logging

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool

from rag.graph import build_rag_graph

logger = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def get_rag_app():
    """Compile the RAG graph once and reuse it."""
    return build_rag_graph()


@tool
def rag_tool(question: str, config: RunnableConfig) -> dict:
    """Search the user's indexed sources and return an evidence-based answer.

    Sources include uploaded PDFs, ingested text files, and processed YouTube
    transcripts that have been indexed for the current conversation or globally.

    Call this tool when the user's question requires information from their
    private documents rather than general knowledge. Formulate `question` as
    a clear, self-contained search query with pronouns and references already
    resolved using conversation context.

    Returns a dict with:
      - "answer": the generated answer grounded in retrieved evidence.
      - "sources": list of source references (filenames, page numbers, or URLs).
      - "answer_verdict": "supported", "unsupported", or "abstained".
    """
    try:
        app = get_rag_app()

        conversation_id = (
            config.get("configurable", {}).get("conversation_id")
            if config
            else None
        )
        initial_state = {
            "question": question,
            "documents": [],
            "answer": "",
            "context_relevance": "not_relevant",
            "rewrite_question_retry_count": 0,
            "answer_verdict": "unsupported",
            "answer_retry_count": 0,
            "conversation_id": conversation_id,
        }

        result = app.invoke(initial_state)

        sources = []
        for doc in result.get("documents", []):
            source = doc.metadata.get("source", "unknown")
            page = doc.metadata.get("page")

            if page is not None:
                sources.append(f"{source}, page {page + 1}")
            else:
                sources.append(source)

        return {
            "answer": result.get("answer", ""),
            "sources": list(dict.fromkeys(sources)),
            "answer_verdict": result.get("answer_verdict", "unsupported"),
        }
    except Exception as exc:
        logger.exception("RAG retrieval failed for question")
        return {
            "answer": f"Retrieval failed for indexed sources: {exc}",
            "sources": [],
            "answer_verdict": "abstained",
        }
