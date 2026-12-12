"use client";

import Link from "next/link";
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { ArrowRight } from "lucide-react";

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
const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

const signedOut = (
  <Button asChild size="touch" className="hidden lg:inline-flex">
    <Link href="/sign-in" prefetch={false}>
      Sign in
      <ArrowRight aria-hidden="true" />
    </Link>
  </Button>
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
    if (!clerkEnabled || !providers) return;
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
