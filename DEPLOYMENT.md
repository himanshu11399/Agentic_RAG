# Deployment Guide: Agentic RAG Application

This guide explains the architecture, local containerization with Docker, and production deployment on Vercel and container hosting.

---

## 1. Actual System Architecture

```
┌────────────────────────────────────────────────────────┐
│             Vercel Global Edge Network                 │
│                                                        │
│  React 19 + TypeScript + Vite Single-Page Application  │
│  - Static CDN caching                                  │
│  - Clerk Authentication UI (@clerk/react)              │
│  - Client-side SPA routing (vercel.json)               │
└───────────────────────────┬────────────────────────────┘
                            │
               HTTPS API    │  Reverse Proxy or
               Requests     │  VITE_API_BASE_URL
                            ▼
┌────────────────────────────────────────────────────────┐
│            Container Runtime (Docker Image)            │
│            FastAPI Backend (Python 3.13)               │
│                                                        │
│  ├── LangGraph Conversational Agent                    │
│  ├── 3-Key Groq Fallback Manager                       │
│  │     (llama-3.3-70b-versatile with rotation & retry) │
│  ├── External Tools:                                   │
│  │     - Tavily Web Search                             │
│  │     - Open-Meteo Weather                            │
│  │     - Resend Email Sender                           │
│  │     - GitHub Repository Ingest (gitingest)          │
│  │     - YouTube Transcripts & Notes (ChatNVIDIA)      │
│  ├── RAG Pipeline (Rag package):                       │
│  │     - SentenceTransformers Embedding Model          │
│  │     - FAISS Vector Store                            │
│  │     - BM25 Hybrid Retrieval + Reranking             │
│  └── Persistent Volumes:                               │
│        - /app/Rag/data (FAISS indexes & metadata)      │
│        - /app/backend/generated_notes (Study PDFs)     │
└──────────────┬──────────────────────────┬──────────────┘
               │                          │
               ▼                          ▼
   ┌───────────────────────┐   ┌───────────────────────┐
   │    Neon PostgreSQL    │   │   External Providers  │
   │  - Conversations      │   │  - Groq (3 API keys)  │
   │  - Messages           │   │  - Clerk JWKS Auth    │
   │  - Source metadata    │   │  - NVIDIA / Tavily    │
   └───────────────────────┘   └───────────────────────┘
```

---

## 2. Vercel Deployment Compatibility Findings

### Why the Frontend Deploys on Vercel
- The React + TypeScript + Vite frontend builds to static HTML/CSS/JS (`frontend/dist`).
- Vercel's global CDN Edge network natively hosts Vite applications with zero cold start, instant SSL, and automatic preview deployments.

### Why the Backend Cannot Run as a Vercel Serverless Function
The backend cannot reliably run inside Vercel Serverless Functions (`@vercel/python` / AWS Lambda) due to fundamental platform limits:
1. **Uncompressed Size Limit (250 MB)**:
   The backend's RAG pipeline uses `sentence-transformers` (which requires PyTorch `torch`), `faiss-cpu`, and HuggingFace dependencies. The PyTorch wheel alone exceeds ~800 MB, and total uncompressed site-packages reach **1.5+ GB**, exceeding Vercel's 250 MB serverless artifact limit.
2. **Ephemeral Stateless Filesystem**:
   Serverless invocations execute in temporary microVMs where the filesystem outside `/tmp` is read-only and `/tmp` is wiped between runs. This application stores FAISS indexes (`index.faiss`) and generated PDF notes on disk. On Vercel Serverless, any document indexed in one request would be lost on the next request.
3. **Execution Duration Timeouts**:
   Vercel Hobby plan serverless functions timeout at **10 seconds** (max 60s). Multi-step LangGraph agent workflows (embedding, reranking, YouTube transcript extraction, query rewriting, and LLM reasoning) frequently take 15–45 seconds, triggering `504 Gateway Timeout`.
4. **Vercel Does Not Run Containers**:
   Vercel is purely serverless and does not accept Dockerfiles or run Docker containers.

### Recommended Production Architecture: "Vercel-First Hybrid"
- **Frontend**: Deployed to **Vercel** (`frontend/`).
- **Backend**: Containerized via **[`backend/Dockerfile`](backend/Dockerfile)** and deployed to a persistent container service (e.g. AWS App Runner / ECS, Google Cloud Run, Railway, or Render) with persistent volume storage for `/app/Rag/data` and `/app/backend/generated_notes`.
- **Database**: **Neon PostgreSQL** (already serverless, cloud-hosted).
- **Communication**: Frontend connects to the backend URL via `VITE_API_BASE_URL` with CORS enabled, or via Vercel rewrites in [`vercel.json`](vercel.json).

---

## 3. Files Created and Modified

