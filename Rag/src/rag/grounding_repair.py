from langchain_groq import ChatGroq
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser

from rag.config import GROQ_API_KEY, GROQ_MODEL

try:
    from app.core.groq_key_manager import get_groq_chat_model
    repair_llm = get_groq_chat_model(model=GROQ_MODEL, temperature=0)
except Exception:
    repair_llm = ChatGroq(
        api_key=GROQ_API_KEY,
        model=GROQ_MODEL,
        temperature=0,
    )

repair_prompt = ChatPromptTemplate.from_messages(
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
repair_chain = repair_prompt | repair_llm | StrOutputParser()
