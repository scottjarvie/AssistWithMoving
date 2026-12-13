import type { Metadata } from "next";
import { BadgeCheck, FileText, ShieldAlert, Truck } from "lucide-react";

import {
  FeatureGrid,
  PublicBand,
  PublicPageChrome,
} from "@/components/public-page-chrome";

export const metadata: Metadata = {
  title: "PCS Moving",
  description:
    "Assist With Moving PCS support for mixed HHG, PPM, partial PPM, personal transport, weight allowance tracking, and documentation packets.",
};

const pcsCards = [
  {
    title: "Mixed shipment planning",
    copy: "Plan personal vehicles, trailers, storage, HHG movers, PPM loads, donations, dump runs, and unassigned boxes together.",
    icon: Truck,
  },
  {
    title: "Configurable PCS fields",
    copy: "Track branch, rank or pay grade, shipment type, weight allowance, and transportation-office notes without hardcoding policy assumptions.",
    icon: BadgeCheck,
  },
  {
    title: "PCS packet exports",
    copy: "Produce PCS-focused packets with load summaries, personal transport lists, evidence checklists, and verification language.",
    icon: FileText,
  },
  {
    title: "Verification reminders",
    copy: "The app helps organize records, but it does not replace official guidance from a transportation office, insurer, mover, or legal advisor.",
    icon: ShieldAlert,
  },
];

export default function PcsMovingPage() {
  return (
    <PublicPageChrome
      title="PCS move planning without pretending policy is static."
      description="Assist With Moving treats PCS as a first-class workflow: configurable official fields, personal-transport lists, HHG/PPM planning, and careful documentation language."
    >
      <PublicBand>
        <FeatureGrid cards={pcsCards} />
      </PublicBand>
      <PublicBand>
        <div className="grid divide-y divide-border lg:grid-cols-3 lg:gap-8 lg:divide-y-0">
          {[
            ["Do not let movers touch", "Documents, medication, cameras, drives, jewelry, and irreplaceable records can stay visible as owner-carry work."],
            ["Allowance awareness", "Move-level weight allowance tracking stays separate from resource-level vehicle or shipment capacity."],
            ["Evidence habits", "High-value and claim-relevant items surface photo, serial, receipt, and condition gaps before the move is over."],
          ].map(([title, copy]) => (
            <div key={title} className="py-4 first:pt-0 last:pb-0 lg:py-0">
              <h2 className="text-lg font-semibold tracking-normal">{title}</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{copy}</p>
            </div>
          ))}
        </div>
      </PublicBand>
    </PublicPageChrome>
  );
}
