import { useEffect, useState } from "react";
import { Sparkles, Square } from "lucide-react";
import ChatGptIcon from "./ChatGptIcon";

interface ThinkingIndicatorProps {
  onStop?: () => void;
  statusMessage?: string;
}

const STAGES = [
  { text: "Thinking...", delay: 0 },
  { text: "Generating your answer...", delay: 2500 },
  { text: "Preparing your answer...", delay: 6500 },
];

export default function ThinkingIndicator({
  onStop,
  statusMessage,
}: ThinkingIndicatorProps) {
  const [stageIndex, setStageIndex] = useState(0);
  const [isTransitioning, setIsTransitioning] = useState(false);

  useEffect(() => {
    // If a custom status message is provided, don't run automated progression
    if (statusMessage) return;

    const timer1 = window.setTimeout(() => {
      setIsTransitioning(true);
      window.setTimeout(() => {
        setStageIndex(1);
        setIsTransitioning(false);
      }, 150);
    }, 2500);

    const timer2 = window.setTimeout(() => {
      setIsTransitioning(true);
      window.setTimeout(() => {
        setStageIndex(2);
        setIsTransitioning(false);
      }, 150);
    }, 6500);

    return () => {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
    };
  }, [statusMessage]);

  const currentStatus = statusMessage || STAGES[stageIndex].text;

  return (
    <div
      className="chat-msg-row assistant-msg-row ai-thinking-row"
      role="status"
      aria-live="polite"
      aria-label="AI assistant is thinking"
      data-testid="ai-thinking-indicator"
    >
      <div className="assistant-msg-card ai-thinking-card">
        {/* Header with Sparkle Badge, Status Text, and Animated Dots */}
        <div className="ai-thinking-header">
          <div className="ai-thinking-badge" aria-hidden="true">
            <Sparkles size={14} className="ai-thinking-sparkle" />
          </div>

          <span
            className={`ai-thinking-status-text ${
              isTransitioning ? "transitioning" : ""
            }`}
          >
            {currentStatus}
          </span>

          <div
            className="ai-typing-indicator"
            aria-hidden="true"
            data-testid="typing-dots"
          >
            <span className="typing-dot" />
            <span className="typing-dot" />
            <span className="typing-dot" />
          </div>
        </div>

        {/* Ambient Shimmer Lines */}
        <div className="ai-thinking-shimmer-container" aria-hidden="true">
          <div className="ai-thinking-shimmer-line line-1" />
          <div className="ai-thinking-shimmer-line line-2" />
          <div className="ai-thinking-shimmer-line line-3" />
        </div>
      </div>

      {/* Assistant Footer with Glowing Avatar and Stop Generating Button */}
      <div className="assistant-msg-footer ai-thinking-footer">
        <div
          className="bot-circle-avatar ai-thinking-avatar"
          aria-label="Assistant thinking indicator"
        >
          <ChatGptIcon size={20} />
          <span className="ai-avatar-pulse-ring" aria-hidden="true" />
        </div>

        <div className="assistant-actions">
          <span className="msg-timestamp">Just now</span>

          {onStop && (
            <button
              type="button"
              className="msg-action-btn stop-gen-btn"
              onClick={onStop}
              aria-label="Stop generating response"
              title="Stop generating"
            >
              <Square size={11} className="stop-square-icon" />
              <span>Stop generating</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
