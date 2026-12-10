import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  History,
  KeyRound,
  LoaderCircle,
  Lock,
  Menu,
  Moon,
  PhoneCall,
  Plus,
  Printer,
  Share2,
  ShieldCheck,
  Sparkles,
  Sun,
  GitFork,
} from "lucide-react";

import {
  addYouTubeSource,
  ChatApiError,
  createConversation as createServerConversation,
  deleteConversation,
  getAccessStatus,
  getConversationMessages,
  getServerHealth,
  listConversations,
  listConversationSources,
  processYouTubeSource,
  renameConversation,
  sendMessage,
  uploadPdfSource,
  verifySecurityCode,
  wakeUpServer,
  downloadFile,
} from "./services/chatApi";
import type {
  AccessStatus,
  ConversationSource,
  ServerHealthState,
} from "./services/chatApi";

import { useAuth, useUser, UserButton } from "@clerk/react";
import AuthScreen from "./components/AuthScreen";
import ChatSecurityCode, { type UnlockReason } from "./components/ChatSecurityCode";
import ServerHealthMonitor from "./components/ServerHealthMonitor";
import ProjectDesignPage from "./components/project-design/ProjectDesignPage";

import ChatMessage from "./components/ChatMessage";
import type { Message } from "./components/ChatMessage.types";
import ChatInput from "./components/ChatInput";
import ThinkingIndicator from "./components/ThinkingIndicator";
import ShareModal from "./components/ShareModal";
import Sidebar from "./components/Sidebar";
import type { Conversation } from "./types/conversation";
import "./App.css";

const REQUEST_TIMEOUT_MS = 60_000;
const HEALTH_POLL_INTERVAL_MS = 20_000;
const WAKE_POLL_TIMEOUT_MS = 180_000;

function getWakeStorageKey(userId: string | null | undefined): string {
  return `rag_server_wake_${userId || "anon"}`;
}

const DEFAULT_ACCESS_STATUS: AccessStatus = {
  tier: "standard",
  isAuthorized: false,
  messagesUsed: 0,
  messageLimit: 10,
  remainingMessages: 10,
  filesUploaded: 0,
  fileLimit: 1,
  remainingFiles: 1,
};

