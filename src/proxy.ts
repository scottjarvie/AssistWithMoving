import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { localPublicAuthEnabled, localLiveProxy } from "@/lib/localLiveAuth";
import { NextRequest, type NextFetchEvent } from "next/server";
import { NextResponse } from "next/server";

import { getCompatibilityRedirectUrl } from "@/lib/canonical-domain";
import { isPublicStaticPage } from "@/lib/public-static-pages";

const isProtectedRoute = createRouteMatcher([
  "/app(.*)",
  "/settings(.*)",
]);

const hostedProxy = clerkMiddleware(async (auth, request) => {
  // Clerk's current production identity is bound to movingmanifest.com. Until
  // an explicit OAuth/provider cutover is approved, make the Assist family
  // domain a safe entry door instead of rendering a broken Clerk shell there.
  // A temporary redirect keeps a future canonical-host migration reversible.
  if (/^\/admin(?:\/|$)/.test(request.nextUrl.pathname)) {
    return NextResponse.next({ headers: { "Cache-Control": "private, no-store" } });
  }
  const compatibilityUrl = getCompatibilityRedirectUrl(
    request.url,
    request.headers.get("host"),
  );
  if (compatibilityUrl) {
    return NextResponse.redirect(compatibilityUrl, 307);
  }

  const { isAuthenticated, redirectToSignIn } = await auth();

  if (isProtectedRoute(request) && !isAuthenticated) {
    return redirectToSignIn();
  }
});

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  if (localPublicAuthEnabled()) return localLiveProxy(request);
  if (isPublicStaticPage(request.nextUrl.pathname)) {
    // Static marketing pages: keep the entry-domain redirect, skip Clerk.
    const compatibilityUrl = getCompatibilityRedirectUrl(
      request.url,
      request.headers.get("host"),
    );
    return compatibilityUrl
      ? NextResponse.redirect(compatibilityUrl, 307)
      : NextResponse.next();
  }
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && /^\/api\/(?:feedback|queue\/pulse)(?:\/|$)/.test(request.nextUrl.pathname)) {
    return NextResponse.next({ headers: { "Cache-Control": "private, no-store" } });
  }
  return hostedProxy(request, event);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
