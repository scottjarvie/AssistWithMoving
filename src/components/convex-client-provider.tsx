"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useAuth } from "@clerk/nextjs";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";

import { IdentityBootstrapper } from "@/components/identity-bootstrapper";
import { claimAppearance } from "@/lib/appearance";
import { clearMovingAccountClientState } from "@/lib/moving-account-client-state";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
const clerkPublishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

export function ConvexClientProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!convexUrl) {
    return children;
  }

  if (!clerkPublishableKey) {
    return <ConvexClientSession url={convexUrl}>{children}</ConvexClientSession>;
  }

  return <ClerkAccountBoundary url={convexUrl}>{children}</ClerkAccountBoundary>;
}

function ClerkAccountBoundary({ url, children }: { url: string; children: React.ReactNode }) {
  const { userId } = useAuth();
  const previousUserId = useRef<string | null | undefined>(undefined);

  useLayoutEffect(() => {
    // Initial Clerk loading must preserve the returning user's offline cache.
    if (userId === undefined) return;
    if (previousUserId.current !== undefined && previousUserId.current !== userId) {
      clearMovingAccountClientState();
    }
    previousUserId.current = userId;
    claimAppearance(userId);
  }, [userId]);

  // Reset both the React subtree and Convex's in-memory query results.
  return <ConvexClientSession key={userId ?? "anon"} url={url}>{children}</ConvexClientSession>;
}

function ConvexClientSession({ url, children }: { url: string; children: React.ReactNode }) {
  const convex = useMemo(() => new ConvexReactClient(url), [url]);
  const pendingClose = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    clearTimeout(pendingClose.current);
    return () => {
      // Strict Mode immediately re-runs setup with the same client.
      pendingClose.current = setTimeout(() => void convex.close(), 0);
    };
  }, [convex]);

  if (!clerkPublishableKey) {
    return <ConvexProvider client={convex}>{children}</ConvexProvider>;
  }

  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      <IdentityBootstrapper />
      {children}
    </ConvexProviderWithClerk>
  );
}
