/**
 * Verified architectural inventory and data models for Agentic RAG.
 * Directly derived from the codebase and reference architecture diagram.
 */

export interface ArchitectureNode {
  id: string;
  label: string;
  stage: "start" | "retrieval" | "crag" | "generation" | "self_rag" | "end";
  subsystem?: "CRAG" | "Self-RAG" | "Hybrid Retrieval" | "Agent Orchestration";
  description: string;
  purpose: string;
  input: string;
  output: string;
  sourceFile: string;
  technologies: string[];
  retryLimit?: number;
  failureHandling?: string;
  details: string[];
  status: "implemented" | "configured";
}

export interface ArchitectureEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  type: "normal" | "conditional" | "retry" | "fallback";
  condition?: string;
  animated?: boolean;
}

export interface TechnologyItem {
  id: string;
  name: string;
  category: 
    | "Frontend & UI" 
    | "Backend & API" 
    | "Orchestration & LLM" 
    | "Embeddings & Vectors" 
    | "Reranking & Search" 
    | "Storage & Persistence" 
    | "Auth & Security" 
    | "Document Processing";
  purpose: string;
  integration: string;
  versionOrModel?: string;
  sourceFile: string;
  iconName: string;
  status: "implemented" | "configured";
}

export interface ToolItem {
  id: string;
  name: string;
  type: "External Service" | "Internal Agent Tool" | "Data Connector" | "Utility";
  purpose: string;
  usedIn: string;
  sourceFile: string;
  inputs: string;
  outputs: string;
  status: "implemented" | "configured";
  requiresApproval?: boolean;
}

export interface WorkflowStage {
  id: number;
  title: string;
  shortDesc: string;
  detailedDesc: string;
  technologies: string[];
  sourceFile: string;
  nodeRef: string;
}

/* ==========================================================================
   1. ARCHITECTURE NODES (Exact match to hand-drawn diagram & graph.py)
   ========================================================================== */
