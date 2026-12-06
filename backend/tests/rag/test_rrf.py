from langchain_core.documents import Document

from rag.hybrid_retrieval import reciprocal_rank_fusion


def test_reciprocal_rank_fusion_merges_and_deduplicates_across_retrievers():
    dense_d1 = Document(
        page_content="LangGraph supports persistent state using a checkpointer.",
        metadata={"_id": "660000000000000000000001", "source": "langgraph.md"},
    )
    dense_d3 = Document(
        page_content="A checkpointer saves the graph state so a workflow can resume later.",
        metadata={"_id": "660000000000000000000003", "source": "langgraph.md", "score": 0.91},
    )
    dense_d4 = Document(
        page_content="MongoDB Atlas Vector Search retrieves semantically similar documents.",
        metadata={"_id": "660000000000000000000004", "source": "mongodb.md"},
    )

    bm25_d3 = Document(
        page_content="A checkpointer saves the graph state so a workflow can resume later.",
        metadata={"source": "langgraph.md"},
    )
    bm25_d1 = Document(
        page_content="LangGraph supports persistent state using a checkpointer.",
        metadata={"source": "langgraph.md"},
    )
    bm25_d2 = Document(
        page_content="LangChain can split documents into smaller text chunks.",
        metadata={"source": "langchain.md"},
    )

    fused = reciprocal_rank_fusion(
        ranked_lists=[[dense_d4, dense_d3, dense_d1], [bm25_d3, bm25_d1, bm25_d2]],
        k=60,
        top_n=4,
    )

    # D3 appears at rank 2 (dense) and rank 1 (BM25), so it must rank first
    # and must NOT be duplicated despite _id/score metadata differences.
    assert len(fused) == 4
    assert fused[0].page_content == dense_d3.page_content
    contents = [doc.page_content for doc in fused]
    assert len(set(contents)) == 4
