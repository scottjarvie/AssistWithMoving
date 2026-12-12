"use client";

import { lazy, Suspense, useCallback, useEffect, useState } from "react";
const InstallBanner = lazy(() => import("./install-banner"));

// `beforeinstallprompt` is not in the TS DOM lib; declare the shape we use.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const PROMPT_KEY = "mm-a2hs-prompted-at";
// Surface the prompt at most once a week (until installed), whether the user
// dismissed it or just ignored it.
const PROMPT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 1 week
const SHOW_DELAY_MS = 2500;

// jsdom and some embedded browsers have no matchMedia; treat that as no match.
function mediaMatches(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(query).matches;
}

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    mediaMatches("(display-mode: standalone)") ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

// Only phones and tablets — desktop Chrome also fires `beforeinstallprompt`, but
// "add to home screen" is a mobile/tablet affordance. A coarse primary pointer
// (touchscreen) distinguishes phones/tablets from mouse-driven desktops.
function isMobileOrTablet(): boolean {
  if (typeof window === "undefined") return false;
  return (
    mediaMatches("(pointer: coarse)") &&
    (navigator.maxTouchPoints ?? 0) > 0
  );
}

function isIOSSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  // iPadOS Safari sends a desktop "Macintosh" UA (no "iPad" token) since iOS 13,
  // so also treat a Macintosh UA with multi-touch as iPadOS. Real Macs report
  // maxTouchPoints === 0, so they won't false-positive here.
  const iOS =
    /iphone|ipad|ipod/i.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  // Exclude Chrome (crios) and Firefox (fxios) on iOS — they can't add to home screen.
  const isSafari = !/crios|fxios/i.test(ua);
  return iOS && isSafari;
}

function promptedWithinTheWeek(): boolean {
  try {
    const raw = window.localStorage.getItem(PROMPT_KEY);
    if (!raw) return false;
    const at = Number.parseInt(raw, 10);
    if (Number.isNaN(at)) return false;
    return Date.now() - at < PROMPT_INTERVAL_MS;
  } catch {
    return false;
  }
}

function recordPrompted() {
  try {
    window.localStorage.setItem(PROMPT_KEY, String(Date.now()));
  } catch {
    // Ignore storage failures (private mode, etc.).
  }
}

export function InstallPrompt() {
  // All three default to "hidden" so the server render and the first client
  // render match (null output). They only change from inside timers / event
  // handlers, which never run during SSR — keeping hydration safe without a
  // synchronous setState in the effect body.
  const [visible, setVisible] = useState(false);
  const [mode, setMode] = useState<"android" | "ios" | null>(null);
  const [stashedEvent, setStashedEvent] =
    useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    // Phones/tablets only, not yet installed, and not already shown this week.
    if (
      isStandalone() ||
      promptedWithinTheWeek() ||
      !isMobileOrTablet()
    ) {
      return;
    }

    let showTimer: ReturnType<typeof setTimeout> | undefined;

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setStashedEvent(event as BeforeInstallPromptEvent);
      showTimer = setTimeout(() => {
        setMode("android");
        setVisible(true);
        // Showing counts as this week's prompt — don't reappear until next week.
        recordPrompted();
      }, SHOW_DELAY_MS);
    };

    const onAppInstalled = () => {
      setVisible(false);
      setStashedEvent(null);
      recordPrompted();
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);

    // iOS Safari has no beforeinstallprompt — show instructions instead.
    if (isIOSSafari()) {
      showTimer = setTimeout(() => {
        setMode("ios");
        setVisible(true);
        recordPrompted();
      }, SHOW_DELAY_MS);
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
      if (showTimer) clearTimeout(showTimer);
    };
  }, []);

  const dismiss = useCallback(() => {
    recordPrompted();
    setVisible(false);
  }, []);

  // Escape dismisses the banner for keyboard users (only while it's shown).
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible, dismiss]);

  const handleInstall = useCallback(async () => {
    if (!stashedEvent) return;
    try {
      await stashedEvent.prompt();
      await stashedEvent.userChoice;
    } catch {
      // Prompt can throw if already consumed; fall through to cleanup.
    }
    setStashedEvent(null);
    recordPrompted();
    setVisible(false);
  }, [stashedEvent]);

  if (!visible || !mode) return null;

  return <Suspense fallback={null}>
    <InstallBanner mode={mode} dismiss={dismiss} handleInstall={handleInstall} />
  </Suspense>;
}