export const ARCHITECTURE_NODES: ArchitectureNode[] = [
  {
    id: "start",
    label: "START",
    stage: "start",
    description: "User submits query via the UI. LangGraph initializes RAGState with conversation context.",
    purpose: "Initialize state graph, sanitize question, and identify conversation index scope.",
    input: "User query string, conversation_id (optional)",
    output: "Initialized RAGState dictionary with retry counters at 0",
    sourceFile: "Rag/src/rag/graph.py",
    technologies: ["LangGraph", "Python 3.11+", "TypedDict"],
    status: "implemented",
    details: [
      "Receives query from user chat interface or agent tool dispatch.",
      "Populates initial RAGState: question, documents=[], rewrite_question_retry_count=0, answer_retry_count=0.",
      "Sets conversation_id for conversation-isolated FAISS retrieval."
    ]
  },
  {
    id: "retrieve",
    label: "Retrieve (Hybrid + Rerank)",
    stage: "retrieval",
    subsystem: "Hybrid Retrieval",
    description: "Executes 2-stage hybrid search: Dense vector similarity + BM25 keyword matching fused via Reciprocal Rank Fusion (RRF), followed by Cross-Encoder reranking.",
    purpose: "Retrieve top-20 hybrid candidate documents and rerank down to top-4 high-relevance chunks.",
    input: "question: str, conversation_id: str | None",
    output: "documents: list[Document] (Top-4 reranked documents with rerank_score)",
    sourceFile: "Rag/src/rag/hybrid_retrieval.py & reranking.py",
    technologies: [
      "FAISS Vector Store",
      "sentence-transformers/all-MiniLM-L6-v2",
      "BM25Retriever",
      "Reciprocal Rank Fusion (k=60)",
      "cross-encoder/ms-marco-MiniLM-L-6-v2"
    ],
    status: "implemented",
    details: [
      "Selects conversation-specific FAISS index if conversation_id exists; otherwise falls back to global index.",
      "Dense search: Cosine similarity via all-MiniLM-L6-v2 embeddings (384 dimensions).",
      "Sparse search: BM25 token matching for exact keyword precision.",
      "RRF Fusion: score = sum(1 / (60 + rank)) over dense & BM25 rankings, yielding top-20 candidates.",
      "Cross-Encoder Reranking: scores each (question, chunk) pair directly on CPU, outputting top-4 documents."
    ]
  },
  {
    id: "context_grading",
    label: "Context Grading (CRAG)",
    stage: "crag",
    subsystem: "CRAG",
    description: "Evaluates whether retrieved documents contain useful, relevant evidence to answer the question, filtering hallucinations early.",
    purpose: "Determine if context is 'relevant' or 'not_relevant' using an LLM grader chain.",
    input: "question: str, documents: list[Document]",
    output: "context_relevance: 'relevant' | 'not_relevant'",
    sourceFile: "Rag/src/rag/grading.py",
    technologies: ["ChatGroq (llama-3.3-70b-versatile)", "LangChain Core Prompts", "StrOutputParser"],
    status: "implemented",
    details: [
      "CRAG (Corrective RAG) implementation.",
      "Runs grader prompt at temperature=0 for deterministic evaluation.",
      "Prefers 'relevant' when partial evidence exists, discarding only completely unrelated context.",
      "Routes downstream to either 'Generate', 'Rewrite Question', or 'No Evidence' based on relevance and retry counts."
    ]
  },
  {
    id: "rewrite",
    label: "Rewrite Question",
    stage: "crag",
    subsystem: "CRAG",
    description: "Rewrites ambiguous or poorly retrieving queries to optimize keyword distribution and semantic focus for better search results.",
    purpose: "Rephrase query using ChatGroq and increment rewrite_question_retry_count.",
    input: "question: str, rewrite_question_retry_count: int",
    output: "rewritten question: str, rewrite_question_retry_count + 1",
    sourceFile: "Rag/src/rag/query_rewrite.py",
    technologies: ["ChatGroq", "LangChain PromptTemplate"],
    retryLimit: 2,
    failureHandling: "When rewrite_question_retry_count >= 2 (MAX_QUESTION_RETRIES), routes to No_Evidence.",
    status: "implemented",
    details: [
      "Strips conversational filler and extracts primary entities and intent.",
      "Enforces MAX_QUESTION_RETRIES = 2.",
      "Loops back to 'Retrieve' node with the improved search query."
    ]
  },
  {
    id: "no_evidence",
    label: "No Evidence Fallback",
    stage: "crag",
    subsystem: "CRAG",
    description: "Graceful termination when retrieved sources lack relevant evidence and rewrite retries have been exhausted.",
    purpose: "Return a transparent refusal stating that indexed documents do not contain the answer, avoiding fabrication.",
    input: "Exhausted question retries (>= 2) with not_relevant verdict",
    output: "answer: 'The indexed documents do not appear to contain information relevant...', answer_verdict: 'abstained'",
    sourceFile: "Rag/src/rag/graph.py (no_evidence)",
    technologies: ["LangGraph StateGraph", "Deterministic Refusal Pattern"],
    status: "implemented",
    details: [
      "Prevents hallucinating answers when document corpus has no matching information.",
      "Labels verdict as 'abstained' and terminates straight to END."
    ]
  },
  {
    id: "generate",
    label: "Generate Answer",
    stage: "generation",
    subsystem: "Self-RAG",
    description: "Synthesizes an evidence-grounded answer using exclusively the verified relevant documents.",
    purpose: "Generate clear, factually constrained response based on retrieved context.",
    input: "question: str, documents: list[Document]",
    output: "answer: str",
    sourceFile: "Rag/src/rag/generation.py",
    technologies: ["ChatGroq (llama-3.3-70b-versatile)", "LangChain Prompts", "StrOutputParser"],
    status: "implemented",
    details: [
      "Uses system prompt strictly requiring claims to be supported by the retrieved context.",
      "Instructs model to acknowledge uncertainty rather than guessing.",
      "Passes generated answer directly to 'Check Grounding' (Self-RAG evaluator)."
    ]
  },
  {
    id: "check_grounding",
    label: "Check Grounding (Self-RAG)",
    stage: "self_rag",
    subsystem: "Self-RAG",
    description: "Evaluates whether every factual claim in the generated answer is strictly supported by the context documents.",
    purpose: "Detect hallucinations or unsupported claims before presenting output to the user.",
    input: "question: str, context: str, answer: str",
    output: "answer_verdict: 'supported' | 'unsupported' | 'abstained'",
    sourceFile: "Rag/src/rag/evaluation.py",
    technologies: ["ChatGroq (temperature=0)", "LangChain Output Parser"],
    status: "implemented",
    details: [
      "Returns 'supported': Every factual claim is backed by context (routes directly to END).",
      "Returns 'abstained': The model intentionally refused due to lack of evidence (routes to END).",
      "Returns 'unsupported': The model hallucinated or introduced external claims (routes to Repair Answer)."
    ]
  },
  {
    id: "repair_answer",
    label: "Repair Answer",
    stage: "self_rag",
    subsystem: "Self-RAG",
    description: "Surgically corrects hallucinations by preserving verified facts and purging or replacing unsupported claims.",
    purpose: "Fix ungrounded statements using context as single source of truth; increment answer_retry_count.",
    input: "question, context, previous_answer, answer_retry_count",
    output: "repaired_answer: str, answer_retry_count + 1",
    sourceFile: "Rag/src/rag/grounding_repair.py",
    technologies: ["ChatGroq", "repair_chain (LangChain Core)"],
    retryLimit: 2,
    failureHandling: "When answer_retry_count >= 2 (MAX_ANSWER_RETRIES), falls back to Answer_Fallback.",
    status: "implemented",
    details: [
      "Instructed to preserve correct portions of previous answer.",
      "Removes or replaces unsupported claims using strictly the provided context.",
      "Loops back to 'Check Grounding' to verify the repaired output."
    ]
  },
  {
    id: "answer_fallback",
    label: "Answer Fallback",
    stage: "self_rag",
    subsystem: "Self-RAG",
    description: "Final safety net invoked when answer repair attempts exceed maximum retries (MAX_ANSWER_RETRIES = 2).",
    purpose: "Provides a safe, honest abstention response when full evidence grounding cannot be mathematically guaranteed.",
    input: "Exhausted answer repair retries (>= 2)",
    output: "answer: 'I found some relevant documents but could not produce an answer that is fully supported...'",
    sourceFile: "Rag/src/rag/graph.py (answer_fallback)",
    technologies: ["LangGraph StateGraph", "Safety Fallback Pattern"],
    status: "implemented",
    details: [
      "Prevents ungrounded or partially hallucinated text from reaching the user.",
      "Suggests rephrasing or narrowing scope, then terminates cleanly to END."
    ]
  },
  {
    id: "end",
    label: "END",
    stage: "end",
    description: "Final state delivering the verified, grounded response with metadata and source citations.",
    purpose: "Return result to supervisor agent or UI stream with conversation persistence.",
    input: "Completed RAGState with verified answer and verdict",
    output: "Final answer message displayed to user in Chat interface",
    sourceFile: "Rag/src/rag/graph.py & backend/app/agent/graph.py",
    technologies: ["LangGraph END", "FastAPI SSE / REST Stream"],
    status: "implemented",
    details: [
      "Returns final response to `rag_tool` which passes it to `chatbot_node` in outer LangGraph agent.",
      "Persists conversation and message history to SQLite via SQLModel.",
      "Displays message in Chat with formatted Markdown and source indicators."
    ]
  }
];

