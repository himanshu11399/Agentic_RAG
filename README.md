# Agentic RAG Chatbot

An advanced evidence-grounded AI assistant built with **LangGraph**, **FastAPI**, **React 19 + TypeScript + Vite**, and **FAISS**.

## Key Features

- **Agentic Orchestration**: LangGraph state graph with dynamic tool routing.
- **Robust 3-Key Groq Fallback**: Round-robin rotation and automatic HTTP 429 rate-limit fallback across multiple Groq API keys.
- **RAG Pipeline**: Hybrid BM25 + dense FAISS retrieval with SentenceTransformers embeddings and factual grounding evaluation.
- **Clerk Authentication**: Secure JWT-based authentication with Google sign-in.
- **Tool Integrations**: YouTube study notes (PDF generation with ReportLab), YouTube captions transcript extraction, GitHub repository codebase analysis, Tavily web search, Open-Meteo weather, and Resend email dispatching.
- **Containerized & Vercel Ready**: Full Docker & Docker Compose setup, with Vercel deployment configuration.

## Quick Start (Docker Compose)

```powershell
# Start frontend and backend with persistent storage
docker compose up --build -d

# Check service health
docker compose ps
```

- Frontend: `http://localhost:3000`
- Backend API: `http://localhost:8000`
- API Docs: `http://localhost:8000/docs`

## Production Deployment

See [`DEPLOYMENT.md`](DEPLOYMENT.md) for detailed instructions on deploying the frontend to **Vercel** and the backend container to your container platform with persistent FAISS storage.
