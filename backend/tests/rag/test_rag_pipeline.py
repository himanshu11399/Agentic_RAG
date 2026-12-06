from unittest.mock import MagicMock, patch

from bson import ObjectId
import httpx
from langchain_core.documents import Document
from langchain_core.runnables import RunnableLambda
import pytest

from rag import config
from rag import evaluation
from rag import generation
from rag import graph as rag_graph_module
from rag import hybrid_retrieval
from rag import ingestion
from rag import jina_client
from rag import jina_embeddings
from rag import rag_tool as rag_tool_module
from rag import reranking
from rag import vector_store


def _make_fake_jina_response(texts: list[str], dims: int, status_code: int = 200):
    data = [
        {"index": idx, "embedding": [0.01 * (idx + 1)] * dims}
        for idx in range(len(texts))
    ]
    return httpx.Response(
        status_code=status_code,
        json={"model": config.JINA_EMBEDDING_MODEL, "data": data},
    )


def test_jina_document_and_query_task_types_and_dimensions():
    captured_payloads = []

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        payload = json.loads(request.content.decode("utf-8"))
        captured_payloads.append(payload)
        return _make_fake_jina_response(payload["input"], payload["dimensions"])

    embedder = jina_embeddings.JinaEmbeddings(
        api_key="test-jina-key",
        model="jina-embeddings-v5-text-small",
        dimensions=1024,
        batch_size=2,
    )
    embedder._client = httpx.Client(transport=httpx.MockTransport(handler))

    doc_vecs = embedder.embed_documents(["Doc 1", "Doc 2", "Doc 3"])
    query_vec = embedder.embed_query("Search query")

    assert len(doc_vecs) == 3
    assert all(len(v) == 1024 for v in doc_vecs)
    assert len(query_vec) == 1024

    # Batching splits 3 documents into 2 + 1 with retrieval.passage task.
    assert len(captured_payloads) == 3
    assert captured_payloads[0]["task"] == "retrieval.passage"
    assert captured_payloads[1]["task"] == "retrieval.passage"
    assert captured_payloads[2]["task"] == "retrieval.query"
    assert all(p["dimensions"] == 1024 for p in captured_payloads)
    assert all(p["normalized"] is True for p in captured_payloads)


def test_jina_embeddings_retries_on_rate_limit(monkeypatch):
    attempts = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        if attempts["count"] == 1:
            return httpx.Response(status_code=429, json={"detail": "Rate limited"})
        return _make_fake_jina_response(["ok"], 1024)

    monkeypatch.setattr(jina_client.time, "sleep", lambda _: None)
    embedder = jina_embeddings.JinaEmbeddings(api_key="test-jina-key", max_retries=2)
    embedder._client = httpx.Client(transport=httpx.MockTransport(handler))

    vec = embedder.embed_query("ok")
    assert attempts["count"] == 2
    assert len(vec) == 1024


def test_get_embeddings_caches_jina_instance(monkeypatch):
    vector_store.get_embeddings.cache_clear()
    monkeypatch.setattr(vector_store, "validate_jina_config", lambda: "test-jina-key")

    emb1 = vector_store.get_embeddings()
    emb2 = vector_store.get_embeddings()

    assert emb1 is emb2
    assert isinstance(emb1, jina_embeddings.JinaEmbeddings)
    assert emb1.model == config.JINA_EMBEDDING_MODEL
    assert emb1.dimensions == config.JINA_EMBEDDING_DIMENSIONS
    assert emb1.batch_size == config.EMBEDDING_BATCH_SIZE
    assert emb1.batch_delay == config.EMBEDDING_BATCH_DELAY
    assert emb1.max_retries == config.EMBEDDING_MAX_RETRIES
    vector_store.get_embeddings.cache_clear()