/* ==========================================================================
   2. ARCHITECTURE EDGES (Matches Hand-Drawn Flow & LangGraph Edges)
   ========================================================================== */
export const ARCHITECTURE_EDGES: ArchitectureEdge[] = [
  // Start to Retrieve
  { id: "e-start-retrieve", from: "start", to: "retrieve", type: "normal", animated: true },
  
  // Retrieve to Context Grading
  { id: "e-retrieve-grade", from: "retrieve", to: "context_grading", type: "normal", animated: true },
  
  // Context Grading 3 branches
  {
    id: "e-grade-generate",
    from: "context_grading",
    to: "generate",
    label: "Relevant Context",
    type: "conditional",
    condition: "context_relevance == 'relevant'",
    animated: true,
  },
  {
    id: "e-grade-rewrite",
    from: "context_grading",
    to: "rewrite",
    label: "Irrelevant (Retry < 2)",
    type: "retry",
    condition: "context_relevance == 'not_relevant' && retries < 2",
    animated: true,
  },
  {
    id: "e-grade-noevidence",
    from: "context_grading",
    to: "no_evidence",
    label: "No Evidence (Retries Exceeded)",
    type: "fallback",
    condition: "retries >= 2",
    animated: false,
  },

  // Rewrite loops back to Retrieve
  {
    id: "e-rewrite-retrieve",
    from: "rewrite",
    to: "retrieve",
    label: "Back to Retrieve (Max 2)",
    type: "retry",
    condition: "Loop Back with Rewritten Query",
    animated: true,
  },

  // No Evidence goes to END
  { id: "e-noevidence-end", from: "no_evidence", to: "end", type: "fallback", animated: false },

  // Generate to Check Grounding
  { id: "e-generate-grounding", from: "generate", to: "check_grounding", type: "normal", animated: true },

  // Check Grounding 3 branches
  {
    id: "e-grounding-end",
    from: "check_grounding",
    to: "end",
    label: "Supported / Abstained",
    type: "conditional",
    condition: "verdict in ('supported', 'abstained')",
    animated: true,
  },
  {
    id: "e-grounding-repair",
    from: "check_grounding",
    to: "repair_answer",
    label: "Unsupported (Retry < 2)",
    type: "retry",
    condition: "verdict == 'unsupported' && retries < 2",
    animated: true,
  },
  {
    id: "e-grounding-fallback",
    from: "check_grounding",
    to: "answer_fallback",
    label: "Unsupported (Retries Exceeded)",
    type: "fallback",
    condition: "verdict == 'unsupported' && retries >= 2",
    animated: false,
  },

  // Repair Answer loops back to Check Grounding
  {
    id: "e-repair-grounding",
    from: "repair_answer",
    to: "check_grounding",
    label: "Re-verify Repaired (Max 2)",
    type: "retry",
    condition: "Loop Back to Verification",
    animated: true,
  },

  // Answer Fallback to END
  { id: "e-fallback-end", from: "answer_fallback", to: "end", type: "fallback", animated: false },
];

