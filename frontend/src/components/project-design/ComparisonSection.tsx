import React from "react";
import {
  ShieldCheck,
  Zap,
  RotateCcw,
  Sparkles,
  GitFork,
  Database,
  Lock,
  Layers,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { COMPARISON_DATA } from "../../data/architectureData";

export default function ComparisonSection() {
  const differentiators = [
    {
      title: "Conversation-Scoped Index Isolation",
      desc: "Unlike monolithic vector stores that mix all documents together, this system indexes documents under private FAISS directories (`data/index/{conversation_id}`). Each chat searches only its own uploaded files, preventing cross-chat data bleed.",
      icon: <Database size={20} className="text-cyan" />,
      tag: "Security & Privacy",
    },
    {
      title: "Two-Stage Hybrid Search with RRF",
      desc: "Combines 384-dimensional dense semantic vectors (all-MiniLM-L6-v2) with sparse keyword matching (Okapi BM25) fused via Reciprocal Rank Fusion (k=60), capturing both conceptual context and exact technical tokens.",
      icon: <Layers size={20} className="text-indigo" />,
      tag: "Retrieval Quality",
    },
    {
      title: "Cross-Encoder Precision Reranking",
      desc: "A dedicated cross-encoder (ms-marco-MiniLM-L-6-v2) performs deep token-level self-attention over the top-20 candidates, isolating the top-4 most informative chunks before context evaluation.",
      icon: <Zap size={20} className="text-amber" />,
      tag: "Re-ranking",
    },
    {
      title: "Dual-Loop Self-Correcting Architecture",
      desc: "Implements two distinct feedback cycles: CRAG for retrieval quality (rewriting queries when search fails) and Self-RAG for generation accuracy (surgically repairing answers when hallucinations are detected).",
      icon: <RotateCcw size={20} className="text-purple" />,
      tag: "Agentic Loop",
    },
    {
      title: "Deterministic Safety Retry Limits",
      desc: "Hard limits are enforced in state (`MAX_QUESTION_RETRIES = 2`, `MAX_ANSWER_RETRIES = 2`) to prevent infinite looping. If evidence is unavailable, the agent emits an honest abstention rather than hallucinating.",
      icon: <ShieldCheck size={20} className="text-emerald" />,
      tag: "Safety Guardrails",
    },
    {
      title: "7-Tool Agent Supervisor with HITL Safety",
      desc: "The LangGraph supervisor can dynamically dispatch to 7 distinct tools (YouTube study notes with PDF generation, GitHub analysis, weather, web search, email). Sensitive actions like sending emails require explicit human confirmation.",
      icon: <Lock size={20} className="text-rose" />,
      tag: "Autonomous Tools",
    },
  ];

  return (
    <div className="pd-section-container" id="why-agentic">
      <div className="pd-section-header">
        <div className="pd-section-badge">Comparative Analysis</div>
        <h2 className="pd-section-title">Why Agentic RAG?</h2>
        <p className="pd-section-sub">
          How modern agentic architecture solves the hallucinations, data blindness, and rigid failures of standard chatbots and basic RAG.
        </p>
      </div>

      {/* Comparison Matrix Table */}
      <div className="pd-table-card">
        <div className="pd-table-overflow">
          <table className="pd-comparison-table">
            <thead>
              <tr>
                <th className="th-feature">Capability Dimension</th>
                <th className="th-chatbot">Standard LLM Chatbot</th>
                <th className="th-basic">Basic RAG (Naive)</th>
                <th className="th-agentic">This Agentic RAG Application</th>
              </tr>
            </thead>
            <tbody>
              {COMPARISON_DATA.map((row, idx) => (
                <tr key={idx}>
                  <td className="td-feature">
                    <strong>{row.feature}</strong>
                  </td>
                  <td className="td-chatbot">{row.chatbot}</td>
                  <td className="td-basic">{row.basicRag}</td>
                  <td className="td-agentic">
                    <span className="pd-agentic-cell">{row.agenticRag}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* What Makes This Implementation Different */}
      <div className="pd-diff-header">
        <div className="pd-section-badge badge-cyan">Architecture Highlights</div>
        <h3 className="pd-diff-title">What Makes This Implementation Different?</h3>
        <p className="pd-diff-sub">
          Architectural patterns discovered directly from inspecting the backend and RAG source code.
        </p>
      </div>

      <div className="pd-differentiators-grid">
        {differentiators.map((diff, idx) => (
          <div key={idx} className="pd-diff-card">
            <div className="pd-diff-top">
              <div className="pd-diff-icon-box">{diff.icon}</div>
              <span className="pd-diff-tag">{diff.tag}</span>
            </div>
            <h4 className="pd-diff-headline">{diff.title}</h4>
            <p className="pd-diff-desc">{diff.desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
