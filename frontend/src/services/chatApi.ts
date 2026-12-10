const rawBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000").trim();
const API_BASE_URL = rawBaseUrl.endsWith("/") ? rawBaseUrl.slice(0, -1) : rawBaseUrl;

export type AccessTier = "standard" | "authorized";

export type ServerHealthState =
  | "checking"
  | "online"
  | "sleeping"
  | "waking"
  | "error";

export interface ServerHealthResponse {
  status: "online" | "sleeping" | "error";
  wakeAttempted: boolean;
  detail?: string;
  checkedAt?: string;
}

export interface WakeServerResponse {
  accepted: boolean;
  status: "online" | "waking";
  wakeAttempted: boolean;
  provider?: string;
}

export interface AccessStatus {
  tier: AccessTier;
  isAuthorized: boolean;
  messagesUsed: number;
  messageLimit: number;
  remainingMessages: number | null;
  filesUploaded: number;
  fileLimit: number;
  remainingFiles: number | null;
}

export interface ChatHistoryItem {
  role: "user" | "assistant";
  content: string;
}

export interface ChatResponse {
  reply: string;
  conversation_id: string;
  download_url?: string | null;
  download_filename?: string | null;
  accessStatus?: AccessStatus;
}

export interface ConversationSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface SavedMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

export interface ConversationsResponse {
  conversations: ConversationSummary[];
}

export interface ConversationSource {
  id: string;
  conversation_id: string;
  source_type: "pdf" | "youtube";
  title: string;
  original_name: string | null;
  source_url: string | null;
  status: "pending" | "processing" | "ready" | "failed";
  error_message: string | null;
  created_at: string;
  updated_at: string;
  accessStatus?: AccessStatus;
}

export async function listConversationSources(
  conversationId: string,
  getToken: () => Promise<string | null>,
): Promise<ConversationSource[]> {
  const token = await getToken();

  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;

  try {
    response = await fetch(
      `${API_BASE_URL}/api/v1/conversations/${encodeURIComponent(conversationId)}/sources`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
  } catch {
    throw new ChatApiError("Unable to connect to the AI server.");
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ChatApiError(
      body?.detail ?? `Failed to load sources (${response.status}).`,
      response.status,
    );
  }

  return (await response.json()) as ConversationSource[];
}

export async function addYouTubeSource(
  conversationId: string,
  url: string,
  getToken: () => Promise<string | null>,
): Promise<ConversationSource> {
  const token = await getToken();

  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;

  try {
    response = await fetch(
      `${API_BASE_URL}/api/v1/conversations/${encodeURIComponent(conversationId)}/sources/youtube`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ url }),
      },
    );
  } catch {
    throw new ChatApiError("Unable to connect to the AI server.");
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ChatApiError(
      body?.detail ?? `Failed to add YouTube source (${response.status}).`,
      response.status,
    );
  }

  return (await response.json()) as ConversationSource;
}

export class ChatApiError extends Error {
  public readonly status?: number;
  public readonly code?: string;
  public readonly accessStatus?: AccessStatus;

  constructor(
    message: string,
    status?: number,
    code?: string,
    accessStatus?: AccessStatus,
  ) {
    super(message);
    this.name = "ChatApiError";
    this.status = status;
    this.code = code;
    this.accessStatus = accessStatus;
  }
}

export async function getAccessStatus(
  getToken: () => Promise<string | null>,
): Promise<AccessStatus> {
  const token = await getToken();
  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;
  try {
    response = await fetch("/api/access/status", {
      method: "GET",
      credentials: "include",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    throw new ChatApiError("Unable to verify your access status.");
  }

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ChatApiError(
      typeof body?.detail === "string"
        ? body.detail
        : `Failed to check access status (${response.status}).`,
      response.status,
      typeof body?.code === "string" ? body.code : undefined,
    );
  }

  return body as AccessStatus;
}

export async function verifySecurityCode(
  code: string,
  getToken: () => Promise<string | null>,
): Promise<AccessStatus> {
  const token = await getToken();
  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;
  try {
    response = await fetch("/api/access/verify", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ code }),
    });
  } catch {
    throw new ChatApiError("Unable to reach verification service.");
  }

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ChatApiError(
      typeof body?.detail === "string"
        ? body.detail
        : `Verification failed (${response.status}).`,
      response.status,
      typeof body?.code === "string" ? body.code : undefined,
    );
  }

  return body.accessStatus as AccessStatus;
}

