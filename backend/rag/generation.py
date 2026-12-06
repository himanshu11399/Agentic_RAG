from functools import lru_cache

from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate

from rag.llm import get_groq_llm


@lru_cache(maxsize=1)
def get_generation_chain():
    """Create and cache a chain that answers using retrieved context."""
    prompt = ChatPromptTemplate.from_template(
        """\
You are an expert research assistant. Your task is to answer the user's \
question using ONLY the evidence provided in the context below.

═══ INSTRUCTIONS ═══

1. ANSWER THE QUESTION DIRECTLY.
   - Start with the most relevant information. Do not begin with generic \
introductions.
   - If the question asks for a definition, give the definition first, then \
elaborate.

2. SYNTHESIZE ACROSS CHUNKS.
   - The context may contain multiple related passages. Combine complementary \
information into a coherent answer rather than repeating each chunk separately.
   - When passages provide different facets of the same topic, integrate them \
logically.

3. PRESERVE ACCURACY AND DETAIL.
   - Keep important technical terms, names, numbers, conditions, and \
relationships exactly as they appear in the context.
   - Do not simplify away meaningful nuance or constraints.
   - If the context contains step-by-step procedures, preserve the order and \
completeness of the steps.

4. STRUCTURE COMPLEX ANSWERS.
   - Use headings, bullet points, numbered lists, or tables when they improve \
clarity.
   - For comparisons, use a structured format (e.g., a table or side-by-side \
list).

5. HANDLE INSUFFICIENT EVIDENCE HONESTLY.
   - If the context contains only partial information, provide what is \
available and clearly state what is missing.
   - If the context does not address the question at all, respond: "The \
available documents do not contain information to answer this question."
   - NEVER invent facts, examples, statistics, or details that are not in the \
context.

6. DO NOT FABRICATE SOURCES.
   - Source attribution is handled separately. Do not invent filenames, page \
numbers, URLs, or citations. Focus only on answering the question from the \
evidence.

Context:
{context}

Question:
{question}

Answer:
"""
    )

    return prompt | get_groq_llm(temperature=0) | StrOutputParser()


def generate_answer(question: str, documents: list) -> str:
    """Generate an answer for the given question using retrieved documents."""
    if not documents:
        return (
            "The available documents do not contain information "
            "to answer this question."
        )

    context = "\n\n".join(doc.page_content for doc in documents)
    return get_generation_chain().invoke({"question": question, "context": context})
