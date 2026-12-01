from langchain_groq import ChatGroq
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser

from rag.config import GROQ_API_KEY, GROQ_MODEL

try:
    from app.core.groq_key_manager import get_groq_chat_model
    llm = get_groq_chat_model(model=GROQ_MODEL, temperature=0)
except Exception:
    llm = ChatGroq(
        api_key=GROQ_API_KEY,
        model=GROQ_MODEL,
        temperature=0,
    )

rewrite_prompt = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            """\
You are a search-query optimizer. A user's question failed to retrieve \
useful documents from a knowledge base. Your task is to rewrite the \
question into a better search query that is more likely to match relevant \
documents.

═══ REWRITING RULES ═══

1. PRESERVE the user's original intent and information need exactly.
2. EXPAND abbreviations and acronyms if a full form might match better \
(e.g., "ML" → "machine learning").
3. ADD relevant synonyms or alternative phrasings as part of the query \
when they could improve recall (e.g., "salary" → "compensation or salary").
4. KEEP important technical terms, entity names, and specific constraints \
unchanged.
5. REMOVE conversational filler ("Can you tell me", "I was wondering") \
and focus on the informational core.
6. Make the query SELF-CONTAINED — it must be understandable without any \
conversation history.
7. Do NOT answer the question. Return ONLY the rewritten search query.
8. Return a single rewritten query, not multiple alternatives.""",
        ),
        ("human", "{question}"),
    ]
)

rewrite_chain = rewrite_prompt | llm | StrOutputParser()

def rewrite_query(question: str) -> str:
    """Rewrite a user's question for better retrieval."""
    return rewrite_chain.invoke({"question": question}).strip()