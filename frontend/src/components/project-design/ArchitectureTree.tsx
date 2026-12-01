import React, { useState, useEffect, useRef } from "react";
import {
  Play,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Sparkles,
  Layers,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Search,
  Cpu,
  ArrowDown,
  Info,
} from "lucide-react";
import {
  ARCHITECTURE_NODES,
  type ArchitectureNode,
} from "../../data/architectureData";

interface ArchitectureTreeProps {
  onSelectNode: (node: ArchitectureNode) => void;
  selectedNodeId?: string | null;
}

type FilterMode = "all" | "happy" | "crag_loop" | "self_rag_loop" | "fallback";

export default function ArchitectureTree({
  onSelectNode,
  selectedNodeId,
}: ArchitectureTreeProps) {
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [simulating, setSimulating] = useState<boolean>(false);
  const [simStep, setSimStep] = useState<number>(0);
  const [simText, setSimText] = useState<string>("");
  const simTimerRef = useRef<number | null>(null);

  // Helper to fetch node data by id
  const getNode = (id: string) =>
    ARCHITECTURE_NODES.find((n) => n.id === id) || ARCHITECTURE_NODES[0];

  // Simulation steps sequence
  const simulationSteps = [
    {
      nodeId: "start",
      text: "1. START: User submits question. LangGraph initializes RAGState with conversation index scope.",
    },
    {
      nodeId: "retrieve",
      text: "2. RETRIEVE: Executing Hybrid Search (all-MiniLM-L6 dense vectors + BM25 keywords with RRF k=60) + Cross-Encoder reranking.",
    },
    {
      nodeId: "context_grading",
      text: "3. CRAG EVALUATION: Context Grading with ChatGroq (llama-3.3-70b). Evaluating document relevance...",
    },
    {
      nodeId: "generate",
      text: "4. GENERATE: Context is relevant! Generating grounded answer strictly constrained to retrieved context chunks.",
    },
    {
      nodeId: "check_grounding",
      text: "5. SELF-RAG GROUNDING: Checking answer claims against retrieved evidence. Verdict: 'supported' (no hallucination).",
    },
    {
      nodeId: "end",
      text: "6. END: Verified response delivered to user with conversation persistence in SQLite.",
    },
  ];

  const startSimulation = () => {
    if (simulating) {
      if (simTimerRef.current) clearInterval(simTimerRef.current);
      setSimulating(false);
      setSimStep(0);
      setSimText("");
      return;
    }

    setFilterMode("happy");
    setSimulating(true);
    setSimStep(0);
    setSimText(simulationSteps[0].text);

    let step = 0;
    const interval = window.setInterval(() => {
      step++;
      if (step < simulationSteps.length) {
        setSimStep(step);
        setSimText(simulationSteps[step].text);
      } else {
        clearInterval(interval);
        window.setTimeout(() => {
          setSimulating(false);
          setSimStep(0);
          setSimText("");
        }, 3000);
      }
    }, 2400);

    simTimerRef.current = interval;
  };

  useEffect(() => {
    return () => {
      if (simTimerRef.current) clearInterval(simTimerRef.current);
    };
  }, []);

  // Determine if a node should be highlighted based on active filter
  const isNodeActive = (nodeId: string): boolean => {
    if (simulating) {
      return simulationSteps[simStep]?.nodeId === nodeId;
    }
    if (filterMode === "all") return true;
    if (filterMode === "happy") {
      return ["start", "retrieve", "context_grading", "generate", "check_grounding", "end"].includes(nodeId);
    }
    if (filterMode === "crag_loop") {
      return ["start", "retrieve", "context_grading", "rewrite"].includes(nodeId);
    }
    if (filterMode === "self_rag_loop") {
      return ["generate", "check_grounding", "repair_answer"].includes(nodeId);
    }
    if (filterMode === "fallback") {
      return ["context_grading", "no_evidence", "check_grounding", "repair_answer", "answer_fallback", "end"].includes(nodeId);
    }
    return true;
  };

  return (
    <div className="pd-tree-wrapper">
      {/* Top Toolbar: Filters, Controls, Simulation */}
      <div className="pd-tree-toolbar">
        {/* Filter Pills */}
        <div className="pd-filter-group">
          <span className="pd-filter-label">Flow Paths:</span>
          <button
            type="button"
            className={`pd-filter-btn ${filterMode === "all" ? "active" : ""}`}
            onClick={() => setFilterMode("all")}
          >
            All Paths
          </button>
          <button
            type="button"
            className={`pd-filter-btn ${filterMode === "happy" ? "active" : ""}`}
            onClick={() => setFilterMode("happy")}
          >
            ✨ Grounded Path (Direct)
          </button>
          <button
            type="button"
            className={`pd-filter-btn ${filterMode === "crag_loop" ? "active" : ""}`}
            onClick={() => setFilterMode("crag_loop")}
          >
            🔄 CRAG Rewrite Loop (Max 2)
          </button>
          <button
            type="button"
            className={`pd-filter-btn ${filterMode === "self_rag_loop" ? "active" : ""}`}
            onClick={() => setFilterMode("self_rag_loop")}
          >
            🛡️ Self-RAG Repair Loop (Max 2)
          </button>
          <button
            type="button"
            className={`pd-filter-btn ${filterMode === "fallback" ? "active" : ""}`}
            onClick={() => setFilterMode("fallback")}
          >
            ⚠️ Safe Fallbacks
          </button>
        </div>

        {/* Action Controls */}
        <div className="pd-controls-group">
          <button
            type="button"
            className={`pd-sim-btn ${simulating ? "active-sim" : ""}`}
            onClick={startSimulation}
            title={simulating ? "Stop Simulation" : "Simulate Live Agent Execution"}
          >
            <Play size={14} className={simulating ? "spin-icon" : ""} />
            <span>{simulating ? "Simulating..." : "Simulate Flow"}</span>
          </button>

          <div className="pd-zoom-controls">
            <button
              type="button"
              className="pd-zoom-btn"
              onClick={() => setZoomLevel((z) => Math.max(0.7, z - 0.1))}
              title="Zoom Out"
            >
              <ZoomOut size={15} />
            </button>
            <span className="pd-zoom-text">{Math.round(zoomLevel * 100)}%</span>
            <button
              type="button"
              className="pd-zoom-btn"
              onClick={() => setZoomLevel((z) => Math.min(1.3, z + 0.1))}
              title="Zoom In"
            >
              <ZoomIn size={15} />
            </button>
            <button
              type="button"
              className="pd-zoom-btn"
              onClick={() => setZoomLevel(1)}
              title="Reset Zoom"
            >
              <RotateCcw size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Simulation Narrator HUD */}
      {simulating && (
        <div className="pd-sim-narrator">
          <Sparkles size={16} className="pd-sim-icon" />
          <span className="pd-sim-text">{simText}</span>
        </div>
      )}

      {/* Main Flow Canvas */}
      <div className="pd-canvas-container" style={{ transform: `scale(${zoomLevel})` }}>
        {/* =================================================================
           LEVEL 0: START
           ================================================================= */}
        <div className="pd-tree-row pd-center-row">
          <div
            className={`pd-node-card pd-node-start ${isNodeActive("start") ? "node-active" : "node-dimmed"} ${selectedNodeId === "start" ? "node-selected" : ""}`}
            onClick={() => onSelectNode(getNode("start"))}
            tabIndex={0}
            role="button"
          >
            <div className="pd-node-header">
              <span className="pd-node-pill pill-cyan">Entry Point</span>
              <span className="pd-node-info-icon"><Info size={13} /></span>
            </div>
            <h4 className="pd-node-title">START</h4>
            <p className="pd-node-sub">User Query Intake & State Initialization</p>
          </div>
        </div>

        {/* Connector: Start -> Retrieve */}
        <div className="pd-connector-vertical">
          <div className="pd-connector-line animated-pulse" />
          <ArrowDown size={18} className="pd-connector-arrow" />
        </div>

        {/* =================================================================
           LEVEL 1: RETRIEVE (HYBRID SEARCH + RERANK)
           ================================================================= */}
        <div className="pd-tree-row pd-center-row">
          <div
            className={`pd-node-card pd-node-retrieve ${isNodeActive("retrieve") ? "node-active" : "node-dimmed"} ${selectedNodeId === "retrieve" ? "node-selected" : ""}`}
            onClick={() => onSelectNode(getNode("retrieve"))}
            tabIndex={0}
            role="button"
          >
            <div className="pd-node-header">
              <span className="pd-node-pill pill-indigo">Retrieval Engine</span>
              <span className="pd-node-badge">Top 4 Chunks</span>
            </div>
            <h4 className="pd-node-title">Retrieve</h4>

            {/* Inner Sub-Components: Hybrid Search & Reranking */}
            <div className="pd-subcomponents-box">
              <div className="pd-sub-tag">
                <Search size={13} className="text-cyan" />
                <span>Hybrid Search</span>
                <span className="pd-sub-detail">Dense (MiniLM) + BM25 (Keyword) → RRF (k=60)</span>
              </div>
              <div className="pd-sub-tag">
                <Cpu size={13} className="text-purple" />
                <span>Reranking Doc</span>
                <span className="pd-sub-detail">Cross-Encoder (ms-marco) → Top_N=4</span>
              </div>
            </div>

            <div className="pd-node-footer-meta">
              <span>FAISS Store (`data/index/{'{id}'}`)</span>
              <span className="pd-inspect-link">Click for details →</span>
            </div>
          </div>
        </div>

        {/* Connector: Retrieve -> Context Grading */}
        <div className="pd-connector-vertical">
          <div className="pd-connector-line animated-pulse" />
          <ArrowDown size={18} className="pd-connector-arrow" />
        </div>

        {/* =================================================================
           LEVEL 2 & 3: CRAG SUBSYSTEM (Context Grading, Rewrite, No Evidence)
           ================================================================= */}
        <div className="pd-subsystem-bracket bracket-crag">
          <div className="pd-bracket-header">
            <div className="pd-bracket-title">
              <span className="pd-bracket-tag">CRAG</span>
              <span className="pd-bracket-name">Corrective RAG Subsystem</span>
            </div>
            <span className="pd-bracket-note">Relevance Evaluation & Query Refinement</span>
          </div>

          {/* Context Grading Node */}
          <div className="pd-tree-row pd-center-row">
            <div
              className={`pd-node-card pd-node-grading ${isNodeActive("context_grading") ? "node-active" : "node-dimmed"} ${selectedNodeId === "context_grading" ? "node-selected" : ""}`}
              onClick={() => onSelectNode(getNode("context_grading"))}
              tabIndex={0}
              role="button"
            >
              <div className="pd-node-header">
                <span className="pd-node-pill pill-amber">Quality Grader</span>
                <span className="pd-node-badge">ChatGroq (llama-3.3)</span>
              </div>
              <h4 className="pd-node-title">Context Grading</h4>
              <p className="pd-node-sub">Hallucination & Relevance Check</p>
              <div className="pd-criteria-chips">
                <span className="chip-relevant">✓ Relevant</span>
                <span className="chip-irrelevant">✗ Non-Relevant</span>
              </div>
            </div>
          </div>

          {/* 3 Outgoing Branches from Context Grading */}
          <div className="pd-branches-grid">
            {/* Branch 1: Relevant -> Generate */}
            <div className="pd-branch-column">
              <div className="pd-branch-indicator text-emerald">
                <div className="pd-branch-line line-emerald" />
                <span className="pd-branch-tag">Relevant Context</span>
                <ArrowDown size={16} />
              </div>

              <div
                className={`pd-node-card pd-node-generate ${isNodeActive("generate") ? "node-active" : "node-dimmed"} ${selectedNodeId === "generate" ? "node-selected" : ""}`}
                onClick={() => onSelectNode(getNode("generate"))}
                tabIndex={0}
                role="button"
              >
                <div className="pd-node-header">
                  <span className="pd-node-pill pill-emerald">Generator</span>
                  <span className="pd-node-badge">Ground Truth</span>
                </div>
                <h4 className="pd-node-title">Generate</h4>
                <p className="pd-node-sub"># Generate Answer</p>
                <div className="pd-node-detail-hint">Strictly constrained to context</div>
              </div>
            </div>

            {/* Branch 2: Irrelevant -> Rewrite Question (Loops back to Retrieve) */}
            <div className="pd-branch-column">
              <div className="pd-branch-indicator text-amber">
                <div className="pd-branch-line line-amber" />
                <span className="pd-branch-tag">Irrelevant (Retry &lt; 2)</span>
                <ArrowDown size={16} />
              </div>

              <div
                className={`pd-node-card pd-node-rewrite ${isNodeActive("rewrite") ? "node-active" : "node-dimmed"} ${selectedNodeId === "rewrite" ? "node-selected" : ""}`}
                onClick={() => onSelectNode(getNode("rewrite"))}
                tabIndex={0}
                role="button"
              >
                <div className="pd-node-header">
                  <span className="pd-node-pill pill-amber">Query Reformulation</span>
                  <span className="pd-retry-pill">Max Retry = 2</span>
                </div>
                <h4 className="pd-node-title">Rewrite</h4>
                <p className="pd-node-sub"># Rewrite Question Again</p>

                {/* Looping Arrow Indicator */}
                <div className="pd-loop-back-banner">
                  <RefreshCw size={14} className="spin-slow" />
                  <span>Back to Retrieve Node</span>
                </div>
              </div>
            </div>

            {/* Branch 3: No Evidence -> No_Evidence */}
            <div className="pd-branch-column">
              <div className="pd-branch-indicator text-rose">
                <div className="pd-branch-line line-rose" />
                <span className="pd-branch-tag">No Evidence (Retries Exceeded)</span>
                <ArrowDown size={16} />
              </div>

              <div
                className={`pd-node-card pd-node-noevidence ${isNodeActive("no_evidence") ? "node-active" : "node-dimmed"} ${selectedNodeId === "no_evidence" ? "node-selected" : ""}`}
                onClick={() => onSelectNode(getNode("no_evidence"))}
                tabIndex={0}
                role="button"
              >
                <div className="pd-node-header">
                  <span className="pd-node-pill pill-rose">Abstention</span>
                  <span className="pd-node-badge">Deterministic</span>
                </div>
                <h4 className="pd-node-title">No_Evidence</h4>
                <p className="pd-node-sub">Return It could not find</p>
                <div className="pd-node-detail-hint">Transparent refusal without fabrication</div>
              </div>
            </div>
          </div>
        </div>

        {/* Connector: Generate -> Self-RAG */}
        <div className="pd-connector-vertical">
          <div className="pd-connector-label">generate answer / hallucination eval</div>
          <div className="pd-connector-line animated-pulse" />
          <ArrowDown size={18} className="pd-connector-arrow" />
        </div>

        {/* =================================================================
           LEVEL 4: SELF-RAG SUBSYSTEM (Check Grounding, Repair, Fallback)
           ================================================================= */}
        <div className="pd-subsystem-bracket bracket-self-rag">
          <div className="pd-bracket-header">
            <div className="pd-bracket-title">
              <span className="pd-bracket-tag tag-purple">Self RAG</span>
              <span className="pd-bracket-name">Self-Reflective Grounding Subsystem</span>
            </div>
            <span className="pd-bracket-note">Fact-Checking & Factual Accuracy Repair</span>
          </div>

          {/* Check Grounding Node */}
          <div className="pd-tree-row pd-center-row">
            <div
              className={`pd-node-card pd-node-grounding ${isNodeActive("check_grounding") ? "node-active" : "node-dimmed"} ${selectedNodeId === "check_grounding" ? "node-selected" : ""}`}
              onClick={() => onSelectNode(getNode("check_grounding"))}
              tabIndex={0}
              role="button"
            >
              <div className="pd-node-header">
                <span className="pd-node-pill pill-purple">Grounding Evaluator</span>
                <span className="pd-node-badge">Self-RAG</span>
              </div>
              <h4 className="pd-node-title">Check Grounding</h4>
              <p className="pd-node-sub">Factual Alignment Against Retrieved Documents</p>
              <div className="pd-criteria-chips">
                <span className="chip-supported">✓ Supported</span>
                <span className="chip-unsupported">✗ Unsupported</span>
                <span className="chip-abstained">⊘ Abstained</span>
              </div>
            </div>
          </div>

          {/* Outgoing Paths from Check Grounding */}
          <div className="pd-branches-grid pd-self-rag-grid">
            {/* Direct Verified Path */}
            <div className="pd-direct-pass-box">
              <div className="pd-pass-badge text-emerald">
                <CheckCircle2 size={16} />
                <span>Supported / Abstained → Clean Termination to END</span>
              </div>
            </div>

            {/* Repair Answer Branch */}
            <div className="pd-branch-column">
              <div className="pd-branch-indicator text-purple">
                <span className="pd-branch-tag">Unsupported / Hallucinated</span>
                <ArrowDown size={16} />
              </div>

              <div
                className={`pd-node-card pd-node-repair ${isNodeActive("repair_answer") ? "node-active" : "node-dimmed"} ${selectedNodeId === "repair_answer" ? "node-selected" : ""}`}
                onClick={() => onSelectNode(getNode("repair_answer"))}
                tabIndex={0}
                role="button"
              >
                <div className="pd-node-header">
                  <span className="pd-node-pill pill-purple">Repair Specialist</span>
                  <span className="pd-retry-pill">MAX_RETRY = 2</span>
                </div>
                <h4 className="pd-node-title">Repair Answer</h4>
                <p className="pd-node-sub">Purges ungrounded facts; keeps verified claims</p>

                {/* Looping Arrow Indicator */}
                <div className="pd-loop-back-banner loop-purple">
                  <RefreshCw size={14} className="spin-slow" />
                  <span>Rewrite / Re-verify → Check Grounding</span>
                </div>
              </div>
            </div>

            {/* Fallback Branch */}
            <div className="pd-branch-column">
              <div className="pd-branch-indicator text-rose">
                <span className="pd-branch-tag">Retries Exceeded (&gt;= 2)</span>
                <ArrowDown size={16} />
              </div>

              <div
                className={`pd-node-card pd-node-fallback ${isNodeActive("answer_fallback") ? "node-active" : "node-dimmed"} ${selectedNodeId === "answer_fallback" ? "node-selected" : ""}`}
                onClick={() => onSelectNode(getNode("answer_fallback"))}
                tabIndex={0}
                role="button"
              >
                <div className="pd-node-header">
                  <span className="pd-node-pill pill-rose">Safety Fallback</span>
                  <span className="pd-node-badge">Final Net</span>
                </div>
                <h4 className="pd-node-title">Answer_Fallback</h4>
                <p className="pd-node-sub">Partial Evidence Disclaimer</p>
                <div className="pd-node-detail-hint">Transparently explains evidence boundary</div>
              </div>
            </div>
          </div>
        </div>

        {/* All Paths Converge to END */}
        <div className="pd-convergence-bar">
          <div className="pd-convergence-line" />
          <span className="pd-convergence-label">All Converge to END</span>
          <ArrowDown size={18} className="pd-connector-arrow" />
        </div>

        {/* =================================================================
           LEVEL 5: END
           ================================================================= */}
        <div className="pd-tree-row pd-center-row">
          <div
            className={`pd-node-card pd-node-end ${isNodeActive("end") ? "node-active" : "node-dimmed"} ${selectedNodeId === "end" ? "node-selected" : ""}`}
            onClick={() => onSelectNode(getNode("end"))}
            tabIndex={0}
            role="button"
          >
            <div className="pd-node-header">
              <span className="pd-node-pill pill-emerald">Delivery</span>
              <span className="pd-node-badge">Grounded</span>
            </div>
            <h4 className="pd-node-title">END</h4>
            <p className="pd-node-sub">Deliver Response + Stream Citations to User</p>
          </div>
        </div>
      </div>

      {/* Visual Legend */}
      <div className="pd-tree-legend">
        <div className="pd-legend-item">
          <span className="pd-legend-dot dot-normal" />
          <span>Execution Flow</span>
        </div>
        <div className="pd-legend-item">
          <span className="pd-legend-dot dot-conditional" />
          <span>Conditional Branch</span>
        </div>
        <div className="pd-legend-item">
          <span className="pd-legend-dot dot-retry" />
          <span>Retry Loop (Max 2 Cycles)</span>
        </div>
        <div className="pd-legend-item">
          <span className="pd-legend-dot dot-fallback" />
          <span>Safety Fallback / Abstention</span>
        </div>
      </div>
    </div>
  );
}
