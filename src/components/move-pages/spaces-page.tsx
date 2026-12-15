"use client";

import { type FormEvent, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ManifestTools, useManifest } from "../manifest-tools";
import { RecordRow } from "../record-row";
import { DoorOpen, Plus } from "lucide-react";

import { api } from "../../../convex/_generated/api";
import { MoveWorkspaceTabList } from "@/components/move-workspace-tab-list";
import { MoveWorkspaceHeader } from "@/components/move-workspace-header";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Badge } from "@/components/ui/badge";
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
import { useHashTab } from "@/components/use-hash-tab";

type Spaces = FunctionReturnType<typeof api.moveSpaces.listForMove>;
type Space = Spaces[number];
type SpaceKind = Space["kind"];

const kindLabels: Record<SpaceKind, string> = {
  originRoom: "Origin room",
  destinationRoom: "Destination room",
  yardOutdoor: "Yard/outdoor",
  storage: "Storage",
  transportResource: "Transport resource",
  transportZone: "Transport zone",
  custom: "Custom",
};

const kindOrder: SpaceKind[] = [
  "originRoom",
  "destinationRoom",
  "yardOutdoor",
  "storage",
  "transportResource",
  "transportZone",
  "custom",
];

const spaceTabHashes = {
  "#add-space": "add",
  "#spaces": "spaces",
} as const;

const spaceTabs = [
  {
    value: "spaces",
    label: "Spaces",
  },
  {
    value: "add",
    label: "Add space",
    description:
      "Create one room, storage area, transport resource, or zone at a time.",
  },
];