| File | Type | Purpose |
|------|------|---------|
| [`backend/Dockerfile`](backend/Dockerfile) | Created | Production Docker image (Python 3.13-slim, non-root `appuser`, health check, dynamic `$PORT`). |
| [`frontend/Dockerfile`](frontend/Dockerfile) | Created | Multi-stage production build (Node 22-alpine + Nginx 1.27-alpine with SPA routing). |
| [`frontend/nginx.conf`](frontend/nginx.conf) | Created | Nginx configuration with SPA routing (`try_files`), security headers, and gzip. |
| [`docker-compose.yml`](docker-compose.yml) | Created | Local orchestration for frontend + backend with named volumes for FAISS and notes persistence. |
| [`vercel.json`](vercel.json) | Created | Root Vercel configuration for building Vite frontend with SPA routing rewrites. |
| [`frontend/vercel.json`](frontend/vercel.json) | Created | Subdirectory Vercel configuration when deploying with root directory set to `frontend`. |
| [`.dockerignore`](.dockerignore) | Created | Root Docker exclusion list preventing local `.venv`, `node_modules`, and `.env` from baking into images. |
| [`backend/.dockerignore`](backend/.dockerignore) | Created | Backend Docker exclusion list. |
| [`frontend/.dockerignore`](frontend/.dockerignore) | Created | Frontend Docker exclusion list. |
| [`frontend/.env.example`](frontend/.env.example) | Created | Template for client-side environment variables. |
| [`backend/requirements.txt`](backend/requirements.txt) | Updated | Clean UTF-8 manifest of all backend and RAG dependencies. |
| [`backend/app/core/config.py`](backend/app/core/config.py) | Updated | Added `CORS_ORIGINS` configuration property and list helper. |
| [`backend/app/main.py`](backend/app/main.py) | Updated | Configured CORS middleware to use `settings.cors_origin_list` instead of hardcoded localhost. |
| [`backend/app/tools/youtube_notes.py`](backend/app/tools/youtube_notes.py) | Updated | Made `OUTPUT_DIR` configurable via `GENERATED_NOTES_DIR` for Docker volume persistence. |
| [`backend/app/api/sources.py`](backend/app/api/sources.py) | Updated | Made `PDF_UPLOAD_DIR` configurable via `PDF_UPLOAD_DIR` environment variable. |
| [`Rag/src/rag/config.py`](Rag/src/rag/config.py) | Updated | Made storage paths configurable via `RAG_STORAGE_DIR`. |
| [`Rag/src/rag/vector_store.py`](Rag/src/rag/vector_store.py) | Updated | Uses `CONVERSATION_INDEX_DIR` from `rag.config`. |
| [`frontend/src/services/chatApi.ts`](frontend/src/services/chatApi.ts) | Updated | Normalized `API_BASE_URL` to strip trailing slashes cleanly. |

---

## 4. Local Testing with Docker and Docker Compose

### Prerequisites
- Docker Desktop for Windows installed and running.

### A. Run Entire Stack with Docker Compose
From the project root:

```powershell
# Build and start all services in detached mode
docker compose up --build -d

# Check service health and status
docker compose ps

# View backend logs
docker compose logs -f backend

# View frontend logs
docker compose logs -f frontend

# Stop services when finished
docker compose down
```

- Frontend is available at: **`http://localhost:3000`**
- Backend API is available at: **`http://localhost:8000`**
- Backend Health Check: **`http://localhost:8000/health`**
- Backend OpenAPI Docs: **`http://localhost:8000/docs`**

### B. Build Individual Docker Images Manually

```powershell
# Build Backend Image (Build from root context so Rag and backend are both accessible)
docker build -f backend/Dockerfile -t agentic-rag-backend .

# Run Backend Image standalone
docker run --rm -p 8000:8000 --env-file backend/.env agentic-rag-backend

# Build Frontend Image
docker build -t agentic-rag-frontend ./frontend

# Run Frontend Image standalone
docker run --rm -p 3000:80 agentic-rag-frontend
```

---

## 5. Deploying the Frontend on Vercel

