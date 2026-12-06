import logging
from typing import Literal, TypedDict

from langchain_core.documents import Document
from langgraph.graph import END, START, StateGraph

from rag.config import TOP_K
from rag.evaluation import evaluate_grounding
from rag.generation import generate_answer
from rag.grading import grade_retrieved_context
from rag.grounding_repair import repair_answer
from rag.hybrid_retrieval import (
    build_conversation_hybrid_retriever,
    build_hybrid_retriever,
    hybrid_search,
)
from rag.query_rewrite import rewrite_query
from rag.reranking import get_reranker, rerank_documents

logger = logging.getLogger(__name__)

MAX_QUESTION_RETRIES = 2
MAX_ANSWER_RETRIES = 2

dense_retriever = None
bm25_retriever = None


def get_global_retrievers():
    """Load global retrievers lazily and reuse them across invocations."""
    global dense_retriever, bm25_retriever

    if dense_retriever is None or bm25_retriever is None:
        dense_retriever, bm25_retriever = build_hybrid_retriever()

    return dense_retriever, bm25_retriever


class RAGState(TypedDict):
    question: str
    documents: list[Document]
    answer: str
    context_relevance: Literal["relevant", "not_relevant"]
    rewrite_question_retry_count: int
    answer_verdict: Literal["supported", "unsupported", "abstained"]
    answer_retry_count: int
    conversation_id: str | None


def retrieve_node(state: RAGState) -> dict:
    conversation_id = state.get("conversation_id")

    if conversation_id and conversation_id.strip():
        try:
            selected_dense_retriever, selected_bm25_retriever = (
                build_conversation_hybrid_retriever(conversation_id)
            )
            logger.debug("Using conversation hybrid retriever for %s", conversation_id)
        except FileNotFoundError:
            # Fall back to the global index when no conversation-specific
            # documents have been indexed for this conversation.
            selected_dense_retriever, selected_bm25_retriever = get_global_retrievers()
            logger.debug(
                "No conversation docs for %s; falling back to global retriever",
                conversation_id,
            )
    else:
        selected_dense_retriever, selected_bm25_retriever = get_global_retrievers()

    candidates = hybrid_search(
        question=state["question"],
        dense_retriever=selected_dense_retriever,
        bm25_retriever=selected_bm25_retriever,
        top_n=20,
    )

    reranker = get_reranker()
    documents = rerank_documents(
        state["question"],
        candidates,
        reranker,
        top_n=TOP_K,
    )

    return {"documents": documents}


def grade_node(state: RAGState) -> dict:
    relevance = grade_retrieved_context(state["question"], state["documents"])
    return {"context_relevance": relevance}


def route_after_grade(state: RAGState) -> str:
    if state["context_relevance"] == "relevant":
        return "generate"
    if state["rewrite_question_retry_count"] < MAX_QUESTION_RETRIES:
        return "rewrite"
    return "no_evidence"


def rewrite_node(state: RAGState) -> dict:
    new_question = rewrite_query(state["question"])
    return {
        "question": new_question,
        "rewrite_question_retry_count": state["rewrite_question_retry_count"] + 1,
    }


def get_context(state: RAGState) -> str:
    return "\n\n".join(doc.page_content for doc in state["documents"])


def generate_node(state: RAGState) -> dict:
    answer = generate_answer(state["question"], state["documents"])
    return {"answer": answer}


def grounding_eval_node(state: RAGState) -> dict:
    verdict = evaluate_grounding(
        state["question"],
        get_context(state),
        state["answer"],
    )
    return {"answer_verdict": verdict}


def route_after_evaluation(state: RAGState) -> str:
    verdict = state.get("answer_verdict")

    # If the answer is verified or an intentional refusal, terminate cleanly.
    if verdict in ("supported", "abstained"):
        return "finish"

    if state["answer_retry_count"] < MAX_ANSWER_RETRIES:
        return "repair_answer"

    return "answer_fallback"


def repair_answer_node(state: RAGState) -> dict:
    previous_answer = state.get("answer", "") or ""
    repaired_answer = repair_answer(
        question=state["question"],
        context=get_context(state),
        previous_answer=previous_answer,
    )

    return {
        "answer": repaired_answer,
        "answer_retry_count": state["answer_retry_count"] + 1,
    }


def answer_fallback(state: RAGState) -> dict:
    return {
        "answer": (
            "I found some relevant documents but could not produce an "
            "answer that is fully supported by the evidence. To help, "
            "try rephrasing your question or asking about a more "
            "specific aspect of the topic."
        ),
        "answer_verdict": "abstained",
    }


def no_evidence(state: RAGState) -> dict:
    return {
        "answer": (
            "The indexed documents do not appear to contain information "
            "relevant to this question. If you believe the answer should "
            "be in your sources, try rephrasing or using different "
            "keywords."
        ),
        "answer_verdict": "abstained",
    }


def build_rag_graph():
    workflow = StateGraph(RAGState)

    workflow.add_node("retrieve", retrieve_node)
    workflow.add_node("grade", grade_node)
    workflow.add_node("rewrite", rewrite_node)
    workflow.add_node("generate", generate_node)
    workflow.add_node("no_evidence", no_evidence)
    workflow.add_node("answer_fallback", answer_fallback)
    workflow.add_node("repair_answer", repair_answer_node)
    workflow.add_node("grounding_eval", grounding_eval_node)

    workflow.add_edge(START, "retrieve")
    workflow.add_edge("retrieve", "grade")
    workflow.add_conditional_edges(
        "grade",
        route_after_grade,
        {
            "generate": "generate",
            "rewrite": "rewrite",
            "no_evidence": "no_evidence",
        },
    )
    workflow.add_edge("rewrite", "retrieve")
    workflow.add_edge("generate", "grounding_eval")
    workflow.add_conditional_edges(
        "grounding_eval",
        route_after_evaluation,
        {
            "finish": END,
            "repair_answer": "repair_answer",
            "answer_fallback": "answer_fallback",
        },
    )
    workflow.add_edge("repair_answer", "grounding_eval")
    workflow.add_edge("answer_fallback", END)
    workflow.add_edge("no_evidence", END)

    return workflow.compile()


if __name__ == "__main__":
    app = build_rag_graph()
    initial_state: RAGState = {
        "question": "What are the standard working hours?",
        "documents": [],
        "answer": "",
        "context_relevance": "not_relevant",
        "rewrite_question_retry_count": 0,
        "answer_verdict": "unsupported",
        "answer_retry_count": 0,
        "conversation_id": None,
    }
    result = app.invoke(initial_state)
    print("\nAnswer:", result["answer"])
    print("Verdict:", result.get("answer_verdict"))
