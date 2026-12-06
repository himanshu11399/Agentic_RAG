from functools import lru_cache
from typing import Literal

from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate

from rag.llm import get_groq_llm

_GRADER_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            """\
You are a retrieval-quality grader. Your task is to decide whether the \
retrieved documents contain information that can help answer the user's \
question.

═══ GRADING CRITERIA ═══

Return "relevant" if ANY of the following are true:
- The documents contain a direct answer to the question.
- The documents contain partial information that contributes toward \
answering the question (e.g., definitions, related facts, background \
context that would help form a complete answer).
- The documents discuss the same topic, entities, or concepts as the \
question, even if the exact answer is not explicitly stated.

Return "not_relevant" ONLY if:
- The documents are entirely unrelated to the question's topic.
- The documents share no meaningful overlap with the question's subject, \
entities, or intent.

═══ RULES ═══
- Do NOT answer the question. Evaluate only whether the documents are useful.
- When in doubt, prefer "relevant" — it is better to attempt an answer \
with partial evidence than to discard useful context.
- Return exactly one word: relevant OR not_relevant""",
        ),
        (
            "human",
            """\
Question:
{question}

Retrieved documents:
{context}""",
        ),
    ]
)


@lru_cache(maxsize=1)
def get_grader_chain():
    """Build and cache the context relevance grading chain."""
    return _GRADER_PROMPT | get_groq_llm(temperature=0) | StrOutputParser()


def grade_retrieved_context(
    question: str,
    documents: list,
) -> Literal["relevant", "not_relevant"]:
    """Evaluate whether retrieved documents are relevant to the question."""
    if not documents:
        return "not_relevant"

    context = "\n\n".join(doc.page_content for doc in documents)
    result = get_grader_chain().invoke({"question": question, "context": context})
    normalized = result.strip().lower()

    if normalized == "relevant":
        return "relevant"

    return "not_relevant"
