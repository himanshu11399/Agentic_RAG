import React, { useState } from "react";
import {
  ArrowLeft,
  Layers,
  Cpu,
  Wrench,
  Workflow,
  HelpCircle,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  ExternalLink,
  GitFork,
  BookOpen,
} from "lucide-react";
import ArchitectureTree from "./ArchitectureTree";
import NodeDetailModal from "./NodeDetailModal";
import TechStackSection from "./TechStackSection";
import ToolsSection from "./ToolsSection";
import WorkflowPipeline from "./WorkflowPipeline";
import ComparisonSection from "./ComparisonSection";
import {
  VERIFIED_METRICS,
  type ArchitectureNode,
  type TechnologyItem,
} from "../../data/architectureData";
import "./ProjectDesign.css";

interface ProjectDesignPageProps {
  onBackToChat: () => void;
}

export default function ProjectDesignPage({ onBackToChat }: ProjectDesignPageProps) {
  const [selectedNode, setSelectedNode] = useState<ArchitectureNode | null>(null);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="pd-page-wrapper">
      {/* Sticky Top Navigation Bar */}
      <header className="pd-topbar">
        <div className="pd-topbar-left">
          <button
            type="button"
            className="pd-back-btn"
            onClick={onBackToChat}
            aria-label="Return to chat"
          >
            <ArrowLeft size={16} />
            <span>Back to Chat</span>
          </button>
          <div className="pd-topbar-divider" />
          <div className="pd-topbar-brand">
            <span className="pd-brand-dot" />
            <span className="pd-brand-name">Agentic RAG Architecture</span>
            <span className="pd-brand-badge">v2.0 Verified</span>
          </div>
        </div>

        {/* Quick Nav Anchors */}
        <nav className="pd-topbar-nav" aria-label="Quick section navigation">
          <button
            type="button"
            className="pd-nav-link"
            onClick={() => scrollToSection("architecture-tree")}
          >
            <GitFork size={14} />
            <span>Architecture</span>
          </button>
          <button
            type="button"
            className="pd-nav-link"
            onClick={() => scrollToSection("tech-stack")}
          >
            <Cpu size={14} />
            <span>Tech Stack</span>
          </button>
          <button
            type="button"
            className="pd-nav-link"
            onClick={() => scrollToSection("tools-integrations")}
          >
            <Wrench size={14} />
            <span>Tools & APIs</span>
          </button>
          <button
            type="button"
            className="pd-nav-link"
            onClick={() => scrollToSection("workflow")}
          >
            <Workflow size={14} />
            <span>Workflow</span>
          </button>
          <button
            type="button"
            className="pd-nav-link"
            onClick={() => scrollToSection("why-agentic")}
          >
            <HelpCircle size={14} />
            <span>Why Agentic</span>
          </button>
        </nav>
      </header>

      {/* Main Content Body */}
      <main className="pd-main-container">
        {/* =================================================================
           SECTION A: PROJECT OVERVIEW & METRICS
           ================================================================= */}
        <section className="pd-hero-section">
          <div className="pd-hero-badge-wrap">
            <div className="pd-hero-pill">
              <Sparkles size={14} className="text-cyan" />
              <span>Full-Stack Agentic AI Engineering</span>
            </div>
          </div>

          <h1 className="pd-hero-title">
            Agentic RAG — <span className="pd-gradient-text">System Architecture</span>
          </h1>

          <p className="pd-hero-subtitle">
            Explore how retrieval, reasoning, verification, and grounded generation work
            together to produce reliable AI responses.
          </p>

          <p className="pd-hero-overview">
            This platform couples a <strong>LangGraph supervisor agent</strong> with a
            self-reflective <strong>Corrective RAG (CRAG)</strong> and <strong>Self-RAG</strong> state
            machine. Retrieval combines dense vector search (sentence-transformers) and sparse BM25
            keywords through Reciprocal Rank Fusion, followed by Cross-Encoder reranking. Every
            answer is evaluated for contextual relevance and claim-level factual grounding with
            deterministic retry limits.
          </p>

          {/* Metric Cards Grid */}
          <div className="pd-stats-grid">
            <div className="pd-stat-card">
              <div className="pd-stat-icon-wrap icon-cyan">
                <Cpu size={22} />
              </div>
              <div className="pd-stat-data">
                <span className="pd-stat-number">{VERIFIED_METRICS.technologiesCount}</span>
                <span className="pd-stat-label">Technologies & Frameworks</span>
                <span className="pd-stat-detail">LangGraph, Groq, FAISS, PyPDF, Clerk</span>
              </div>
            </div>

            <div className="pd-stat-card">
              <div className="pd-stat-icon-wrap icon-indigo">
                <Wrench size={22} />
              </div>
              <div className="pd-stat-data">
                <span className="pd-stat-number">{VERIFIED_METRICS.toolsCount}</span>
                <span className="pd-stat-label">Integrated Agent Tools</span>
                <span className="pd-stat-detail">RAG, YouTube Notes, GitHub, Weather, Tavily</span>
              </div>
            </div>

            <div className="pd-stat-card">
              <div className="pd-stat-icon-wrap icon-purple">
                <Layers size={22} />
              </div>
              <div className="pd-stat-data">
                <span className="pd-stat-number">{VERIFIED_METRICS.componentsCount}</span>
                <span className="pd-stat-label">Major Subsystems</span>
                <span className="pd-stat-detail">CRAG, Self-RAG, Hybrid Retrieval, Reranker</span>
              </div>
            </div>

            <div className="pd-stat-card">
              <div className="pd-stat-icon-wrap icon-emerald">
                <Workflow size={22} />
              </div>
              <div className="pd-stat-data">
                <span className="pd-stat-number">{VERIFIED_METRICS.stagesCount}</span>
                <span className="pd-stat-label">End-to-End Processing Stages</span>
                <span className="pd-stat-detail">Intake → Retrieval → Grading → Repair → Delivery</span>
              </div>
            </div>
          </div>
        </section>

        {/* =================================================================
           SECTION B: INTERACTIVE ARCHITECTURE TREE
           ================================================================= */}
        <section className="pd-section-container" id="architecture-tree">
          <div className="pd-section-header">
            <div className="pd-section-badge badge-indigo">Interactive Flowchart</div>
            <h2 className="pd-section-title">Agentic RAG Architecture Tree</h2>
            <p className="pd-section-sub">
              Interactive recreation of the reference architecture diagram. Click any node to
              inspect its purpose, inputs, outputs, retry limits, and source file.
            </p>
          </div>

          <ArchitectureTree
            onSelectNode={(node) => setSelectedNode(node)}
            selectedNodeId={selectedNode?.id}
          />
        </section>

        {/* =================================================================
           SECTION C: TECHNOLOGY STACK SECTION
           ================================================================= */}
        <TechStackSection onSelectTech={(tech) => {
          // If user clicks a tech, find a matching node or display info
          const matchingNode = ARCHITECTURE_NODES.find((n) =>
            n.technologies.some((t) => t.toLowerCase().includes(tech.name.toLowerCase()))
          );
          if (matchingNode) setSelectedNode(matchingNode);
        }} />

        {/* =================================================================
           SECTION D: TOOLS & INTEGRATIONS SECTION
           ================================================================= */}
        <ToolsSection />

        {/* =================================================================
           SECTION E: END-TO-END RAG WORKFLOW
           ================================================================= */}
        <WorkflowPipeline />

        {/* =================================================================
           SECTION F: WHY AGENTIC RAG & DIFFERENTIATORS
           ================================================================= */}
        <ComparisonSection />
      </main>

      {/* Node Detail Drawer / Modal */}
      <NodeDetailModal
        node={selectedNode}
        onClose={() => setSelectedNode(null)}
      />

      {/* Page Footer */}
      <footer className="pd-footer">
        <div className="pd-footer-content">
          <div className="pd-footer-brand">
            <strong>Agentic RAG Application</strong>
            <span>Powered by LangGraph, ChatGroq, and FAISS</span>
          </div>
          <div className="pd-footer-links">
            <button type="button" className="pd-footer-btn" onClick={onBackToChat}>
              Return to Chat
            </button>
            <button
              type="button"
              className="pd-footer-btn"
              onClick={() => scrollToSection("architecture-tree")}
            >
              Back to Architecture
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
