from rag.graph import build_rag_graph


def main():
    app = build_rag_graph()

    question = input("Ask a question about your documents: ")

    result = app.invoke(
        {
            "question": question,
            "documents": [],
            "answer": "",
            "context_relevance": "not_relevant",
            "rewrite_question_retry_count": 0,
            "answer_verdict": "unsupported",
            "answer_retry_count": 0,
            "conversation_id": None,
        }
    )

    print("\nAnswer:")
    print(result["answer"])

    print("\nRetrieved sources:")

    for doc in result["documents"]:
        source = doc.metadata.get("source", "unknown")
        page = doc.metadata.get("page")

        if page is not None:
            print(f"- {source}, page {page + 1}")
        else:
            print(f"- {source}")

    print("\nGrounding verdict:")
    print(result.get("answer_verdict"))

    print("\nTotal retrieved documents:")
    print(len(result["documents"]))


if __name__ == "__main__":
    main()
