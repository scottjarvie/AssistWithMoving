"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { useUser } from "@clerk/nextjs";
import { useConvexAuth } from "convex/react";
import { ArrowRight } from "lucide-react";

import { AccountMenu } from "@/components/account-menu";
import { AppProviders } from "@/components/app-providers";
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

/** Loaded on public pages only when the browser carries a Clerk session hint. */
export default function PublicAccountSession(props: Props) {
  return (
    <AppProviders>
      <VerifiedPublicAccount {...props} />
    </AppProviders>
  );
}
