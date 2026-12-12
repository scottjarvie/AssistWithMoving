// Browser-side hint for public pages: "this browser has probably signed in
// before". It only decides when to download Clerk and Convex on a marketing
// page. It is never an auth check: the providers it loads still verify the
// session, and every protected route keeps its own server-side guard.
const SESSION_COOKIE = /(?:^|;\s*)__session(?:_[\w-]+)?=[^;\s]+(?:;|$)/;
const ACTIVE_CLIENT_COOKIE = /(?:^|;\s*)__client_uat(?:_[\w-]+)?=[1-9]\d*(?:;|$)/;

export function hasClerkSessionHint(cookies: string): boolean {
  return SESSION_COOKIE.test(cookies) || ACTIVE_CLIENT_COOKIE.test(cookies);
}

/** Re-check when the person may have signed in from another tab. */
export function subscribeToClerkSessionHint(check: () => void): () => void {
  function checkOnVisible() {
    if (document.visibilityState === "visible") check();
  }
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  document.addEventListener("visibilitychange", checkOnVisible);
  return () => {
    window.removeEventListener("focus", check);
    window.removeEventListener("pageshow", check);
    document.removeEventListener("visibilitychange", checkOnVisible);
  };
}

// Public chrome is split across separately loaded pieces (header slot, mobile
// menu). Once the lazily loaded providers confirm a signed-in session, they
// publish it here so every piece can offer "Open workspace" instead of
// "Sign in" without sharing a React provider.
let verifiedSession = false;
const listeners = new Set<() => void>();

export function setPublicSessionVerified(value: boolean) {
  if (verifiedSession === value) return;
  verifiedSession = value;
  for (const listener of listeners) listener();
}

export function subscribePublicSession(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPublicSessionVerified() {
  return verifiedSession;
}
