from typing import Literal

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

evaluation_prompt = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            """\
You are a grounding evaluator. Your task is to determine whether a \
generated answer is factually supported by the provided context.

═══ LABELS ═══

Return exactly one label:

- "supported": Every factual claim in the answer is backed by the context. \
Minor rephrasing or reasonable inference from the context is acceptable, \
but no new facts are introduced.

- "unsupported": The answer contains one or more factual claims that are \
NOT present in or inferable from the context. This includes invented \
details, statistics, names, dates, or examples that the context does not \
contain.

- "abstained": The answer explicitly states that the documents do not \
contain enough information to answer, or that it cannot answer based on \
the available evidence. This is a VALID response and should be labeled \
"abstained", not "unsupported".

═══ RULES ═══
- Judge ONLY against the provided context. Do not use your own knowledge.
- Structural elements (headings, bullet points, formatting) are not factual \
claims and should be ignored during evaluation.
- If the answer contains BOTH supported and unsupported claims, return \
"unsupported".
- Return exactly one word: supported, unsupported, or abstained.""",
        ),
        (
            "human",
            """\
Question:
{question}

Context:
{context}

Generated answer:
{answer}

Label:""",
        ),
    ]
)

evaluation_chain = evaluation_prompt | llm | StrOutputParser()

def evaluate_grounding(
    question: str,
    context: str,
    answer: str,
) -> Literal["supported","unsupported","abstained"]:
    """Evaluate if the answer is grounded in the context."""
    
    abstention_phrases = (
        "couldn't find enough relevant information",
        "could not find enough relevant information",
        "not enough information in the provided context",
        "cannot answer from the provided context",
        "don't have enough information",
        "do not contain information to answer",
        "available documents do not contain",
    )

    normalized_answer = answer.strip().lower()

    if any(phrase in normalized_answer for phrase in abstention_phrases):
        return "abstained"

    result=evaluation_chain.invoke({
        "question":question,
        "context":context,
        "answer":answer
    })
    
    label=result.strip().lower()

    if label=="supported":
        return "supported"
    elif label=="abstained":
        return "abstained"    
    
    # Treat unexpected output conservatively.
    return "unsupported"
