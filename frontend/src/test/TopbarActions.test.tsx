import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../App";
import {
  sendMessage,
  listConversations,
  getConversationMessages,
  listConversationSources,
  getAccessStatus,
  getServerHealth,
} from "../services/chatApi";

vi.mock("../services/chatApi", () => ({
  ChatApiError: class ChatApiError extends Error {
    status?: number;
    code?: string;
    accessStatus?: unknown;
    constructor(
      message: string,
      status?: number,
      code?: string,
      accessStatus?: unknown,
    ) {
      super(message);
      this.name = "ChatApiError";
      this.status = status;
      this.code = code;
      this.accessStatus = accessStatus;
    }
  },
  getServerHealth: vi.fn(),
  wakeUpServer: vi.fn(),
  getAccessStatus: vi.fn(),
  verifySecurityCode: vi.fn(),
  sendMessage: vi.fn(),
  listConversations: vi.fn(),
  getConversationMessages: vi.fn(),
  createConversation: vi.fn(),
  renameConversation: vi.fn(),
  deleteConversation: vi.fn(),
  listConversationSources: vi.fn().mockResolvedValue([]),
  addYouTubeSource: vi.fn(),
  processYouTubeSource: vi.fn().mockResolvedValue({ status: "ready" }),
  uploadPdfSource: vi.fn(),
  downloadFile: vi.fn(),
}));

const mockGetToken = vi.fn().mockResolvedValue("test-token");

vi.mock("@clerk/react", () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: true,
    getToken: mockGetToken,
    userId: "test-user",
  }),
  useUser: () => ({
    user: {
      fullName: "S J A Siam",
      primaryEmailAddress: { emailAddress: "sja.siam@skiff.com" },
      imageUrl: "/avatar.jpg",
    },
  }),
  UserButton: () => <div data-testid="user-button" />,
}));

const mockedSendMessage = vi.mocked(sendMessage);
const mockedListConversations = vi.mocked(listConversations);
const mockedGetConversationMessages = vi.mocked(getConversationMessages);
const mockedListConversationSources = vi.mocked(listConversationSources);
const mockedGetAccessStatus = vi.mocked(getAccessStatus);
const mockedGetServerHealth = vi.mocked(getServerHealth);

async function renderApp() {
  render(<App />);
  await waitFor(() => {
    expect(mockedListConversations).toHaveBeenCalled();
  });
  await waitFor(() => {
    expect(
      screen.queryByText("Loading your conversations..."),
    ).not.toBeInTheDocument();
  });
}

