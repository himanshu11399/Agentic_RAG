import { useEffect, useRef } from "react";
import { Copy, Download, Link2, Share2, X } from "lucide-react";
import type { Conversation } from "../types/conversation";

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  conversation: Conversation | null;
  onCopyLink: () => void;
  onCopyTranscript: () => void;
  onExportMarkdown: () => void;
}

export default function ShareModal({
  isOpen,
  onClose,
  conversation,
  onCopyLink,
  onCopyTranscript,
  onExportMarkdown,
}: ShareModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !conversation) return null;

  async function handleNativeShare() {
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: conversation?.title || "AI Chat",
          text: `Check out this conversation: ${conversation?.title}`,
          url: window.location.href,
        });
        onClose();
      } catch {
        // User cancelled or aborted
      }
    } else {
      onCopyLink();
    }
  }

  const hasNativeShare = typeof navigator !== "undefined" && Boolean(navigator.share);

  return (
    <div
      className="share-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
    >
      <div className="share-modal-card" ref={modalRef}>
        <div className="share-modal-header">
          <div className="share-modal-title-group">
            <h2 id="share-modal-title" className="share-modal-title">
              Share Conversation
            </h2>
            <p className="share-modal-subtitle" title={conversation.title}>
              {conversation.title}
            </p>
          </div>
          <button
            type="button"
            className="share-modal-close-btn"
            onClick={onClose}
            aria-label="Close share dialog"
          >
            <X size={18} />
          </button>
        </div>

        <div className="share-modal-actions">
          <button
            type="button"
            className="share-action-item"
            onClick={() => {
              onCopyLink();
              onClose();
            }}
          >
            <div className="share-action-icon blue">
              <Link2 size={18} />
            </div>
            <div className="share-action-details">
              <span className="share-action-name">Copy Link</span>
              <span className="share-action-desc">
                Copy link to this conversation
              </span>
            </div>
          </button>

          <button
            type="button"
            className="share-action-item"
            onClick={() => {
              onCopyTranscript();
              onClose();
            }}
          >
            <div className="share-action-icon emerald">
              <Copy size={18} />
            </div>
            <div className="share-action-details">
              <span className="share-action-name">Copy Transcript</span>
              <span className="share-action-desc">
                Copy formatted Markdown transcript to clipboard
              </span>
            </div>
          </button>

          <button
            type="button"
            className="share-action-item"
            onClick={() => {
              onExportMarkdown();
              onClose();
            }}
          >
            <div className="share-action-icon purple">
              <Download size={18} />
            </div>
            <div className="share-action-details">
              <span className="share-action-name">Export Markdown (.md)</span>
              <span className="share-action-desc">
                Download conversation as a Markdown file
              </span>
            </div>
          </button>

          {hasNativeShare && (
            <button
              type="button"
              className="share-action-item"
              onClick={() => void handleNativeShare()}
            >
              <div className="share-action-icon orange">
                <Share2 size={18} />
              </div>
              <div className="share-action-details">
                <span className="share-action-name">More Share Options</span>
                <span className="share-action-desc">
                  Open your system share menu
                </span>
              </div>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
