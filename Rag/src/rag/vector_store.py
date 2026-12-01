from langchain_community.vectorstores import FAISS
from langchain_huggingface import HuggingFaceEmbeddings

from rag.config import EMBEDDING_MODEL, VECTOR_STORE_DIR
from rag.ingestion import ingest_documents

import hashlib
from pathlib import Path
from langchain_core.documents import Document


def get_embeddings():
    """Initialize the local embedding model."""

    return HuggingFaceEmbeddings(
        model_name=EMBEDDING_MODEL,
        model_kwargs={"device": "cpu"},
        encode_kwargs={"normalize_embeddings": True},
    )

def create_vector_store():
    """Ingest documents, embed chunks, and build a FAISS index."""
    chunks = ingest_documents()
    if not chunks:
        raise ValueError(
            "No document chunks found. Add files to data/documents."
        )
    embeddings = get_embeddings()

    vector_store = FAISS.from_documents(
        documents=chunks,
        embedding=embeddings,
    )

    VECTOR_STORE_DIR.mkdir(parents=True, exist_ok=True)
    vector_store.save_local(str(VECTOR_STORE_DIR))

    print(f"FAISS index saved to: {VECTOR_STORE_DIR}")
    print(f"Indexed {len(chunks)} chunks")

    return vector_store

def load_vector_store():
    """Load an existing local FAISS index."""
    if not (VECTOR_STORE_DIR / "index.faiss").exists():
        raise FileNotFoundError(
            "FAISS index not found. Run create_vector_store() first."
        )

    embeddings = get_embeddings()
    
    # Only load an index you created and trust.
    return FAISS.load_local(
        str(VECTOR_STORE_DIR),
        embeddings,
        allow_dangerous_deserialization=True,
    )

def get_retriever(vector_store, top_k: int = 4):
    """Return a LangChain retriever."""
    return vector_store.as_retriever(
        search_type="similarity",
        search_kwargs={"k": top_k},
    )   

def get_conversation_index_dir(conversation_id: str) -> Path:
    """Return an isolated index directory for a conversation."""
    from rag.config import CONVERSATION_INDEX_DIR 

    # Hash the ID so it cannot be used for path traversal
    safe_id = hashlib.sha256(
        conversation_id.encode("utf-8")
    ).hexdigest()

    return CONVERSATION_INDEX_DIR / safe_id

def get_conversation_vector_store(conversation_id:str):
    """Load an existing conversation-specific FAISS index."""
    index_dir=get_conversation_index_dir(conversation_id)

    if not (index_dir / "index.faiss").exists():
        return None
    
    return FAISS.load_local(
        str(index_dir),
        get_embeddings(),
        allow_dangerous_deserialization=True,
    )


def add_document_to_conversation_index(
    conversation_id:str,
    source_id:str,
    documents:list[Document],
):
    """Add source chunks to the conversation-specific FAISS index."""
    if not documents:
        raise ValueError("No document chunks were provided")

    index_dir=get_conversation_index_dir(conversation_id)
    
    # Enforce trusted metadata rather than trusting incoming documents.
    for document in documents:
        document.metadata["conversation_id"]=conversation_id
        document.metadata["source_id"]=source_id

    index_dir.mkdir(parents=True,exist_ok=True) 
    existing_store=get_conversation_vector_store(conversation_id)

    if existing_store is None:
        vector_store=FAISS.from_documents(
            documents=documents,
            embedding=get_embeddings(),
        )
    else:
        vector_store=existing_store
        vector_store.add_documents(documents)    

    vector_store.save_local(str(index_dir))   
    return len(documents)

def search_conversation_documents(
    conversation_id:str,
    question:str,
    top_k:int=10,
    source_ids:list[str] | None =None,
):
    """"Search only the requested conversation's index"""
    vector_store=get_conversation_vector_store(conversation_id)

    if vector_store is None:
        return []

    filter_dict={"conversation_id":conversation_id}

    if source_ids:
        filter_dict["source_id"]=lambda value:value in source_ids

    return vector_store.similarity_search(
        question,
        k=top_k,
        filter=filter_dict,
    )    


if __name__=="__main__":
    create_vector_store()