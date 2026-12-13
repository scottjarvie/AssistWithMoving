import { EditorialTitle } from "./editorial-title";
import Link from "next/link";
import { FamilyRow } from "@/components/family-row";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  Boxes,
  Camera,
  FileText,
  Lock,
  PackageCheck,
  ShieldCheck,
  Truck,
} from "lucide-react";

import { BrandMark } from "@/components/brand-mark";
import { FooterFeedbackLink } from "@/components/feedback/footer-feedback-link";
import { PublicAccount } from "@/components/public-account";
import { PublicMobileNav } from "@/components/public-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { product } from "@/lib/product";
import { supportDeskUrl } from "@/lib/support";
import { cn } from "@/lib/utils";

// Primary, informational-leaning links shown inline on desktop.
const publicNavPrimary = [
  { href: "/features", label: "Features" },
  { href: "/ai", label: "Your AI" },
  { href: "/about", label: "About" },
  { href: "/faq", label: "FAQ" },
] as const;

// Secondary links: surfaced in the footer and the mobile "more" group.
const publicNavSecondary = [
  { href: "/api", label: "API" },
  { href: "/mcp/guide", label: "MCP" },
  { href: "/pcs-moving", label: "PCS moving" },
  { href: "/claims-inventory", label: "Claims inventory" },
  { href: "/privacy", label: "Privacy" },
  { href: "/updates", label: "Updates" },
] as const;

