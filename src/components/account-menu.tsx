"use client";

import Link from "next/link";
import {
  SignInButton,
  SignUpButton,
  useClerk,
  useUser,
} from "@clerk/nextjs";
import {
  KeyRound,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Settings,
  ShieldAlert,
  UserPlus,
} from "lucide-react";
import { useAction, useConvexAuth, useMutation } from "convex/react";

import { api } from "../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { useEffect, useRef, useState } from "react";
import { AppearanceRow } from "@/components/appearance-row";
import { SiteLinks, SiteMenu } from "@/components/site-menu";
import { AccountFeedbackItem } from "@/components/feedback/moving-feedback";
import { clearMovingAccountClientState } from "@/lib/moving-account-client-state";

const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
const STOP_WATCH_TIMEOUT_MS = 2500;

/**
 * Signing out ends any running "Watch my queue" lease first. A failed or slow
 * stop never blocks sign-out: it is bounded and its errors are swallowed.
 */
export async function stopQueueWatchThenSignOut(
  stopWatch: () => Promise<unknown>,
  signOut: () => Promise<unknown>,
  timeoutMs = STOP_WATCH_TIMEOUT_MS,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.resolve().then(stopWatch).catch(() => undefined),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
  ]);
  if (timer !== undefined) clearTimeout(timer);
  clearMovingAccountClientState();
  return signOut();
}

// The single account surface in the top bar. Folds the old standalone Settings
// button and the AI-connection entry point into one menu, with "Connect your AI
// agent" highlighted as the only setup step that lives outside a move.
export function AccountMenu() {
  if (!clerkEnabled) {
    return (
      <>
        <Button asChild size="touch">
          <Link href="/sign-in" prefetch={false}>Sign in</Link>
        </Button>
        <SiteMenu />
      </>
    );
  }

  return <EnabledAccountMenu />;
}

function EnabledAccountMenu() {
  const { isLoaded, isSignedIn, user } = useUser();
  const { signOut } = useClerk();
  const { isAuthenticated } = useConvexAuth();
  const checkAdmin = useAction(api.adminCommandCenter.viewerIsAdmin);
  const stopQueueWatch = useMutation(api.queuePulse.stopWatch);

  if (!isLoaded) {
    return (
      <Button size="sm" variant="outline" className="max-sm:size-11" disabled>
        <LockKeyhole aria-hidden="true" />
        <span className="max-sm:sr-only">Checking</span>
      </Button>
    );
  }

  if (!isSignedIn) {
    return (
      <>
        <SignInButton mode="modal" fallbackRedirectUrl="/app/moves">
          <Button size="touch" variant="outline">Sign in</Button>
        </SignInButton>
        <SiteMenu guestActions={
          <SignUpButton mode="modal" fallbackRedirectUrl="/app/moves">
            <Button size="touch" variant="ghost" className="col-span-2 justify-start px-2">
              <UserPlus aria-hidden="true" />Create account
            </Button>
          </SignUpButton>
        } />
      </>
    );
  }

  const avatarUrl = user?.imageUrl;
  const initial =
    user?.firstName?.[0] ??
    user?.primaryEmailAddress?.emailAddress?.[0]?.toUpperCase() ??
    "?";
  const displayName =
    user?.fullName ?? user?.username ?? user?.primaryEmailAddress?.emailAddress;

  return <SignedInAccountSurface avatarUrl={avatarUrl} initial={initial} displayName={displayName} email={user?.primaryEmailAddress?.emailAddress} isAdmin={false} verifyAdmin={isAuthenticated ? checkAdmin : undefined} signOut={() => stopQueueWatchThenSignOut(() => stopQueueWatch({}), () => signOut({ redirectUrl: "/" }))} />;
}

export function SignedInAccountSurface({ avatarUrl, initial, displayName, email, isAdmin, verifyAdmin, signOut }: {
  avatarUrl?: string; initial: string; displayName?: string | null; email?: string;
  isAdmin: boolean; verifyAdmin?: () => Promise<boolean>; signOut: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const locked = useRef(false);
  const exit = async () => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError(false);
    try { await signOut(); } catch { setError(true); }
    finally { locked.current = false; setBusy(false); }
  };
  const names = displayName?.trim().split(/\s+/) ?? [];
  const initials = names.length > 1
    ? (Array.from(names[0])[0] + Array.from(names[names.length - 1])[0]).toUpperCase()
    : initial;
  const avatar = avatarUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={avatarUrl} alt="" className="size-8 rounded-full object-cover" />
  ) : (
    <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
      {initials}
    </span>
  );

  return (
    <SiteMenu account={{
      avatar,
      label: avatarUrl || initials === "?" ? "Account menu" : `Account menu, ${initials}`,
      content: close => (
        <AccountContents close={close} verifyAdmin={verifyAdmin} isAdmin={isAdmin}
          displayName={displayName} email={email} error={error} busy={busy} exit={exit} />
      ),
    }} />
  );
}

function AccountContents({ close, verifyAdmin, isAdmin, displayName, email, error, busy, exit }: {
  close: () => void; verifyAdmin?: () => Promise<boolean>; isAdmin: boolean; displayName?: string | null;
  email?: string; error: boolean; busy: boolean; exit: () => Promise<void>;
}) {
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    if (!verifyAdmin) return;
    let current = true;
    void verifyAdmin().then((allowed) => { if (current) setVerified(allowed); }).catch(() => {});
    return () => { current = false; };
  }, [verifyAdmin]);
  const showAdmin = verifyAdmin ? verified : isAdmin;
  return <>
      <div className="account-band">
        <p className="account-identity font-medium">{displayName || email || "Account"}</p>
        {email && email !== displayName && <p className="account-identity text-xs text-muted-foreground">{email}</p>}
        {showAdmin && <span className="account-badge">Admin</span>}
      </div>
      <div className="account-links">
        <Link href="/settings/ai" onClick={close} className="text-primary"><KeyRound aria-hidden="true" />Connect your chosen AI</Link>
        <Link href="/app" prefetch={false} onClick={close}><LayoutDashboard aria-hidden="true" />Open workspace</Link>
        <Link href="/settings" onClick={close}><Settings aria-hidden="true" />Settings</Link>
        <AccountFeedbackItem />
      </div>
      <AppearanceRow />
      <SiteLinks close={close} collapsible />
      {showAdmin && <div className="account-links account-role"><Link href="/admin" prefetch={false} onClick={close}><ShieldAlert aria-hidden="true" />Admin</Link></div>}
      {error && <div role="alert" className="account-feedback">Could not sign out. <button type="button" onClick={() => void exit()} disabled={busy}>Retry</button></div>}
      <div className="account-exit"><button type="button" onClick={() => void exit()} disabled={busy}><LogOut aria-hidden="true" />{busy ? "Signing out…" : "Sign out"}</button></div>
    </>;
}
