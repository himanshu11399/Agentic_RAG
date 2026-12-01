from app.db.repository import(
    get_conversation_source,
    update_conversation_source_status,
)

# pyrefly: ignore[missing-import]
from rag.vector_store import add_document_to_conversation_index
# pyrefly: ignore[missing-import]
from rag.youtube_ingestion import load_youtube_transcript
# pyrefly: ignore[missing-import]
from rag.pdf_ingestion import load_pdf_documents

def process_youtube_source(
    user_id:str,
    conversation_id:str,
    source_id:str,
)->dict:
    source=get_conversation_source(
        user_id=user_id,
        conversation_id=conversation_id,
        source_id=source_id,
    )

    if source is None:
        raise ValueError("Source not found")
    if source["source_type"] != "youtube":
        raise ValueError("This source is not a YouTube video")
    if not source["source_url"]:
        raise ValueError("Youtube URL is missing")

    update_conversation_source_status(
        user_id, conversation_id, source_id, "processing"
    )

    try:
        chunks = load_youtube_transcript(
            url=source["source_url"],
            source_id=source_id,
            conversation_id=conversation_id,
        )

        chunk_count = add_document_to_conversation_index(
            conversation_id=conversation_id,
            source_id=source_id,
            documents=chunks,
        )

        update_conversation_source_status(
            user_id, conversation_id, source_id, "ready"
        )

        return {
            "status": "ready",
            "chunk_count": chunk_count,
            "source_id": source_id,
        }
    except Exception as exc:
        update_conversation_source_status(
            user_id,
            conversation_id,
            source_id,
            "failed",
            error_message=str(exc)[:1000],
        )

        return {
            "status":"failed",
            "error":str(exc),
            "source_id":source_id,
        }    

def process_pdf_source(
    user_id: str,
    conversation_id: str,
    source_id: str,
    file_path: str,
) -> dict:
    source = get_conversation_source(
        user_id=user_id,
        conversation_id=conversation_id,
        source_id=source_id,
    )

    if source is None:
        raise ValueError("Source not found")

    if source["source_type"] != "pdf":
        raise ValueError("This source is not a PDF")

    update_conversation_source_status(
        user_id, conversation_id, source_id, "processing"
    )

    try:
        chunks = load_pdf_documents(
            file_path=file_path,
            source_id=source_id,
            conversation_id=conversation_id,
        )

        chunk_count = add_document_to_conversation_index(
            conversation_id=conversation_id,
            source_id=source_id,
            documents=chunks,
        )

        update_conversation_source_status(
            user_id, conversation_id, source_id, "ready"
        )

        return {
            "status": "ready",
            "chunk_count": chunk_count,
            "source_id": source_id,
        }

    except Exception as exc:
        update_conversation_source_status(
            user_id,
            conversation_id,
            source_id,
            "failed",
            error_message=str(exc)[:1000],
        )

        return {
            "status": "failed",
            "error": str(exc),
            "source_id": source_id,
        }

        