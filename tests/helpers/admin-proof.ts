import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, vi } from "vitest";

import { signAdminProof } from "../../convex/lib/adminProof";
import { nativeWebsiteIdentity } from "./website-session";

const protectedFunctions = new Set([
  "admin:viewerIsAdmin", "admin:overview", "admin:search", "admin:getUser", "admin:getHousehold", "admin:getMove",
  "observability:status", "billing:setHouseholdTier", "featureFlags:setOverride",
  "proPasses:listProPasses", "proPasses:countProPasses", "proPasses:grantFriendProPass",
  "proPasses:extendFriendProPass", "proPasses:revokeFriendProPass", "proPasses:regrantFriendProPass",
  "usageLimits:adminOverview", "usageLimits:adminSetLimits", "photos:finishExpiredUploadSessionCleanup",
]);

afterEach(() => vi.unstubAllEnvs());

/** Existing business-rule tests use a synthetic Clerk proof. Boundary tests call the real action. */
export function withAdminProof<T extends { withIdentity: (identity: ReturnType<typeof nativeWebsiteIdentity>) => object }>(test: T, subject: string): ReturnType<T["withIdentity"]> {
  const identity = nativeWebsiteIdentity(subject);
  const caller = test.withIdentity(identity);
  return new Proxy(caller, {
    get(target, property, receiver) {
      const method = Reflect.get(target, property, receiver);
      if (property !== "query" && property !== "mutation") return method;
      return async (ref: FunctionReference<"query" | "mutation">, args?: Record<string, unknown>) => {
        if (!protectedFunctions.has(getFunctionName(ref))) return method.call(target, ref, args);
        if (!process.env.CLERK_SECRET_KEY) vi.stubEnv("CLERK_SECRET_KEY", "synthetic-only-moving-admin-proof");
        const proof = await signAdminProof(subject, identity.sid);
        return method.call(target, ref, { ...args, adminProof: proof?.proof });
      };
    },
  }) as ReturnType<T["withIdentity"]>;
}