def test_jina_sequential_batching_delay_and_progress_logging(monkeypatch, caplog):
    sleep_calls = []
    monkeypatch.setattr(jina_embeddings.time, "sleep", lambda s: sleep_calls.append(s))

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        payload = json.loads(request.content.decode("utf-8"))
        return _make_fake_jina_response(payload["input"], payload["dimensions"])

    embedder = jina_embeddings.JinaEmbeddings(
        api_key="test-jina-key",
        batch_size=2,
        batch_delay=1.5,
    )
    embedder._client = httpx.Client(transport=httpx.MockTransport(handler))

    with caplog.at_level("INFO"):
        vectors = embedder.embed_documents(["c1", "c2", "c3", "c4", "c5"])

    assert len(vectors) == 5
    # 3 batches (2, 2, 1) -> 2 inter-batch delays, none after the final batch.
    assert sleep_calls == [1.5, 1.5]
    assert "Embedded batch 1/3 (2/5 chunks completed, 3 remaining)." in caplog.text
    assert "Embedded batch 3/3 (5/5 chunks completed, 0 remaining)." in caplog.text


def test_jina_retry_after_header_and_backoff_with_jitter(monkeypatch):
    sleep_calls = []
    monkeypatch.setattr(jina_client.time, "sleep", lambda s: sleep_calls.append(s))
    monkeypatch.setattr(jina_client.random, "uniform", lambda a, b: b * 0.5)

    attempts = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        attempts["count"] += 1
        if attempts["count"] == 1:
            return httpx.Response(
                status_code=429,
                headers={"Retry-After": "4"},
                json={"detail": "Rate limited"},
            )
        if attempts["count"] == 2:
            return httpx.Response(status_code=503, json={"detail": "Service unavailable"})
        if attempts["count"] == 3:
            raise httpx.ConnectError("transient socket error", request=request)
        return _make_fake_jina_response(["ok"], 1024)

    embedder = jina_embeddings.JinaEmbeddings(
        api_key="test-jina-key",
        max_retries=4,
    )
    embedder._client = httpx.Client(transport=httpx.MockTransport(handler))

    vec = embedder.embed_query("ok")
    assert len(vec) == 1024
    assert attempts["count"] == 4
    # Attempt 0: Retry-After=4.0; Attempt 1: 2^1 + jitter(0.5*2*0.5)=2.5; Attempt 2: 2^2 + jitter(0.5*4*0.5)=5.0
    assert sleep_calls == [4.0, 2.5, 5.0]


def test_jina_does_not_retry_auth_or_bad_request_errors(monkeypatch):
    sleep_calls = []
    monkeypatch.setattr(jina_client.time, "sleep", lambda s: sleep_calls.append(s))

    for status_code in (400, 401, 403, 422):
        attempts = {"count": 0}

        def handler(request: httpx.Request, code=status_code, counter=attempts) -> httpx.Response:
            counter["count"] += 1
            return httpx.Response(status_code=code, json={"detail": "Invalid request"})

        embedder = jina_embeddings.JinaEmbeddings(api_key="test-jina-key", max_retries=5)
        embedder._client = httpx.Client(transport=httpx.MockTransport(handler))

        with pytest.raises(jina_embeddings.JinaAPIError) as exc_info:
            embedder.embed_query("ok")

        assert exc_info.value.status_code == status_code
        assert attempts["count"] == 1
        assert sleep_calls == []


def test_mongo_client_connection_reused(monkeypatch):
    mock_client = MagicMock()
    vector_store.get_mongo_client.cache_clear()
    monkeypatch.setattr(
        vector_store,
        "validate_mongodb_config",
        lambda: "mongodb+srv://user:pass@cluster.example.net/",
    )

    with patch("rag.vector_store.MongoClient", return_value=mock_client) as mongo_cls:
        c1 = vector_store.get_mongo_client()
        c2 = vector_store.get_mongo_client()
        assert c1 is c2
        mongo_cls.assert_called_once()
    vector_store.get_mongo_client.cache_clear()


def test_global_document_ingestion_loads_and_splits_handbook():
    chunks = ingestion.ingest_documents()
    assert len(chunks) > 0
    assert all(isinstance(chunk, Document) for chunk in chunks)
    assert all(chunk.page_content.strip() for chunk in chunks)
    assert all("source" in chunk.metadata for chunk in chunks)


