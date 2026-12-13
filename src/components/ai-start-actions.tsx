"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { LockKeyhole, RefreshCw, UserPlus } from "lucide-react";

import { Button } from "@/components/ui/button";

const clerkPublishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

export function AiStartActions() {
  if (!clerkPublishableKey) {
    return <AiStartLinks />;
  }

  return <ClerkAwareAiStartActions />;
}

function ClerkAwareAiStartActions() {
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();

  useEffect(() => {
    if (isLoaded && isSignedIn) {
      router.replace("/settings/ai");
    }
  }, [isLoaded, isSignedIn, router]);

  if (!isLoaded) {
    return (
      <Button size="touch" disabled>
        <RefreshCw className="animate-spin" aria-hidden="true" />
        Checking sign-in
      </Button>
    );
  }

  if (isSignedIn) {
    return (
      <Button asChild size="touch">
        <Link href="/settings/ai">
          <RefreshCw className="animate-spin" aria-hidden="true" />
          Opening connection setup
        </Link>
      </Button>
    );
  }

  return (
    <AiStartLinks />
  );
}

function AiStartLinks() {
  return (
    <div className="flex flex-wrap gap-3">
      <Button asChild size="touch">
        <Link href="/sign-up?redirect_url=/settings/ai">
          <UserPlus aria-hidden="true" />
          Create account
        </Link>
      </Button>
      <Button asChild size="touch" variant="outline">
        <Link href="/sign-in?redirect_url=/settings/ai">
          <LockKeyhole aria-hidden="true" />
          Sign in
        </Link>
      </Button>
    </div>
  );
}
