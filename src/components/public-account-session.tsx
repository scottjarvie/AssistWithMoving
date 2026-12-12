"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { useUser } from "@clerk/nextjs";
import { useConvexAuth } from "convex/react";
import { ArrowRight } from "lucide-react";

import { AccountMenu } from "@/components/account-menu";
import { ClerkBoundary } from "@/components/app-providers";
import { ConvexClientProvider } from "@/components/convex-client-provider";
import { Button } from "@/components/ui/button";
import { setPublicSessionVerified } from "@/lib/clerk-session-hint";

type Props = { fallback: ReactNode };

function VerifiedPublicAccount({ fallback }: Props) {
  const { isSignedIn } = useUser();
  const { isAuthenticated } = useConvexAuth();
  const verified = isSignedIn === true && isAuthenticated;

  useEffect(() => {
    setPublicSessionVerified(verified);
    return () => setPublicSessionVerified(false);
  }, [verified]);

  if (!verified) return fallback;
  return (
    <>
      <Button asChild size="touch" className="hidden lg:inline-flex">
        <Link href="/app" prefetch={false}>
          Open workspace
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
      <AccountMenu />
    </>
  );
}

/**
 * Loaded on public pages only when the browser carries a Clerk session hint.
 * Clerk + Convex only, deliberately without AppProviders' Toaster: this
 * renders inside the header's flex row, so every child it adds is a flex item.
 */
export default function PublicAccountSession(props: Props) {
  return (
    <ClerkBoundary>
      <ConvexClientProvider>
        <VerifiedPublicAccount {...props} />
      </ConvexClientProvider>
    </ClerkBoundary>
  );
}
