import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import App from "../App";
import {
  ChatApiError,
  getAccessStatus,
  getServerHealth,
  listConversations,
  listConversationSources,
  getConversationMessages,
  sendMessage,
  uploadPdfSource,
  verifySecurityCode,
} from "../services/chatApi";

let mockSignedIn = true;
const mockGetToken = vi.fn().mockResolvedValue("test-token");

vi.mock("@clerk/react", () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: mockSignedIn,
    getToken: mockGetToken,
    userId: mockSignedIn ? "user-123" : null,
  }),
  useUser: () => ({
    user: mockSignedIn
      ? {
          fullName: "Test User",
          primaryEmailAddress: { emailAddress: "test@example.com" },
          imageUrl: "/avatar.jpg",
        }
      : null,
  }),
  UserButton: () => <div data-testid="user-button" />,
  SignIn: () => <div data-testid="clerk-google-signin">Google Sign-In</div>,
  SignUp: () => <div data-testid="clerk-google-signup">Google Sign-Up</div>,
}));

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
  getAccessStatus: vi.fn(),
  getServerHealth: vi.fn(),
  wakeUpServer: vi.fn(),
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

const mockedGetAccessStatus = vi.mocked(getAccessStatus);
const mockedGetServerHealth = vi.mocked(getServerHealth);
const mockedVerifySecurityCode = vi.mocked(verifySecurityCode);
const mockedListConversations = vi.mocked(listConversations);
const mockedGetConversationMessages = vi.mocked(getConversationMessages);
const mockedListConversationSources = vi.mocked(listConversationSources);
const mockedSendMessage = vi.mocked(sendMessage);
const mockedUploadPdfSource = vi.mocked(uploadPdfSource);

