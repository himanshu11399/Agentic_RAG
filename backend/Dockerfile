# =====================================================================
# Production Dockerfile for Agentic RAG Backend (Python 3.13)
# Note: Build with root context so that both backend and Rag are accessible:
#   docker build -f backend/Dockerfile -t agentic-rag-backend .
# =====================================================================

FROM python:3.13-slim AS runner

# Configure environment settings
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PORT=8000 \
    PYTHONPATH=/app/backend:/app/Rag/src \
    RAG_STORAGE_DIR=/app/Rag/data \
    GENERATED_NOTES_DIR=/app/backend/generated_notes \
    PDF_UPLOAD_DIR=/app/backend/storage/pdfs

WORKDIR /app

# Install system dependencies (curl for health check, build-essential for C extensions)
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies first for optimal Docker layer caching
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

# Copy Rag package and install it
COPY Rag /app/Rag
RUN pip install --no-cache-dir -e /app/Rag

# Copy backend application source
COPY backend /app/backend

# Create a dedicated non-root user and persistent directories
RUN useradd -m -u 10001 appuser && \
    mkdir -p /app/backend/storage/pdfs \
             /app/backend/generated_notes \
             /app/Rag/data/conversation_indexes \
             /app/Rag/data/index \
             /app/Rag/data/documents && \
    chown -R appuser:appuser /app

USER appuser

WORKDIR /app/backend

# Expose backend service port
EXPOSE 8000

# Container Healthcheck using existing /health endpoint
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD curl -f http://localhost:${PORT:-8000}/health || exit 1

# Start FastAPI with Uvicorn, dynamically binding to the platform-provided $PORT
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