def test_create_vector_store_prevents_duplicate_global_ingestion(monkeypatch):
    mock_collection = MagicMock()
    mock_collection.count_documents.return_value = 42

    monkeypatch.setattr(
        vector_store,
        "ingest_documents",
        lambda: [Document(page_content="chunk 1", metadata={"source": "doc.pdf"})],
    )
    monkeypatch.setattr(vector_store, "get_global_collection", lambda: mock_collection)

    with pytest.raises(ValueError, match="already contains 42"):
        vector_store.create_vector_store()


def test_create_vector_store_indexes_chunks_and_checks_index(monkeypatch):
    chunks = [
        Document(page_content="chunk 1", metadata={"source": "doc.pdf"}),
        Document(page_content="chunk 2", metadata={"source": "doc.pdf"}),
    ]
    mock_collection = MagicMock()
    mock_collection.count_documents.return_value = 0
    mock_collection.find.return_value = []
    mock_collection.list_search_indexes.return_value = [
        {
            "name": config.MONGODB_VECTOR_INDEX,
            "latestDefinition": {
                "fields": [
                    {
                        "type": "vector",
                        "path": "embedding",
                        "numDimensions": config.JINA_EMBEDDING_DIMENSIONS,
                    }
                ]
            },
        }
    ]
    mock_vs = MagicMock()

    monkeypatch.setattr(vector_store, "ingest_documents", lambda: chunks)
    monkeypatch.setattr(vector_store, "get_global_collection", lambda: mock_collection)
    monkeypatch.setattr(vector_store, "get_vector_store", lambda col: mock_vs)

    result = vector_store.create_vector_store()
    assert result is mock_vs
    assert mock_vs.add_documents.call_count == 1
    assert mock_vs.add_documents.call_args.args[0] == chunks
    assert mock_vs.add_documents.call_args.kwargs["batch_size"] == 2
    assert len(mock_vs.add_documents.call_args.kwargs["ids"]) == 2


def test_global_semantic_retrieval_and_bm25_hybrid_fusion(monkeypatch):
    doc_a = Document(
        page_content="Work hours are 9 AM to 6 PM.",
        metadata={"source": "handbook.pdf", "page": 1},
    )
    doc_b = Document(
        page_content="Remote work policy allows two days per week.",
        metadata={"source": "handbook.pdf", "page": 2},
    )

    mock_collection = MagicMock()
    mock_collection.find.return_value = [
        {"_id": ObjectId(), "text": doc_a.page_content, "source": "handbook.pdf", "page": 1},
        {"_id": ObjectId(), "text": doc_b.page_content, "source": "handbook.pdf", "page": 2},
    ]

    mock_dense_retriever = MagicMock()
    dense_hit = Document(
        page_content=doc_a.page_content,
        metadata={"_id": "660000000000000000000011", "source": "handbook.pdf", "page": 1},
    )
    mock_dense_retriever.invoke.return_value = [dense_hit]

    mock_vs = MagicMock()
    mock_vs.as_retriever.return_value = mock_dense_retriever

    monkeypatch.setattr(hybrid_retrieval, "get_global_collection", lambda: mock_collection)
    monkeypatch.setattr(hybrid_retrieval, "load_vector_store", lambda: mock_vs)

    dense, bm25 = hybrid_retrieval.build_hybrid_retriever()
    mock_collection.find.assert_called_once_with({}, {"embedding": 0})

    results = hybrid_retrieval.hybrid_search("standard work hours", dense, bm25, top_n=4)
    assert len(results) == 2
    assert results[0].page_content == doc_a.page_content


def test_conversation_vector_store_uses_top_level_conversation_id(monkeypatch):
    mock_collection = MagicMock()
    mock_collection.find_one.return_value = {"_id": ObjectId()}
    mock_vs = MagicMock()

    monkeypatch.setattr(vector_store, "get_conversation_collection", lambda: mock_collection)
    monkeypatch.setattr(vector_store, "get_vector_store", lambda col: mock_vs)

    res = vector_store.get_conversation_vector_store("conv-abc")
    assert res is mock_vs
    mock_collection.find_one.assert_called_once_with(
        {"conversation_id": "conv-abc"},
        {"_id": 1},
    )


