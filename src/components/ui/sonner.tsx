"use client";

import { useSyncExternalStore } from "react";
import { Toaster as SonnerToaster, type ToasterProps } from "sonner";

import { readAppearance, subscribeAppearance } from "@/lib/appearance";

// App-wide toast surface — the single confirmation channel the app was missing.
// Placement matters here: the product chrome has a sticky h-16 (64px) header and
// a fixed bottom nav on phones (app-shell.tsx). Bottom toasts would sit under the
// mobile nav, so toasts render top-center, pushed just below the header, where
// they're visible on phone and desktop without colliding with either bar.
// The theme follows the person's appearance choice, or their device on auto.
export function Toaster(props: ToasterProps) {
  const theme = useSyncExternalStore(subscribeAppearance, readAppearance, () => "system" as const);
  return (
    <SonnerToaster
      theme={theme}
      position="top-center"
      offset={{ top: "76px" }}
      mobileOffset={{ top: "76px" }}
      richColors
      closeButton
      toastOptions={{ duration: 3000 }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as React.CSSProperties
      }
      {...props}
    />
  );
}