describe("Two-Tier Chat Access Control", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    mockSignedIn = true;
    mockGetToken.mockResolvedValue("test-token");
    mockedListConversations.mockResolvedValue([]);
    mockedGetConversationMessages.mockResolvedValue([]);
    mockedListConversationSources.mockResolvedValue([]);
    mockedGetServerHealth.mockResolvedValue({
      status: "online",
      wakeAttempted: false,
    });
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("renders Google Sign-In screen when user is signed out", () => {
    mockSignedIn = false;
    render(<App />);
    expect(screen.getByTestId("clerk-google-signin")).toBeInTheDocument();
  });

  it("displays usage counter (4/10 messages used) and warning when 2 messages remain", async () => {
    mockedGetAccessStatus.mockResolvedValueOnce({
      tier: "standard",
      isAuthorized: false,
      messagesUsed: 4,
      messageLimit: 10,
      remainingMessages: 6,
      filesUploaded: 0,
      fileLimit: 1,
      remainingFiles: 1,
    });

    const { unmount } = render(<App />);

    expect(
      await screen.findByText(/4\/10 messages used/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/2 messages remaining/i),
    ).not.toBeInTheDocument();

    unmount();

    mockedGetAccessStatus.mockResolvedValueOnce({
      tier: "standard",
      isAuthorized: false,
      messagesUsed: 8,
      messageLimit: 10,
      remainingMessages: 2,
      filesUploaded: 0,
      fileLimit: 1,
      remainingFiles: 1,
    });

    render(<App />);

    expect(
      await screen.findByText(/8\/10 messages used/i),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/2 messages remaining on your Standard plan/i),
    ).toBeInTheDocument();
  });

  it("disables chat input and opens Unlock Full Access dialog when 10-message limit is reached", async () => {
    const user = userEvent.setup();

    mockedGetAccessStatus.mockResolvedValueOnce({
      tier: "standard",
      isAuthorized: false,
      messagesUsed: 9,
      messageLimit: 10,
      remainingMessages: 1,
      filesUploaded: 0,
      fileLimit: 1,
      remainingFiles: 1,
    });

    mockedSendMessage.mockResolvedValueOnce({
      reply: "10th response",
      conversation_id: "conv-10",
      accessStatus: {
        tier: "standard",
        isAuthorized: false,
        messagesUsed: 10,
        messageLimit: 10,
        remainingMessages: 0,
        filesUploaded: 0,
        fileLimit: 1,
        remainingFiles: 1,
      },
    });

    render(<App />);
    await screen.findByText(/9\/10 messages used/i);

    const textbox = screen.getByRole("textbox", {
      name: /message your ai assistant/i,
    });
    await user.type(textbox, "Final free message");
    await user.keyboard("{Enter}");

    expect(await screen.findByText("10th response")).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: /unlock full access/i }),
    ).toBeInTheDocument();
    expect(textbox).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /10 of 10 messages used/i }),
    ).toBeInTheDocument();
  });

  it("enforces 1-file upload limit for Standard users", async () => {
    const user = userEvent.setup();

    mockedListConversations.mockResolvedValueOnce([
      {
        id: "conv-1",
        title: "Docs Chat",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ]);

    mockedGetAccessStatus.mockResolvedValueOnce({
      tier: "standard",
      isAuthorized: false,
      messagesUsed: 2,
      messageLimit: 10,
      remainingMessages: 8,
      filesUploaded: 1,
      fileLimit: 1,
      remainingFiles: 0,
    });

    render(<App />);
    await screen.findByText(/2\/10 messages used/i);

    const attachBtn = screen.getByRole("button", {
      name: /commands and attachments/i,
    });
    await user.click(attachBtn);
    await user.click(screen.getByRole("button", { name: /document/i }));

    expect(
      screen.getByText(/free upload limit reached \(1\/1 file used\)/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /choose pdf/i }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /unlock unlimited uploads/i }),
    );
    expect(
      await screen.findByRole("heading", { name: /unlock full access/i }),
    ).toBeInTheDocument();
  });

  it("handles incorrect and correct security codes and persists authorized session on refresh", async () => {
    const user = userEvent.setup();

    mockedGetAccessStatus.mockResolvedValueOnce({
      tier: "standard",
      isAuthorized: false,
      messagesUsed: 10,
      messageLimit: 10,
      remainingMessages: 0,
      filesUploaded: 1,
      fileLimit: 1,
      remainingFiles: 0,
    });

    mockedVerifySecurityCode
      .mockRejectedValueOnce(
        new ChatApiError(
          "Invalid security code. Please check the code and try again.",
          403,
          "INVALID_SECURITY_CODE",
        ),
      )
      .mockResolvedValueOnce({
        tier: "authorized",
        isAuthorized: true,
        messagesUsed: 10,
        messageLimit: 10,
        remainingMessages: null,
        filesUploaded: 1,
        fileLimit: 1,
        remainingFiles: null,
      });

    const { unmount } = render(<App />);

    const codeInput = await screen.findByLabelText(/chat security code/i);
    await user.type(codeInput, "wrong-code");
    await user.click(screen.getByRole("button", { name: /verify & unlock/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /invalid security code/i,
    );

    await user.clear(codeInput);
    await user.type(codeInput, "valid-secret");
    await user.click(screen.getByRole("button", { name: /verify & unlock/i }));

    expect(
      await screen.findByText(/code verified! full access unlocked/i),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /authorized access active/i }),
      ).toBeInTheDocument();
    });

    expect(
      screen.getByRole("textbox", { name: /message your ai assistant/i }),
    ).toBeEnabled();

    // Simulate page refresh: state rehydrates from server endpoint, never localStorage
    unmount();
    expect(localStorage.length).toBe(0);

    mockedGetAccessStatus.mockResolvedValueOnce({
      tier: "authorized",
      isAuthorized: true,
      messagesUsed: 10,
      messageLimit: 10,
      remainingMessages: null,
      filesUploaded: 1,
      fileLimit: 1,
      remainingFiles: null,
    });
    mockedGetServerHealth.mockResolvedValueOnce({
      status: "online",
      wakeAttempted: false,
    });

    render(<App />);
    expect(
      await screen.findByRole("button", { name: /authorized access active/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: /message your ai assistant/i }),
    ).toBeEnabled();
    expect(mockedUploadPdfSource).not.toHaveBeenCalled();
  });
});
