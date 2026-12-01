
import os
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[2]

load_dotenv(PROJECT_ROOT / ".env")

STORAGE_ROOT = Path(os.getenv("RAG_STORAGE_DIR", str(PROJECT_ROOT / "data"))).resolve()
DATA_DIR = STORAGE_ROOT / "documents"
VECTOR_STORE_DIR = STORAGE_ROOT / "index"
CONVERSATION_INDEX_DIR = STORAGE_ROOT / "conversation_indexes"

# Local embedding model
EMBEDDING_MODEL = "sentence-transformers/all-MiniLM-L6-v2"

# Chunking
CHUNK_SIZE = 500
CHUNK_OVERLAP = 100

# Retrieval
TOP_K = 4

# Groq LLM configuration (supports GROQ_API_KEY_1..3 with GROQ_API_KEY fallback)
GROQ_API_KEY_1 = os.getenv("GROQ_API_KEY_1", "").strip()
GROQ_API_KEY_2 = os.getenv("GROQ_API_KEY_2", "").strip()
GROQ_API_KEY_3 = os.getenv("GROQ_API_KEY_3", "").strip()
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile").strip()

if not GROQ_API_KEY:
    GROQ_API_KEY = GROQ_API_KEY_1 or GROQ_API_KEY_2 or GROQ_API_KEY_3

if not GROQ_API_KEY:
    raise ValueError("At least one Groq API key is missing from .env (GROQ_API_KEY_1, GROQ_API_KEY_2, GROQ_API_KEY_3, or GROQ_API_KEY)")

