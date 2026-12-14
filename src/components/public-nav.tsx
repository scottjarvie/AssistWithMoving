"use client";

import { lazy, Suspense, useState } from "react";
import { Menu } from "lucide-react";

import { Button } from "@/components/ui/button";

// Keep the popover and appearance controls off the initial guest download.
const loadMenu = () => import("@/components/site-menu");
const SiteMenu = lazy(() => loadMenu().then(module => ({ default: module.SiteMenu })));

export function PublicNav() {
  const [requested, setRequested] = useState(false);
  const trigger = (
    <Button
      variant="ghost"
      size="icon-touch"
      className="rounded-full site-menu-trigger"
      aria-label="Open navigation menu"
      aria-haspopup="dialog"
      aria-expanded={requested}
      onPointerEnter={() => void loadMenu()}
      onFocus={() => void loadMenu()}
      onTouchStart={() => void loadMenu()}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setRequested(true);
        }
      }}
      onClick={() => setRequested(true)}
    >
      <Menu className="size-5" aria-hidden="true" />
    </Button>
  );

  if (!requested) return trigger;
  return <Suspense fallback={trigger}><SiteMenu defaultOpen /></Suspense>;
}
