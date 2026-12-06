<h1 align="center">Agentic RAG</h1>

<p align="center">
  <strong>A self-correcting Retrieval-Augmented Generation system that retrieves, grades, generates, and verifies its own answers.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.13-blue?logo=python&logoColor=white" alt="Python"/>
  <img src="https://img.shields.io/badge/LangGraph-Agentic%20Workflow-green" alt="LangGraph"/>
  <img src="https://img.shields.io/badge/LLM-Groq-orange" alt="Groq"/>
  <img src="https://img.shields.io/badge/Vector%20DB-MongoDB%20Atlas-brightgreen?logo=mongodb&logoColor=white" alt="MongoDB Atlas"/>
  <img src="https://img.shields.io/badge/Embeddings-Jina%20AI-purple" alt="Jina AI"/>
  <img src="https://img.shields.io/badge/Chat%20History-PostgreSQL-336791?logo=postgresql&logoColor=white" alt="PostgreSQL"/>
</p>

---

<img width="2048" height="768" alt="Agentic RAG AI Assistant Banner" src="https://github.com/user-attachments/assets/6dd65fb5-8280-40ad-995e-d332bd577ddf" />


## Overview

Standard RAG pipelines are linear: embed the question, fetch the top-k chunks, generate an answer. When retrieval is weak or the model drifts from the source, nothing catches it.

**Agentic RAG** treats retrieval and generation as a **stateful graph with feedback loops**, built on LangGraph. The system rewrites weak queries, fuses multiple retrieval strategies, reranks results, grades whether the retrieved context is actually sufficient, and verifies that the final answer is supported by that context, repairing it when it is not.

The goal is simple: **answers that are grounded in your documents, and a system that knows when it isn't.**

## Key Features

| Capability | What it does |
| --- | --- |
| **Agentic workflow** | LangGraph orchestrates retrieval, grading, generation, and verification as a conditional graph with retry loops. |
| **Query rewriting** | Reformulates the user question to improve retrieval, and re-triggers when retrieved context is judged insufficient. |
| **Hybrid retrieval** | Combines dense semantic search (MongoDB Atlas Vector Search) with sparse keyword search (BM25). |
| **Reciprocal Rank Fusion** | Merges rankings from both retrievers into a single, robust result list. |
| **Cross-encoder reranking** | Re-scores candidates with a Sentence Transformers cross-encoder for higher precision. |
| **Context relevance grading** | An LLM judge decides whether retrieved documents can answer the question before generation starts. |
| **Grounding evaluation** | Checks every generated answer against the retrieved context to detect unsupported claims. |
| **Grounding repair** | Automatically revises answers that fail the grounding check. |
| **Persistent memory** | Stores conversation history in PostgreSQL for multi-turn sessions. |
| **Rate-limit-aware ingestion** | Batches embedding calls with retry and backoff to handle API limits reliably. |

## Architecture

```mermaid
flowchart TD
    A[User Question] --> B[Query Rewriting]
    B --> C[Hybrid Retrieval]
    C --> D[Vector Search]
    C --> E[BM25 Search]
    D --> F[Reciprocal Rank Fusion]
    E --> F
    F --> G[Cross-Encoder Reranking]
    G --> H{Context Relevant?}
    H -->|No| B
    H -->|Yes| I[Answer Generation]
    I --> J{Answer Grounded?}
    J -->|Yes| K[Final Answer]
    J -->|No| L[Grounding Repair]
    L --> K
    K --> M[(PostgreSQL Chat History)]
```

### Pipeline stages

1. **Query rewriting.** The question is rewritten into a retrieval-friendly form.
2. **Hybrid retrieval.** Semantic (vector) and lexical (BM25) searches run side by side, so the system handles both meaning-based and exact-term queries.
3. **Rank fusion.** Reciprocal Rank Fusion combines both result sets without needing to normalize their incompatible score scales.
4. **Reranking.** A cross-encoder scores each query-document pair jointly, pushing the most relevant context to the top.
5. **Relevance grading.** If the context cannot support an answer, the graph loops back to query rewriting instead of generating from weak evidence.
6. **Generation.** The LLM (served via Groq) answers using only the selected context.
7. **Grounding check and repair.** The answer is verified against the context. Unsupported answers are sent through a repair step before being returned.
8. **Persistence.** The exchange is saved to PostgreSQL for conversational continuity.

