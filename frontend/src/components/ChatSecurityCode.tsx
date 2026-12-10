import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";

export type UnlockReason = "manual" | "message_limit" | "file_limit";

interface ChatSecurityCodeProps {
  isOpen: boolean;
  onClose: () => void;
  onVerifyCode: (code: string) => Promise<void>;
  reason?: UnlockReason;
  messageLimit?: number;
  fileLimit?: number;
  isAuthorized?: boolean;
}

function ChatSecurityCodeContent({
  onClose,
  onVerifyCode,
  reason = "manual",
  messageLimit = 10,
  fileLimit = 1,
  isAuthorized = false,
}: Omit<ChatSecurityCodeProps, "isOpen">) {
  const [code, setCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [isSuccess, setIsSuccess] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isVerifying) {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isVerifying, onClose]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const description =
    reason === "message_limit"
      ? `You've used all ${messageLimit} free Standard messages. Enter your Chat Security Code to unlock unlimited messages and document uploads.`
      : reason === "file_limit"
        ? `Standard accounts allow ${fileLimit} free file upload. Enter your Chat Security Code to unlock unlimited uploads and messages.`
        : "Upgrade from Standard tier to Authorized Access using your Chat Security Code. Unlimited usage remains subject to AI provider limits.";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      setErrorMessage("Please enter a Chat Security Code.");
      inputRef.current?.focus();
      return;
    }

    if (isVerifying || isSuccess) return;

    setIsVerifying(true);
    setErrorMessage("");

    try {
      await onVerifyCode(trimmed);
      setIsSuccess(true);
      setCode("");
      closeTimerRef.current = window.setTimeout(() => {
        onClose();
      }, 950);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to verify security code. Please try again.",
      );
      inputRef.current?.focus();
    } finally {
      setIsVerifying(false);
    }
  }

  return (
    <div
      className="share-modal-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isVerifying) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-access-title"
    >
      <div className="share-modal-card access-modal-card">
        <div className="share-modal-header access-modal-header">
          <div className="access-modal-heading-wrap">
            <div className="access-modal-icon-badge" aria-hidden="true">
              {isAuthorized || isSuccess ? (
                <ShieldCheck size={20} />
              ) : (
                <KeyRound size={20} />
              )}
            </div>
            <div className="share-modal-title-group">
              <h2 id="unlock-access-title" className="share-modal-title">
                {isAuthorized || isSuccess
                  ? "Authorized Access Active"
                  : "Unlock Full Access"}
              </h2>
              <p className="access-modal-subtitle">
                Two-Tier Agentic RAG Security Verification
              </p>
            </div>
          </div>

          <button
            type="button"
            className="share-modal-close-btn"
            onClick={onClose}
            disabled={isVerifying}
            aria-label="Close unlock dialog"
          >
            <X size={18} />
          </button>
        </div>

        <div className="access-modal-body">
          {isAuthorized && !isSuccess ? (
            <div className="access-status-panel success" role="status">
              <ShieldCheck size={20} />
              <div>
                <strong>You already have Authorized Access.</strong>
                <p>
                  Unlimited messages and document uploads are active for your
                  session (subject to API provider limits).
                </p>
              </div>
            </div>
          ) : isSuccess ? (
            <div className="access-status-panel success" role="status">
              <CheckCircle2 size={20} />
              <div>
                <strong>Code verified! Full access unlocked.</strong>
                <p>
                  Your session now has unlimited messages and file uploads.
                </p>
              </div>
            </div>
          ) : (
            <>
              <p className="access-modal-description">{description}</p>

              <div className="access-tier-highlights">
                <div className="access-highlight-item">
                  <Sparkles size={14} />
                  <span>Unlimited chat messages (provider limits apply)</span>
                </div>
                <div className="access-highlight-item">
                  <ShieldCheck size={14} />
                  <span>Unlimited PDF uploads &amp; RAG indexing</span>
                </div>
              </div>

              <form onSubmit={(e) => void handleSubmit(e)} className="access-code-form">
                <label htmlFor="chat-security-code-input" className="access-code-label">
                  Chat Security Code
                </label>
                <div className="access-code-input-wrap">
                  <input
                    ref={inputRef}
                    id="chat-security-code-input"
                    type={showCode ? "text" : "password"}
                    className="access-code-input"
                    placeholder="Enter security code"
                    value={code}
                    onChange={(event) => {
                      setCode(event.target.value);
                      if (errorMessage) setErrorMessage("");
                    }}
                    disabled={isVerifying}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="access-code-visibility-btn"
                    onClick={() => setShowCode((prev) => !prev)}
                    aria-label={
                      showCode ? "Hide security code" : "Show security code"
                    }
                    disabled={isVerifying}
                  >
                    {showCode ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>

                {errorMessage && (
                  <div className="access-status-panel error" role="alert">
                    <AlertCircle size={16} />
                    <span>{errorMessage}</span>
                  </div>
                )}

                <div className="access-modal-footer">
                  <button
                    type="button"
                    className="access-cancel-btn"
                    onClick={onClose}
                    disabled={isVerifying}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="access-verify-btn"
                    disabled={isVerifying || !code.trim()}
                  >
                    {isVerifying ? (
                      <>
                        <LoaderCircle className="spin" size={15} />
                        <span>Verifying...</span>
                      </>
                    ) : (
                      <>
                        <KeyRound size={15} />
                        <span>Verify &amp; Unlock</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ChatSecurityCode({
  isOpen,
  ...props
}: ChatSecurityCodeProps) {
  if (!isOpen) return null;

  return <ChatSecurityCodeContent {...props} />;
}
