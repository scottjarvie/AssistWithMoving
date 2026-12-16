"use client";

/**
 * The packing manifest for one move, framed for a working page (home, move
 * summary, Packets). It reuses the page's `boxes.listForMove` result, so it
 * adds only a yes/no access check. Each room opens the mover packet on that
 * room and the amber count opens it on the boxes that need handling, but only
 * for people who can open the packet: a guest sees the same plan without
 * links they could not follow.
 */
import Link from "next/link";
import { useQuery } from "convex/react";
import { ChevronRight } from "lucide-react";
import { useMemo } from "react";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

import { Skeleton } from "@/components/ui/skeleton";
import { PackingManifestFrame } from "@/components/packing-manifest/packing-manifest";
import { buildMoverPacketPath } from "@/lib/mover-packet";
import {
  buildPackingManifest,
  manifestInputsFromBoxList,
} from "@/lib/packing-manifest";

type BoxListRows = Parameters<typeof manifestInputsFromBoxList>[0];

export function MoveManifestPanel({
  householdId,
  moveId,
  boxes,
  title,
  headingId,
  addBoxHref = "/app/movable-units",
}: {
  householdId: string;
  moveId: string;
  /** `boxes.listForMove` for this move; undefined while it loads. */
  boxes: BoxListRows | undefined;
  title?: string;
  headingId?: string;
  addBoxHref?: string;
}) {
  const manifest = useMemo(
    () => (boxes ? buildPackingManifest(manifestInputsFromBoxList(boxes)) : null),
    [boxes],
  );
  const canOpenPacket = useQuery(api.moverPackets.canReadPacket, {
    householdId: householdId as Id<"households">,
    moveId: moveId as Id<"moves">,
  });

  if (!manifest || canOpenPacket === undefined) {
    // Holds the plan's footprint so the page does not jump when boxes arrive.
    return (
      <div role="status" aria-label="Loading packing manifest" className="space-y-2">
        <Skeleton className="h-11 w-48" />
        <Skeleton className="h-56 w-full rounded-md" />
      </div>
    );
  }

  const packetPath = (options?: { room?: string; handlingOnly?: boolean }) =>
    buildMoverPacketPath({ householdId, moveId, mode: "owner", ...options });

  return (
    <PackingManifestFrame
      manifest={manifest}
      title={title}
      headingId={headingId}
      roomHref={canOpenPacket ? (room) => packetPath({ room: room.key }) : undefined}
      handlingHref={canOpenPacket ? packetPath({ handlingOnly: true }) : undefined}
      action={
        canOpenPacket && manifest.totals.boxes ? (
          <Link
            href={packetPath()}
            className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Packet
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        ) : null
      }
      empty={
        <Link
          href={addBoxHref}
          className="inline-flex min-h-11 items-center gap-1 rounded-md border-2 border-dashed border-edge bg-card px-4 text-sm font-semibold"
        >
          Pack the first box
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      }
    />
  );
}