/* ==========================================================================
   3. VERIFIED TECHNOLOGY STACK INVENTORY
   ========================================================================== */
export const TECHNOLOGY_STACK: TechnologyItem[] = [
  // Orchestration & LLM
  {
    id: "langgraph",
    name: "LangGraph",
    category: "Orchestration & LLM",
    purpose: "Stateful agent workflow graph orchestrating dual-loop cycles (CRAG retrieval retries + Self-RAG grounding verification) and multi-tool routing.",
    integration: "ChatState & RAGState StateGraphs, conditional edges, cycle loops.",
    versionOrModel: "^0.2.0+",
    sourceFile: "backend/app/agent/graph.py & Rag/src/rag/graph.py",
    iconName: "Network",
    status: "implemented",
  },
  {
    id: "langchain",
    name: "LangChain Core",
    category: "Orchestration & LLM",
    purpose: "Prompt templates, output parsers, document schemas, and LCEL chain compositions for grading and repairing answers.",
    integration: "ChatPromptTemplate, StrOutputParser, Document abstractions.",
    versionOrModel: "langchain-core",
    sourceFile: "Rag/src/rag/grading.py & grounding_repair.py",
    iconName: "Boxes",
    status: "implemented",
  },
  {
    id: "chatgroq",
    name: "Groq LLM (Llama 3.3 70B)",
    category: "Orchestration & LLM",
    purpose: "Ultra-fast inference provider running Llama 3.3 70B Versatile for agent reasoning, grading, query rewrites, and grounded answer synthesis.",
    integration: "ChatGroq via GROQ_API_KEY with temperature=0.7 (chat) and temperature=0 (grading).",
    versionOrModel: "llama-3.3-70b-versatile",
    sourceFile: "backend/app/core/config.py & Rag/src/rag/config.py",
    iconName: "Zap",
    status: "implemented",
  },

  // Embeddings & Vectors
  {
    id: "faiss",
    name: "FAISS Vector Store",
    category: "Embeddings & Vectors",
    purpose: "High-performance similarity search index stored per conversation (`data/index/{conversation_id}`) ensuring cross-conversation privacy.",
    integration: "langchain_community.vectorstores.FAISS with disk persistence.",
    versionOrModel: "faiss-cpu",
    sourceFile: "Rag/src/rag/vector_store.py",
    iconName: "Database",
    status: "implemented",
  },
  {
    id: "sentence-transformers",
    name: "Sentence Transformers (all-MiniLM-L6-v2)",
    category: "Embeddings & Vectors",
    purpose: "Dense embedding generation producing 384-dimensional dense vectors locally on CPU for fast, accurate semantic search.",
    integration: "HuggingFaceBgeEmbeddings / HuggingFaceEmbeddings wrapper.",
    versionOrModel: "sentence-transformers/all-MiniLM-L6-v2",
    sourceFile: "Rag/src/rag/config.py",
    iconName: "Binary",
    status: "implemented",
  },

  // Reranking & Search
  {
    id: "cross-encoder",
    name: "Cross-Encoder Reranker",
    category: "Reranking & Search",
    purpose: "Performs full self-attention between query and candidate documents, ranking top-4 chunks with high semantic precision.",
    integration: "CrossEncoder on CPU scoring (question, chunk) pairs.",
    versionOrModel: "cross-encoder/ms-marco-MiniLM-L-6-v2",
    sourceFile: "Rag/src/rag/reranking.py",
    iconName: "BarChart3",
    status: "implemented",
  },
  {
    id: "bm25",
    name: "BM25 Keyword Retriever",
    category: "Reranking & Search",
    purpose: "Sparse keyword retrieval based on Okapi BM25 algorithm to capture exact technical terms, acronyms, and proper nouns.",
    integration: "langchain_community.retrievers.BM25Retriever loaded from indexed corpus.",
    versionOrModel: "Okapi BM25",
    sourceFile: "Rag/src/rag/hybrid_retrieval.py",
    iconName: "Search",
    status: "implemented",
  },
  {
    id: "rrf",
    name: "Reciprocal Rank Fusion (RRF)",
    category: "Reranking & Search",
    purpose: "Harmonizes rankings from dense semantic vectors and sparse BM25 keyword matching into an optimal 20-candidate pool.",
    integration: "score = sum(1 / (60 + rank)) formula with k=60.",
    versionOrModel: "k=60, top_n=20",
    sourceFile: "Rag/src/rag/hybrid_retrieval.py",
    iconName: "GitMerge",
    status: "implemented",
  },

  // Backend & API
  {
    id: "fastapi",
    name: "FastAPI",
    category: "Backend & API",
    purpose: "Asynchronous REST API server providing conversation management, message streaming, source uploads, and file downloads.",
    integration: "Routers in backend/app/api (chat, conversations, sources, downloads).",
    versionOrModel: "FastAPI 0.115+",
    sourceFile: "backend/app/main.py",
    iconName: "Server",
    status: "implemented",
  },
  {
    id: "pydantic-sqlmodel",
    name: "SQLModel & SQLite",
    category: "Storage & Persistence",
    purpose: "Relational persistence for user conversations, historical chat messages, source metadata, and file references.",
    integration: "SQLite database configured via DATABASE_URL.",
    versionOrModel: "SQLModel / SQLAlchemy",
    sourceFile: "backend/app/db/session.py & models",
    iconName: "HardDrive",
    status: "implemented",
  },

  // Document Processing
  {
    id: "pypdf",
    name: "PyPDF Loader & Splitter",
    category: "Document Processing",
    purpose: "Extracts text from uploaded PDF documents and segments content into overlapping chunks of 500 characters with 100 overlap.",
    integration: "RecursiveCharacterTextSplitter with chunk_size=500, chunk_overlap=100.",
    versionOrModel: "pypdf",
    sourceFile: "Rag/src/rag/pdf_ingestion.py",
    iconName: "FileText",
    status: "implemented",
  },
  {
    id: "reportlab",
    name: "ReportLab PDF Engine",
    category: "Document Processing",
    purpose: "Compiles structured study notes generated from YouTube videos into downloadable PDF reports with custom headers and formatting.",
    integration: "SimpleDocTemplate, Paragraph, Spacer, getSampleStyleSheet.",
    versionOrModel: "reportlab",
    sourceFile: "backend/app/tools/youtube_notes.py",
    iconName: "FileDown",
    status: "implemented",
  },

  // Auth & Security
  {
    id: "clerk",
    name: "Clerk Authentication",
    category: "Auth & Security",
    purpose: "JWT-based enterprise user authentication and identity management across both frontend and backend API endpoints.",
    integration: "@clerk/react on client with custom dark glass theme; JWKS validation in backend dependencies.py.",
    versionOrModel: "@clerk/react ^6.17",
    sourceFile: "frontend/src/components/AuthScreen.tsx & backend/app/api/dependencies.py",
    iconName: "ShieldCheck",
    status: "implemented",
  },

  // Frontend & UI
  {
    id: "react-vite",
    name: "React 19 & Vite",
    category: "Frontend & UI",
    purpose: "Modern, reactive single-page application with blazing fast HMR and optimized component architecture.",
    integration: "React 19, TypeScript, Vanilla CSS design tokens.",
    versionOrModel: "React 19.2.8, Vite 8.3",
    sourceFile: "frontend/package.json",
    iconName: "Atom",
    status: "implemented",
  },
];

