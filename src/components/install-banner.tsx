import { Share, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default function InstallBanner({ mode, dismiss, handleInstall }: {
  mode: "ios" | "android";
  dismiss: () => void;
  handleInstall: () => void;
}) {
  return (
    // Always-rendered polite live region: when the banner content is inserted
    // (~2.5s after load) a screen reader announces it once without stealing focus.
    // `region` semantics on the card (not `dialog`) — this is a passive bottom
    // banner with no focus trap / modal behavior, so dialog would be a false contract.
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "fixed inset-x-0 bottom-0 z-50 flex justify-center px-4",
        // Offset above the fixed mobile bottom nav (3.5rem tall, hidden at xl)
        // so the install card never covers the nav tabs or the "+" button.
        // At xl the nav is gone, so drop back to just the safe-area inset.
        "pb-[calc(3.5rem+max(1rem,env(safe-area-inset-bottom)))]",
        "xl:pb-[max(1rem,env(safe-area-inset-bottom))]"
      )}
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
