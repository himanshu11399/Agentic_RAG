import {
  useRef,
  useState,
  useEffect,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  LoaderCircle,
  Lock,
  PlusCircle,
  Video,
  FileText,
  X,
} from "lucide-react";
import type { ServerHealthState } from "../services/chatApi";

interface ChatInputProps {
  onSend: (message: string) => void;
  isLoading: boolean;
  canAttachSources?: boolean;
  onAddYouTubeUrl?: (url: string) => Promise<void>;
  onUploadPdf?: (file: File) => Promise<void>;
  isMessageLimitReached?: boolean;
  isFileLimitReached?: boolean;
  filesUploaded?: number;
  fileLimit?: number;
  isAuthorized?: boolean;
  onOpenAccessModal?: (reason: "manual" | "message_limit" | "file_limit") => void;
  isServerUnavailable?: boolean;
  serverHealth?: ServerHealthState;
}

const MAX_LENGTH = 10_000;

export default function ChatInput({
  onSend,
  isLoading,
  canAttachSources = false,
  onAddYouTubeUrl,
  onUploadPdf,
  isMessageLimitReached = false,
  isFileLimitReached = false,
  filesUploaded = 0,
  fileLimit = 1,
  isAuthorized = false,
  onOpenAccessModal,
  isServerUnavailable = false,
  serverHealth = "online",
}: ChatInputProps) {
  const [showAttachments, setShowAttachments] = useState(false);
  const [activeTab, setActiveTab] = useState<"url" | "document">("url");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [isAddingSource, setIsAddingSource] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [sourceSuccess, setSourceSuccess] = useState("");
  const [message, setMessage] = useState("");
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!showAttachments) return;

    function handleClickOutside(event: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target as Node) &&
        !addBtnRef.current?.contains(event.target as Node)
      ) {
        setShowAttachments(false);
      }
    }

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setShowAttachments(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [showAttachments]);

  const canSend =
    message.trim().length > 0 &&
    !isLoading &&
    !isMessageLimitReached &&
    !isServerUnavailable;
  const isPdfUploadLocked = !isAuthorized && isFileLimitReached;

  function resizeTextarea() {
    const textarea = textareaRef.current;
    if (!textarea) return;

    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
    textarea.style.overflowY = textarea.scrollHeight > 160 ? "auto" : "hidden";
  }

  function handleChange(value: string) {
    setMessage(value.slice(0, MAX_LENGTH));
    requestAnimationFrame(resizeTextarea);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedMessage = message.trim();

    if (!trimmedMessage || isLoading || isMessageLimitReached || isServerUnavailable) {
      return;
    }

    onSend(trimmedMessage);
    setMessage("");

    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.overflowY = "hidden";
    }
  }

  async function handleAddYouTube() {
    const url = youtubeUrl.trim();

    if (!url || isAddingSource || !onAddYouTubeUrl) return;

    setIsAddingSource(true);
    setSourceError("");
    setSourceSuccess("");

    try {
      await onAddYouTubeUrl(url);
      setYoutubeUrl("");
      setSourceSuccess("YouTube source added and ready.");
    } catch (error) {
      setSourceError(
        error instanceof Error ? error.message : "Failed to add source.",
      );
    } finally {
      setIsAddingSource(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }

  async function handleUploadPdf() {
    if (isPdfUploadLocked) {
      setSourceError(
        `Standard plan allows ${fileLimit} free file upload. Enter an access code to upload more.`,
      );
      onOpenAccessModal?.("file_limit");
      return;
    }

    if (!selectedPdf || isAddingSource || !onUploadPdf) return;

    setIsAddingSource(true);
    setSourceError("");
    setSourceSuccess("");

    try {
      await onUploadPdf(selectedPdf);

      setSelectedPdf(null);
      if (pdfInputRef.current) {
        pdfInputRef.current.value = "";
      }
      setSourceSuccess("pdf uploaded successfully");
    } catch (error) {
      setSourceError(
        error instanceof Error ? error.message : "Failed to upload PDF.",
      );
    } finally {
      setIsAddingSource(false);
    }
  }
  return (
    <form ref={formRef} className="pill-composer" onSubmit={handleSubmit}>
      <button
        ref={addBtnRef}
        type="button"
        className="composer-add-btn"
        aria-label="Commands and attachments"
        title={
          canAttachSources
            ? "Add a source"
            : "Start a chat first to add sources"
        }
        onClick={() => setShowAttachments((value) => !value)}
        disabled={!canAttachSources || isLoading || isServerUnavailable}
      >
        <PlusCircle size={20} />
      </button>

      {showAttachments && (
        <div ref={menuRef} className="attachment-menu">
          <div className="attachment-menu-header">
            <div className="attachment-tabs">
              <button
                type="button"
                className={`attachment-tab ${activeTab === "url" ? "active" : ""}`}
                onClick={() => setActiveTab("url")}
              >
                <Video size={14} />
                <span>YouTube URL</span>
              </button>
              <button
                type="button"
                className={`attachment-tab ${activeTab === "document" ? "active" : ""}`}
                onClick={() => setActiveTab("document")}
              >
                <FileText size={14} />
                <span>Document</span>
              </button>
            </div>
            <button
              type="button"
              className="attachment-close-btn"
              aria-label="Close attachments"
              onClick={() => setShowAttachments(false)}
            >
              <X size={15} />
            </button>
          </div>

          {activeTab === "url" ? (
            <div className="attachment-body">
              <label htmlFor="youtube-source-url" className="attachment-label">
                YouTube video URL
              </label>
              <div className="attachment-input-row">
                <input
                  id="youtube-source-url"
                  type="url"
                  className="attachment-url-input"
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={youtubeUrl}
                  onChange={(event) => setYoutubeUrl(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.stopPropagation();
                      void handleAddYouTube();
                    }
                  }}
                  disabled={isAddingSource}
                  required
                />
                <button
                  type="button"
                  className="attachment-submit-btn"
                  onClick={() => void handleAddYouTube()}
                  disabled={!youtubeUrl.trim() || isAddingSource}
                >
                  {isAddingSource ? (
                    <>
                      <LoaderCircle className="spin" size={13} />
                      <span>Processing...</span>
                    </>
                  ) : (
                    "Add YouTube"
                  )}
                </button>
              </div>

              {sourceError && (
                <p className="attachment-alert error" role="alert">
                  {sourceError}
                </p>
              )}
              {sourceSuccess && (
                <p className="attachment-alert success" role="status">
                  {sourceSuccess}
                </p>
              )}
            </div>
          ) : (
            <div className="attachment-body">
              <div className="attachment-doc-box">
                <FileText size={22} className="attachment-doc-icon" />

                <p className="attachment-doc-title">Upload a PDF document</p>

                <span className="attachment-doc-desc">
                  {isAuthorized
                    ? "Authorized Access: Unlimited PDF uploads enabled (up to 20 MB per file)."
                    : `Standard plan: ${Math.min(filesUploaded, fileLimit)}/${fileLimit} free file upload used (up to 20 MB).`}
                </span>

                {isPdfUploadLocked ? (
                  <div className="attachment-limit-locked">
                    <div className="attachment-limit-locked-msg">
                      <Lock size={14} />
                      <span>
                        Free upload limit reached ({fileLimit}/{fileLimit} file
                        used).
                      </span>
                    </div>
                    <button
                      type="button"
                      className="attachment-submit-btn"
                      onClick={() => {
                        setShowAttachments(false);
                        onOpenAccessModal?.("file_limit");
                      }}
                    >
                      Unlock Unlimited Uploads
                    </button>
                  </div>
                ) : (
                  <>
                    <input
                      ref={pdfInputRef}
                      type="file"
                      accept=".pdf,application/pdf"
                      hidden
                      onChange={(event) => {
                        const file = event.target.files?.[0] ?? null;

                        setSourceError("");
                        setSourceSuccess("");

                        if (!file) {
                          setSelectedPdf(null);
                          return;
                        }

                        if (!file.name.toLowerCase().endsWith(".pdf")) {
                          setSelectedPdf(null);
                          setSourceError("Please select a PDF file.");
                          event.target.value = "";
                          return;
                        }

                        if (file.size > 20 * 1024 * 1024) {
                          setSelectedPdf(null);
                          setSourceError("PDF file size must not exceed 20 MB.");
                          event.target.value = "";
                          return;
                        }

                        setSelectedPdf(file);
                      }}
                      disabled={isAddingSource}
                    />

                    <button
                      type="button"
                      className="attachment-submit-btn"
                      onClick={() => pdfInputRef.current?.click()}
                      disabled={isAddingSource}
                    >
                      Choose PDF
                    </button>

                    {selectedPdf && (
                      <p className="attachment-doc-desc">
                        Selected: {selectedPdf.name}
                      </p>
                    )}

                    <button
                      type="button"
                      className="attachment-submit-btn"
                      onClick={() => void handleUploadPdf()}
                      disabled={!selectedPdf || isAddingSource || !onUploadPdf}
                    >
                      {isAddingSource ? (
                        <>
                          <LoaderCircle className="spin" size={13} />
                          <span>Uploading and indexing...</span>
                        </>
                      ) : (
                        "Upload and index"
                      )}
                    </button>
                  </>
                )}
              </div>

              {sourceError && (
                <p className="attachment-alert error" role="alert">
                  {sourceError}
                </p>
              )}

              {sourceSuccess && (
                <p className="attachment-alert success" role="status">
                  {sourceSuccess}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <textarea
        ref={textareaRef}
        aria-label="Message your AI assistant"
        placeholder={
          isServerUnavailable
            ? serverHealth === "waking"
              ? "Server is starting up — please wait..."
              : serverHealth === "checking"
                ? "Checking server availability..."
                : "Server unavailable — wake up server to chat"
            : isMessageLimitReached
              ? "Message limit reached — Unlock Full Access to continue"
              : "Type '/' for commands"
        }
        value={message}
        onChange={(event) => handleChange(event.target.value)}
        onKeyDown={handleKeyDown}
        disabled={isLoading || isMessageLimitReached || isServerUnavailable}
        maxLength={MAX_LENGTH}
        rows={1}
      />

      <button
        type="submit"
        className="green-send-btn"
        aria-label={isLoading ? "Sending message" : "Send message"}
        title={isLoading ? "Sending message..." : "Send message"}
        disabled={!canSend}
      >
        {isLoading ? (
          <LoaderCircle className="spin" size={17} />
        ) : (
          <ArrowUp size={18} />
        )}
      </button>
    </form>
  );
}