export function SpacesWorkspacePage() {
  const { householdId, moveId } = useMoveWorkspace();
  const spaces = useQuery(
    api.moveSpaces.listForMove,
    householdId && moveId ? { householdId, moveId } : "skip",
  );
  const createSpace = useMutation(api.moveSpaces.create);
  const [kind, setKind] = useState<SpaceKind>("originRoom");
  const [name, setName] = useState("");
  const [floorLevel, setFloorLevel] = useState("");
  const [notes, setNotes] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useHashTab("spaces", spaceTabHashes);

  const tools = useManifest();
  function groupSpaces() {
    const map = new Map<SpaceKind, Space[]>();
    for (const space of tools.filter(
      spaces ?? [],
      (s) => [s.name, s.notes, s.floorLevel, s.status].join(" "),
      (s) => kindLabels[s.kind],
    )) {
      map.set(space.kind, [...(map.get(space.kind) ?? []), space]);
    }
    return kindOrder
      .map((entry) => ({ kind: entry, spaces: map.get(entry) ?? [] }))
      .filter((entry) => entry.spaces.length);
  }
  const grouped = groupSpaces();
  const countsByKind = useMemo(() => {
    const map = new Map<SpaceKind, number>();
    for (const space of spaces ?? []) {
      map.set(space.kind, (map.get(space.kind) ?? 0) + 1);
    }
    return kindOrder
      .map((entry) => ({
        kind: entry,
        label: kindLabels[entry],
        count: map.get(entry) ?? 0,
      }))
      .filter((entry) => entry.count > 0);
  }, [spaces]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!householdId || !moveId || !name.trim()) return;
    setMessage(null);
    try {
      await createSpace({
        householdId,
        moveId,
        kind,
        name,
        floorLevel: floorLevel || undefined,
        notes: notes || undefined,
      });
      setName("");
      setFloorLevel("");
      setNotes("");
      setMessage("Space added.");
    } catch {
      setMessage("Could not add that space yet.");
    }
  }

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <MoveWorkspaceHeader
        title="Spaces"
        description="Rooms, destination rooms, yards, storage areas, and transport zones that inventory and photos can target."
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-4">
        <MoveWorkspaceTabList tabs={spaceTabs} activeValue={activeTab} />

        <TabsContent value="spaces">
          <Card id="spaces">
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <DoorOpen
                      className="size-4 text-primary"
                      aria-hidden="true"
                    />
                    Move spaces
                  </CardTitle>
                </div>
                {spaces ? (
                  <Badge variant="secondary">{spaces.length} spaces</Badge>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <ManifestTools
                state={tools}
                label="spaces"
                facetLabel="Space types"
                facets={countsByKind.map((entry) => entry.label)}
                add={() => setActiveTab("add")}
                addLabel="Add space"
              />
              {countsByKind.length ? (
                <div className="flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
                  {countsByKind.map((entry) => (
                    <Badge key={entry.kind} variant="outline">
                      {entry.label}: {entry.count}
                    </Badge>
                  ))}
                </div>
              ) : null}

              {spaces === undefined ? (
                <div className="space-y-2">
                  {Array.from({ length: 5 }).map((_, index) => (
                    <Skeleton key={index} className="h-20 rounded-md" />
                  ))}
                </div>
              ) : spaces.length === 0 ? (
                <div className="py-2 text-sm leading-6 text-muted-foreground">
                  No spaces yet. Add origin and destination rooms first;
                  transport resources/zones can be linked as the workflow
                  matures.
                </div>
              ) : !grouped.length ? (
                <p role="status">No matching spaces.</p>
              ) : (
                grouped.map((group) => (
                  <section key={group.kind} className="space-y-2">
                    <h3 className="text-sm font-medium">
                      {kindLabels[group.kind]}
                    </h3>
                    <div
                      role="list"
                      aria-label={kindLabels[group.kind]}
                      className={
                        tools.list
                          ? "grid"
                          : "grid sm:gap-x-4 md:grid-cols-2 xl:grid-cols-3"
                      }
                    >
                      {group.spaces.map((space) => (
                        <RecordRow
                          key={space._id}
                          title={space.name}
                          icon={
                            <DoorOpen
                              className="size-4 text-primary"
                              aria-hidden="true"
                            />
                          }
                          primary={`${space.photoCount} ${
                            space.photoCount === 1 ? "photo" : "photos"
                          }`}
                          secondary={[
                            space.floorLevel,
                            space.status !== "active" ? space.status : null,
                            space.transportResourceId ? "resource linked" : null,
                            space.transportZoneId ? "zone linked" : null,
                            space.notes ||
                              (space.floorLevel ? null : "No details yet"),
                          ]}
                          fields={[
                            { label: "Kind", value: kindLabels[space.kind] },
                            ...(space.floorLevel
                              ? [{ label: "Floor", value: space.floorLevel }]
                              : []),
                            {
                              label: "Photos",
                              value: String(space.photoCount),
                            },
                            ...(space.status !== "active"
                              ? [{ label: "Status", value: space.status }]
                              : []),
                            ...(space.transportResourceId ||
                            space.transportZoneId
                              ? [
                                  {
                                    label: "Transport",
                                    value: [
                                      space.transportResourceId
                                        ? "Resource linked"
                                        : null,
                                      space.transportZoneId
                                        ? "Zone linked"
                                        : null,
                                    ]
                                      .filter(Boolean)
                                      .join(" · "),
                                  },
                                ]
                              : []),
                          ]}
                          peek={<p>{space.notes || "No room notes yet."}</p>}
                        />
                      ))}
                    </div>
                  </section>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="add">
          <Card id="add-space">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Plus className="size-4 text-primary" aria-hidden="true" />
                Add space
              </CardTitle>
              <CardDescription>
                Spaces give AI and Layout Studio durable targets instead of
                loose room text.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="grid gap-3 lg:grid-cols-[180px_1fr_160px_1.2fr_auto]"
                onSubmit={handleCreate}
              >
                <select
                  className="h-11 rounded-md border border-input bg-background px-2 text-base md:text-sm"
                  value={kind}
                  aria-label="Space kind"
                  onChange={(event) => setKind(event.target.value as SpaceKind)}
                >
                  {kindOrder.map((entry) => (
                    <option key={entry} value={entry}>
                      {kindLabels[entry]}
                    </option>
                  ))}
                </select>
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Name"
                  aria-label="Space name"
                />
                <Input
                  value={floorLevel}
                  onChange={(event) => setFloorLevel(event.target.value)}
                  placeholder="Floor"
                  aria-label="Floor or level"
                />
                <Textarea
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Notes"
                  aria-label="Space notes"
                  rows={1}
                />
                <Button type="submit" disabled={!name.trim()}>
                  Add
                </Button>
              </form>
              {message ? (
                <p className="mt-3 text-sm text-muted-foreground">{message}</p>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