### Step 1: Connect GitHub Repository to Vercel
1. Log in to [Vercel](https://vercel.com).
2. Click **Add New...** → **Project**.
3. Select your `Agentic_RAG` GitHub repository.

### Step 2: Configure Project Settings
- **Framework Preset**: `Vite`
- **Root Directory**: `frontend` (or leave as `./` with root `vercel.json`)
- **Build Command**: `npm run build`
- **Output Directory**: `dist`

### Step 3: Configure Environment Variables in Vercel
Under **Settings** → **Environment Variables**, configure:

| Variable Name | Environment | Description | Example Value |
|---------------|-------------|-------------|---------------|
| `VITE_CLERK_PUBLISHABLE_KEY` | Production, Preview | Clerk publishable key | `pk_test_...` or `pk_live_...` |
| `VITE_API_BASE_URL` | Production, Preview | HTTPS URL of your deployed backend | `https://your-backend-service.com` |

> [!IMPORTANT]
> Never place private backend secrets (`GROQ_API_KEY`, `DATABASE_URL`, `RESEND_API_KEY`, Clerk Secret Key) in Vercel frontend environment variables. Only variables prefixed with `VITE_` are bundled into the client code.

### Step 4: Click Deploy
Vercel will build the frontend and provide a production domain: `https://<your-project>.vercel.app`.

---

## 6. Configuring Clerk and CORS for Production

### A. Clerk Production Settings
1. Open the [Clerk Dashboard](https://dashboard.clerk.com).
2. Under **Configure** → **Paths**:
   - Authorized Origins: Add your Vercel URL (e.g. `https://your-project.vercel.app`).
   - Redirect URLs: `https://your-project.vercel.app`.
3. If using a Production Clerk Instance, update `VITE_CLERK_PUBLISHABLE_KEY` in Vercel and `CLERK_ISSUER`/`CLERK_JWKS_URL` in the backend.

### B. Backend CORS Configuration
In the backend's environment variables on your container platform, set:

```env
CORS_ORIGINS=http://localhost:5173,http://localhost:3000,https://your-project.vercel.app
```

This instructs [`backend/app/main.py`](backend/app/main.py) to accept cross-origin requests from your Vercel deployment while rejecting unauthorized domains.

---

## 7. How FAISS Indexes and Uploaded Files Persist

- **Conversation Isolation**: Each conversation's index is stored under `<RAG_STORAGE_DIR>/conversation_indexes/<sha256(conversation_id)>/index.faiss`.
- **Uploaded PDFs**: Uploaded files are temporarily saved to `<PDF_UPLOAD_DIR>/<uuid>/`, processed into text chunks and embedded into FAISS, and then immediately deleted from disk (`file_path.unlink()`), keeping storage lean.
- **Persistent Volumes**: When deploying the backend container, mount a persistent volume to:
  - `/app/Rag/data` (stores FAISS vector index files)
  - `/app/backend/generated_notes` (stores generated YouTube notes PDFs for download)
- **Database Metadata**: The Neon PostgreSQL database holds user ownership, conversation records, and document metadata. If a vector index needs to be rebuilt, the metadata remains safely stored in PostgreSQL.

---

## 8. Backend Deployment Environment Variables Checklist

Set these on your container hosting service:

```env
# Multi-Key Groq Configuration
GROQ_API_KEY_1=gsk_...
GROQ_API_KEY_2=gsk_...
GROQ_API_KEY_3=
GROQ_API_KEY=gsk_...
GROQ_MODEL=llama-3.3-70b-versatile

# Clerk JWT Validation
CLERK_ISSUER=https://<your-clerk-instance>.clerk.accounts.dev
CLERK_JWKS_URL=https://<your-clerk-instance>.clerk.accounts.dev/.well-known/jwks.json
CLERK_AUDIENCE=

# Database (Neon PostgreSQL)
DATABASE_URL=postgresql://user:password@ep-host.aws.neon.tech/neondb?sslmode=require

# CORS (Include your Vercel URL)
CORS_ORIGINS=http://localhost:5173,http://localhost:3000,https://your-project.vercel.app

# Tool API Credentials
TAVILY_API_KEY=tvly-...
RESEND_API_KEY=re_...
RESEND_FROM_EMAIL=your-verified-email@domain.com
NVIDIA_API_KEY=nvapi-...

# Storage Paths (Configured to container persistent mount points)
RAG_STORAGE_DIR=/app/Rag/data
GENERATED_NOTES_DIR=/app/backend/generated_notes
PDF_UPLOAD_DIR=/app/backend/storage/pdfs
```

---

## 9. Verification Steps

1. **Verify Backend Health**:
   ```powershell
   curl http://localhost:8000/health
   # Expected response: {"status":"ok"}
   ```
2. **Verify Root Endpoint**:
   ```powershell
   curl http://localhost:8000/
   # Expected response: {"name":"Powerful AI Assistant","version":"1.0.0","status":"running"}
   ```
3. **Verify Frontend Loading**:
   Open `http://localhost:3000` (or your Vercel URL) in a browser. Confirm the dark glassmorphic UI and Clerk authentication screen load without console errors.
4. **Verify Authentication & Chat**:
   Sign in with Google via Clerk. Send a message to confirm LangGraph and the 3-key Groq fallback execute and stream replies.
5. **Verify RAG Retrieval**:
   Upload a test PDF document or YouTube URL. Ask questions grounded in that source and verify FAISS retrieval.