/* ==========================================================================
   4. VERIFIED TOOLS & INTEGRATIONS INVENTORY
   ========================================================================== */
export const TOOLS_AND_INTEGRATIONS: ToolItem[] = [
  {
    id: "rag_tool",
    name: "rag_tool",
    type: "Internal Agent Tool",
    purpose: "Executes the compiled CRAG + Self-RAG state graph over the user's indexed documents and conversation sources.",
    usedIn: "Agent Supervisor Graph (backend/app/agent/graph.py)",
    sourceFile: "Rag/src/rag/rag_tool.py",
    inputs: "query: str, conversation_id: str | None",
    outputs: "Evidence-grounded answer string with validation verdict",
    status: "implemented",
  },
  {
    id: "youtube_notes",
    name: "Youtube_Notes",
    type: "Internal Agent Tool",
    purpose: "Extracts video transcript, prompts ChatGroq to formulate structured study notes, and compiles a downloadable PDF using ReportLab.",
    usedIn: "Agent Supervisor Graph when user asks for notes, summary, or study guide from a YouTube URL.",
    sourceFile: "backend/app/tools/youtube_notes.py",
    inputs: "youtube_url: str, language: str (default 'en')",
    outputs: "Notes summary text and generated PDF file reference for immediate download",
    status: "implemented",
  },
  {
    id: "youtube_transcript",
    name: "Youtube_Transcript",
    type: "External Service",
    purpose: "Fetches verbatim caption transcripts directly from YouTube's API without generating summary notes.",
    usedIn: "Agent Supervisor Graph when user requests raw transcript.",
    sourceFile: "backend/app/tools/youtube_notes.py",
    inputs: "youtube_url: str",
    outputs: "Full verbatim video transcript text",
    status: "implemented",
  },
  {
    id: "analyze_github_repository",
    name: "analyze_github_repository",
    type: "External Service",
    purpose: "Fetches and analyzes remote GitHub repositories, inspecting code structure, file hierarchies, and key implementations.",
    usedIn: "Agent Supervisor Graph when user shares a GitHub repository URL.",
    sourceFile: "backend/app/tools/github_repository.py",
    inputs: "repo_url: str, query: str (optional)",
    outputs: "Repository architectural overview, file trees, and implementation insights",
    status: "implemented",
  },
  {
    id: "get_weather",
    name: "get_weather",
    type: "External Service",
    purpose: "Fetches real-time weather, temperature, humidity, and atmospheric conditions from Open-Meteo REST API.",
    usedIn: "Agent Supervisor Graph for current meteorological queries.",
    sourceFile: "backend/app/tools/weather.py",
    inputs: "location: str",
    outputs: "Current temperature (°C), weather conditions, wind speed, humidity",
    status: "implemented",
  },
  {
    id: "tavily_search",
    name: "tavily_search",
    type: "External Service",
    purpose: "Executes real-time AI-optimized web searches for current world events, external news, and ground-truth verification.",
    usedIn: "Agent Supervisor Graph for queries requiring online verification.",
    sourceFile: "backend/app/tools/tavily_search.py",
    inputs: "query: str",
    outputs: "Search snippets, clean markdown content, source URLs",
    status: "implemented",
  },
  {
    id: "send_email",
    name: "send_email",
    type: "External Service",
    purpose: "Sends production emails via Resend API with Human-In-The-Loop confirmation to prevent unauthorized dispatches.",
    usedIn: "Agent Supervisor Graph when user explicitly requests to send an email.",
    sourceFile: "backend/app/tools/send_email.py",
    inputs: "recipient: str, subject: str, body: str",
    outputs: "Resend dispatch delivery status and message ID",
    status: "implemented",
    requiresApproval: true,
  },
];

