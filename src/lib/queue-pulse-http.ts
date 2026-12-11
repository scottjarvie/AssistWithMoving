import {
  assertQueuePulseByteCeiling,
  QUEUE2_PULSE_CACHE_CONTROL,
  type QueuePulseError,
} from "../../convex/lib/queue2Kit/contract";
import { hasOAuthSessionMarkers } from "../../shared/person-session";

/**
 * The website's session-bound Queue pulse (`GET /api/queue/pulse`).
 *
 * Only a native, active Clerk website session may read it. Impersonation,
 * pending or non-active sessions, OAuth-shaped tokens and any auth failure all
 * return the same compact 401. The body is the literal kit wire payload, never
 * cached and never sniffed.
 */

export type QueuePulseSession = {
  userId?: string | null;
  sessionId?: string | null;
  sessionStatus?: string | null;
  sessionClaims?: Record<string, unknown> | null;
  actor?: unknown;
  getToken?: (options?: { template?: string }) => Promise<string | null>;
};

export type QueuePulseReadResult = { ok: true; body: string } | { ok: false; error: QueuePulseError };

export type QueuePulseRouteDeps = {
  getSession: () => Promise<QueuePulseSession>;
  read: (token: string, args: { handle?: string; now: number }) => Promise<QueuePulseReadResult>;
  now?: () => number;
};

const STATUS: Record<QueuePulseError, number> = {
  unauthorized: 401,
  lane_unavailable: 403,
  not_ready: 409,
  stopped: 410,
  expired: 410,
};

const HANDLE = /^[A-Za-z0-9_-]{16,100}$/;

export function queuePulseResponse(body: string, status: number) {
  assertQueuePulseByteCeiling(body);
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": QUEUE2_PULSE_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function queuePulseError(error: QueuePulseError) {
  return queuePulseResponse(JSON.stringify({ v: 2, error }), STATUS[error]);
}

/** A native website session that is active, not pending and not impersonated. */
export function isNativeWebsiteSession(session: QueuePulseSession): boolean {
  const claims = session.sessionClaims;
  if (!session.userId || !/^user_[A-Za-z0-9]+$/.test(session.userId)) return false;
  if (!session.sessionId || !/^sess_[A-Za-z0-9]+$/.test(session.sessionId)) return false;
  if (!claims || hasOAuthSessionMarkers(claims)) return false;
  if (session.actor != null || claims.act != null) return false;
  if (session.sessionStatus != null && session.sessionStatus !== "active") return false;
  if (claims.sts === "pending") return false;
  return true;
}

export async function handleQueuePulseGet(request: Request, deps: QueuePulseRouteDeps): Promise<Response> {
  let token: string | null;
  try {
    const session = await deps.getSession();
    if (!isNativeWebsiteSession(session) || !session.getToken) return queuePulseError("unauthorized");
    token = session.sessionClaims?.aud === "convex"
      ? await session.getToken()
      : await session.getToken({ template: "convex" });
  } catch {
    return queuePulseError("unauthorized");
  }
  if (!token) return queuePulseError("unauthorized");

  const raw = new URL(request.url).searchParams.get("handle");
  if (raw !== null && !HANDLE.test(raw)) return queuePulseError("stopped");
  try {
    const result = await deps.read(token, { handle: raw ?? undefined, now: (deps.now ?? Date.now)() });
    return result.ok ? queuePulseResponse(result.body, 200) : queuePulseError(result.error);
  } catch {
    return queuePulseError("not_ready");
  }
}
