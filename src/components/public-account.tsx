"use client";

import Link from "next/link";
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { ArrowRight } from "lucide-react";

import { PublicNav } from "@/components/public-nav";
import { Button } from "@/components/ui/button";
import {
  getPublicSessionVerified,
  hasClerkSessionHint,
  subscribePublicSession,
  subscribeToClerkSessionHint,
} from "@/lib/clerk-session-hint";

// Clerk, Convex and the account menu download only for a browser that holds a
// Clerk session cookie. Anonymous visitors get the plain Sign in link and none
// of that JavaScript.
const PublicAccountSession = lazy(() => import("@/components/public-account-session"));
// The session slot needs both Clerk and a Convex URL (it reads useConvexAuth,
// which only exists under ConvexProviderWithClerk). Read at call time so the
// inlined NEXT_PUBLIC_ values are checked exactly as the providers see them.
function accountProvidersConfigured() {
  return Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) && Boolean(process.env.NEXT_PUBLIC_CONVEX_URL?.trim());
}

const signedOut = (
  <>
    <Button asChild size="touch" className="max-sm:px-3">
      <Link href="/sign-in" prefetch={false}>
        Sign in
        <ArrowRight className="hidden sm:block" aria-hidden="true" />
      </Link>
    </Button>
    <PublicNav />
  </>
);

export function usePublicSessionVerified() {
  return useSyncExternalStore(subscribePublicSession, getPublicSessionVerified, () => false);
}

/**
 * `providers={false}` is for a page that already mounts Clerk itself
 * (/ai/start): Clerk providers must not nest, so it keeps the plain link.
 */
export function PublicAccount({ providers = true }: { providers?: boolean }) {
  const [loadAccount, setLoadAccount] = useState(false);

  useEffect(() => {
    if (!providers || !accountProvidersConfigured()) return;
    const check = () => {
      if (hasClerkSessionHint(document.cookie)) setLoadAccount(true);
    };
    check();
    return subscribeToClerkSessionHint(check);
  }, [providers]);

  // Only this header slot changes once Clerk confirms the session.
  return loadAccount ? (
    <Suspense fallback={signedOut}>
      <PublicAccountSession fallback={signedOut} />
    </Suspense>
  ) : (
    signedOut
  );
}