/* ==========================================================================
   5. END-TO-END RAG WORKFLOW STAGES
   ========================================================================== */
export const WORKFLOW_STAGES: WorkflowStage[] = [
  {
    id: 1,
    title: "1. Query Intake & Context Binding",
    shortDesc: "User query submitted; conversation ID attached.",
    detailedDesc: "The user submits a question via the React interface. The backend LangGraph supervisor binds the active conversation_id to isolate document lookups to this conversation's private FAISS index.",
    technologies: ["React 19", "FastAPI", "ChatState", "LangGraph"],
    sourceFile: "backend/app/agent/graph.py",
    nodeRef: "start",
  },
  {
    id: 2,
    title: "2. Hybrid Search (Dense + BM25)",
    shortDesc: "Parallel dense vector & sparse keyword retrieval.",
    detailedDesc: "The question is queried simultaneously against the FAISS dense index (all-MiniLM-L6-v2 embeddings) and the BM25 keyword index. Reciprocal Rank Fusion (RRF with k=60) merges results into top-20 candidate passages.",
    technologies: ["FAISS", "all-MiniLM-L6-v2", "BM25Retriever", "RRF"],
    sourceFile: "Rag/src/rag/hybrid_retrieval.py",
    nodeRef: "retrieve",
  },
  {
    id: 3,
    title: "3. Cross-Encoder Reranking",
    shortDesc: "Deep semantic scoring to extract top-4 chunks.",
    detailedDesc: "The cross-encoder/ms-marco-MiniLM-L-6-v2 model scores all 20 question-document pairs directly with full attention, re-ordering documents by precise relevance score and truncating to top-4 (TOP_K=4).",
    technologies: ["CrossEncoder (ms-marco-MiniLM-L-6-v2)", "PyTorch / CPU"],
    sourceFile: "Rag/src/rag/reranking.py",
    nodeRef: "retrieve",
  },
  {
    id: 4,
    title: "4. CRAG Relevance Grading",
    shortDesc: "Evaluating context quality before generation.",
    detailedDesc: "Corrective RAG (CRAG) node grades the retrieved passages against user intent using ChatGroq at temperature=0. If passages are irrelevant, it increments rewrite count and triggers query rewriting up to 2 times.",
    technologies: ["ChatGroq (llama-3.3-70b)", "CRAG Pattern"],
    sourceFile: "Rag/src/rag/grading.py",
    nodeRef: "context_grading",
  },
  {
    id: 5,
    title: "5. Query Rewriting & Retry Loop",
    shortDesc: "Automatic search query refinement (Max 2 retries).",
    detailedDesc: "When context is judged irrelevant, the query rewriter removes conversational fluff, emphasizes key entities, and loops back to Retrieve. If retries hit the cap (MAX_QUESTION_RETRIES=2), it routes to No_Evidence.",
    technologies: ["query_rewrite", "LangGraph Conditional Edge"],
    sourceFile: "Rag/src/rag/query_rewrite.py",
    nodeRef: "rewrite",
  },
  {
    id: 6,
    title: "6. Context-Grounded Answer Generation",
    shortDesc: "Synthesizing answer strictly using evidence.",
    detailedDesc: "With relevance confirmed, ChatGroq generates an answer adhering to strict grounding prompts: cite only context facts, avoid extrapolations, and acknowledge any partial evidence gaps.",
    technologies: ["ChatGroq", "generate_answer", "LangChain Core"],
    sourceFile: "Rag/src/rag/generation.py",
    nodeRef: "generate",
  },
  {
    id: 7,
    title: "7. Self-RAG Grounding Verification",
    shortDesc: "Claim-by-claim hallucination detection.",
    detailedDesc: "Self-RAG evaluator checks the generated draft against the source context chunks. It returns 'supported' (clean pass), 'abstained' (honest refusal), or 'unsupported' (contains hallucinations).",
    technologies: ["evaluate_grounding", "Self-RAG Pattern"],
    sourceFile: "Rag/src/rag/evaluation.py",
    nodeRef: "check_grounding",
  },
  {
    id: 8,
    title: "8. Hallucination Repair Loop",
    shortDesc: "Surgically fixing unsupported claims (Max 2 retries).",
    detailedDesc: "If flagged as unsupported, the repair_chain keeps verified claims and replaces or removes false claims using the context as truth. It loops back to Grounding Evaluation up to 2 times (MAX_ANSWER_RETRIES=2).",
    technologies: ["repair_chain", "LangGraph Loop"],
    sourceFile: "Rag/src/rag/grounding_repair.py",
    nodeRef: "repair_answer",
  },
  {
    id: 9,
    title: "9. Dual-Safety Fallback Handling",
    shortDesc: "Guaranteed honest abstention over fabrication.",
    detailedDesc: "If evidence is missing (CRAG) or repair attempts exceed 2 retries (Self-RAG), the system emits a calibrated refusal rather than presenting an unverified hallucination to the user.",
    technologies: ["no_evidence", "answer_fallback"],
    sourceFile: "Rag/src/rag/graph.py",
    nodeRef: "answer_fallback",
  },
  {
    id: 10,
    title: "10. Delivery & Conversation Persistence",
    shortDesc: "Final stream to UI with SQLModel persistence.",
    detailedDesc: "The verified answer returns through rag_tool to the chatbot supervisor, which streams the response to the frontend client and saves the conversation state to SQLite.",
    technologies: ["FastAPI SSE", "SQLModel", "React Markdown"],
    sourceFile: "backend/app/api/chat.py & frontend/src/App.tsx",
    nodeRef: "end",
  },
];

