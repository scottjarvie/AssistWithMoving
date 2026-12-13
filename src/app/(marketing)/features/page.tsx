import { MovingParts, MovingKeeps } from "@/components/landing/moving-interactions";
import "../home-drawn.css";
import type { Metadata } from "next";
import Link from "next/link";
import {
  Cable,
  Boxes,
  Camera,
  CheckCircle2,
  FileStack,
  KeyRound,
  QrCode,
  Truck,
} from "lucide-react";

import {
  FeatureGrid,
  PublicBand,
  PublicPageChrome,
} from "@/components/public-page-chrome";

export const metadata: Metadata = {
  title: "Features",
  description:
    "Assist With Moving features for inventory, boxes, photo evidence, load planning, documentation packets, AI review, and API access.",
};

const featureCards = [
  {
    title: "Inventory source of truth",
    copy: "Track rooms, owners, disposition, status, values, serial numbers, estimates, review flags, and evidence signals in one searchable workspace.",
    icon: Boxes,
  },
  {
    title: "Box and QR manifest",
    copy: "Create short box codes, add contents, print QR labels, and open a secure lookup route when a mystery box appears.",
    icon: QrCode,
  },
  {
    title: "Photo evidence vault",
    copy: "Attach item, room, condition, serial, receipt, damage, and box photos while keeping originals private and delivery scoped.",
    icon: Camera,
  },
  {
    title: "Capacity load planner",
    copy: "Assign boxes to trucks, trailers, storage, movers, donation, dump, or personal vehicles with capacity warnings visible.",
    icon: Truck,
  },
  {
    title: "Documentation packets",
    copy: "Export focused PCS, mover, employer, claim, load crew, donation, storage, and owner packets with recipient-safe fields.",
    icon: FileStack,
  },
  {
    title: "Optional AI suggestions and review",
    copy: "Review optional AI suggestions for estimates, categories, box contents, duplicates, and assignments before applying them. A connected AI can also save work you request directly within its permissions; review steps you select still apply.",
    icon: Cable,
  },
  {
    title: "API and MCP access",
    copy: "Use scoped API keys and agent tools for imports, summaries, assignment suggestions, exports, and move automation.",
    icon: KeyRound,
  },
];

export default function FeaturesPage() {
  return (
    <PublicPageChrome
      title="Everything needed to turn a move into a usable record."
      description="Assist With Moving combines inventory, boxes, photos, load planning, privacy, packet exports, and AI-assisted review in one workspace."
    >
      <PublicBand>
        <FeatureGrid cards={featureCards} />
      </PublicBand>
      <PublicBand>
        <div className="grid gap-6 lg:grid-cols-[0.8fr_1.2fr]">
          <div>
            <h2 className="manifest-title">
              Built for the actual mess of moving.
            </h2>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              A move is not one list. It is a changing set of decisions about
              what stays, what leaves, what movers can touch, what needs proof,
              and what must be findable later.
            </p>
          </div>
          <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {[
              "Find unboxed items before load day.",
              "Keep personal transport and first-night items visible.",
              "Export mover-safe packets without private values.",
              "Track claim evidence while packing normally.",
            ].map((item) => (
              <li key={item} className="flex items-start gap-2 text-sm leading-6">
                <CheckCircle2
                  className="mt-1 size-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                {item}
              </li>
            ))}
          </ul>
        </div>
      </PublicBand>
      <PublicBand>
        <section id="moving-workflows" className="moving-home">
          <h2>Every part of <em>the move</em></h2>
          <MovingParts />
          <MovingKeeps />
          {/* The prompts themselves live on the Ideas tab; old #links land here. */}
          <Link id="moving-examples" className="moving-text-button" href="/ai/ideas">More ideas for your AI →</Link>
        </section>
      </PublicBand>
    </PublicPageChrome>
  );
}
