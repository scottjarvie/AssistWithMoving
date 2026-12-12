import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AiAssistantPage from "@/app/(marketing)/ai/page";
import AiStartPage from "@/app/(marketing)/ai/start/page";

describe("AI guidance truth", () => {
  it("is the Connect tab: three tabs, one address card, short steps, a prompt suggestion (Law 24)", () => {
    render(<AiAssistantPage />);

    const tabs = screen.getByRole("navigation", { name: "Your AI" });
    expect(
      within(tabs).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Connect", "/ai"],
      ["Your connection", "/settings/ai"],
      ["Ideas", "/ai/ideas"],
    ]);
    expect(within(tabs).getByRole("link", { name: "Connect" })).toHaveAttribute("aria-current", "page");

    expect(
      screen.getAllByRole("heading", { name: "Paste this address into your assistant" }),
    ).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Copy the Moving connection address" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Technical details" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByRole("heading", { name: "Prompt suggestion" })).toBeVisible();
    // Short headlines; the full sentence opens on request (Law 22).
    const firstStep = screen.getByRole("button", { name: "Create your private move" });
    expect(firstStep).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByText("Create your private move and keep only the context that is useful now."),
    ).not.toBeVisible();
  });

  it("keeps text addressed to the AI off the visible page", () => {
    const { container } = render(<AiAssistantPage />);
    const visibleText = [...container.querySelectorAll("h1, h2, h3, p, li, summary, button, a")]
      .filter((node) => node.closest("details:not([open])") === null && node.closest("[hidden]") === null)
      .map((node) => node.textContent ?? "")
      .join("\n");

    expect(visibleText).not.toMatch(/\bendpoint\b/i);
    expect(visibleText).not.toMatch(/\bAPI[ -]key\b/i);
    expect(visibleText).not.toMatch(/Included at sign-in|Your part takes a minute|It only reads/i);
  });

  it("discloses full-access connection defaults and the identity/grant boundary", () => {
    render(<AiAssistantPage />);

    expect(
      screen.getByRole("heading", {
        name: "Give your chosen AI the right move context.",
      }),
    ).toBeVisible();
    expect(
      screen.getByText(/Your assistant then opens Assist With Moving so you can sign in/),
    ).toHaveTextContent(/Connecting grants full access, including future scopes, with no\s+end date by default/);
    expect(screen.getByText("Your connection’s access")).toBeInTheDocument();
    expect(
      screen.getByText(/Signing in proves who you are\. Connecting grants full access/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/revoking it refuses the very next call/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /A Queue note records intent\. It does not start an AI, and it never widens/,
      ),
    ).toBeInTheDocument();
  });

  it("names and highlights the assistants people already use, without claiming they pass the check", () => {
    const { container } = render(<AiAssistantPage />);

    const names = [...container.querySelectorAll("[data-assistant-name]")].map((n) => n.textContent);
    expect(names).toEqual(["ChatGPT", "Claude", "Gemini", "Grok"]);
    expect(screen.getByText(/No AI product has yet completed a full connect/)).toBeInTheDocument();
  });

  it("labels the whole connection Partial while the grant screen is Current", () => {
    render(<AiAssistantPage />);

    expect(screen.getByText("Bring your AI")).toBeInTheDocument();
    expect(screen.getByText("Partial")).toBeInTheDocument();
    expect(screen.getByText("The grant screen")).toBeInTheDocument();
    expect(screen.getByText(/Settings → AI connections lets you narrow moves or operations/)).toBeInTheDocument();
    expect(screen.getAllByText(/no end date by default/).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "AI connections" })).toHaveAttribute("href", "/settings/ai");
    expect(
      screen.getByText(/No AI product has yet completed a full connect/),
    ).toBeInTheDocument();
    // The requirement, never a product name.
    expect(
      screen.getAllByText(
        /remote Streamable HTTP MCP with compatible OAuth/,
      ).length,
    ).toBeGreaterThan(0);
  });

  it("makes the FAQ the backbone: permissions, limits, refusals, status, doors and tools are one question each", () => {
    const { container } = render(<AiAssistantPage />);

    const questions = [...container.querySelectorAll("#ai-faq-list > details")].map((entry) => [
      entry.id,
      entry.querySelector("summary")?.textContent,
    ]);
    expect(questions).toEqual([
      ["which-ai", "Which AI can I use?"],
      ["permissions", "What can my AI do here, and how do I limit it?"],
      ["boundaries", "What can’t my AI do?"],
      ["safety", "How is my move kept safe?"],
      ["troubleshooting", "My AI lost a tool or got refused. What now?"],
      ["no-connection", "No connection? Hand the work over by copy and paste"],
      ["checked", "What works today, and what is unfinished?"],
      ["other-ways", "Are there other ways to connect?"],
      ["tools", "What are the AI Tools (MCP)?"],
      ["for-your-ai", "Is there a version of this page for my AI?"],
    ]);
    // Every FAQ marker is the site's drawn chevron, never the browser triangle.
    for (const summary of container.querySelectorAll("#ai-faq-list summary")) {
      expect(summary).toHaveAttribute("data-marker", "own");
    }
  });

  it("shows the always-available tool and the never-permitted ceiling", () => {
    render(<AiAssistantPage />);

    expect(screen.getAllByText(/describe_connection/).length).toBeGreaterThan(0);
    expect(screen.getByText("What can’t my AI do?")).toBeVisible();
    expect(
      screen.getByText(
        /Permanently delete anything, or delete your account/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Archive a whole move\./),
    ).toBeInTheDocument();
  });

  it("names the four doors without implying one shared catalog", () => {
    render(<AiAssistantPage />);

    expect(
      screen.getAllByText("https://movingmanifest.com/mcp").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText("https://movingmanifest.com/mcp/connect"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("https://movingmanifest.com/api/mcp"),
    ).toBeInTheDocument();
    expect(screen.getByText("assistwithmoving-mcp")).toBeInTheDocument();
    expect(
      screen.getByText(/A different and larger catalog/),
    ).toBeInTheDocument();
  });

  it("offers the manual Queue handoff as a real fallback", () => {
    render(<AiAssistantPage />);

    expect(
      screen.getByText(
        "No connection? Hand the work over by copy and paste",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/paste the result back into the\s+same Queue item/i),
    ).toBeInTheDocument();
  });

  it("keeps the setup page honest about permission and the endpoint", () => {
    render(<AiStartPage />);

    expect(
      screen.getByRole("heading", {
        name: "Connect your chosen AI, then review its access.",
      }),
    ).toBeVisible();
    expect(
      screen.getByText("https://movingmanifest.com/mcp"),
    ).toBeVisible();
    expect(
      screen.getByText(/none has completed a\s+full run yet, so the connection is Partial/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/You do not need a connection at all to hand work over/),
    ).toBeInTheDocument();
  });
});