/* ==========================================================================
   6. ARCHITECTURE COMPARISON DATA
   ========================================================================== */
export const COMPARISON_DATA = [
  {
    feature: "External Knowledge Retrieval",
    chatbot: "❌ No (Pre-trained parametric memory only)",
    basicRag: "⚠️ Basic Vector Search (Single-hop, cosine only)",
    agenticRag: "✅ Hybrid RRF (Dense all-MiniLM-L6 + BM25) + Cross-Encoder Rerank",
  },
  {
    feature: "Retrieval Relevance Grading",
    chatbot: "❌ None",
    basicRag: "❌ Blind injection (Assumes top-k is always relevant)",
    agenticRag: "✅ CRAG Context Grading (Filters false context before generation)",
  },
  {
    feature: "Dynamic Query Rewriting",
    chatbot: "❌ None",
    basicRag: "❌ Static user string passed directly to retriever",
    agenticRag: "✅ Automated query rewriter with feedback retry loop (Max 2)",
  },
  {
    feature: "Hallucination Self-Evaluation",
    chatbot: "❌ None (High risk of plausible hallucination)",
    basicRag: "❌ None (Trusts generated tokens blindly)",
    agenticRag: "✅ Self-RAG Grounding Evaluator (supported/unsupported/abstained)",
  },
  {
    feature: "Automated Answer Repair",
    chatbot: "❌ None",
    basicRag: "❌ None",
    agenticRag: "✅ Surgical repair chain with re-verification loop (Max 2)",
  },
  {
    feature: "Missing Evidence Handling",
    chatbot: "⚠️ Tends to hallucinate answers",
    basicRag: "⚠️ Generates low-confidence hallucinated answers",
    agenticRag: "✅ Transparent abstention ('No Evidence' & 'Answer Fallback')",
  },
  {
    feature: "Multi-Tool Agent Ecosystem",
    chatbot: "❌ None",
    basicRag: "❌ Single static retrieval tool only",
    agenticRag: "✅ 7 integrated tools (YouTube notes PDF, GitHub, Weather, Tavily, Email)",
  },
  {
    feature: "Conversation-Scoped Indexing",
    chatbot: "❌ None",
    basicRag: "⚠️ Global monolithic index (data bleed risk)",
    agenticRag: "✅ Private isolated FAISS indexes per conversation ID",
  },
];

/* ==========================================================================
   7. VERIFIED SUMMARY METRICS (Derived strictly from verified code)
   ========================================================================== */
export const VERIFIED_METRICS = {
  // 14 verified technologies identified in codebase
  technologiesCount: 14,
  // 7 integrated tools in supervisor
  toolsCount: 7,
  // 6 major architectural components (CRAG, Self-RAG, Hybrid Search, Reranking, Agent Supervisor, Storage)
  componentsCount: 6,
  // 10 end-to-end processing stages
  stagesCount: 10,
  // Max retries defined in code
  maxQuestionRetries: 2,
  maxAnswerRetries: 2,
};
