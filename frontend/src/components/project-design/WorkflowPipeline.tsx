import React, { useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  FileCode2,
  Layers,
  ChevronRight,
  Clock,
  Sparkles,
} from "lucide-react";
import {
  WORKFLOW_STAGES,
  type WorkflowStage,
} from "../../data/architectureData";

export default function WorkflowPipeline() {
  const [selectedStageId, setSelectedStageId] = useState<number>(1);

  const activeStage =
    WORKFLOW_STAGES.find((s) => s.id === selectedStageId) || WORKFLOW_STAGES[0];

  return (
    <div className="pd-section-container" id="workflow">
      <div className="pd-section-header">
        <div className="pd-section-badge">Step-by-Step Lifecycle</div>
        <h2 className="pd-section-title">End-to-End Processing Workflow</h2>
        <p className="pd-section-sub">
          Detailed breakdown of how a single user question traverses retrieval, verification, and grounded generation.
        </p>
      </div>

      {/* Horizontal Stage Stepper / Tab Strip */}
      <div className="pd-stepper-wrap">
        <div className="pd-stepper-track">
          {WORKFLOW_STAGES.map((stage) => {
            const isActive = stage.id === selectedStageId;
            return (
              <button
                key={stage.id}
                type="button"
                className={`pd-step-pill ${isActive ? "active" : ""}`}
                onClick={() => setSelectedStageId(stage.id)}
              >
                <span className="pd-step-num">{stage.id}</span>
                <span className="pd-step-title">{stage.title.split(". ")[1]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Stage Detail Showcase */}
      <div className="pd-stage-showcase">
        <div className="pd-stage-main">
          <div className="pd-stage-top">
            <span className="pd-stage-num-badge">Stage {activeStage.id} of 10</span>
            <span className="pd-stage-tech-count">
              {activeStage.technologies.length} Frameworks involved
            </span>
          </div>

          <h3 className="pd-stage-headline">{activeStage.title}</h3>
          <p className="pd-stage-short">{activeStage.shortDesc}</p>
          <div className="pd-stage-desc-box">{activeStage.detailedDesc}</div>

          {/* Tech Badges */}
          <div className="pd-stage-techs">
            <span className="pd-techs-label">Active Technologies:</span>
            <div className="pd-techs-list">
              {activeStage.technologies.map((t, idx) => (
                <span key={idx} className="pd-stage-tech-tag">
                  {t}
                </span>
              ))}
            </div>
          </div>

          <div className="pd-stage-footer">
            <FileCode2 size={14} className="text-slate" />
            <span className="pd-stage-source-label">Source File:</span>
            <code className="pd-stage-source-code">{activeStage.sourceFile}</code>
          </div>
        </div>

        {/* Quick Stepper Navigation Buttons */}
        <div className="pd-stage-nav-buttons">
          <button
            type="button"
            className="pd-nav-btn"
            disabled={activeStage.id <= 1}
            onClick={() => setSelectedStageId((id) => Math.max(1, id - 1))}
          >
            ← Previous Stage
          </button>
          <span className="pd-nav-indicator">
            {activeStage.id} / {WORKFLOW_STAGES.length}
          </span>
          <button
            type="button"
            className="pd-nav-btn pd-nav-next"
            disabled={activeStage.id >= WORKFLOW_STAGES.length}
            onClick={() =>
              setSelectedStageId((id) => Math.min(WORKFLOW_STAGES.length, id + 1))
            }
          >
            Next Stage →
          </button>
        </div>
      </div>
    </div>
  );
}