export async function getServerHealth(
  getToken: () => Promise<string | null>,
  signal?: AbortSignal,
): Promise<ServerHealthResponse> {
  const token = await getToken();
  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;
  try {
    response = await fetch("/api/server/health", {
      method: "GET",
      credentials: "include",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal,
    });
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    throw new ChatApiError("Unable to reach server health check endpoint.");
  }

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ChatApiError(
      typeof body?.detail === "string"
        ? body.detail
        : `Health check failed (${response.status}).`,
      response.status,
      typeof body?.code === "string" ? body.code : undefined,
    );
  }

  return body as ServerHealthResponse;
}

export async function wakeUpServer(
  getToken: () => Promise<string | null>,
): Promise<WakeServerResponse> {
  const token = await getToken();
  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;
  try {
    response = await fetch("/api/server/wake", {
      method: "POST",
      credentials: "include",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    throw new ChatApiError("Unable to send wake-up request.");
  }

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ChatApiError(
      typeof body?.detail === "string"
        ? body.detail
        : `Wake-up request failed (${response.status}).`,
      response.status,
      typeof body?.code === "string" ? body.code : undefined,
    );
  }

  return body as WakeServerResponse;
}

export async function sendMessage(
  message: string,
  history: ChatHistoryItem[] = [],
  signal?: AbortSignal,
  getToken?: () => Promise<string | null>,
  conversationId?: string,
): Promise<ChatResponse> {
  let token: string | null = null;

  if (getToken) {
    try {
      token = await getToken();
    } catch {
      throw new ChatApiError(
        "Unable to retrieve your authentication token. Please sign in again.",
      );
    }

    if (!token) {
      throw new ChatApiError(
        "Your session has expired. Please sign in again.",
        401,
      );
    }
  }

  let response: Response;

  try {
    response = await fetch("/api/chat", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        message,
        history: history.slice(-20),
        ...(conversationId ? { conversation_id: conversationId } : {}),
      }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    throw new ChatApiError(
      "Unable to connect to the AI server. Check that the backend is running.",
    );
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);

    const detail =
      typeof errorBody?.detail === "string"
        ? errorBody.detail
        : `The server returned an error (${response.status}).`;

    throw new ChatApiError(
      detail,
      response.status,
      typeof errorBody?.code === "string" ? errorBody.code : undefined,
      errorBody?.accessStatus as AccessStatus | undefined,
    );
  }

  let data: ChatResponse;

  try {
    data = await response.json();
  } catch {
    throw new ChatApiError("The server returned an invalid response.");
  }

  if (typeof data.reply !== "string" || !data.reply.trim()) {
    throw new ChatApiError("The AI returned an empty or invalid response.");
  }

  return data;
}

export async function listConversations(
  getToken: () => Promise<string | null>,
): Promise<ConversationSummary[]> {
  let token: string | null;

  try {
    token = await getToken();
  } catch {
    throw new ChatApiError(
      "Unable to retrieve your authentication token. Please sign in again.",
    );
  }

  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/v1/conversations`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    throw new ChatApiError(
      "Unable to connect to the server. Check that the backend is running.",
    );
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);

    const detail =
      typeof errorBody?.detail === "string"
        ? errorBody.detail
        : `The server returned an error (${response.status}).`;

    throw new ChatApiError(detail, response.status);
  }

  const data: unknown = await response.json();

  if (!Array.isArray(data)) {
    throw new ChatApiError(
      "The server returned an unexpected conversations response.",
    );
  }

  return data as ConversationSummary[];
}

export async function getConversationMessages(
  conversationId: string,
  getToken: () => Promise<string | null>,
): Promise<SavedMessage[]> {
  let token: string | null;

  try {
    token = await getToken();
  } catch {
    throw new ChatApiError(
      "Unable to retrieve your authentication token. Please sign in again.",
    );
  }

  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;

  try {
    response = await fetch(
      `${API_BASE_URL}/api/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
  } catch {
    throw new ChatApiError(
      "Unable to connect to the server. Check that the backend is running.",
    );
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);

    const detail =
      typeof errorBody?.detail === "string"
        ? errorBody.detail
        : `The server returned an error (${response.status}).`;

    throw new ChatApiError(detail, response.status);
  }

  const data: unknown = await response.json();

  if (
    !Array.isArray(data) ||
    !data.every(
      (item) =>
        item &&
        typeof item.id === "string" &&
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        typeof item.created_at === "string",
    )
  ) {
    throw new ChatApiError(
      "The server returned invalid conversation messages.",
    );
  }

  return data as SavedMessage[];
}

