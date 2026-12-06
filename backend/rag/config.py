import os
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[1]

load_dotenv(PROJECT_ROOT / ".env")

# Storage configuration (local source documents for global ingestion)
STORAGE_ROOT = Path(os.getenv("RAG_STORAGE_DIR", str(PROJECT_ROOT / "data"))).resolve()
DATA_DIR = STORAGE_ROOT / "documents"

# Jina AI Embedding Configuration
JINA_API_KEY = os.getenv("JINA_API_KEY", "").strip()
JINA_EMBEDDING_MODEL = os.getenv(
    "JINA_EMBEDDING_MODEL", "jina-embeddings-v5-text-small"
).strip()
JINA_RERANK_MODEL = os.getenv("JINA_RERANK_MODEL", "jina-reranker-v3").strip()

_SUPPORTED_JINA_V5_SMALL_DIMS = {32, 64, 128, 256, 512, 768, 1024}
_raw_dims = os.getenv("JINA_EMBEDDING_DIMENSIONS", "1024").strip()
try:
    JINA_EMBEDDING_DIMENSIONS = int(_raw_dims) if _raw_dims else 1024
except ValueError as exc:
    raise ValueError("JINA_EMBEDDING_DIMENSIONS must be a valid integer") from exc

if JINA_EMBEDDING_DIMENSIONS <= 0:
    raise ValueError("JINA_EMBEDDING_DIMENSIONS must be a positive integer")

if (
    JINA_EMBEDDING_MODEL == "jina-embeddings-v5-text-small"
    and JINA_EMBEDDING_DIMENSIONS not in _SUPPORTED_JINA_V5_SMALL_DIMS
):
    raise ValueError(
        "JINA_EMBEDDING_DIMENSIONS for jina-embeddings-v5-text-small must be one of "
        f"{sorted(_SUPPORTED_JINA_V5_SMALL_DIMS)}"
    )

# Embedding Batch & Rate-Limit Management
_raw_batch_size = os.getenv("EMBEDDING_BATCH_SIZE", "16").strip()
try:
    EMBEDDING_BATCH_SIZE = int(_raw_batch_size) if _raw_batch_size else 16
except ValueError as exc:
    raise ValueError("EMBEDDING_BATCH_SIZE must be a valid integer") from exc
if EMBEDDING_BATCH_SIZE <= 0:
    raise ValueError("EMBEDDING_BATCH_SIZE must be a positive integer")

_raw_batch_delay = os.getenv("EMBEDDING_BATCH_DELAY", "2").strip()
try:
    EMBEDDING_BATCH_DELAY = float(_raw_batch_delay) if _raw_batch_delay else 2.0
except ValueError as exc:
    raise ValueError("EMBEDDING_BATCH_DELAY must be a valid number") from exc
if EMBEDDING_BATCH_DELAY < 0:
    raise ValueError("EMBEDDING_BATCH_DELAY must be non-negative")

_raw_max_retries = os.getenv("EMBEDDING_MAX_RETRIES", "5").strip()
try:
    EMBEDDING_MAX_RETRIES = int(_raw_max_retries) if _raw_max_retries else 5
except ValueError as exc:
    raise ValueError("EMBEDDING_MAX_RETRIES must be a valid integer") from exc
if EMBEDDING_MAX_RETRIES < 0:
    raise ValueError("EMBEDDING_MAX_RETRIES must be non-negative")

# MongoDB Atlas Configuration (versioned Jina collections to avoid mixing vectors)
MONGODB_URI = os.getenv("MONGODB_URI", "").strip()
MONGODB_DATABASE = os.getenv("MONGODB_DATABASE", "rag_database").strip()
MONGODB_GLOBAL_COLLECTION = os.getenv(
    "MONGODB_GLOBAL_COLLECTION", "global_documents_jina"
).strip()
MONGODB_CONVERSATION_COLLECTION = os.getenv(
    "MONGODB_CONVERSATION_COLLECTION", "conversation_documents"
).strip()
MONGODB_VECTOR_INDEX = os.getenv("MONGODB_VECTOR_INDEX", "vector_index").strip()

# Chunking
CHUNK_SIZE = 500
CHUNK_OVERLAP = 100

# Retrieval
TOP_K = 4

# Groq LLM Configuration
GROQ_API_KEY_1 = os.getenv("GROQ_API_KEY_1", "").strip()
GROQ_API_KEY_2 = os.getenv("GROQ_API_KEY_2", "").strip()
GROQ_API_KEY_3 = os.getenv("GROQ_API_KEY_3", "").strip()
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile").strip()

if not GROQ_API_KEY:
    GROQ_API_KEY = GROQ_API_KEY_1 or GROQ_API_KEY_2 or GROQ_API_KEY_3


def validate_groq_config() -> str:
    """Return a configured Groq API key or raise a clear ValueError."""
    if not GROQ_API_KEY:
        raise ValueError("At least one Groq API key is missing from .env")
    return GROQ_API_KEY


def validate_jina_config() -> str:
    """Return the configured Jina AI API key or raise a clear ValueError."""
    if not JINA_API_KEY:
        raise ValueError("JINA_API_KEY is missing from .env")
    return JINA_API_KEY


def validate_mongodb_config() -> str:
    """Return the configured MongoDB URI or raise a clear ValueError."""
    if not MONGODB_URI:
        raise ValueError("MONGODB_URI is missing from .env")
    return MONGODB_URI
