import React from "react";
import {
  X,
  FileCode2,
  Cpu,
  Layers,
  ArrowRight,
  ShieldAlert,
  RotateCcw,
  CheckCircle2,
  ExternalLink,
} from "lucide-react";
import type { ArchitectureNode } from "../../data/architectureData";

interface NodeDetailModalProps {
  node: ArchitectureNode | null;
  onClose: () => void;
}

export default function NodeDetailModal({ node, onClose }: NodeDetailModalProps) {
  if (!node) return null;

  return (
    <div className="pd-modal-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div className="pd-modal-container" onClick={(e) => e.stopPropagation()}>
        {/* Modal Header */}
        <div className="pd-modal-header">
          <div className="pd-modal-title-group">
            <div className="pd-modal-badge">
              {node.subsystem ? node.subsystem : "Core Stage"}
            </div>
            <h3 className="pd-modal-title">{node.label}</h3>
          </div>
          <button
            type="button"
            className="pd-modal-close-btn"
            onClick={onClose}
            aria-label="Close details"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="pd-modal-body">
          {/* Overview Section */}
          <div className="pd-modal-section">
            <h4 className="pd-section-label">
              <Layers size={15} /> Overview & Purpose
            </h4>
            <p className="pd-modal-desc">{node.description}</p>
            <div className="pd-purpose-box">
              <strong>Purpose:</strong> {node.purpose}
            </div>
          </div>

          {/* I/O Specifications */}
          <div className="pd-modal-grid">
            <div className="pd-io-card">
              <div className="pd-io-title">
                <span className="pd-dot pd-dot-cyan" /> Input Specification
              </div>
              <code className="pd-io-code">{node.input}</code>
            </div>

            <div className="pd-io-card">
              <div className="pd-io-title">
                <span className="pd-dot pd-dot-emerald" /> Output Specification
              </div>
              <code className="pd-io-code">{node.output}</code>
            </div>
          </div>

          {/* Codebase Verification */}
          <div className="pd-modal-section">
            <h4 className="pd-section-label">
              <FileCode2 size={15} /> Source Implementation
            </h4>
            <div className="pd-file-badge">
              <code>{node.sourceFile}</code>
            </div>
          </div>

          {/* Technologies Used */}
          <div className="pd-modal-section">
            <h4 className="pd-section-label">
              <Cpu size={15} /> Technologies & Models
            </h4>
            <div className="pd-tech-tags">
              {node.technologies.map((tech, idx) => (
                <span key={idx} className="pd-tech-tag">
                  {tech}
                </span>
              ))}
            </div>
          </div>

          {/* Retry & Failure Handling if applicable */}
          {(node.retryLimit !== undefined || node.failureHandling) && (
            <div className="pd-modal-section pd-retry-section">
              <h4 className="pd-section-label">
                <RotateCcw size={15} /> Retry Boundary & Safety
              </h4>
              {node.retryLimit !== undefined && (
                <div className="pd-retry-badge">
                  <strong>Max Retry Limit:</strong> {node.retryLimit} cycles
                </div>
              )}
              {node.failureHandling && (
                <p className="pd-failure-text">
                  <ShieldAlert size={14} className="pd-warn-icon" />
                  {node.failureHandling}
                </p>
              )}
            </div>
          )}

          {/* Detailed Verification Notes */}
          <div className="pd-modal-section">
            <h4 className="pd-section-label">
              <CheckCircle2 size={15} /> Verified Codebase Mechanics
            </h4>
            <ul className="pd-details-list">
              {node.details.map((detail, idx) => (
                <li key={idx}>{detail}</li>
              ))}
            </ul>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="pd-modal-footer">
          <span className="pd-status-pill">
            <span className="status-dot" /> Verified in Codebase
          </span>
          <button type="button" className="pd-primary-btn" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