function createConversation(): Conversation {
  const now = Date.now();

  return {
    id: crypto.randomUUID(),
    title: "New chat",
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function createTitle(message: string): string {
  const normalized = message.trim().replace(/\s+/g, " ");
  const maxLength = 40;

  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength - 3)}...`
    : normalized || "New chat";
}

export default function App() {
  const { isLoaded, isSignedIn, getToken, userId } = useAuth();
  const { user } = useUser();

  const [sources, setSources] = useState<ConversationSource[]>([]);
  const [isLoadingSources, setIsLoadingSources] = useState(false);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [isConversationsLoaded, setIsConversationsLoaded] = useState(false);

  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null);

  const [isLoading, setIsLoading] = useState(false);
  const [loadingConversationId, setLoadingConversationId] = useState<
    string | null
  >(null);
  const [error, setError] = useState("");
  const [accessStatus, setAccessStatus] = useState<AccessStatus>(
    DEFAULT_ACCESS_STATUS,
  );
  const [isAccessModalOpen, setIsAccessModalOpen] = useState(false);
  const [unlockReason, setUnlockReason] = useState<UnlockReason>("manual");
  const hasAutoPromptedLimitRef = useRef(false);
  const [serverHealth, setServerHealth] = useState<ServerHealthState>("checking");
  const [serverStatusDetail, setServerStatusDetail] = useState("");
  const [wakeAttempted, setWakeAttempted] = useState(false);
  const [isWakeSubmitting, setIsWakeSubmitting] = useState(false);
  const wakeStartedAtRef = useRef<number | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? (window.matchMedia("(min-width: 768px)")?.matches ?? false)
      : false,
  );

  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("chatbot_theme");
      if (saved === "dark" || saved === "light") return saved;
    }
    return "light";
  });

  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("chatbot_bookmarked_ids");
        return saved ? JSON.parse(saved) : [];
      } catch {
        return [];
      }
    }
    return [];
  });

  const [currentView, setCurrentView] = useState<"chat" | "project-design">(() => {
    if (typeof window !== "undefined") {
      if (
        window.location.pathname === "/project-design" ||
        window.location.hash === "#project-design"
      ) {
        return "project-design";
      }
    }
    return "chat";
  });

  useEffect(() => {
    const handlePopState = () => {
      if (
        window.location.pathname === "/project-design" ||
        window.location.hash === "#project-design"
      ) {
        setCurrentView("project-design");
      } else {
        setCurrentView("chat");
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const navigateTo = (view: "chat" | "project-design") => {
    setCurrentView(view);
    if (typeof window !== "undefined") {
      if (view === "project-design") {
        window.history.pushState(null, "", "/project-design");
      } else {
        window.history.pushState(null, "", "/");
      }
    }
  };

  const [toast, setToast] = useState<{
    message: string;
    type?: "success" | "info" | "error";
  } | null>(null);

  const [shareModalOpen, setShareModalOpen] = useState(false);
  const toastTimeoutRef = useRef<number | null>(null);

  function showToast(
    message: string,
    type: "success" | "info" | "error" = "success",
  ) {
    if (toastTimeoutRef.current) {
      window.clearTimeout(toastTimeoutRef.current);
    }
    setToast({ message, type });
    toastTimeoutRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2800);
  }

  function toggleTheme() {
    const nextTheme = theme === "light" ? "dark" : "light";
    setTheme(nextTheme);
    try {
      localStorage.setItem("chatbot_theme", nextTheme);
    } catch {
      // ignore
    }
    showToast(`Switched to ${nextTheme} mode`, "info");
  }

  function handleToggleBookmark() {
    if (!activeConversation) {
      showToast("Start a conversation to bookmark it", "info");
      return;
    }

    const convId = activeConversation.id;
    const isBookmarked = bookmarkedIds.includes(convId);
    const updated = isBookmarked
      ? bookmarkedIds.filter((id) => id !== convId)
      : [...bookmarkedIds, convId];

    setBookmarkedIds(updated);
    try {
      localStorage.setItem("chatbot_bookmarked_ids", JSON.stringify(updated));
    } catch {
      // ignore
    }

    showToast(
      isBookmarked ? "Bookmark removed" : "Conversation bookmarked!",
      "success",
    );
  }

  function handlePrint() {
    if (!activeConversation || activeConversation.messages.length === 0) {
      showToast("No conversation messages to print yet.", "info");
      return;
    }
    window.print();
  }

  function handleOpenShare() {
    if (!activeConversation || activeConversation.messages.length === 0) {
      showToast("Start a conversation first to share it.", "info");
      return;
    }
    setShareModalOpen(true);
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Conversation link copied to clipboard!");
    } catch {
      showToast("Failed to copy link.", "error");
    }
  }

  async function handleCopyTranscript() {
    if (!activeConversation) return;

    const transcript = activeConversation.messages
      .map(
        (m) =>
          `**${m.role === "user" ? "User" : "ChatGPT"}**:\n${m.content}\n`,
      )
      .join("\n---\n\n");

    try {
      await navigator.clipboard.writeText(transcript);
      showToast("Transcript copied as Markdown!");
    } catch {
      showToast("Failed to copy transcript.", "error");
    }
  }

  function handleExportMarkdown() {
    if (!activeConversation) return;

    const transcript =
      `# ${activeConversation.title}\n\n*Created on ${new Date(
        activeConversation.createdAt,
      ).toLocaleString()}*\n\n---\n\n` +
      activeConversation.messages
        .map(
          (m) =>
            `### ${m.role === "user" ? "User" : "ChatGPT"}\n\n${m.content}\n`,
        )
        .join("\n---\n\n");

    const blob = new Blob([transcript], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeConversation.title.replace(/[^a-zA-Z0-9_-]/g, "_")}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("Downloaded conversation as .md");
  }

  async function handleEditUserMessage(messageId: string, newContent: string) {
    if (!activeConversationId || isLoading) return;

    const conversation = conversations.find(
      (item) => item.id === activeConversationId,
    );
    if (!conversation) return;

    const messageIndex = conversation.messages.findIndex(
      (m) => m.id === messageId,
    );
    if (messageIndex === -1) return;

    const updatedMessages = conversation.messages.slice(0, messageIndex + 1);
    updatedMessages[messageIndex] = {
      ...updatedMessages[messageIndex],
      content: newContent,
      timestamp: Date.now(),
    };

    setConversations((previous) =>
      previous.map((item) =>
        item.id === activeConversationId
          ? { ...item, messages: updatedMessages, updatedAt: Date.now() }
          : item,
      ),
    );

    const history = updatedMessages.slice(0, messageIndex).slice(-20);
    if (serverHealth !== "online") {
      return;
    }
    if (isMessageLimitReached) {
      openAccessModal("message_limit");
      return;
    }
    await requestReply(activeConversationId, newContent, history);
  }

  const bottomRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const loadedMessagesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isLoaded) return;

    // Cancel requests associated with the previous account.
    requestRef.current?.abort();
    requestRef.current = null;

    // Clear conversations and cached message history.
    setConversations([]);
    setActiveConversationId(null);
    setIsLoading(false);
    setLoadingConversationId(null);
    setError("");
    setIsConversationsLoaded(false);
    setAccessStatus(DEFAULT_ACCESS_STATUS);
    setIsAccessModalOpen(false);
    setUnlockReason("manual");
    hasAutoPromptedLimitRef.current = false;
    setServerHealth("checking");
    setServerStatusDetail("");
    setWakeAttempted(false);
    setIsWakeSubmitting(false);
    wakeStartedAtRef.current = null;
    loadedMessagesRef.current.clear();
  }, [isLoaded, userId]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;

    let cancelled = false;
    const controller = new AbortController();

    async function checkInitialHealth() {
      let localWakeAt: number | null = null;
      try {
        const stored = sessionStorage.getItem(getWakeStorageKey(userId));
        if (stored) {
          const parsed = Number.parseInt(stored, 10);
          if (Number.isFinite(parsed)) {
            localWakeAt = parsed;
          }
        }
      } catch {
        // Ignore sessionStorage read errors.
      }

      try {
        const result = await getServerHealth(getToken, controller.signal);
        if (cancelled) return;

        const attempted = Boolean(result.wakeAttempted) || localWakeAt !== null;
        setWakeAttempted(attempted);

        if (result.status === "online") {
          setServerHealth("online");
          setServerStatusDetail("");
          wakeStartedAtRef.current = null;
          return;
        }

        const withinWakeWindow =
          attempted &&
          localWakeAt !== null &&
          Date.now() - localWakeAt < WAKE_POLL_TIMEOUT_MS;

        if (withinWakeWindow) {
          wakeStartedAtRef.current = localWakeAt;
          setServerHealth("waking");
          setServerStatusDetail(
            "Server is starting up. Checking availability every 20 seconds...",
          );
        } else {
          setServerHealth(result.status);
          setServerStatusDetail(result.detail || "");
        }
        setIsConversationsLoaded(true);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;

        setWakeAttempted(localWakeAt !== null);
        setServerHealth("error");
        setServerStatusDetail(
          err instanceof Error
            ? err.message
            : "Unable to check backend server status.",
        );
        setIsConversationsLoaded(true);
      }
    }

    void checkInitialHealth();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isLoaded, isSignedIn, userId, getToken]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || serverHealth !== "waking") return;

    let cancelled = false;

    async function pollHealth() {
      if (cancelled) return;

      const startedAt = wakeStartedAtRef.current ?? Date.now();
      if (Date.now() - startedAt >= WAKE_POLL_TIMEOUT_MS) {
        setServerHealth("error");
        setServerStatusDetail(
          "Server wake-up timed out. Please try again later.",
        );
        return;
      }

      try {
        const result = await getServerHealth(getToken);
        if (cancelled) return;

        if (result.wakeAttempted) {
          setWakeAttempted(true);
        }

        if (result.status === "online") {
          wakeStartedAtRef.current = null;
          try {
            sessionStorage.removeItem(getWakeStorageKey(userId));
          } catch {
            // Ignore sessionStorage errors.
          }
          setServerHealth("online");
          setServerStatusDetail("");
          showToast("Backend server is online!", "success");
        } else if (Date.now() - startedAt >= WAKE_POLL_TIMEOUT_MS) {
          setServerHealth("error");
          setServerStatusDetail(
            "Server wake-up timed out. Please try again later.",
          );
        }
      } catch {
        if (!cancelled && Date.now() - startedAt >= WAKE_POLL_TIMEOUT_MS) {
          setServerHealth("error");
          setServerStatusDetail(
            "Server wake-up timed out. Please try again later.",
          );
        }
      }
    }

    const intervalId = window.setInterval(() => {
      void pollHealth();
    }, HEALTH_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [isLoaded, isSignedIn, serverHealth, userId, getToken]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || serverHealth !== "online") return;

    let cancelled = false;

    async function loadAccessStatus() {
      try {
        const status = await getAccessStatus(getToken);
        if (!cancelled && status) {
          setAccessStatus(status);
          if (
            !status.isAuthorized &&
            status.messagesUsed >= status.messageLimit &&
            !hasAutoPromptedLimitRef.current
          ) {
            hasAutoPromptedLimitRef.current = true;
            setUnlockReason("message_limit");
            setIsAccessModalOpen(true);
          }
        }
      } catch {
        // Keep safe default state if access status check fails transiently.
      }
    }

    void loadAccessStatus();

    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn, serverHealth, userId, getToken]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) {
      setConversations([]);
      setActiveConversationId(null);
      setIsConversationsLoaded(false);
      return;
    }

    if (serverHealth !== "online") {
      return;
    }

    let cancelled = false;

    async function fetchConversations() {
      setIsConversationsLoaded(false);
      setError("");

      try {
        const savedConversations = await listConversations(getToken);

        if (cancelled) return;

        const mappedConversations: Conversation[] = savedConversations.map(
          (item) => ({
            id: `server-${item.id}`,
            backendId: item.id,
            title: item.title,
            messages: [],
            createdAt: Date.parse(item.created_at),
            updatedAt: Date.parse(item.updated_at),
          }),
        );

        setConversations(mappedConversations);
        const first = mappedConversations[0];
        setActiveConversationId(first?.id ?? null);
        if (first?.backendId) {
          void loadConversationMessages(first.id, first.backendId);
        }
      } catch (err) {
        if (cancelled) return;

        setError(
          err instanceof Error
            ? err.message
            : "Failed to load your saved conversations.",
        );
      } finally {
        if (!cancelled) {
          setIsConversationsLoaded(true);
        }
      }
    }

    void fetchConversations();

    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn, serverHealth, userId, getToken]);

  const activeConversation =
    conversations.find(
      (conversation) => conversation.id === activeConversationId,
    ) ?? null;

  const messages: Message[] = activeConversation?.messages ?? [];
  const isCurrentConversationLoading =
    isLoading && loadingConversationId === activeConversationId;

  const isAuthorized = accessStatus.isAuthorized;
  const isServerUnavailable = serverHealth !== "online";
  const isMessageLimitReached =
    !isAuthorized && accessStatus.messagesUsed >= accessStatus.messageLimit;
  const isFileLimitReached =
    !isAuthorized && accessStatus.filesUploaded >= accessStatus.fileLimit;
  const remainingMessages = isAuthorized
    ? null
    : Math.max(0, accessStatus.messageLimit - accessStatus.messagesUsed);

  async function handleWakeUpServer() {
    if (wakeAttempted || isWakeSubmitting || serverHealth === "waking") {
      return;
    }

    setIsWakeSubmitting(true);
    setError("");

    try {
      const response = await wakeUpServer(getToken);
      setWakeAttempted(true);

      if (response.status === "online") {
        wakeStartedAtRef.current = null;
        setServerHealth("online");
        setServerStatusDetail("");
        showToast("Backend server is online!", "success");
      } else {
        const startedAt = Date.now();
        wakeStartedAtRef.current = startedAt;
        try {
          sessionStorage.setItem(
            getWakeStorageKey(userId),
            String(startedAt),
          );
        } catch {
          // Ignore sessionStorage errors.
        }
        setServerHealth("waking");
        setServerStatusDetail(
          "Server is starting up. Checking availability every 20 seconds...",
        );
        showToast("Wake-up request sent. Starting server...", "info");
      }
    } catch (err) {
      if (err instanceof ChatApiError && err.code === "WAKE_LIMIT_REACHED") {
        setWakeAttempted(true);
        setServerStatusDetail(err.message);
        showToast(err.message, "info");
      } else {
        setWakeAttempted(true);
        setServerHealth("error");
        setServerStatusDetail(
          err instanceof Error
            ? err.message
            : "Failed to wake up the backend server.",
        );
      }
    } finally {
      setIsWakeSubmitting(false);
    }
  }

  function openAccessModal(reason: UnlockReason = "manual") {
    setUnlockReason(reason);
    setIsAccessModalOpen(true);
  }

  async function handleVerifyAccessCode(code: string) {
    const updatedStatus = await verifySecurityCode(code, getToken);
    setAccessStatus(updatedStatus);
    hasAutoPromptedLimitRef.current = false;
    setError("");
    showToast("Authorized Access unlocked!", "success");
  }

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  useEffect(() => {
    const conversationId = activeConversation?.backendId;

    if (!conversationId || !isSignedIn) {
      setSources([]);
      setIsLoadingSources(false);
      return;
    }

    let cancelled = false;

    async function loadSources() {
      setIsLoadingSources(true);

      try {
        const result = await listConversationSources(conversationId!, getToken);

        if (!cancelled) {
          setSources(Array.isArray(result) ? result : []);
        }
      } catch (err) {
        if (!cancelled) {
          setSources([]);
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load conversation sources.",
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingSources(false);
        }
      }
    }

    void loadSources();

    return () => {
      cancelled = true;
    };
  }, [activeConversation?.backendId, isSignedIn, getToken]);

  async function loadConversationMessages(
    conversationId: string,
    backendId?: string,
  ) {
    if (loadedMessagesRef.current.has(conversationId)) return;

    const targetBackendId =
      backendId ??
      conversations.find((item) => item.id === conversationId)?.backendId;

    if (!targetBackendId) return;

    try {
      const serverMessages = await getConversationMessages(
        targetBackendId,
        getToken,
      );

      loadedMessagesRef.current.add(conversationId);

      setConversations((previous) =>
        previous.map((conversation) => {
          if (conversation.id !== conversationId) {
            return conversation;
          }

          return {
            ...conversation,
            messages: serverMessages.map((msg) => ({
              id: msg.id,
              role: msg.role,
              content: msg.content,
              timestamp: Date.parse(msg.created_at),
            })),
          };
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load messages for this conversation.",
      );
    }
  }

  async function requestReply(
    conversationId: string,
    messageText: string,
    history: Message[],
  ) {
    const controller = new AbortController();
    requestRef.current = controller;

    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    setLoadingConversationId(conversationId);
    setIsLoading(true);
    setError("");

    try {
      const currentConversation = conversations.find(
        (item) => item.id === conversationId,
      );

      const targetBackendId = currentConversation?.backendId;

      const data = await sendMessage(
        messageText,
        history.map((item) => ({
          role: item.role,
          content: item.content,
        })),
        controller.signal,
        getToken,
        targetBackendId,
      );

      const assistantMessage: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: data.reply,
        timestamp: Date.now(),
      };

      setConversations((previous) =>
        previous.map((conversation) => {
          if (conversation.id !== conversationId) {
            return conversation;
          }

          return {
            ...conversation,
            backendId: conversation.backendId ?? data.conversation_id,
            messages: [...conversation.messages, assistantMessage],
            updatedAt: Date.now(),
          };
        }),
      );

      if (data.accessStatus) {
        setAccessStatus(data.accessStatus);
        if (
          !data.accessStatus.isAuthorized &&
          data.accessStatus.messagesUsed >= data.accessStatus.messageLimit
        ) {
          hasAutoPromptedLimitRef.current = true;
          setUnlockReason("message_limit");
          setIsAccessModalOpen(true);
        }
      }

      if (data.download_url) {
        try {
          await downloadFile(
            data.download_url,
            data.download_filename || "youtube_notes.pdf",
            getToken,
          );
          showToast("YouTube notes PDF downloaded successfully!", "success");
        } catch (downloadErr) {
          console.error("Auto-download failed:", downloadErr);
          showToast(
            "Notes ready! Click the download link in chat if download didn't start.",
            "info",
          );
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        setError("The request timed out or was cancelled. Please try again.");
      } else if (err instanceof ChatApiError && err.code === "MESSAGE_LIMIT_REACHED") {
        if (err.accessStatus) {
          setAccessStatus(err.accessStatus);
        }
        setError(err.message);
        hasAutoPromptedLimitRef.current = true;
        setUnlockReason("message_limit");
        setIsAccessModalOpen(true);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "An unexpected error occurred while generating a reply.",
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      requestRef.current = null;
      setIsLoading(false);
      setLoadingConversationId(null);
    }
  }

  async function newChat() {
    requestRef.current?.abort();
    requestRef.current = null;

    setError("");
    setIsLoading(false);
    setLoadingConversationId(null);

    try {
      const saved = await createServerConversation("New Chat", getToken);

      const serverConversation: Conversation = {
        id: `server-${saved.id}`,
        backendId: saved.id,
        title: saved.title,
        messages: [],
        createdAt: Date.parse(saved.created_at),
        updatedAt: Date.parse(saved.updated_at),
      };

      setConversations((previous) => [
        serverConversation,
        ...previous.filter((item) => item.id !== serverConversation.id),
      ]);
      setActiveConversationId(serverConversation.id);
    } catch {
      const fallback = createConversation();
      setConversations((previous) => [fallback, ...previous]);
      setActiveConversationId(fallback.id);
    }
  }

  async function handleSend(messageText: string) {
    if (isServerUnavailable) {
      return;
    }

    if (isMessageLimitReached) {
      openAccessModal("message_limit");
      return;
    }

    let targetConversationId = activeConversationId;
    let isBrandNewChat = false;

    if (!targetConversationId) {
      try {
        const saved = await createServerConversation(
          createTitle(messageText),
          getToken,
        );

        const serverConversation: Conversation = {
          id: `server-${saved.id}`,
          backendId: saved.id,
          title: saved.title,
          messages: [],
          createdAt: Date.parse(saved.created_at),
          updatedAt: Date.parse(saved.updated_at),
        };

        setConversations((previous) => [
          serverConversation,
          ...previous.filter((item) => item.id !== serverConversation.id),
        ]);
        setActiveConversationId(serverConversation.id);
        targetConversationId = serverConversation.id;
        isBrandNewChat = true;
      } catch {
        const fallback = createConversation();
        fallback.title = createTitle(messageText);

        setConversations((previous) => [fallback, ...previous]);
        setActiveConversationId(fallback.id);
        targetConversationId = fallback.id;
        isBrandNewChat = true;
      }
    }

    const currentTarget = targetConversationId;
    if (!currentTarget) return;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: messageText,
      timestamp: Date.now(),
    };

    const currentConversation = conversations.find(
      (item) => item.id === currentTarget,
    );

    const history = currentConversation ? currentConversation.messages : [];

    setConversations((previous) =>
      previous.map((conversation) => {
        if (conversation.id !== currentTarget) {
          return conversation;
        }

        const shouldUpdateTitle =
          conversation.messages.length === 0 && !isBrandNewChat;

        return {
          ...conversation,
          title: shouldUpdateTitle
            ? createTitle(messageText)
            : conversation.title,
          messages: [...conversation.messages, userMessage],
          updatedAt: Date.now(),
        };
      }),
    );

    await requestReply(currentTarget, messageText, history);
  }

  function stopGenerating() {
    requestRef.current?.abort();
    requestRef.current = null;
    setIsLoading(false);
    setLoadingConversationId(null);
  }
  async function handleAddYouTubeUrl(url: string) {
    const conversationId = activeConversation?.backendId;

    if (!conversationId) {
      throw new Error(
        "Create or select a saved conversation before adding a source.",
      );
    }

    // Register the source first.
    const source = await addYouTubeSource(conversationId, url, getToken);

    setSources((previous) => [
      source,
      ...previous.filter((item) => item.id !== source.id),
    ]);

    try {
      // Trigger transcript extraction and indexing.
      await processYouTubeSource(conversationId, source.id, getToken);

      // Fetch the authoritative status from the backend.
      const updatedSources = await listConversationSources(
        conversationId,
        getToken,
      );

      if (activeConversation?.backendId === conversationId) {
        setSources(updatedSources);
      }
    } catch (error) {
      // Registration may have succeeded even when processing failed.
      // Keep the registered source visible and refresh its actual status.
      try {
        const updatedSources = await listConversationSources(
          conversationId,
          getToken,
        );

        if (activeConversation?.backendId === conversationId) {
          setSources(updatedSources);
        }
      } catch {
        // Preserve the source already shown in the UI.
      }

      throw new Error(
        error instanceof Error
          ? `YouTube source was registered, but processing failed: ${error.message}`
          : "YouTube source was registered, but processing failed.",
      );
    }
  }

  async function handleUploadPdf(file: File) {
    if (isFileLimitReached) {
      openAccessModal("file_limit");
      throw new Error(
        `Free file upload limit reached (${accessStatus.fileLimit} file max). Enter a security code to unlock unlimited uploads.`,
      );
    }

    const conversationId = activeConversation?.backendId;

    if (!conversationId) {
      throw new Error(
        "Create or select a saved conversation before uploading a PDF.",
      );
    }

    try {
      const uploadedSource = await uploadPdfSource(conversationId, file, getToken);
      if (uploadedSource.accessStatus) {
        setAccessStatus(uploadedSource.accessStatus);
      }
      const updatedSources = await listConversationSources(
        conversationId,
        getToken,
      );

      if (activeConversation?.backendId === conversationId) {
        setSources(updatedSources);
      }
    } catch (error) {
      if (error instanceof ChatApiError && error.code === "FILE_LIMIT_REACHED") {
        if (error.accessStatus) {
          setAccessStatus(error.accessStatus);
        }
        openAccessModal("file_limit");
      }

      // Refresh the source list in case registration succeeded
      // but processing failed.
      try {
        const updatedSources = await listConversationSources(
          conversationId,
          getToken,
        );

        if (activeConversation?.backendId === conversationId) {
          setSources(updatedSources);
        }
      } catch {
        // Keep the current source list if refresh fails.
      }

      throw new Error(
        error instanceof Error
          ? error.message
          : "PDF upload or processing failed.",
      );
    }
  }

  async function retryLastMessage() {
    if (!activeConversationId || isLoading || isServerUnavailable) return;
    if (isMessageLimitReached) {
      openAccessModal("message_limit");
      return;
    }

    const conversation = conversations.find(
      (item) => item.id === activeConversationId,
    );

    if (!conversation) return;

    const messages = conversation.messages;
    const lastIndex = messages.findLastIndex((msg) => msg.role === "user");

    if (lastIndex === -1) return;

    const lastMessage = messages[lastIndex];

    setConversations((previous) =>
      previous.map((item) => {
        if (item.id !== activeConversationId) return item;

        return {
          ...item,
          messages: item.messages.slice(0, lastIndex + 1),
        };
      }),
    );

    const history = messages.slice(0, lastIndex).slice(-20);

    await requestReply(activeConversationId, lastMessage.content, history);
  }

  if (!isLoaded) {
    return (
      <main className="auth-screen">
        <p>Loading authentication...</p>
      </main>
    );
  }

  if (!isSignedIn) {
    return <AuthScreen />;
  }

  if (currentView === "project-design") {
    return <ProjectDesignPage onBackToChat={() => navigateTo("chat")} />;
  }

  const displayName = user?.fullName || "S J A Siam";
  const displayEmail =
    user?.primaryEmailAddress?.emailAddress || "sja.siam@skiff.com";
  const avatarUrl = user?.imageUrl || "/avatar.jpg";

  return (
    <div className="app-shell-dark">
      {sidebarOpen && (
        <>
          <button
            className="sidebar-backdrop"
            aria-label="Close sidebar overlay"
            onClick={() => setSidebarOpen(false)}
          />
          <Sidebar
            conversations={conversations}
            activeConversationId={activeConversationId}
            userName={displayName}
            userEmail={displayEmail}
            userAvatar={avatarUrl}
            bookmarkedIds={bookmarkedIds}
            currentView={currentView}
            onNavigate={navigateTo}
            onSelectConversation={(id) => {
              requestRef.current?.abort();
              requestRef.current = null;

              setActiveConversationId(id);
              setError("");
              setIsLoading(false);
              setLoadingConversationId(null);

              void loadConversationMessages(id);

              if (window.matchMedia("(max-width: 767px)").matches) {
                setSidebarOpen(false);
              }
            }}
            onDeleteConversation={(id) => {
              void (async () => {
                const conversation = conversations.find(
                  (item) => item.id === id,
                );

                if (!conversation) return;

                if (conversation.backendId) {
                  try {
                    await deleteConversation(conversation.backendId, getToken);
                  } catch (err) {
                    setError(
                      err instanceof Error
                        ? err.message
                        : "Failed to delete conversation.",
                    );
                    return;
                  }
                }

                setConversations((previous) => {
                  const updated = previous.filter((item) => item.id !== id);

                  if (activeConversationId === id) {
                    const nextActive = updated[0]?.id ?? null;
                    setActiveConversationId(nextActive);
                    if (nextActive) {
                      void loadConversationMessages(nextActive);
                    }
                  }

                  return updated;
                });
              })();
            }}
            onRenameConversation={(id, newTitle) => {
              void (async () => {
                const trimmedTitle = newTitle.trim();
                if (!trimmedTitle) return;

                const conversation = conversations.find(
                  (item) => item.id === id,
                );

                if (!conversation) return;

                if (!conversation.backendId) {
                  setConversations((previous) =>
                    previous.map((item) =>
                      item.id === id ? { ...item, title: trimmedTitle } : item,
                    ),
                  );
                  return;
                }

                try {
                  const updated = await renameConversation(
                    conversation.backendId,
                    trimmedTitle,
                    getToken,
                  );

                  setConversations((previous) =>
                    previous
                      .map((item) =>
                        item.id === id
                          ? {
                              ...item,
                              title: updated.title,
                              updatedAt: Date.parse(updated.updated_at),
                            }
                          : item,
                      )
                      .sort((a, b) => b.updatedAt - a.updatedAt),
                  );

                  setError("");
                } catch (err) {
                  setError(
                    err instanceof Error
                      ? err.message
                      : "Failed to rename conversation.",
                  );
                }
              })();
            }}
            onNewChat={() => {
              void newChat();

              if (window.matchMedia("(max-width: 767px)").matches) {
                setSidebarOpen(false);
              }
            }}
            onClose={() => setSidebarOpen(false)}
          />
        </>
      )}

      {/* Main Chat Canvas Card */}
      <main className={`chat-card-container ${theme === "dark" ? "dark" : ""}`}>
        {/* Top Bar */}
        <header className="chat-card-topbar">
          <div className="topbar-left-group">
            <button
              className="mobile-menu-btn"
              onClick={() => setSidebarOpen((open) => !open)}
              aria-label="Toggle sidebar"
            >
              <Menu size={18} />
            </button>

            <button
              type="button"
              className="new-chat-pill-btn"
              onClick={() => void newChat()}
              aria-label="New chat"
            >
              <Plus size={15} className="new-chat-plus" />
              <span>New chat</span>
            </button>

            <button
              type="button"
              className="topbar-icon-btn history-btn"
              onClick={() => setSidebarOpen((open) => !open)}
              aria-label="Toggle chat history"
              title="Chat History"
            >
              <History size={16} />
            </button>
          </div>

          <div className="topbar-right-group">
            {/* Theme Toggle Switch */}
            <button
              type="button"
              className={`theme-toggle-wrap ${theme === "dark" ? "dark" : ""}`}
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
              title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            >
              {theme === "dark" ? (
                <Moon size={15} className="theme-icon moon-icon" />
              ) : (
                <Sun size={16} className="theme-icon sun-icon" />
              )}
              <div
                className={`toggle-track-pill ${
                  theme === "dark" ? "active" : ""
                }`}
              >
                <div
                  className={`toggle-knob ${theme === "dark" ? "active" : ""}`}
                />
              </div>
            </button>

            {/* Action Buttons */}
            <button
              type="button"
              className={`topbar-action-square ${
                activeConversationId && bookmarkedIds.includes(activeConversationId)
                  ? "active"
                  : ""
              }`}
              onClick={handleToggleBookmark}
              aria-label={
                activeConversationId &&
                bookmarkedIds.includes(activeConversationId)
                  ? "Remove bookmark"
                  : "Bookmark conversation"
              }
              title={
                activeConversationId &&
                bookmarkedIds.includes(activeConversationId)
                  ? "Remove bookmark"
                  : "Bookmark conversation"
              }
            >
              <Bookmark
                size={15}
                fill={
                  activeConversationId &&
                  bookmarkedIds.includes(activeConversationId)
                    ? "currentColor"
                    : "none"
                }
              />
            </button>

            <button
              type="button"
              className="topbar-action-square"
              onClick={handlePrint}
              aria-label="Print conversation"
              title="Print conversation"
            >
              <Printer size={15} />
            </button>

            <button
              type="button"
              className="topbar-action-square"
              onClick={handleOpenShare}
              aria-label="Share conversation"
              title="Share conversation"
            >
              <Share2 size={15} />
            </button>

            {/* Server Health Status & One-Time Wake-Up Control */}
            <ServerHealthMonitor
              status={serverHealth}
              wakeAttempted={wakeAttempted}
              isWakeSubmitting={isWakeSubmitting}
              statusDetail={serverStatusDetail}
              onWakeUp={() => void handleWakeUpServer()}
            />

            {/* Two-Tier Usage / Access Status Indicator */}
            <button
              type="button"
              className={`access-tier-pill ${
                isAuthorized
                  ? "authorized"
                  : isMessageLimitReached
                    ? "locked"
                    : remainingMessages !== null && remainingMessages <= 2
                      ? "warning"
                      : "standard"
              }`}
              onClick={() =>
                openAccessModal(
                  isMessageLimitReached ? "message_limit" : "manual",
                )
              }
              aria-label={
                isAuthorized
                  ? "Authorized Access active"
                  : `${accessStatus.messagesUsed} of ${accessStatus.messageLimit} messages used. Unlock full access`
              }
              title={
                isAuthorized
                  ? "Authorized Access: Unlimited usage (provider limits apply)"
                  : "Click to enter Chat Security Code and unlock unlimited access"
              }
            >
              {isAuthorized ? (
                <>
                  <ShieldCheck size={14} />
                  <span>Authorized Access</span>
                </>
              ) : (
                <>
                  <KeyRound size={13} />
                  <span>
                    {accessStatus.messagesUsed}/{accessStatus.messageLimit}{" "}
                    messages used
                  </span>
                </>
              )}
            </button>

            {/* Project Design Architecture View */}
            <button
              type="button"
              className="architecture-topbar-pill"
              onClick={() => navigateTo("project-design")}
              aria-label="View Project Design & Architecture"
              title="View Project Design & Architecture"
            >
              <GitFork size={14} className="text-cyan" />
              <span>Architecture</span>
            </button>

            {/* Clerk User Button */}
            <div className="user-button-wrapper">
              <UserButton />
            </div>
          </div>
        </header>

        {/* Floating Right Collapse Chevron Tab */}
        <button
          type="button"
          className="right-collapse-tab"
          onClick={() => setSidebarOpen((open) => !open)}
          aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
          title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
        >
          <ChevronLeft
            size={14}
            style={{
              transform: sidebarOpen ? "rotate(0deg)" : "rotate(180deg)",
              transition: "transform 0.2s ease",
            }}
          />
        </button>

        {/* Conversation Message Stream */}
        <section className="chat-canvas-stream" aria-live="polite">
          {messages.length === 0 && !isCurrentConversationLoading ? (
            <div className="welcome-chatgpt">
              <div className="welcome-chatgpt-badge">
                <Sparkles size={24} />
              </div>

              <h1>How can I help you today?</h1>
              <p>Your AI assistant is ready. Ask a question to get started.</p>

              <div className="welcome-suggestion-grid">
                {[
                  "Write code (HTML, CSS and JS) for a simple welcome page",
                  "Explain how APIs work in simple terms",
                  "Explain LangGraph simply and step-by-step",
                  "Give me a Python learning plan with projects",
                ].map((suggestion) => (
                  <button
                    key={suggestion}
                    className="welcome-card"
                    onClick={() => void handleSend(suggestion)}
                    disabled={isLoading || isMessageLimitReached || isServerUnavailable}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="message-flow">
              {messages.map((message) => (
                <ChatMessage
                  key={message.id}
                  message={message}
                  userAvatarUrl={avatarUrl}
                  onRegenerate={
                    message.role === "assistant"
                      ? () => void retryLastMessage()
                      : undefined
                  }
                  onEdit={
                    message.role === "user"
                      ? (newContent) =>
                          void handleEditUserMessage(message.id, newContent)
                      : undefined
                  }
                />
              ))}

              {isCurrentConversationLoading && (
                <ThinkingIndicator onStop={stopGenerating} />
              )}
            </div>
          )}

          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button onClick={() => void retryLastMessage()}>Retry</button>
            </div>
          )}

          <div ref={bottomRef} />
        </section>

        {!isConversationsLoaded && (
          <p role="status" className="sr-only">
            Loading your conversations...
          </p>
        )}

        {/* Bottom Composer */}
        <footer className="chat-canvas-footer">
          <div className="composer-container">
            {((sources?.length ?? 0) > 0 || isLoadingSources) && (
              <div className="composer-sources-bar">
                {isLoadingSources && (
                  <span className="source-loading-pill">
                    Loading sources...
                  </span>
                )}
                {sources.map((src) => (
                  <span
                    key={src.id}
                    className={`source-pill ${src.status}`}
                    title={src.source_url ?? undefined}
                  >
                    <span className="source-dot" />
                    <span className="source-title">{src.title}</span>
                    <span className="source-status-badge">{src.status}</span>
                  </span>
                ))}
              </div>
            )}
            {isServerUnavailable && (
              <div className={`server-status-banner ${serverHealth}`} role="status">
                <div className="usage-limit-banner-text">
                  {serverHealth === "checking" || serverHealth === "waking" ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <AlertCircle size={15} />
                  )}
                  <span>
                    {serverHealth === "checking"
                      ? "Checking backend server status... Chat will enable once connected."
                      : serverHealth === "waking"
                        ? "Backend server is starting up. Polling every 20s and chat will enable automatically."
                        : serverHealth === "sleeping"
                          ? "Backend server is currently sleeping or unavailable. Chat is paused until it comes online."
                          : serverStatusDetail ||
                            "Backend server could not be reached. Chat is paused while unavailable."}
                  </span>
                </div>
                {(serverHealth === "sleeping" || serverHealth === "error") &&
                  !wakeAttempted && (
                    <button
                      type="button"
                      className="server-banner-wake-btn"
                      onClick={() => void handleWakeUpServer()}
                      disabled={isWakeSubmitting}
                    >
                      <PhoneCall size={13} />
                      <span>
                        {isWakeSubmitting ? "Waking..." : "Wake Up Server"}
                      </span>
                    </button>
                  )}
              </div>
            )}

            {!isAuthorized &&
              remainingMessages !== null &&
              remainingMessages > 0 &&
              remainingMessages <= 2 && (
                <div className="usage-limit-banner warning" role="status">
                  <div className="usage-limit-banner-text">
                    <AlertTriangle size={15} />
                    <span>
                      {remainingMessages === 2
                        ? "2 messages remaining on your Standard plan."
                        : "1 message remaining on your Standard plan."}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="usage-unlock-inline-btn"
                    onClick={() => openAccessModal("manual")}
                  >
                    Unlock Full Access
                  </button>
                </div>
              )}

            {isMessageLimitReached && (
              <div className="usage-limit-banner locked" role="status">
                <div className="usage-limit-banner-text">
                  <Lock size={15} />
                  <span>
                    Standard limit reached ({accessStatus.messagesUsed}/
                    {accessStatus.messageLimit} messages used).
                  </span>
                </div>
                <button
                  type="button"
                  className="usage-unlock-inline-btn locked"
                  onClick={() => openAccessModal("message_limit")}
                >
                  Unlock Full Access
                </button>
              </div>
            )}

            <ChatInput
              onSend={(message) => void handleSend(message)}
              isLoading={isLoading}
              canAttachSources={Boolean(activeConversation?.backendId)}
              onAddYouTubeUrl={handleAddYouTubeUrl}
              onUploadPdf={handleUploadPdf}
              isMessageLimitReached={isMessageLimitReached}
              isFileLimitReached={isFileLimitReached}
              filesUploaded={accessStatus.filesUploaded}
              fileLimit={accessStatus.fileLimit}
              isAuthorized={isAuthorized}
              onOpenAccessModal={openAccessModal}
              isServerUnavailable={isServerUnavailable}
              serverHealth={serverHealth}
            />
          </div>
        </footer>

        {/* Toast Notification */}
        {toast && (
          <div
            className={`toast-notification ${toast.type || "info"}`}
            role="status"
          >
            <CheckCircle2 size={15} className="toast-icon" />
            <span>{toast.message}</span>
          </div>
        )}

        {/* Share Modal */}
        <ShareModal
          isOpen={shareModalOpen}
          onClose={() => setShareModalOpen(false)}
          conversation={activeConversation}
          onCopyLink={handleCopyLink}
          onCopyTranscript={handleCopyTranscript}
          onExportMarkdown={handleExportMarkdown}
        />

        {/* Unlock Full Access Security Code Modal */}
        <ChatSecurityCode
          isOpen={isAccessModalOpen}
          onClose={() => setIsAccessModalOpen(false)}
          onVerifyCode={handleVerifyAccessCode}
          reason={unlockReason}
          messageLimit={accessStatus.messageLimit}
          fileLimit={accessStatus.fileLimit}
          isAuthorized={isAuthorized}
        />
      </main>
    </div>
  );
}
