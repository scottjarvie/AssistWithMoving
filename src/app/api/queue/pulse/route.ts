import { auth } from "@clerk/nextjs/server";
import { fetchQuery } from "convex/nextjs";

import { handleQueuePulseGet, type QueuePulseSession } from "@/lib/queue-pulse-http";
import { api } from "../../../../../convex/_generated/api";

export const dynamic = "force-dynamic";

// Read-only: one Convex query, zero writes. Pending sessions are surfaced (not
// treated as signed out) so they can be refused explicitly.
export function GET(request: Request) {
  return handleQueuePulseGet(request, {
    getSession: () => auth({ treatPendingAsSignedOut: false }) as Promise<QueuePulseSession>,
    read: (token, args) => fetchQuery(api.queuePulse.read, args, { token }),
  });
}