def test_conversation_vector_store_returns_none_when_empty(monkeypatch):
    mock_collection = MagicMock()
    mock_collection.find_one.return_value = None
    monkeypatch.setattr(vector_store, "get_conversation_collection", lambda: mock_collection)

    assert vector_store.get_conversation_vector_store("conv-empty") is None


def test_add_document_to_conversation_index_is_idempotent(monkeypatch):
    mock_collection = MagicMock()
    mock_collection.find.return_value = []
    mock_collection.list_search_indexes.return_value = [{"name": config.MONGODB_VECTOR_INDEX}]
    mock_vs = MagicMock()

    monkeypatch.setattr(vector_store, "get_conversation_collection", lambda: mock_collection)
    monkeypatch.setattr(vector_store, "get_vector_store", lambda col: mock_vs)

    input_docs = [
        Document(page_content="Chunk one", metadata={"source": "notes.pdf"}),
        Document(page_content="Chunk two", metadata={"source": "notes.pdf"}),
    ]

    count = vector_store.add_document_to_conversation_index("conv-1", "src-1", input_docs)
    assert count == 2
    assert "conversation_id" not in input_docs[0].metadata

    added_docs = mock_vs.add_documents.call_args.args[0]
    added_ids = mock_vs.add_documents.call_args.kwargs["ids"]
    assert len(added_ids) == 2
    assert all(len(cid) == 24 for cid in added_ids)
    assert added_docs[0].metadata["conversation_id"] == "conv-1"
    assert added_docs[0].metadata["source_id"] == "src-1"

    vector_store.add_document_to_conversation_index("conv-1", "src-1", input_docs[:1])
    second_ids = mock_vs.add_documents.call_args.kwargs["ids"]
    assert second_ids[0] == added_ids[0]
    mock_collection.delete_many.assert_called()


