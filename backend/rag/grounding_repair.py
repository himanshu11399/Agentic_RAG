from functools import lru_cache

from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate

from rag.llm import get_groq_llm

_REPAIR_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            """\
You are a factual-accuracy repair specialist. A previous answer to the \
user's question was flagged as containing claims not supported by the \
provided context. Your job is to produce a corrected version.

═══ INSTRUCTIONS ═══

1. PRESERVE correct parts: If portions of the previous answer ARE supported \
by the context, keep them. Do not discard accurate information.

2. REMOVE or REPLACE unsupported claims: Any factual claim, statistic, \
example, or detail in the previous answer that is NOT supported by the \
context must be either:
   - Replaced with the correct information from the context, OR
   - Removed entirely if no replacement exists in the context.

3. DO NOT ADD new unsupported information: Use only the provided context. \
Do not introduce new facts from outside knowledge.

4. MAINTAIN quality: Keep the answer well-structured, clear, and directly \
responsive to the question. Do not degrade readability while fixing accuracy.

5. ABSTAIN if necessary: If the context does not contain enough information \
to answer the question at all, respond with:
"The available documents do not contain information to answer this question."

Do not guess. Do not pad the answer with filler.""",
        ),
        (
            "human",
            """\
Question:
{question}

Context (source of truth):
{context}

Previous answer (contains unsupported claims):
{previous_answer}

Write a corrected answer:""",
        ),
    ]
)


@lru_cache(maxsize=1)
def get_repair_chain():
    """Build and cache the grounding-repair chain."""
    return _REPAIR_PROMPT | get_groq_llm(temperature=0) | StrOutputParser()


def repair_answer(question: str, context: str, previous_answer: str) -> str:
    """Repair an unsupported answer using only the retrieved context."""
    return (
        get_repair_chain()
        .invoke(
            {
                "question": question,
                "context": context,
                "previous_answer": previous_answer or "",
            }
        )
        .strip()
    )
