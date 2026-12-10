import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import App from "../App";
import {
  getAccessStatus,
  getConversationMessages,
  getServerHealth,
  listConversations,
  listConversationSources,
  sendMessage,
  wakeUpServer,
} from "../services/chatApi";

let mockSignedIn = true;
const mockGetToken = vi.fn().mockResolvedValue("test-token");

vi.mock("@clerk/react", () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: mockSignedIn,
    getToken: mockGetToken,
    userId: mockSignedIn ? "user-health-1" : null,
  }),
  useUser: () => ({
    user: mockSignedIn
      ? {
          fullName: "Health Tester",
          primaryEmailAddress: { emailAddress: "health@example.com" },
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

const mockedGetServerHealth = vi.mocked(getServerHealth);
const mockedWakeUpServer = vi.mocked(wakeUpServer);
const mockedGetAccessStatus = vi.mocked(getAccessStatus);
const mockedListConversations = vi.mocked(listConversations);
const mockedGetConversationMessages = vi.mocked(getConversationMessages);
const mockedListConversationSources = vi.mocked(listConversationSources);
const mockedSendMessage = vi.mocked(sendMessage);

describe("Server Health Monitor & One-Time Wake-Up Workflow", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    mockSignedIn = true;
    mockGetToken.mockResolvedValue("test-token");
    mockedListConversations.mockResolvedValue([]);
    mockedGetConversationMessages.mockResolvedValue([]);
    mockedListConversationSources.mockResolvedValue([]);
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
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("checks health on sign-in, gates chat while sleeping, wakes up once, polls, and enables chat when online", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    let resolveHealth!: (value: { status: "sleeping"; wakeAttempted: boolean }) => void;
    mockedGetServerHealth.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHealth = resolve;
        }),
    );

    render(<App />);

    expect(screen.getByText("Checking Server...")).toBeInTheDocument();
    const textbox = screen.getByRole("textbox", {
      name: /message your ai assistant/i,
    });
    expect(textbox).toBeDisabled();
    expect(mockedListConversations).not.toHaveBeenCalled();

    await act(async () => {
      resolveHealth({ status: "sleeping", wakeAttempted: false });
      await Promise.resolve();
    });

    expect(await screen.findByText("Server Sleeping")).toBeInTheDocument();
    expect(textbox).toBeDisabled();

    mockedWakeUpServer.mockResolvedValueOnce({
      accepted: true,
      status: "waking",
      wakeAttempted: true,
      provider: "http-ping",
    });

    const wakeButtons = screen.getAllByRole("button", {
      name: /wake up server/i,
    });
    await act(async () => {
      fireEvent.click(wakeButtons[0]);
      await Promise.resolve();
    });

    expect(mockedWakeUpServer).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Waking Up...")).toBeInTheDocument();
    expect(
      screen.getByText(/backend server is starting up\. polling every 20s/i),
    ).toBeInTheDocument();
    expect(textbox).toBeDisabled();

    // Subsequent poll at 20s returns online
    mockedGetServerHealth.mockResolvedValueOnce({
      status: "online",
      wakeAttempted: true,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    await waitFor(() => {
      expect(screen.getByText("Server Online")).toBeInTheDocument();
    });
    expect(textbox).toBeEnabled();
    expect(mockedListConversations).toHaveBeenCalledTimes(1);
    expect(mockedGetAccessStatus).toHaveBeenCalledTimes(1);

    // Chat submission works seamlessly once online
    mockedSendMessage.mockResolvedValueOnce({
      reply: "Hello from healthy backend!",
      conversation_id: "conv-healthy",
    });

    fireEvent.change(textbox, { target: { value: "Are you online?" } });
    fireEvent.keyDown(textbox, { key: "Enter", code: "Enter" });

    expect(
      await screen.findByText("Hello from healthy backend!"),
    ).toBeInTheDocument();
  });

  it("prevents repeated wake-up attempts across page refresh in the same session", async () => {
    mockedGetServerHealth.mockResolvedValueOnce({
      status: "sleeping",
      wakeAttempted: true,
      detail: "Backend server is sleeping.",
    });

    const { unmount } = render(<App />);

    expect(await screen.findByText("Server Sleeping")).toBeInTheDocument();
    const usedBtn = screen.getByRole("button", {
      name: /wake-up already attempted for this session/i,
    });
    expect(usedBtn).toBeDisabled();
    expect(mockedWakeUpServer).not.toHaveBeenCalled();

    // Simulate page refresh
    unmount();

    mockedGetServerHealth.mockResolvedValueOnce({
      status: "sleeping",
      wakeAttempted: true,
    });

    render(<App />);
    expect(await screen.findByText("Server Sleeping")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /wake-up already attempted for this session/i,
      }),
    ).toBeDisabled();
  });

  it("shows error state when health check request fails", async () => {
    mockedGetServerHealth.mockRejectedValueOnce(
      new Error("Unable to reach server health check endpoint."),
    );

    render(<App />);

    expect(await screen.findByText("Server Error")).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: /message your ai assistant/i }),
    ).toBeDisabled();
  });
});
