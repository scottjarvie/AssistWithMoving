import { readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a data-next-link="true" href={href} {...props}>
      {children}
    </a>
  ),
}));

import { PublicFooter } from "@/components/public-page-chrome";
import AboutPage from "@/app/(marketing)/about/page";
import FaqPage from "@/app/(marketing)/faq/page";
import PrivacyPage from "@/app/(marketing)/privacy/page";
import { FeedbackPage } from "@/components/feedback/feedback-page";
import { supportDesk, supportDeskUrl } from "@/lib/support";

const repoRoot = path.resolve(__dirname, "../..");

const publicCopySources = [
  "src/components/public-page-chrome.tsx",
  "src/app/(marketing)/faq/page.tsx",
  "src/app/(marketing)/about/page.tsx",
  "src/app/(marketing)/privacy/page.tsx",
  "src/app/(marketing)/terms/page.tsx",
  "src/app/(marketing)/ai/page.tsx",
  "src/app/(marketing)/mcp/guide/page.tsx",
  "public/llms.txt",
  "public/llms-full.txt",
  "public/ai.txt",
  "src/components/feedback/feedback-page.tsx",
];

// The one address any public copy may show: the shared Assist With Life desk,
// as the Feedback Kit's fallback when a form cannot send. Moving runs no
// mailbox of its own.
const SHARED_DESK_ADDRESS = "support@assistwithlife.com";

describe("support path", () => {
  afterEach(cleanup);

  it.each([
    ["About", AboutPage],
    ["FAQ", FaqPage],
    ["Privacy", PrivacyPage],
  ] as const)(
    "%s explains that closed intake cannot accept or save requests",
    (_name, Page) => {
      const { container } = render(<Page />);
      expect(container).toHaveTextContent(/current intake status/);
      expect(container).toHaveTextContent(
        /when intake is closed, the desk cannot accept or save (?:reports|requests)/i,
      );
    },
  );

  it("keeps the privacy request path conditional without removing account controls", () => {
    render(<PrivacyPage />);
    const heading = screen.getByRole("heading", {
      name: "Privacy questions and requests",
    });
    const paragraph = heading.nextElementSibling;
    expect(paragraph).toHaveTextContent(/check the current intake status/i);
    expect(paragraph).toHaveTextContent(
      /when intake is open, use it for a privacy question, data request/i,
    );
    expect(paragraph).toHaveTextContent(/runs no mailbox of its own/i);
    expect(paragraph).toHaveTextContent(
      /account-level export and deletion controls also live in your settings once you are signed in/i,
    );
    expect(paragraph?.querySelector("a")).toHaveAttribute(
      "href", supportDeskUrl("home"),
    );
  });

  it("builds a desk link the central desk can attribute to Assist With Moving", () => {
    const url = new URL(supportDeskUrl("home"));

    expect(`${url.origin}${url.pathname}`).toBe(supportDesk.baseUrl);
    expect(url.searchParams.get("source")).toBe("assist-with-moving");
    expect(url.searchParams.get("v")).toBe("1");
    expect(url.searchParams.get("page")).toBe("home");
    // Omitting the page still names the product.
    expect(new URL(supportDeskUrl()).searchParams.get("page")).toBeNull();
  });

  it("puts the support desk, Support and Give us feedback on every public page through the shared footer", () => {
    render(<PublicFooter />);

    const desk = screen.getByRole("link", { name: "Support desk" });
    expect(desk).toHaveAttribute("href", supportDeskUrl("home"));
    // The desk is another site, so it must not route through App Router.
    expect(desk).not.toHaveAttribute("data-next-link");
    for (const link of screen.getAllByRole("link", { name: "Support" })) {
      expect(link).toHaveAttribute("href", "/support");
    }
    const feedback = screen.getByRole("link", { name: "Give us feedback" });
    expect(feedback).toHaveAttribute("href", "/feedback");
    expect(feedback).toHaveAccessibleDescription(/need help/i);
  });

  it("drops the footer's feedback banner on /feedback only, keeping every other help link (Law 41)", () => {
    const { container } = render(<FeedbackPage page="feedback" />);
    const footer = within(container.querySelector("footer") as HTMLElement);
    expect(footer.queryByRole("link", { name: "Give us feedback" })).toBeNull();
    expect(footer.getByRole("link", { name: "Support" })).toHaveAttribute("href", "/support");
    expect(footer.getByRole("link", { name: "Support desk" })).toHaveAttribute("href", supportDeskUrl("home"));
    cleanup();
    render(<FeedbackPage page="support" />);
    expect(screen.getByRole("link", { name: "Give us feedback" })).toHaveAttribute("href", "/feedback");
  });

  it("publishes no Moving mailbox, only the shared desk address", () => {
    for (const relativePath of publicCopySources) {
      const source = readFileSync(path.join(repoRoot, relativePath), "utf8");
      const mailtos = [...source.matchAll(/mailto:(?:\$\{([A-Z_]+)\}|([^"'`\s)]+))/gi)]
        .map((match) => match[2] ?? match[1]);
      for (const target of mailtos) {
        expect(
          ["FEEDBACK_SUPPORT_EMAIL", SHARED_DESK_ADDRESS],
          `${relativePath} may only link mailto: to the shared desk`,
        ).toContain(target);
      }
      const addresses = [...source.matchAll(/\b(?:support|contact|privacy|hello|help|info)@[a-z0-9.-]+\.[a-z]{2,}/gi)]
        .map((match) => match[0].toLowerCase())
        .filter((address) => address !== SHARED_DESK_ADDRESS);
      expect(addresses, `${relativePath} must not publish another address`).toEqual([]);
    }
  });
});
