import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import ChatMessage from "../components/ChatMessage.tsx";
import { preprocessMarkdown } from "../utils/markdownUtils.ts";
import type { Message } from "../components/ChatMessage.types";

describe("ChatMessage", () => {
  it("renders assistant Markdown headings and lists", () => {
    const message: Message = {
      id: "test-1",
      role: "assistant",
      content: "## LangGraph\n\n- Nodes\n- Edges",
    };

    render(<ChatMessage message={message} />);

    expect(
      screen.getByRole("heading", { name: "LangGraph", level: 2 }),
    ).toBeInTheDocument();

    expect(screen.getByText("Nodes")).toBeInTheDocument();
    expect(screen.getByText("Edges")).toBeInTheDocument();
  });

  it("renders user messages as plain text without Markdown parsing", () => {
    const message: Message = {
      id: "test-2",
      role: "user",
      content: "## Explain APIs simply",
    };

    render(<ChatMessage message={message} />);

    expect(screen.getByText("## Explain APIs simply")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("renders Reference 1: Projects table with headings, columns, and following paragraph", () => {
    const projectContent = `## Projects you've built

| Project | Tech Stack | Year | Key Highlights |
|---|---|---|---|
| RAG Assistant | Python, FastAPI, LangGraph, Qdrant | 2026 | Document question-answering pipeline and semantic retrieval |

That's the only project explicitly mentioned in the resume's Projects section.`;

    const message: Message = {
      id: "test-proj",
      role: "assistant",
      content: projectContent,
    };

    const { container } = render(<ChatMessage message={message} />);

    // Heading
    expect(
      screen.getByRole("heading", { name: "Projects you've built", level: 2 }),
    ).toBeInTheDocument();

    // Table elements
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Project" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Tech Stack" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Year" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Key Highlights" })).toBeInTheDocument();

    // Table cells
    expect(screen.getByRole("cell", { name: "RAG Assistant" })).toBeInTheDocument();
    expect(
      screen.getByRole("cell", { name: "Python, FastAPI, LangGraph, Qdrant" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "2026" })).toBeInTheDocument();
    expect(
      screen.getByRole("cell", {
        name: "Document question-answering pipeline and semantic retrieval",
      }),
    ).toBeInTheDocument();

    // Responsive table wrapper
    expect(container.querySelector(".markdown-table-wrapper")).toBeInTheDocument();

    // Trailing paragraph
    expect(
      screen.getByText(
        "That's the only project explicitly mentioned in the resume's Projects section.",
      ),
    ).toBeInTheDocument();
  });

  it("renders Reference 2: Resume summary with sections, bullet points, skills table, and links", () => {
    const resumeContent = `## Resume Summary

### Technical Skills
| Category | Skills |
|---|---|
| Languages | Python, TypeScript, SQL |
| Frameworks | FastAPI, React, LangGraph |

### Education
- **Master of Science in Computer Science** - Tech University (2022-2024)
- **Bachelor of Engineering** - State University (2018-2022)

### Summary
*Experienced AI Engineer* specializing in agentic workflows. Check [portfolio](https://example.com).`;

    const message: Message = {
      id: "test-resume",
      role: "assistant",
      content: resumeContent,
    };

    render(<ChatMessage message={message} />);

    expect(screen.getByRole("heading", { name: "Resume Summary", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Technical Skills", level: 3 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Education", level: 3 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Summary", level: 3 })).toBeInTheDocument();

    // Skills table
    expect(screen.getByRole("columnheader", { name: "Category" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Languages" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Python, TypeScript, SQL" })).toBeInTheDocument();

    // Bullet points with bold
    expect(
      screen.getByText("Master of Science in Computer Science"),
    ).toBeInTheDocument();

    // Link
    const link = screen.getByRole("link", { name: "portfolio" });
    expect(link).toHaveAttribute("href", "https://example.com");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders code blocks and inline code cleanly", () => {
    const message: Message = {
      id: "test-code",
      role: "assistant",
      content: "Use `npm run test` or check this script:\n\n```python\ndef hello():\n    return 'world'\n```",
    };

    const { container } = render(<ChatMessage message={message} />);

    // Inline code
    expect(container.querySelector(".inline-code")).toHaveTextContent("npm run test");

    // Code block container
    expect(container.querySelector(".code-block-container")).toBeInTheDocument();
    expect(container.querySelector(".copy-code-btn")).toBeInTheDocument();
    expect(container.textContent).toContain("def hello():");
  });

  it("renders blockquotes, horizontal rules, and nested lists", () => {
    const content = `> This is an important quote.

---

1. First step
   - Nested item A
   - Nested item B
2. Second step`;

    const message: Message = {
      id: "test-misc",
      role: "assistant",
      content,
    };

    const { container } = render(<ChatMessage message={message} />);

    expect(container.querySelector(".markdown-blockquote")).toBeInTheDocument();
    expect(screen.getByText("This is an important quote.")).toBeInTheDocument();
    expect(container.querySelector(".markdown-hr")).toBeInTheDocument();
    expect(screen.getByText("First step")).toBeInTheDocument();
    expect(screen.getByText("Nested item A")).toBeInTheDocument();
  });

  it("preprocesses literal escaped newlines and adjacent tables correctly", () => {
    const escaped = "Line 1\\nLine 2\\n| H1 | H2 |\\n|---|---|\\n| A | B |";
    const processed = preprocessMarkdown(escaped);

    expect(processed).toContain("Line 1\nLine 2");
    // Table has preceding double newline
    expect(processed).toContain("\n\n| H1 | H2 |");
  });

  it("handles empty and whitespace responses gracefully", () => {
    const message: Message = {
      id: "test-empty",
      role: "assistant",
      content: "   ",
    };

    const { container } = render(<ChatMessage message={message} />);
    expect(container.querySelector(".markdown-content")).toBeInTheDocument();
  });
});
