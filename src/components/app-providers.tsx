import { ClerkProvider } from "@clerk/nextjs";

import { ConvexClientProvider } from "@/components/convex-client-provider";
import { InstallPrompt } from "@/components/install-prompt";
import { Toaster } from "@/components/ui/sonner";

// Signed-out marketing pages ship no Clerk or Convex JavaScript: the root
// layout stays static, and only the route groups that need sign-in or live data
// mount these providers in their own layouts.

/** Clerk only, for routes that read the session but never talk to Convex. */
export function ClerkBoundary({ children }: { children: React.ReactNode }) {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
    return children;
  }
  return (
    <ClerkProvider signInUrl="/sign-in" signUpUrl="/sign-up" afterSignOutUrl="/">
      {children}
    </ClerkProvider>
  );
}

/** Clerk + Convex (with the identity bootstrapper), install prompt and toasts. */
export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ClerkBoundary>
        <ConvexClientProvider>{children}</ConvexClientProvider>
      </ClerkBoundary>
      <InstallPrompt />
      <Toaster />
    </>
  );
}
