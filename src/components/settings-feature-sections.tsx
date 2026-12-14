"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { useAuth } from "@clerk/nextjs";
import {
  ChevronRight,
  HardDrive,
  Plug,
  Shield,
  UserRound,
  Users,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import { AccountPrivacyControls } from "./account-privacy-controls";
import { ApiKeyManager } from "./api-key-manager";
import { FeatureUnavailable } from "./feature-unavailable";
import { HouseholdMemberManager } from "./household-member-manager";
import { StorageFailSoft, StorageMeter } from "./storage-allowance";
import { flagEnabled, type EffectiveFeatureFlag } from "@/lib/feature-flags";

export function SettingsFeatureSections() {
  const { isLoaded, isSignedIn } = useAuth();
  const args = isLoaded && isSignedIn ? {} : "skip";
  const flags = useQuery(api.featureFlags.effective, args) as
    | EffectiveFeatureFlag[]
    | undefined;
  const currentUser = useQuery(api.users.current, args);
  const households = useQuery(api.households.listMine, args);
  const enabled = Boolean(currentUser && isSignedIn);
  const connections = useQuery(
    api.connectionSettings.list,
    enabled ? {} : "skip",
  );
  const privacy = useQuery(api.accountPrivacy.status, enabled ? {} : "skip");
  const active = connections?.connections.find(
    (row) => row.status === "active",
  );
  const first = active ?? connections?.connections[0];
  const [open, setOpen] = useState<string | null>(null);
  const rows = [
    {
      label: "You",
      icon: UserRound,
      value: currentUser?.name || currentUser?.email,
      panel: <p>{currentUser?.email || currentUser?.name}</p>,
    },
    {
      label: "People",
      icon: Users,
      value:
        households &&
        (households.length === 1
          ? households[0].household.name
          : `${households.length} households`),
      panel: (
        <HouseholdMemberManager households={households} enabled={enabled} />
      ),
    },
    {
      label: "Your AI",
      icon: Plug,
      value:
        connections &&
        (first
          ? `${first.label} · ${active ? "connected" : first.status}`
          : "No connections"),
      panel: (
        <>
          <Link
            className="inline-flex min-h-11 items-center text-primary underline"
            href="/settings/ai"
          >
            Manage AI connections
          </Link>
          {flagEnabled(flags, "apiMcp", true) ? (
            <ApiKeyManager enabled={enabled} />
          ) : (
            <FeatureUnavailable
              title="API and MCP disabled"
              description="API keys are unavailable for this account."
            />
          )}
        </>
      ),
    },
    {
      label: "Storage",
      icon: HardDrive,
      value:
        households &&
        (households.length ? (
          <StorageFailSoft>
            <StorageMeter compact householdId={households[0].household._id} />
          </StorageFailSoft>
        ) : (
          "No household"
        )),
      panel: households?.map(({ household }) => (
        <StorageFailSoft key={household._id}>
          <h3>{household.name}</h3>
          <StorageMeter householdId={household._id} />
        </StorageFailSoft>
      )),
    },
    {
      label: "Privacy",
      icon: Shield,
      value:
        privacy &&
        (privacy.pendingDeletion
          ? "Deletion pending"
          : privacy.exports.length
            ? "Export requested"
            : "No exports requested"),
      panel: <AccountPrivacyControls enabled={enabled} />,
    },
  ];
  return (
    <div className="max-w-3xl divide-y border-y">
      {rows.map(({ label, icon: Icon, value, panel }) => (
        <div key={label}>
          <button
            type="button"
            className="flex min-h-16 w-full items-center gap-3 py-2 text-left hover:bg-muted"
            aria-expanded={open === label}
            onClick={() => setOpen(open === label ? null : label)}
          >
            <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
            <span className="shrink-0 font-medium">{label}</span>{" "}
            <span className="ml-auto text-right text-sm text-muted-foreground wrap-anywhere">
              {value ?? "…"}
            </span>
            <ChevronRight
              aria-hidden="true"
              className={`size-4 shrink-0 ${open === label ? "rotate-90" : ""}`}
            />
          </button>
          {open === label && <div className="pb-5 wrap-anywhere">{panel}</div>}
        </div>
      ))}
    </div>
  );
}