describe("Topbar UI Interactive Actions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    mockGetToken.mockResolvedValue("test-token");
    mockedListConversations.mockResolvedValue([]);
    mockedGetConversationMessages.mockResolvedValue([]);
    mockedListConversationSources.mockResolvedValue([]);
    mockedGetServerHealth.mockResolvedValue({
      status: "online",
      wakeAttempted: false,
    });
    mockedGetAccessStatus.mockResolvedValue({
      tier: "standard",
      isAuthorized: false,
      messagesUsed: 0,
      messageLimit: 10,
      remainingMessages: 10,
      filesUploaded: 0,
      fileLimit: 1,
      remainingFiles: 1,
    });
    Element.prototype.scrollIntoView = vi.fn();
    window.print = vi.fn();
  });

  it("toggles theme between light and dark mode", async () => {
    const user = userEvent.setup();
    await renderApp();

    const themeToggle = screen.getByRole("button", {
      name: /switch to dark mode/i,
    });
    expect(themeToggle).toBeInTheDocument();

    await user.click(themeToggle);

    // After clicking, toggle should switch to light mode trigger
    expect(
      screen.getByRole("button", { name: /switch to light mode/i }),
    ).toBeInTheDocument();
    expect(localStorage.getItem("chatbot_theme")).toBe("dark");

    // Click again to switch back
    await user.click(
      screen.getByRole("button", { name: /switch to light mode/i }),
    );
    expect(
      screen.getByRole("button", { name: /switch to dark mode/i }),
    ).toBeInTheDocument();
    expect(localStorage.getItem("chatbot_theme")).toBe("light");
  });

  it("toggles bookmark on the active conversation", async () => {
    const user = userEvent.setup();
    mockedListConversations.mockResolvedValueOnce([
      {
        id: "conv-1",
        title: "Bookmark Test Chat",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ]);

    await renderApp();

    const bookmarkBtn = screen.getByRole("button", {
      name: /bookmark conversation/i,
    });
    expect(bookmarkBtn).toBeInTheDocument();

    // Bookmark the conversation
    await user.click(bookmarkBtn);

    expect(
      await screen.findByText(/conversation bookmarked!/i),
    ).toBeInTheDocument();

    // Button accessible name changes to remove bookmark
    expect(
      screen.getByRole("button", { name: /remove bookmark/i }),
    ).toBeInTheDocument();

    // Click again to unbookmark
    await user.click(screen.getByRole("button", { name: /remove bookmark/i }));

    expect(await screen.findByText(/bookmark removed/i)).toBeInTheDocument();
  });

  it("triggers window.print when print button is clicked on an active conversation", async () => {
    const user = userEvent.setup();
    mockedListConversations.mockResolvedValueOnce([
      {
        id: "conv-1",
        title: "Printable Chat",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ]);
    mockedGetConversationMessages.mockResolvedValueOnce([
      {
        id: "msg-1",
        role: "user",
        content: "Print this content",
        created_at: new Date().toISOString(),
      },
      {
        id: "msg-2",
        role: "assistant",
        content: "Here is your printable answer.",
        created_at: new Date().toISOString(),
      },
    ]);

    await renderApp();

    expect(await screen.findByText("Print this content")).toBeInTheDocument();

    const printBtn = screen.getByRole("button", {
      name: /print conversation/i,
    });
    await user.click(printBtn);

    expect(window.print).toHaveBeenCalledTimes(1);
  });

  it("opens share modal and allows copying link or transcript", async () => {
    const user = userEvent.setup();
    mockedListConversations.mockResolvedValueOnce([
      {
        id: "conv-1",
        title: "Shareable Chat",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ]);
    mockedGetConversationMessages.mockResolvedValueOnce([
      {
        id: "msg-1",
        role: "user",
        content: "Question to share",
        created_at: new Date().toISOString(),
      },
    ]);

    await renderApp();

    expect(await screen.findByText("Question to share")).toBeInTheDocument();

    const shareBtn = screen.getByRole("button", {
      name: /share conversation/i,
    });
    await user.click(shareBtn);

    // Share dialog opens
    expect(
      await screen.findByRole("heading", { name: /share conversation/i }),
    ).toBeInTheDocument();

    // Click Copy Link
    const copyLinkBtn = screen.getByRole("button", { name: /copy link/i });
    await user.click(copyLinkBtn);

    expect(
      await screen.findByText(/conversation link copied to clipboard!/i),
    ).toBeInTheDocument();
  });

  it("toggles chat history when History button is clicked", async () => {
    const user = userEvent.setup();
    await renderApp();

    const historyBtn = screen.getByRole("button", {
      name: /toggle chat history/i,
    });
    expect(historyBtn).toBeInTheDocument();

    const isInitiallyOpen = screen.queryByRole("complementary") !== null;

    // Clicking history toggles sidebar
    await user.click(historyBtn);
    expect(screen.queryByRole("complementary") !== null).toBe(!isInitiallyOpen);
  });

  it("allows user to edit a sent message and resubmit", async () => {
    const user = userEvent.setup();
    mockedSendMessage.mockResolvedValueOnce({
      reply: "Initial answer",
      conversation_id: "conv-edit",
    }).mockResolvedValueOnce({
      reply: "Updated answer",
      conversation_id: "conv-edit",
    });

    await renderApp();

    const input = screen.getByRole("textbox", {
      name: /message your ai assistant/i,
    });
    await user.type(input, "First version");
    await user.keyboard("{Enter}");

    expect(await screen.findByText("Initial answer")).toBeInTheDocument();

    // Click Edit button on user message
    const editBtn = screen.getByRole("button", { name: /edit message/i });
    await user.click(editBtn);

    const editTextarea = screen.getByDisplayValue("First version");
    await user.clear(editTextarea);
    await user.type(editTextarea, "Second version");

    const saveBtn = screen.getByRole("button", { name: /save & submit/i });
    await user.click(saveBtn);

    expect(await screen.findByText("Updated answer")).toBeInTheDocument();
    expect(mockedSendMessage).toHaveBeenCalledWith(
      "Second version",
      [],
      expect.any(AbortSignal),
      expect.any(Function),
      expect.any(String),
    );
  });
});
