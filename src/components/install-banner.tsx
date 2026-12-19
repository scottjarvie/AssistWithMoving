import { Share, X } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// While the card shows, the page gets that much extra room at the end, so
// nothing (like the home diagram) has to stay hidden behind it.
const SPACE_VAR = "--install-banner-space";

export default function InstallBanner({ mode, dismiss, handleInstall }: {
  mode: "ios" | "android";
  dismiss: () => void;
  handleInstall: () => void;
}) {
  const dockRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const card = dockRef.current?.firstElementChild;
    if (!card) return;
    const root = document.documentElement;
    const update = () => {
      const top = card.getBoundingClientRect().top;
      root.style.setProperty(SPACE_VAR, `${Math.max(0, Math.ceil(window.innerHeight - top))}px`);
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(card);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty(SPACE_VAR);
    };
  }, []);
  return (
    // Always-rendered polite live region: when the banner content is inserted
    // (~2.5s after load) a screen reader announces it once without stealing focus.
    // `region` semantics on the card (not `dialog`) — this is a passive bottom
    // banner with no focus trap / modal behavior, so dialog would be a false contract.
    <div
      ref={dockRef}
      role="status"
      aria-live="polite"
      // install-banner-dock (globals.css) sits the card on the bottom edge, and
      // lifts it above the mobile bottom bar only on pages that have one.
      className="install-banner-dock pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4"
      style={{
        paddingLeft: "max(1rem, env(safe-area-inset-left))",
        paddingRight: "max(1rem, env(safe-area-inset-right))",
      }}
    >
      <div
        role="region"
        aria-label="Install Assist With Moving"
        className={cn(
          "pointer-events-auto flex w-full max-w-md gap-3 rounded-lg border bg-card p-4 text-foreground shadow-lg"
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/icons/icon-192.png"
          alt=""
          width={44}
          height={44}
          className="size-11 shrink-0 self-start rounded-lg border"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-semibold">Install Assist With Moving</p>
            {mode === "android" ? (
              <p className="text-sm text-muted-foreground">
                Add it to your home screen for quick, full-screen access.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Tap the Share button{" "}
                <Share
                  className="inline-block size-4 align-text-bottom"
                  aria-label="Share"
                />{" "}
                then choose &ldquo;Add to Home Screen&rdquo;.
              </p>
            )}
          </div>
          {mode === "android" ? (
            <div>
              <Button
                size="lg"
                className="h-11 w-full sm:w-auto"
                onClick={handleInstall}
              >
                Add to home screen
              </Button>
            </div>
          ) : null}
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Dismiss"
          className="size-11 shrink-0"
          onClick={dismiss}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
