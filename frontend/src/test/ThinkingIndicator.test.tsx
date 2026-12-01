import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ThinkingIndicator from "../components/ThinkingIndicator";

describe("ThinkingIndicator Component", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders with initial Thinking status and typing dots", () => {
    render(<ThinkingIndicator />);

    const indicator = screen.getByTestId("ai-thinking-indicator");
    expect(indicator).toBeInTheDocument();
    expect(indicator).toHaveAttribute("role", "status");
    expect(indicator).toHaveAttribute("aria-live", "polite");
    expect(indicator).toHaveAttribute("aria-label", "AI assistant is thinking");

    expect(screen.getByText("Thinking...")).toBeInTheDocument();
    expect(screen.getByTestId("typing-dots")).toBeInTheDocument();
    expect(screen.getByLabelText("Assistant thinking indicator")).toBeInTheDocument();
  });

  it("transitions smoothly through stages over time", () => {
    render(<ThinkingIndicator />);

    expect(screen.getByText("Thinking...")).toBeInTheDocument();

    // Advance to second stage (2500ms + 150ms transition)
    act(() => {
      vi.advanceTimersByTime(2500);
      vi.advanceTimersByTime(150);
    });

    expect(screen.getByText("Generating your answer...")).toBeInTheDocument();

    // Advance to third stage (6500ms total + 150ms transition)
    act(() => {
      vi.advanceTimersByTime(4000);
      vi.advanceTimersByTime(150);
    });

    expect(screen.getByText("Preparing your answer...")).toBeInTheDocument();
  });

  it("respects custom statusMessage prop without timer changes", () => {
    render(<ThinkingIndicator statusMessage="Custom operation in progress..." />);

    expect(screen.getByText("Custom operation in progress...")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(10000);
    });

    expect(screen.getByText("Custom operation in progress...")).toBeInTheDocument();
  });

  it("calls onStop when Stop generating button is clicked", async () => {
    vi.useRealTimers(); // User event works best with real timers
    const onStop = vi.fn();
    const user = userEvent.setup();

    render(<ThinkingIndicator onStop={onStop} />);

    const stopButton = screen.getByRole("button", {
      name: /stop generating response/i,
    });
    expect(stopButton).toBeInTheDocument();

    await user.click(stopButton);
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