def test_conversation_batch_ingestion_resumes_without_reembedding(monkeypatch, caplog):
    sleep_calls = []
    monkeypatch.setattr(vector_store.time, "sleep", lambda s: sleep_calls.append(s))
    monkeypatch.setattr(vector_store, "EMBEDDING_BATCH_SIZE", 16)
    monkeypatch.setattr(vector_store, "EMBEDDING_BATCH_DELAY", 0.5)

    docs = [
        Document(page_content=f"Chunk {i}", metadata={"source": "large.pdf", "page": i // 2})
        for i in range(35)
    ]

    mock_collection = MagicMock()
    mock_collection.list_search_indexes.return_value = [{"name": config.MONGODB_VECTOR_INDEX}]
    # Simulate first 16 chunks already persisted with valid text and 1024-dim embeddings.
    existing_records = [
        {
            "_id": ObjectId(vector_store._deterministic_chunk_id("conv-large", "src-large", i)),
            "text": f"Chunk {i}",
            "embedding": [0.01] * config.JINA_EMBEDDING_DIMENSIONS,
        }
        for i in range(16)
    ]
    mock_collection.find.return_value = existing_records
    mock_vs = MagicMock()

    monkeypatch.setattr(vector_store, "get_conversation_collection", lambda: mock_collection)
    monkeypatch.setattr(vector_store, "get_vector_store", lambda col: mock_vs)

    with caplog.at_level("INFO"):
        count = vector_store.add_document_to_conversation_index("conv-large", "src-large", docs)

    assert count == 35
    # Only remaining 19 chunks (batches of 16 and 3) should be embedded and inserted.
    assert mock_vs.add_documents.call_count == 2
    batch_1_docs = mock_vs.add_documents.call_args_list[0].args[0]
    batch_2_docs = mock_vs.add_documents.call_args_list[1].args[0]
    assert len(batch_1_docs) == 16
    assert len(batch_2_docs) == 3
    assert [d.metadata["chunk_index"] for d in batch_1_docs] == list(range(16, 32))
    assert [d.metadata["chunk_index"] for d in batch_2_docs] == [32, 33, 34]
    assert sleep_calls == [0.5]
    assert "Skipping 16/35 already-embedded chunks" in caplog.text
    assert "batch 1/2 complete (32/35 chunks processed, 3 remaining)" in caplog.text
    assert "batch 2/2 complete (35/35 chunks processed, 0 remaining)" in caplog.text


def test_search_conversation_documents_applies_source_filter_and_isolation(monkeypatch):
    mock_vs = MagicMock()
    mock_vs.similarity_search.return_value = [
        Document(
            page_content="Filtered chunk",
            metadata={"conversation_id": "conv-1", "source_id": "src-2"},
        )
    ]
    monkeypatch.setattr(vector_store, "get_conversation_vector_store", lambda cid: mock_vs)

    results = vector_store.search_conversation_documents(
        conversation_id="conv-1",
        question="What does src-2 say?",
        top_k=5,
        source_ids=["src-2"],
    )

    assert len(results) == 1
    mock_vs.similarity_search.assert_called_once_with(
        "What does src-2 say?",
        k=5,
        pre_filter={
            "conversation_id": {"$eq": "conv-1"},
            "source_id": {"$in": ["src-2"]},
        },
    )


def test_conversation_hybrid_retriever_enforces_isolation(monkeypatch):
    mock_collection = MagicMock()
    mock_collection.find.return_value = [
        {"_id": ObjectId(), "text": "Leaked text", "conversation_id": "conv-victim", "source_id": "src-x"}
    ]
    monkeypatch.setattr(hybrid_retrieval, "get_conversation_collection", lambda: mock_collection)

    with pytest.raises(ValueError, match="mismatched metadata"):
        hybrid_retrieval.build_conversation_hybrid_retriever("conv-attacker")


def test_jina_reranker_orders_by_score_and_preserves_metadata(monkeypatch):
    captured_payloads = []

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        payload = json.loads(request.content.decode("utf-8"))
        captured_payloads.append(payload)
        return httpx.Response(
            status_code=200,
            json={
                "model": config.JINA_RERANK_MODEL,
                "results": [
                    {"index": 1, "relevance_score": 0.95},
                    {"index": 2, "relevance_score": 0.5},
                ],
            },
        )

    reranker = reranking.JinaReranker(
        api_key="test-jina-key",
        model="jina-reranker-v3",
    )
    reranker._client = httpx.Client(transport=httpx.MockTransport(handler))

    docs = [
        Document(page_content="Low", metadata={"source": "a.pdf"}),
        Document(page_content="High", metadata={"source": "b.pdf"}),
        Document(page_content="Mid", metadata={"source": "c.pdf"}),
    ]

    ranked = reranking.rerank_documents("test query", docs, reranker, top_n=2)
    assert [d.page_content for d in ranked] == ["High", "Mid"]
    assert ranked[0].metadata["rerank_score"] == pytest.approx(0.95)
    assert ranked[0].metadata["source"] == "b.pdf"
    assert captured_payloads[0]["return_documents"] is False
    assert captured_payloads[0]["top_n"] == 2
    assert captured_payloads[0]["documents"] == ["Low", "High", "Mid"]
    assert reranking.rerank_documents("", docs, reranker) == []


def test_get_reranker_caches_jina_instance(monkeypatch):
    reranking.get_reranker.cache_clear()
    monkeypatch.setattr(reranking, "validate_jina_config", lambda: "test-jina-key")

    r1 = reranking.get_reranker()
    r2 = reranking.get_reranker()
    assert r1 is r2
    assert isinstance(r1, reranking.JinaReranker)
    assert r1.model == config.JINA_RERANK_MODEL
    reranking.get_reranker.cache_clear()


def test_groq_generation_and_grounding_evaluation(monkeypatch):
    monkeypatch.setattr(
        generation,
        "get_generation_chain",
        lambda: RunnableLambda(lambda inputs: f"Grounded: {inputs['question']}"),
    )
    docs = [Document(page_content="Working hours are 9 AM to 6 PM.")]
    ans = generation.generate_answer("What are working hours?", docs)
    assert ans == "Grounded: What are working hours?"
    assert "do not contain information" in generation.generate_answer("Q?", [])

    assert (
        evaluation.evaluate_grounding(
            "Q?",
            "Context",
            "The available documents do not contain information to answer this question.",
        )
        == "abstained"
    )

    monkeypatch.setattr(
        evaluation,
        "get_evaluation_chain",
        lambda: RunnableLambda(lambda inputs: "supported"),
    )
    assert evaluation.evaluate_grounding("Q?", "Context", "Some claim.") == "supported"


def test_complete_langgraph_execution_with_rewrite_and_repair(monkeypatch):
    doc = Document(
        page_content="Devnix standard working hours are 9:00 AM to 6:00 PM.",
        metadata={"source": "handbook.pdf", "page": 2},
    )

    mock_dense = MagicMock()
    mock_dense.invoke.return_value = [doc]
    mock_bm25 = MagicMock()
    mock_bm25.invoke.return_value = [doc]
    fake_reranker = MagicMock()
    fake_reranker.rerank.return_value = [(0, 0.99)]

    monkeypatch.setattr(
        rag_graph_module,
        "build_conversation_hybrid_retriever",
        lambda cid: (mock_dense, mock_bm25),
    )
    monkeypatch.setattr(rag_graph_module, "get_reranker", lambda: fake_reranker)

    grade_calls = {"count": 0}

    def fake_grade(question, documents):
        grade_calls["count"] += 1
        return "not_relevant" if grade_calls["count"] == 1 else "relevant"

    monkeypatch.setattr(rag_graph_module, "grade_retrieved_context", fake_grade)
    monkeypatch.setattr(rag_graph_module, "rewrite_query", lambda q: "Devnix standard working hours")
    monkeypatch.setattr(rag_graph_module, "generate_answer", lambda q, docs: "Hours are 9 to 6 and free lunch.")

    eval_calls = {"count": 0}

    def fake_eval(question, context, answer):
        eval_calls["count"] += 1
        return "unsupported" if eval_calls["count"] == 1 else "supported"

    monkeypatch.setattr(rag_graph_module, "evaluate_grounding", fake_eval)
    monkeypatch.setattr(
        rag_graph_module,
        "repair_answer",
        lambda question, context, previous_answer: "Devnix standard working hours are 9:00 AM to 6:00 PM.",
    )

    app = rag_graph_module.build_rag_graph()
    result = app.invoke(
        {
            "question": "hours?",
            "documents": [],
            "answer": "",
            "context_relevance": "not_relevant",
            "rewrite_question_retry_count": 0,
            "answer_verdict": "unsupported",
            "answer_retry_count": 0,
            "conversation_id": "conv-42",
        }
    )

    assert result["rewrite_question_retry_count"] == 1
    assert result["answer_retry_count"] == 1
    assert result["answer_verdict"] == "supported"
    assert "9:00 AM to 6:00 PM" in result["answer"]


def test_rag_tool_passes_valid_initial_state(monkeypatch):
    captured_state = {}

    class FakeApp:
        def invoke(self, state):
            captured_state.update(state)
            return {
                "answer": "Verified answer.",
                "documents": [Document(page_content="text", metadata={"source": "doc.pdf", "page": 0})],
                "answer_verdict": "supported",
            }

    monkeypatch.setattr(rag_tool_module, "get_rag_app", lambda: FakeApp())
    result = rag_tool_module.rag_tool.invoke(
        {"question": "What is the policy?"},
        config={"configurable": {"conversation_id": "conv-99"}},
    )

    assert captured_state["context_relevance"] == "not_relevant"
    assert captured_state["conversation_id"] == "conv-99"
    assert result == {
        "answer": "Verified answer.",
        "sources": ["doc.pdf, page 1"],
        "answer_verdict": "supported",
    }