// The footer groups the same links into short labelled columns (Law 28): a
// designed footer, not a link dump. Every public link above appears here.
const footerGroups: readonly {
  title: string;
  links: readonly { href: string; label: string; external?: boolean }[];
}[] = [
  {
    title: "Product",
    links: [
      { href: "/features", label: "Features" },
      { href: "/ai", label: "Your AI" },
      { href: "/updates", label: "What’s new" },
    ],
  },
  {
    title: "Moves",
    links: [
      { href: "/pcs-moving", label: "PCS moving" },
      { href: "/claims-inventory", label: "Claims inventory" },
    ],
  },
  {
    title: "Help",
    links: [
      { href: "/faq", label: "FAQ" },
      { href: "/support", label: "Support" },
      // Another site, so a plain link rather than a route.
      { href: supportDeskUrl("home"), label: "Support desk", external: true },
      { href: "/about", label: "About" },
    ],
  },
  {
    title: "Build",
    links: [
      { href: "/api", label: "API" },
      { href: "/mcp/guide", label: "MCP" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
    ],
  },
];

const footerLinkClass =
  "inline-flex min-h-11 min-w-11 items-center hover:text-foreground";

export type PublicFeatureCard = {
  title: string;
  copy: string;
  icon: LucideIcon;
};

export type PublicNavigationMode = "app" | "document";

type PublicPageAction = {
  href: string;
  label: string;
  navigation?: PublicNavigationMode;
};

export function PublicPageChrome({
  title,
  description,
  children,
  primaryAction,
  secondaryAction,
  visual,
  footerFeedback,
}: {
  title: React.ReactNode;
  description: React.ReactNode;
  children: React.ReactNode;
  primaryAction?: PublicPageAction;
  secondaryAction?: PublicPageAction;
  visual?: React.ReactNode;
  /** See PublicFooter. */
  footerFeedback?: boolean;
}) {
  const resolvedPrimaryAction = primaryAction ?? {
    href: "/sign-up",
    label: "Create account",
  };
  const resolvedSecondaryAction = secondaryAction ?? {
    href: "/ai",
    label: "Set up your chosen AI",
  };

  return (
    <main className="min-h-screen bg-background text-foreground">
      <PublicHeader />
      <section className="border-b border-border">
        <div className="mx-auto grid w-full max-w-7xl gap-6 px-4 py-7 sm:px-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(320px,0.7fr)] lg:px-8 lg:py-16">
          <div>
            <h1 className="manifest-title">
              {typeof title === "string" ? (
                <EditorialTitle title={title} />
              ) : (
                title
              )}
            </h1>
            <p className="mt-4 max-w-2xl leading-7 text-muted-foreground sm:text-lg sm:leading-8">
              {description}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Button asChild size="touch">
                {resolvedPrimaryAction.navigation === "document" ? (
                  <a href={resolvedPrimaryAction.href}>
                    {resolvedPrimaryAction.label}
                    <ArrowRight aria-hidden="true" />
                  </a>
                ) : (
                  <Link prefetch={false} href={resolvedPrimaryAction.href}>
                    {resolvedPrimaryAction.label}
                    <ArrowRight aria-hidden="true" />
                  </Link>
                )}
              </Button>
              <Button asChild size="touch" variant="outline">
                {resolvedSecondaryAction.navigation === "document" ? (
                  <a href={resolvedSecondaryAction.href}>
                    {resolvedSecondaryAction.label}
                  </a>
                ) : (
                  <Link prefetch={false} href={resolvedSecondaryAction.href}>
                    {resolvedSecondaryAction.label}
                  </Link>
                )}
              </Button>
            </div>
          </div>
          {/* Home already explains how it works; on phones a subpage goes
              straight to its own content and keeps the panel as a desktop
              side column. */}
          {visual ?? (
            <div className="hidden lg:block">
              <HowItWorksPanel />
            </div>
          )}
        </div>
      </section>
      {children}
      <PublicFooter feedback={footerFeedback} />
    </main>
  );
}

/** `accountProviders={false}` on pages that already mount Clerk (see PublicAccount). */
export function PublicHeader({
  accountProviders = true,
}: { accountProviders?: boolean } = {}) {
  return (
    <header className="mx-auto flex w-full max-w-7xl items-center justify-between px-4 py-5 sm:px-6 lg:px-8">
      <BrandMark shorten="narrow" />
      <nav
        aria-label="Public navigation"
        className="hidden items-center gap-4 lg:flex"
      >
        {publicNavPrimary.map((item) => (
          <Link
            key={item.href}
            className="inline-flex min-h-11 min-w-11 items-center justify-center text-sm text-muted-foreground hover:text-foreground"
            href={item.href}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      <div className="flex items-center gap-2">
        <PublicAccount providers={accountProviders} />
        <div className="lg:hidden">
          <PublicMobileNav
            primary={publicNavPrimary}
            secondary={publicNavSecondary}
          />
        </div>
      </div>
    </header>
  );
}

/**
 * `feedback={false}` on /feedback, where the page itself is the form (Law 41).
 * On phones the brand line is dropped, so that footer opens with its links.
 */
export function PublicFooter({
  compact = false,
  feedback = true,
}: { compact?: boolean; feedback?: boolean }) {
  return (
    <footer>
      <div className="border-t border-border">
        <div className="mx-auto grid w-full max-w-7xl gap-6 px-4 py-8 text-sm text-muted-foreground sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10 lg:px-8">
          <div
            className={cn("max-w-md space-y-4", !feedback && "hidden sm:block")}
          >
            <div className="hidden sm:block">
              <BrandMark className="text-foreground" />
              {compact ? null : (
                <p className="mt-2">
                  {product.name} organizes move records, evidence, and
                  documentation packets.
                </p>
              )}
            </div>
            {feedback ? <FooterFeedbackLink /> : null}
          </div>
          <nav
            aria-label="Footer"
            className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 md:grid-cols-5"
          >
            {footerGroups.map((group) => (
              <div key={group.title}>
                <h2 className="text-sm font-semibold text-foreground">
                  {group.title}
                </h2>
                <ul className="mt-1">
                  {group.links.map((item) => (
                    <li key={item.href}>
                      {item.external ? (
                        <a href={item.href} className={footerLinkClass}>
                          {item.label}
                        </a>
                      ) : (
                        <Link href={item.href} className={footerLinkClass}>
                          {item.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
      </div>
      <FamilyRow />
    </footer>
  );
}

export function FeatureGrid({ cards }: { cards: PublicFeatureCard[] }) {
  return (
    <div className="grid gap-x-10 divide-y divide-border md:grid-cols-2 md:gap-y-8 md:divide-y-0 xl:grid-cols-3">
      {cards.map((card) => (
        <div key={card.title} className="py-4 first:pt-0 last:pb-0 md:py-0">
          <h3 className="flex items-center gap-2 text-lg font-semibold tracking-normal">
            <card.icon
              className="size-5 shrink-0 text-primary"
              aria-hidden="true"
            />
            {card.title}
          </h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {card.copy}
          </p>
        </div>
      ))}
    </div>
  );
}

export function PublicBand({ children }: { children: React.ReactNode }) {
  return (
    <section className="border-b border-border">
      <div className="mx-auto w-full max-w-7xl px-4 py-7 sm:px-6 lg:px-8 lg:py-10">
        {children}
      </div>
    </section>
  );
}

// Honest "how it works" explainer — a labeled workflow diagram, not a
// screenshot of live data. No counts, metrics, or progress bars.
const howItWorksSteps: {
  icon: LucideIcon;
  label: string;
  copy: string;
}[] = [
  {
    icon: Boxes,
    label: "Start with the move",
    copy: "Capture where, when, why, and the decisions that shape everything else.",
  },
  {
    icon: PackageCheck,
    label: "Build the living plan",
    copy: "Keep questions, handoffs, timing, and next decisions together as plans change.",
  },
  {
    icon: Camera,
    label: "Map places and belongings",
    copy: "Connect rooms, items, boxes, destinations, transport, and private evidence.",
  },
  {
    icon: Truck,
    label: "Work with your chosen AI",
    copy: "Let your AI research and organize while the workspace keeps durable context and provenance.",
  },
  {
    icon: FileText,
    label: "Return to trusted results",
    copy: "Review decisions, estimates, plans, source checks, evidence, and scoped packets later.",
  },
];

export function HowItWorksPanel() {
  return (
    <div className="rounded-md border border-border bg-card p-4 shadow-xl shadow-black/25">
      <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
        <div>
          <p className="mt-1 text-lg font-semibold">
            A move becomes a usable record
          </p>
        </div>
        <Badge>
          <ShieldCheck aria-hidden="true" />
          Scoped packets
        </Badge>
      </div>
      <ol className="divide-y divide-border py-1">
        {howItWorksSteps.map((step) => (
          <li key={step.label} className="flex items-start gap-3 py-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-primary">
              <step.icon className="size-5" aria-hidden="true" />
            </span>
            <div>
              <div className="text-sm font-semibold">{step.label}</div>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {step.copy}
              </p>
            </div>
          </li>
        ))}
      </ol>
      <div className="rounded-md bg-muted/45 p-3 text-xs leading-5 text-muted-foreground">
        <span className="mb-2 flex items-center gap-2 font-medium text-foreground">
          <Lock className="size-4 text-primary" aria-hidden="true" />
          Privacy default
        </span>
        Values, serials, private notes, and sensitive photos stay hidden from
        helper and mover views unless you share them.
      </div>
    </div>
  );
}