## Design Decisions

- **Hybrid over pure vector search.** Embeddings capture meaning but can miss exact identifiers, names, and acronyms. BM25 covers that gap.
- **RRF for fusion.** It is rank-based, so it needs no score calibration between retrievers and is difficult to destabilize.
- **Two-stage retrieval.** Fast first-pass retrieval for recall, then a slower cross-encoder for precision on a small candidate set.
- **Gate generation on evidence.** Grading context *before* generation prevents confident answers built on irrelevant documents.
- **Verify after generation.** Grounding evaluation turns hallucination from a silent failure into a detectable, recoverable event.
- **Separation of storage concerns.** Vectors live in MongoDB Atlas; conversational state lives in PostgreSQL.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Language | Python 3.13 |
| Orchestration | LangGraph, LangChain |
| LLM inference | Groq |
| Embeddings | Jina AI |
| Vector store | MongoDB Atlas Vector Search |
| Keyword retrieval | BM25 |
| Rank fusion | Reciprocal Rank Fusion |
| Reranking | Sentence Transformers CrossEncoder |
| Chat history | PostgreSQL |
| Package management | uv |

## Project Structure

```text
Agentic_RAG/
├── src/
│   ├── app/
│   │   └── core/
│   ├── rag/
│   │   ├── config.py             # Central configuration
│   │   ├── ingestion.py          # Chunking and embedding pipeline
│   │   ├── vector_store.py       # MongoDB Atlas vector store
│   │   ├── hybrid_retrieval.py   # Vector + BM25 retrieval and RRF
│   │   ├── reranking.py          # Cross-encoder reranker
│   │   ├── query_rewrite.py      # Query reformulation
│   │   ├── grading.py            # Context relevance grading
│   │   ├── generation.py         # Answer generation
│   │   ├── evaluation.py         # Grounding evaluation
│   │   ├── grounding_repair.py   # Answer repair
│   │   └── graph.py              # LangGraph workflow definition
│   └── main.py
├── data/
├── tests/
├── .env.example
├── pyproject.toml
└── uv.lock
```

## Getting Started

### Prerequisites

- Python 3.13+
- [uv](https://docs.astral.sh/uv/)
- Groq API key
- Jina AI API key
- MongoDB Atlas cluster with a configured Vector Search index
- PostgreSQL database

### Installation

```bash
git clone https://github.com/himanshu11399/Agentic_RAG.git
cd Agentic_RAG
uv sync
```

### Configuration

Copy the example file and fill in your credentials:

```bash
cp .env.example .env
```

```env
# Groq
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=your_groq_model

# Jina AI
JINA_API_KEY=your_jina_api_key

# MongoDB Atlas
MONGODB_URI=your_mongodb_connection_string
MONGODB_DATABASE=your_database_name
MONGODB_COLLECTION=your_collection_name

# PostgreSQL
DATABASE_URL=your_postgresql_connection_string
```

> Never commit your `.env` file or expose API keys.

### Run

```bash
uv run python src/main.py
```

## Tunable Parameters

Key behavior is controlled in `src/rag/config.py`:

| Parameter | Purpose |
| --- | --- |
| `TOP_K` | Number of documents passed to generation |
| `CHUNK_SIZE` | Maximum size of each document chunk |
| `CHUNK_OVERLAP` | Overlap between consecutive chunks |
| Embedding model | Model used to embed documents and queries |
| Groq model | LLM used for rewriting, grading, and generation |

## Roadmap

- [ ] Benchmark retrieval and answer quality on a curated question-answer dataset
- [ ] Multi-query retrieval strategies
- [ ] Streaming responses
- [ ] Production-grade ingestion for more document formats
- [ ] Tracing and observability for each graph node
- [ ] Retrieval caching for lower latency and cost

## Author

**Himanshu Sharma**

[GitHub](https://github.com/himanshu11399) · [LinkedIn](https://www.linkedin.com/in/himanshu-sharma-a80247287/)

---

<p align="center">
  <strong>Built with Python and LangGraph, focused on retrieval you can trust.</strong>
</p>
