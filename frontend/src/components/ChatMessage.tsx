import { useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, RotateCcw, ThumbsUp, ThumbsDown } from "lucide-react";

import ChatGptIcon from "./ChatGptIcon";
import MarkdownCode from "./MarkdownCode";
import type { Message } from "./ChatMessage.types";

interface ChatMessageProps {
  message: Message;
  onRegenerate?: () => void;
  onEdit?: (newContent: string) => void;
  userAvatarUrl?: string;
}

import { preprocessMarkdown } from "../utils/markdownUtils";

const markdownComponents: Components = {
  // Avoid nested <pre> around MarkdownCode
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => (
    <MarkdownCode className={className}>{children}</MarkdownCode>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="markdown-link"
    >
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="markdown-table-wrapper">
      <table className="markdown-table">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="markdown-thead">{children}</thead>,
  tbody: ({ children }) => <tbody className="markdown-tbody">{children}</tbody>,
  tr: ({ children }) => <tr className="markdown-tr">{children}</tr>,
  th: ({ children, style }) => (
    <th className="markdown-th" style={style}>
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td className="markdown-td" style={style}>
      {children}
    </td>
  ),
  h1: ({ children }) => <h1 className="markdown-h1">{children}</h1>,
  h2: ({ children }) => <h2 className="markdown-h2">{children}</h2>,
  h3: ({ children }) => <h3 className="markdown-h3">{children}</h3>,
  h4: ({ children }) => <h4 className="markdown-h4">{children}</h4>,
  h5: ({ children }) => <h5 className="markdown-h5">{children}</h5>,
  h6: ({ children }) => <h6 className="markdown-h6">{children}</h6>,
  ul: ({ children }) => <ul className="markdown-ul">{children}</ul>,
  ol: ({ children }) => <ol className="markdown-ol">{children}</ol>,
  li: ({ children }) => <li className="markdown-li">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="markdown-blockquote">{children}</blockquote>
  ),
  hr: () => <hr className="markdown-hr" />,
  p: ({ children }) => <p className="markdown-p">{children}</p>,
};

export default function ChatMessage({
  message,
  onRegenerate,
  onEdit,
  userAvatarUrl = "/avatar.jpg",
}: ChatMessageProps) {
  const isUser = message.role === "user";
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<"up" | "down" | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState(message.content);

  async function handleCopyMessage() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function handleSaveEdit() {
    const trimmed = editContent.trim();
    if (!trimmed) return;
    if (trimmed !== message.content && onEdit) {
      onEdit(trimmed);
    }
    setIsEditing(false);
  }

  function handleCancelEdit() {
    setEditContent(message.content);
    setIsEditing(false);
  }

  if (isUser) {
    return (
      <div className="chat-msg-row user-msg-row">
        <div className="user-msg-container">
          <div className="user-msg-bubble">
            {isEditing ? (
              <div className="user-edit-box">
                <textarea
                  className="user-edit-textarea"
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSaveEdit();
                    }
                    if (e.key === "Escape") {
                      handleCancelEdit();
                    }
                  }}
                  autoFocus
                  rows={Math.min(5, Math.max(2, editContent.split("\n").length))}
                />
                <div className="user-edit-actions">
                  <button
                    type="button"
                    className="user-edit-save-btn"
                    onClick={handleSaveEdit}
                  >
                    Save & Submit
                  </button>
                  <button
                    type="button"
                    className="user-edit-cancel-btn"
                    onClick={handleCancelEdit}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="user-msg-text">{message.content}</div>
            )}
          </div>
          <div className="user-avatar-wrap">
            <img
              src={userAvatarUrl}
              alt="User"
              className="user-profile-img"
              onError={(e) => {
                // Fallback to icon if avatar image fails to load
                (e.target as HTMLElement).style.display = "none";
              }}
            />
          </div>
        </div>

        <div className="user-msg-footer">
          <span className="msg-timestamp">Just now</span>
          {onEdit && !isEditing && (
            <button
              type="button"
              className="msg-action-btn edit-btn"
              onClick={() => setIsEditing(true)}
              aria-label="Edit message"
            >
              Edit
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="chat-msg-row assistant-msg-row">
      <div className="assistant-msg-card">
        <div className="markdown-content">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            rehypePlugins={[rehypeHighlight]}
            components={markdownComponents}
          >
            {preprocessMarkdown(message.content)}
          </ReactMarkdown>
        </div>
      </div>

      <div className="assistant-msg-footer">
        <div className="bot-circle-avatar" aria-label="ChatGPT">
          <ChatGptIcon size={20} />
        </div>

        <div className="assistant-actions">
          <span className="msg-timestamp">Just now</span>

          <button
            type="button"
            className="msg-action-btn"
            onClick={() => void handleCopyMessage()}
            aria-label={copied ? "Response copied" : "Copy response"}
            title={copied ? "Copied!" : "Copy"}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>

          {onRegenerate && (
            <button
              type="button"
              className="msg-action-btn"
              onClick={onRegenerate}
              aria-label="Regenerate response"
            >
              <RotateCcw size={12} />
              <span>Regenerate response</span>
            </button>
          )}

          <div className="feedback-btns">
            <button
              type="button"
              className={`feedback-btn ${feedback === "up" ? "active" : ""}`}
              onClick={() => setFeedback((f) => (f === "up" ? null : "up"))}
              aria-label="Thumbs up"
            >
              <ThumbsUp size={13} />
            </button>
            <button
              type="button"
              className={`feedback-btn ${feedback === "down" ? "active" : ""}`}
              onClick={() => setFeedback((f) => (f === "down" ? null : "down"))}
              aria-label="Thumbs down"
            >
              <ThumbsDown size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
