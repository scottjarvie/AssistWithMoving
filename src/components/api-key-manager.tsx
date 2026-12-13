"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useMemberHouseholdChoices } from "./connection-household-choices";
import {
  Activity,
  Bot,
  Camera,
  CheckCircle2,
  Copy,
  FileImage,
  Home,
  KeyRound,
  RefreshCw,
  RotateCw,
  Settings2,
  ShieldCheck,
  Trash2,
  Truck,
  Users,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { MoveWorkspaceTabList } from "@/components/move-workspace-tab-list";
import { Badge } from "@/components/ui/badge";
import { StepPager } from "@/components/step-pager";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  apiKeyRestrictionLabel,
  apiKeyScopeOptions,
  formatApiKeyDate,
  type ApiKeyScope,
} from "@/lib/api-keys";
import { describeMutationError } from "@/lib/mutation-error";

type ApiKeySummary = {
  apiKeyId: Id<"apiKeys">;
  version: number;
  name: string;
  moveId?: Id<"moves">;
  tokenPreview: string;
  scopes: ApiKeyScope[];
  status: "active" | "expired" | "revoked";
  expiresAt?: number;
  revokedAt?: number;
  lastUsedAt?: number;
  lastUsedAction?: string;
  createdAt: number;
};

type MoveSummary = {
  moveId: Id<"moves">;
  title: string;
  status: string;
};

type HelperPreset = {
  id: string;
  title: string;
  description: string;
  name: string;
  scopes: ApiKeyScope[];
  recommended?: boolean;
};

const fullTrustedAccessScopes: ApiKeyScope[] = apiKeyScopeOptions.map(([scope]) => scope);

const readOnlyScopes: ApiKeyScope[] = [
  "moves/read",
  "inventory/read",
  "queue/read",
  "exports/read",
];

const addItemsOnlyScopes: ApiKeyScope[] = [
  "moves/read",
  "inventory/read",
  "inventory/write",
  "photos/write",
];

const setupMoveAndMembersScopes: ApiKeyScope[] = [
  "moves/read",
  "moves/write",
  "members/manage",
];

const memberManagerScopes: ApiKeyScope[] = ["moves/read", "members/manage"];

const helperPresets: HelperPreset[] = [
  {
    id: "full",
    title: "Full trusted helper",
    description:
      "Best when your assistant is actively helping set up the household, move, inventory, photos, exports, and existing household context. Invitations stay website-only.",
    name: "Full trusted AI helper key",
    scopes: fullTrustedAccessScopes,
    recommended: true,
  },
  {
    id: "items",
    title: "Add items and photos",
    description:
      "Good for a phone-based inventory session where the assistant adds furniture, rooms, photos, and notes.",
    name: "Add items and photos key",
    scopes: addItemsOnlyScopes,
  },
  {
    id: "setup",
    title: "Set up move and members",
    description:
      "Lets an assistant create move structure and read household members without changing inventory. Invitations stay website-only.",
    name: "Set up move and members key",
    scopes: setupMoveAndMembersScopes,
  },
  {
    id: "readonly",
    title: "Look but do not change",
    description:
      "Use this when an assistant only needs to summarize, plan, or explain what is already in the move.",
    name: "Read-only assistant key",
    scopes: readOnlyScopes,
  },
  {
    id: "members",
    title: "Read household members",
    description:
      "A narrow key for reading the existing household member list. Invitations stay website-only.",
    name: "Member manager key",
    scopes: memberManagerScopes,
  },
];

const aiConnectionTasks = [
  {
    value: "create",
    label: "Create key",
    description:
      "Pick the assistant job, copy the image handoff, then create a key with those permissions.",
  },
  {
    value: "connections",
    label: "Connections",
    description:
      "Review active assistant keys, rotate secrets, and revoke old access without creating another key.",
  },
  {
    value: "overview",
    label: "Overview",
    description:
      "Review the selected household, available moves, and AI connections before changing access.",
  },
  {
    value: "advanced",
    label: "Advanced",
    description:
      "Tune key name, expiration, move restriction, and exact API scopes when presets are not enough.",
  },
] as const;