export async function renameConversation(
  conversationId: string,
  title: string,
  getToken: () => Promise<string | null>,
): Promise<ConversationSummary> {
  let token: string | null;

  try {
    token = await getToken();
  } catch {
    throw new ChatApiError(
      "Unable to retrieve your authentication token. Please sign in again.",
    );
  }

  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;

  try {
    response = await fetch(
      `${API_BASE_URL}/api/v1/conversations/${encodeURIComponent(conversationId)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ title }),
      },
    );
  } catch {
    throw new ChatApiError("Unable to connect to the AI server.");
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    const detail =
      typeof errorBody?.detail === "string"
        ? errorBody.detail
        : `The server returned an error (${response.status}).`;

    throw new ChatApiError(detail, response.status);
  }

  return (await response.json()) as ConversationSummary;
}

export async function deleteConversation(
  conversationId: string,
  getToken: () => Promise<string | null>,
): Promise<void> {
  let token: string | null;

  try {
    token = await getToken();
  } catch {
    throw new ChatApiError(
      "Unable to retrieve your authentication token. Please sign in again.",
    );
  }

  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;

  try {
    response = await fetch(
      `${API_BASE_URL}/api/v1/conversations/${encodeURIComponent(conversationId)}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
  } catch {
    throw new ChatApiError("Unable to connect to the AI server.");
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    const detail =
      typeof errorBody?.detail === "string"
        ? errorBody.detail
        : `The server returned an error (${response.status}).`;

    throw new ChatApiError(detail, response.status);
  }
}

export async function createConversation(
  title: string,
  getToken: () => Promise<string | null>,
): Promise<ConversationSummary> {
  let token: string | null;

  try {
    token = await getToken();
  } catch {
    throw new ChatApiError(
      "Unable to retrieve your authentication token. Please sign in again.",
    );
  }

  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/v1/conversations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ title }),
    });
  } catch {
    throw new ChatApiError("Unable to connect to the AI server.");
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);

    const detail =
      typeof errorBody?.detail === "string"
        ? errorBody.detail
        : `The server returned an error (${response.status}).`;

    throw new ChatApiError(detail, response.status);
  }

  return (await response.json()) as ConversationSummary;
}

export async function processYouTubeSource(
  conversationId: string,
  sourceId: string,
  getToken: () => Promise<string | null>,
) {
  const token = await getToken();

  if (!token) {
    throw new ChatApiError(
      "Your session has expired. Please sign in again.",
      401,
    );
  }

  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/api/v1/conversations/${encodeURIComponent(conversationId)}/sources/${encodeURIComponent(sourceId)}/process`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
  } catch {
    throw new ChatApiError("Unable to connect to the AI server.");
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ChatApiError(
      body?.detail ?? `Processing failed (${response.status}).`,
      response.status,
    );
  }

  return response.json();
}

export async function uploadPdfSource(
  conversationId: string,
  file: File,
  getToken: () => Promise<string | null>,
): Promise<ConversationSource> {
  const token = await getToken();

  if (!token) {
    throw new Error("Your session has expired. Please sign in again.");
  }

  const formData = new FormData();
  formData.append("file", file);

  let response: Response;

  try {
    response = await fetch(
      `/api/upload-pdf?conversation_id=${encodeURIComponent(conversationId)}`,
      {
        method: "POST",
        credentials: "include",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      },
    );
  } catch {
    throw new ChatApiError("Unable to connect to the backend.");
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new ChatApiError(
      typeof data?.detail === "string"
        ? data.detail
        : `PDF upload failed (${response.status}).`,
      response.status,
      typeof data?.code === "string" ? data.code : undefined,
      data?.accessStatus as AccessStatus | undefined,
    );
  }

  return data as ConversationSource;
}

export async function downloadFile(
  downloadUrl: string,
  filename: string,
  getToken?: () => Promise<string | null>,
): Promise<void> {
  const token = getToken ? await getToken() : null;
  const fullUrl = downloadUrl.startsWith("http")
    ? downloadUrl
    : `${API_BASE_URL}${downloadUrl.startsWith("/") ? "" : "/"}${downloadUrl}`;

  const headers: Record<string, string> = {};
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await fetch(fullUrl, {
    method: "GET",
    headers,
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    throw new Error(
      errorBody?.detail || `Failed to download file (${response.status})`,
    );
  }

  const blob = await response.blob();
  const blobUrl = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = filename || "notes.pdf";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(blobUrl);
}
