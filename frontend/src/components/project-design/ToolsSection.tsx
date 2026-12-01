import React, { useState } from "react";
import {
  Wrench,
  ExternalLink,
  ShieldAlert,
  CheckCircle2,
  Cpu,
  FileCode2,
  Radio,
  ArrowRight,
  Lock,
  Search,
} from "lucide-react";
import {
  TOOLS_AND_INTEGRATIONS,
  type ToolItem,
} from "../../data/architectureData";

export default function ToolsSection() {
  const [filterType, setFilterType] = useState<string>("All");

  const filteredTools = TOOLS_AND_INTEGRATIONS.filter(
    (tool) => filterType === "All" || tool.type === filterType
  );

  return (
    <div className="pd-section-container" id="tools-integrations">
      <div className="pd-section-header">
        <div className="pd-section-badge">Agent Tooling Ecosystem</div>
        <h2 className="pd-section-title">Tools & Integrations Inventory</h2>
        <p className="pd-section-sub">
          7 specialized agent tools and services integrated directly into the LangGraph supervisor.
        </p>
      </div>

      {/* Verified Inventory Summary Counters */}
      <div className="pd-tools-metric-strip">
        <div className="pd-metric-tile">
          <span className="pd-metric-num">7</span>
          <span className="pd-metric-name">Agent Supervisor Tools</span>
          <span className="pd-metric-sub">Bound via <code>llm.bind_tools(tools)</code></span>
        </div>
        <div className="pd-metric-tile">
          <span className="pd-metric-num">5</span>
          <span className="pd-metric-name">External Services</span>
          <span className="pd-metric-sub">Groq, Tavily, Open-Meteo, Resend, Clerk</span>
        </div>
        <div className="pd-metric-tile">
          <span className="pd-metric-num">2</span>
          <span className="pd-metric-name">Ingestion Connectors</span>
          <span className="pd-metric-sub">PDF (PyPDF) & YouTube (Transcript API)</span>
        </div>
        <div className="pd-metric-tile">
          <span className="pd-metric-num">1</span>
          <span className="pd-metric-name">Human-in-the-Loop</span>
          <span className="pd-metric-sub">Strict verification for <code>send_email</code></span>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="pd-tool-filters">
        {["All", "Internal Agent Tool", "External Service"].map((type) => (
          <button
            key={type}
            type="button"
            className={`pd-tool-filter-btn ${filterType === type ? "active" : ""}`}
            onClick={() => setFilterType(type)}
          >
            {type}
          </button>
        ))}
      </div>

      {/* Tools Cards Grid */}
      <div className="pd-tools-grid">
        {filteredTools.map((tool) => (
          <div key={tool.id} className="pd-tool-card">
            <div className="pd-tool-top">
              <div className="pd-tool-badge-row">
                <span className="pd-tool-type-badge">{tool.type}</span>
                {tool.requiresApproval && (
                  <span className="pd-approval-badge">
                    <Lock size={12} /> Requires User Approval
                  </span>
                )}
              </div>
              <h3 className="pd-tool-title">{tool.name}</h3>
            </div>

            <p className="pd-tool-purpose">{tool.purpose}</p>

            <div className="pd-tool-usage-box">
              <span className="pd-label">Supervisor Routing:</span>
              <p>{tool.usedIn}</p>
            </div>

            <div className="pd-tool-io">
              <div className="pd-io-field">
                <span className="pd-io-label">Input Signature:</span>
                <code>{tool.inputs}</code>
              </div>
              <div className="pd-io-field">
                <span className="pd-io-label">Output Return:</span>
                <code>{tool.outputs}</code>
              </div>
            </div>

            <div className="pd-tool-footer">
              <FileCode2 size={13} className="text-slate" />
              <code className="pd-tool-file">{tool.sourceFile}</code>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