function sameScopes(left: ApiKeyScope[], right: ApiKeyScope[]) {
  return (
    left.length === right.length &&
    left.every((scope) => right.includes(scope))
  );
}

function formatStat(value: number | undefined) {
  return typeof value === "number" ? value.toLocaleString() : "-";
}

function summarizeScopes(scopes: ApiKeyScope[]) {
  if (sameScopes(scopes, fullTrustedAccessScopes)) return "Full trusted access";
  if (sameScopes(scopes, addItemsOnlyScopes)) return "Add items and photos";
  if (sameScopes(scopes, setupMoveAndMembersScopes)) return "Set up move";
  if (sameScopes(scopes, readOnlyScopes)) return "Read only";
  if (sameScopes(scopes, memberManagerScopes)) return "Member list";
  return `${scopes.length} custom permissions`;
}

function apiKeyLifecycleLabel(status: ApiKeySummary["status"]) {
  if (status === "active") return "Active";
  if (status === "expired") return "Expired";
  return "Revoked";
}

export function ApiKeyManager({
  enabled = true,
  mode = "settings",
}: {
  enabled?: boolean;
  mode?: "settings" | "setup";
}) {
  const setupMode = mode === "setup";
  const memberChoices = useMemberHouseholdChoices(enabled);
  const households = memberChoices.households;
  const [selectedHouseholdId, setSelectedHouseholdId] =
    useState<Id<"households"> | null>(null);
  const effectiveHouseholdId =
    selectedHouseholdId ?? households?.[0]?.household._id ?? null;
  const stats = useQuery(
    api.apiKeys.settingsSummary,
    effectiveHouseholdId ? { householdId: effectiveHouseholdId } : "skip",
  ) as { activeApiKeyCount: number; activeApiKeyCountTruncated?: boolean } | undefined;
  const [movePage, setMovePage] = useState<{ householdId: Id<"households">; cursor: string } | null>(null);
  const moveCursor = movePage?.householdId === effectiveHouseholdId ? movePage.cursor : undefined;
  const moveChoices = useQuery(api.aiGrants.listMoveChoices, effectiveHouseholdId ? { householdId: effectiveHouseholdId, ...(moveCursor ? { cursor: moveCursor } : {}) } : "skip") as { moves: MoveSummary[]; nextCursor?: string | null } | undefined;
  const [historyPage, setHistoryPage] = useState<{ householdId: Id<"households">; cursors: string[] } | null>(null);
  const keyTrail = historyPage?.householdId === effectiveHouseholdId ? historyPage.cursors : [];
  const historyCursor = keyTrail.at(-1);
  const keysResult = useQuery(
    api.apiKeys.listForHousehold,
    effectiveHouseholdId ? { householdId: effectiveHouseholdId, ...(historyCursor ? { cursor: historyCursor } : {}) } : "skip",
  ) as { keys: ApiKeySummary[]; nextCursor: string | null } | ApiKeySummary[] | undefined;
  const keys = Array.isArray(keysResult) ? keysResult : keysResult?.keys;
  const nextCursor = Array.isArray(keysResult) ? null : keysResult?.nextCursor;
  const createKey = useMutation(api.apiKeys.create);
  const revokeKey = useMutation(api.apiKeys.revoke);
  const rotateKey = useMutation(api.apiKeys.rotate);

  const [name, setName] = useState("Full trusted AI helper key");
  const [expiresInDays, setExpiresInDays] = useState("");
  const [selectedMoveRestrictionId, setSelectedMoveRestrictionId] = useState<
    Id<"moves"> | "all"
  >("all");
  const [scopes, setScopes] = useState<ApiKeyScope[]>(fullTrustedAccessScopes);
  const [oneTimeSecret, setOneTimeSecret] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [activeConnectionTask, setActiveConnectionTask] = useState<
    (typeof aiConnectionTasks)[number]["value"]
  >("create");

  const selectedHouseholdEntry = useMemo(
    () =>
      households?.find(
        (entry) => entry.household._id === effectiveHouseholdId,
      ),
    [households, effectiveHouseholdId],
  );
  const selectedHousehold = selectedHouseholdEntry?.household;
  const activeMoves = useMemo(
    () => moveChoices?.moves ?? [],
    [moveChoices],
  );
  const moveTitleById = useMemo(
    () => new Map(activeMoves.map((move) => [move.moveId, move.title])),
    [activeMoves],
  );
  const moveRestrictionId = selectedMoveRestrictionId;
  const selectedPresetId =
    helperPresets.find((preset) => sameScopes(scopes, preset.scopes))?.id ??
    "custom";
  const activeKeys = keys?.filter((key) => key.status === "active") ?? [];
  const totalActiveKeys = Array.isArray(keysResult) ? activeKeys.length : stats?.activeApiKeyCount ?? activeKeys.length;
  const revokedKeys = keys?.filter((key) => key.status !== "active") ?? [];
  const lastUsedKey = activeKeys
    .filter((key) => typeof key.lastUsedAt === "number")
    .sort((left, right) => (right.lastUsedAt ?? 0) - (left.lastUsedAt ?? 0))[0];
  const canUploadPhotos = scopes.includes("photos/write");
  const canCreateInventory = scopes.includes("inventory/write");
  const agentPhotoReady = canUploadPhotos && canCreateInventory;
  const agentHandoffText = [
    `Use this Assist With Moving key for ${selectedHousehold?.name ?? "the selected household"} with ${summarizeScopes(scopes).toLowerCase()}.`,
    agentPhotoReady
      ? "For one household item from one photo plus a few words, prefer MCP add_item_from_photo."
      : canUploadPhotos
        ? "For ordinary image uploads, use MCP upload_image or upload_images, or POST /api/v1/images/upload."
        : "This key cannot upload photos; ask the user for an Add items and photos or Full trusted helper key before uploading images.",
    canUploadPhotos
      ? "Send original JPEG, PNG, or WebP files only; Assist With Moving stores the original and creates web-ready versions server-side."
      : "",
    agentPhotoReady
      ? "If quantity is omitted, default to 1; leave unknown weight, size, disposition, and condition blank; return the agentReview assumptions for the user to correct."
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  async function handleCreateKey() {
    if (!effectiveHouseholdId) return;
    setBusy("create");
    setMessage(null);
    setOneTimeSecret(null);
    try {
      const days = Number(expiresInDays);
      const expiresAt =
        Number.isFinite(days) && days > 0
          ? Date.now() + days * 24 * 60 * 60 * 1000
          : undefined;
      const result = await createKey({
        householdId: effectiveHouseholdId,
        moveId: moveRestrictionId === "all" ? undefined : moveRestrictionId,
        name,
        scopes,
        scopeChoice: sameScopes(scopes, fullTrustedAccessScopes) ? "full" : "chosen",
        expiresAt,
      });
      setOneTimeSecret(result.rawKey);
      try {
        await navigator.clipboard.writeText(result.rawKey);
        setMessage(
          "AI connection created. The key is on your clipboard.",
        );
      } catch {
        setMessage(
          "AI connection created. Use the green Copy key button below to copy the one-time secret.",
        );
      }
    } catch (error) {
      setMessage(
        describeMutationError(
          error,
          "Couldn't create the connection. Check the fields and try again.",
        ),
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleRevokeKey(apiKeyId: Id<"apiKeys">, expectedVersion: number) {
    if (!effectiveHouseholdId) return;
    setBusy(`revoke-${apiKeyId}`);
    setMessage(null);
    try {
      await revokeKey({ householdId: effectiveHouseholdId, apiKeyId, expectedVersion });
      setMessage("AI connection revoked.");
    } catch (error) {
      setMessage(
        describeMutationError(
          error,
          "Couldn't revoke the connection. Try again, and reload the page if it keeps failing.",
        ),
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleRotateKey(apiKeyId: Id<"apiKeys">) {
    if (!effectiveHouseholdId) return;
    const current = keys?.find(key => key.apiKeyId === apiKeyId);
    if (!current) { setMessage("Reload Settings before rotating this connection."); return; }
    setBusy(`rotate-${apiKeyId}`);
    setMessage(null);
    setOneTimeSecret(null);
    try {
      const result = await rotateKey({
        householdId: effectiveHouseholdId,
        apiKeyId,
        expectedVersion: current.version,
      });
      setOneTimeSecret(result.rawKey);
      setMessage("AI connection rotated. The previous key was revoked.");
    } catch (error) {
      setMessage(
        describeMutationError(
          error,
          "Couldn't rotate the connection. Try again, and reload the page if it keeps failing.",
        ),
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleCopySecret() {
    if (!oneTimeSecret) return;
    try {
      await navigator.clipboard.writeText(oneTimeSecret);
      setMessage("AI connection key copied.");
    } catch {
      setMessage("Browser copy was blocked. Select and copy the key manually.");
    }
  }

  async function handleCopyAgentHandoff() {
    try {
      await navigator.clipboard.writeText(agentHandoffText);
      setMessage("Agent upload handoff copied.");
    } catch {
      setMessage("Browser copy was blocked. Select and copy the handoff text.");
    }
  }

  function resetNewConnection() {
    setScopes(fullTrustedAccessScopes);
    setExpiresInDays("");
    setSelectedMoveRestrictionId("all");
    setName("Full trusted helper");
    setMessage(null);
  }

  function toggleScope(scope: ApiKeyScope) {
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((entry) => entry !== scope)
        : [...current, scope],
    );
  }

  function applyPreset(preset: HelperPreset) {
    setName(preset.name);
    setScopes(preset.scopes);
    setMessage(null);
  }

  function renderConnections() {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">Current AI connections</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Active keys are tools or assistants that can still access this
              household.
            </p>
          </div>
          <Badge variant="outline">{totalActiveKeys}{stats?.activeApiKeyCountTruncated ? "+" : ""} active</Badge>
        </div>

        {keys === undefined && effectiveHouseholdId ? (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-5/6" />
          </div>
        ) : activeKeys.length ? (
          <div className="grid gap-3">
            {activeKeys.map((key) => (
              <ConnectionRow
                key={key.apiKeyId}
                apiKey={key}
                moveTitleById={moveTitleById}
                busy={busy}
                onRotate={handleRotateKey}
                onRevoke={handleRevokeKey}
              />
            ))}
          </div>
        ) : (
          <p className="py-2 text-sm text-muted-foreground">
            No active AI connections on this page.
          </p>
        )}

        {revokedKeys.length ? (
          <details className="border-t border-border">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
              Show revoked and old keys ({revokedKeys.length})
            </summary>
            <div className="mt-3 grid gap-3">
              {revokedKeys.map((key) => (
                <ConnectionRow
                  key={key.apiKeyId}
                  apiKey={key}
                  moveTitleById={moveTitleById}
                  busy={busy}
                  onRotate={handleRotateKey}
                  onRevoke={handleRevokeKey}
                />
              ))}
            </div>
          </details>
        ) : null}
        {effectiveHouseholdId ? (
          <StepPager
            noun="API keys"
            position={`Page ${keyTrail.length + 1}`}
            hasNewer={keyTrail.length > 0}
            hasOlder={Boolean(nextCursor)}
            onNewer={() => setHistoryPage({ householdId: effectiveHouseholdId, cursors: keyTrail.slice(0, -1) })}
            onOlder={() => nextCursor && setHistoryPage({ householdId: effectiveHouseholdId, cursors: [...keyTrail, nextCursor] })}
          />
        ) : null}
      </div>
    );
  }

  function renderOverview() {
    return (
      <section aria-label="AI connection overview" className="space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
          <StatusTile
            icon={Home}
            label="Households on this page"
            value={formatStat(households?.length)}
            note={
              selectedHousehold
                ? `Viewing ${selectedHousehold.name}`
                : "Choose one below"
            }
          />
          <StatusTile
            icon={Truck}
            label="Moves on this page"
            value={formatStat(activeMoves.length)}
            note="Use the move picker to see more choices"
          />
          <StatusTile
            icon={Activity}
            label="AI connections"
            value={`${formatStat(totalActiveKeys)}${stats?.activeApiKeyCountTruncated ? "+" : ""}`}
            note={
              lastUsedKey
                ? `Last used ${formatApiKeyDate(lastUsedKey.lastUsedAt)}`
                : "No recent usage yet"
            }
          />
        </div>
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(220px,320px)]">
          <div className="rounded-md border border-border p-4">
            <div className="flex items-start gap-3">
              <ShieldCheck
                className="mt-0.5 size-5 text-primary"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <h3 className="text-sm font-medium">
                  Simple setup for an AI assistant
                </h3>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  Pick a job, choose the household or move, create the key,
                  then copy the one-time secret into Claude, ChatGPT, Codex, or
                  another assistant you trust.
                </p>
              </div>
            </div>
          </div>
          <div className="rounded-md border border-border p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  People
                </p>
                <p className="mt-1 text-sm">
                  Manage household people from the move workspace.
                </p>
              </div>
              <Users className="size-5 text-primary" aria-hidden="true" />
            </div>
          </div>
        </div>
      </section>
    );
  }

  function renderCreateConnection() {
    return (
      <section aria-label="Create an AI connection" className="space-y-4">
        {!setupMode ? (
          <div>
            <h3 className="text-base font-semibold">
              Create a new AI connection
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Most people only need the recommended option. Use Advanced if you
              already know exactly which API scopes you want.
            </p>
          </div>
        ) : null}

        {setupMode ? (
          <div className="rounded-md border border-primary/25 bg-primary/5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium">
                  <CheckCircle2
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  Recommended: full trusted helper
                </p>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                  This is the normal choice when your assistant is helping set
                  up a move, add inventory, upload photos, export packets, or
                  read existing household members. Invitations stay website-only.
                </p>
              </div>
              <Badge variant="secondary">{summarizeScopes(scopes)}</Badge>
            </div>
          </div>
        ) : null}

        {!setupMode ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {helperPresets.map((preset) => {
              const selected = preset.id === selectedPresetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => applyPreset(preset)}
                  className={`min-h-[156px] rounded-md border p-4 text-left transition hover:border-primary/60 hover:bg-primary/5 ${
                    selected
                      ? "border-primary bg-primary/10"
                      : "border-border bg-background"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium">{preset.title}</span>
                    {selected ? (
                      <CheckCircle2
                        className="size-4 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                    ) : preset.recommended ? (
                      <Badge variant="secondary">default</Badge>
                    ) : null}
                  </div>
                  <p className="mt-3 text-sm leading-5 text-muted-foreground">
                    {preset.description}
                  </p>
                </button>
              );
            })}
          </div>
        ) : (
          <details className="border-t border-border">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
              Change what the assistant can do
            </summary>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {helperPresets.map((preset) => {
                const selected = preset.id === selectedPresetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => applyPreset(preset)}
                    className={`rounded-md border p-3 text-left transition hover:border-primary/60 hover:bg-primary/5 ${
                      selected
                        ? "border-primary bg-primary/10"
                        : "border-border bg-background"
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2 text-sm font-medium">
                      {preset.title}
                      {selected ? (
                        <CheckCircle2
                          className="size-4 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                      {preset.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </details>
        )}

        <div className="rounded-md bg-muted/40 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <FileImage className="size-4 text-primary" aria-hidden="true" />
                Image upload handoff
              </h3>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
                Give this to the assistant after the key. It tells the agent to
                send originals and let Assist With Moving create web-ready image
                versions in the background.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handleCopyAgentHandoff()}
            >
              <Copy aria-hidden="true" />
              Copy handoff
            </Button>
          </div>
          <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_220px]">
            <p className="rounded-md border border-border bg-background p-3 text-sm leading-6 text-muted-foreground">
              {agentHandoffText}
            </p>
            <div className="grid gap-2 text-xs text-muted-foreground">
              <div className="rounded-md border border-border bg-background p-3">
                <p className="flex items-center gap-2 font-medium text-foreground">
                  <Camera className="size-4 text-primary" aria-hidden="true" />
                  Best image path
                </p>
                <p className="mt-2 leading-5">
                  {agentPhotoReady
                    ? "add_item_from_photo, upload_image, upload_images"
                    : canUploadPhotos
                      ? "upload_image, upload_images, /images/upload"
                      : "Change preset before upload"}
                </p>
              </div>
              <div className="rounded-md border border-border bg-background p-3">
                <p className="font-medium text-foreground">Selected access</p>
                <p className="mt-2 leading-5">{summarizeScopes(scopes)}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="api-key-household" className="text-sm font-medium">
              Household
            </label>
            <select
              id="api-key-household"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={effectiveHouseholdId ?? ""}
              onChange={(event) => {
                setSelectedHouseholdId(event.target.value as Id<"households">);
                setSelectedMoveRestrictionId("all");
              }}
            >
              {households?.map((entry) => (
                <option key={entry.household._id} value={entry.household._id}>
                  {entry.household.name} ({entry.role})
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2">
              {memberChoices.nextCursor ? <Button type="button" variant="outline" onClick={() => { setSelectedHouseholdId(effectiveHouseholdId); memberChoices.next(effectiveHouseholdId); }}>More member households</Button> : null}
              {memberChoices.cursor ? <Button type="button" variant="outline" onClick={() => { setSelectedHouseholdId(effectiveHouseholdId); memberChoices.first(effectiveHouseholdId); }}>First member households</Button> : null}
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="api-key-move" className="text-sm font-medium">
              Where can it work?
            </label>
            <select
              id="api-key-move"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={moveRestrictionId}
              onChange={(event) =>
                setSelectedMoveRestrictionId(
                  event.target.value as Id<"moves"> | "all",
                )
              }
              disabled={!effectiveHouseholdId || moveChoices === undefined}
            >
              <option value="all">All moves in this household</option>
              {moveRestrictionId !== "all" && !activeMoves.some(move => move.moveId === moveRestrictionId) ? <option value={moveRestrictionId}>Selected move</option> : null}
              {activeMoves.map((move) => (
                <option key={move.moveId} value={move.moveId}>
                  {move.title}
                </option>
              ))}
            </select>
            <div className="mt-2 flex flex-wrap gap-2">
              {moveChoices?.nextCursor && effectiveHouseholdId ? <Button type="button" variant="outline" onClick={() => setMovePage({ householdId: effectiveHouseholdId, cursor: moveChoices.nextCursor! })}>More key move choices</Button> : null}
              {moveCursor ? <Button type="button" variant="outline" onClick={() => setMovePage(null)}>First key move choices</Button> : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {moveRestrictionId === "all"
                ? "Covers setup work across the household."
                : apiKeyRestrictionLabel(
                    moveRestrictionId,
                    moveTitleById.get(moveRestrictionId),
                  )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-md border border-primary/25 bg-primary/5 p-4">
          <Button
            type="button"
            disabled={!effectiveHouseholdId || busy === "create" || !scopes.length}
            onClick={() => void handleCreateKey()}
          >
            {busy === "create" ? (
              <RefreshCw className="animate-spin" aria-hidden="true" />
            ) : (
              <KeyRound aria-hidden="true" />
            )}
            Create key
          </Button>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            This creates one secret with the permissions you selected above.
          </p>
        </div>
      </section>
    );
  }

  function renderAdvancedApiSettings() {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold">
              <Settings2 className="size-4 text-primary" aria-hidden="true" />
              Advanced API settings
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Technical controls for naming, expiration, and exact MCP/API
              scopes.
            </p>
          </div>
          <Badge variant="outline">{summarizeScopes(scopes)}</Badge>
        </div>

        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_160px]">
          <div className="space-y-2">
            <label htmlFor="api-key-name" className="text-sm font-medium">
              Key name
            </label>
            <Input
              id="api-key-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Key name"
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="api-key-expiration" className="text-sm font-medium">
              End date (optional days)
            </label>
            <Input
              id="api-key-expiration"
              value={expiresInDays}
              onChange={(event) => setExpiresInDays(event.target.value)}
              inputMode="numeric"
              placeholder="No end date"
            />
          </div>
        </div>

        <div>
          <Button type="button" size="sm" variant="outline" onClick={resetNewConnection}>Reset new connection</Button>
          <p className="mt-3 text-sm font-medium">Exact permissions</p>
          <p className="mt-1 text-xs text-muted-foreground">
            These are the technical scopes used by API and MCP clients.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {apiKeyScopeOptions.map(([scope, label]) => (
              <label key={scope} className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={scopes.includes(scope)}
                  onChange={() => toggleScope(scope)}
                />
                {label}
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href="/ai">AI guide</Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/api">API docs</Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/mcp/guide">MCP docs</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Card id="api-keys">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Bot className="size-4 text-primary" aria-hidden="true" />
              {setupMode ? "Create an AI connection" : "AI connections"}
            </CardTitle>
            <CardDescription className="mt-2 max-w-3xl leading-6">
              {setupMode
                ? "You are signed in. Create one key, copy it, and paste it into the AI assistant you trust."
                : "This key can access your household, moves, inventory, photos, and existing household context. Invitations stay website-only. You can revoke the key any time."}
            </CardDescription>
          </div>
          <Badge variant="outline">
            {setupMode ? "signed-in setup" : "API keys for assistants"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {enabled && households?.length === 0 && memberChoices.nextCursor ? <Button type="button" variant="outline" onClick={() => memberChoices.next(null)}>More member households</Button> : null}
        {enabled && households?.length === 0 && memberChoices.cursor ? <Button type="button" variant="outline" onClick={() => memberChoices.first(null)}>First member households</Button> : null}
        {!enabled || households === undefined ? (
          <div
            className={
              setupMode ? "space-y-3" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            }
          >
            <Skeleton className={setupMode ? "h-16 w-full" : "h-24 w-full"} />
            <Skeleton className={setupMode ? "h-28 w-full" : "h-24 w-full"} />
            {!setupMode ? (
              <>
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-24 w-full" />
              </>
            ) : null}
          </div>
        ) : households.length ? (
          <>
            {setupMode ? (
              <>
                {renderCreateConnection()}
                <details className="border-t border-border">
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
                    Advanced API settings
                  </summary>
                  <div className="mt-4">{renderAdvancedApiSettings()}</div>
                </details>
                <details className="border-t border-border">
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
                    Manage existing AI connections
                  </summary>
                  <div className="mt-4">{renderConnections()}</div>
                </details>
              </>
            ) : (
              <Tabs
                value={activeConnectionTask}
                onValueChange={(value) =>
                  setActiveConnectionTask(
                    value as (typeof aiConnectionTasks)[number]["value"],
                  )
                }
                className="gap-4"
              >
                <MoveWorkspaceTabList
                  tabs={[...aiConnectionTasks]}
                  activeValue={activeConnectionTask}
                  ariaLabel="AI connection tasks"
                />

                <TabsContent value="create">
                  {renderCreateConnection()}
                </TabsContent>
                <TabsContent value="connections">
                  <section aria-label="Manage existing AI connections">
                    {renderConnections()}
                  </section>
                </TabsContent>
                <TabsContent value="overview">{renderOverview()}</TabsContent>
                <TabsContent value="advanced">
                  {renderAdvancedApiSettings()}
                </TabsContent>
              </Tabs>
            )}

            {oneTimeSecret ? (
              <div className="rounded-md border border-primary/30 bg-primary/5 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-medium">One-time secret</h3>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">
                      Copy this now with the green button. Assist With Moving stores
                      only a secure hash, so this exact secret will not be shown
                      again.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="border-emerald-700 bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:border-emerald-700 focus-visible:ring-emerald-600/30"
                    onClick={() => void handleCopySecret()}
                  >
                    <Copy aria-hidden="true" />
                    Copy key
                  </Button>
                </div>
                <Textarea
                  className="mt-3 font-mono text-xs"
                  readOnly
                  value={oneTimeSecret}
                  aria-label="One-time API key secret"
                />
              </div>
            ) : null}

            {message ? (
              <p
                className="rounded-md border border-border p-3 text-sm text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                {message}
              </p>
            ) : null}
          </>
        ) : (
          <div className="rounded-md border border-border p-4">
            <h3 className="text-sm font-medium">
              Create a household before adding AI connections.
            </h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              AI keys belong to a household so Assist With Moving knows which move,
              rooms, photos, and collaborators the assistant can work with.
            </p>
            <Button asChild className="mt-3" variant="outline">
              <Link href="/app/dashboard#household-setup">
                Create household
              </Link>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function StatusTile({
  icon: Icon,
  label,
  value,
  note,
}: {
  icon: typeof Home;
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-muted-foreground">
          {label}
        </p>
        <Icon className="size-4 text-primary" aria-hidden="true" />
      </div>
      <p className="mt-3 text-2xl font-semibold tracking-normal">{value}</p>
      <p className="mt-1 truncate text-xs text-muted-foreground" title={note}>
        {note}
      </p>
    </div>
  );
}

function ConnectionRow({
  apiKey,
  moveTitleById,
  busy,
  onRotate,
  onRevoke,
}: {
  apiKey: ApiKeySummary;
  moveTitleById: Map<Id<"moves">, string>;
  busy: string | null;
  onRotate: (apiKeyId: Id<"apiKeys">) => Promise<void>;
  onRevoke: (apiKeyId: Id<"apiKeys">, expectedVersion: number) => Promise<void>;
}) {
  const active = apiKey.status === "active";
  return (
    <div
      role="group"
      aria-label={`AI connection ${apiKey.name}`}
      className="rounded-md border border-border p-4 text-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{apiKey.name}</p>
            <Badge variant={active ? "secondary" : "outline"}>
              {apiKeyLifecycleLabel(apiKey.status)}
            </Badge>
            <Badge variant={apiKey.moveId ? "secondary" : "outline"}>
              {apiKeyRestrictionLabel(
                apiKey.moveId,
                apiKey.moveId ? moveTitleById.get(apiKey.moveId) : undefined,
              )}
            </Badge>
          </div>
          <p className="mt-1 font-mono text-xs text-muted-foreground">
            {apiKey.tokenPreview}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            {summarizeScopes(apiKey.scopes)} · Expires{" "}
            {formatApiKeyDate(apiKey.expiresAt)} · Last used{" "}
            {formatApiKeyDate(apiKey.lastUsedAt)}
            {apiKey.lastUsedAction ? ` for ${apiKey.lastUsedAction}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={`Rotate ${apiKey.name}`}
            disabled={!active || busy === `rotate-${apiKey.apiKeyId}`}
            onClick={() => void onRotate(apiKey.apiKeyId)}
          >
            {busy === `rotate-${apiKey.apiKeyId}` ? (
              <RefreshCw className="animate-spin" aria-hidden="true" />
            ) : (
              <RotateCw aria-hidden="true" />
            )}
            Rotate
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={`Revoke ${apiKey.name}`}
            disabled={!active || busy === `revoke-${apiKey.apiKeyId}`}
            onClick={() => void onRevoke(apiKey.apiKeyId, apiKey.version)}
          >
            {busy === `revoke-${apiKey.apiKeyId}` ? (
              <RefreshCw className="animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 aria-hidden="true" />
            )}
            Revoke
          </Button>
        </div>
      </div>
    </div>
  );
}
