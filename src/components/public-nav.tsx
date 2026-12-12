"use client";

import { lazy, Suspense, useState } from "react";
import { Menu } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { NavItem } from "@/components/public-nav-sheet";

// The phone menu (and Radix Dialog behind it) is not part of the first page
// load. The trigger below renders the same button; pointing at, focusing or
// pressing it loads the sheet, and a press opens it as soon as it arrives.
const loadSheet = () => import("@/components/public-nav-sheet");
const PublicMobileNavSheet = lazy(loadSheet);

export function PublicMobileNav({
  primary,
  secondary,
}: {
  primary: readonly NavItem[];
  secondary: readonly NavItem[];
}) {
  const [requested, setRequested] = useState(false);

  const trigger = (
    <Button
      variant="outline"
      size="icon-touch"
      aria-label="Open navigation menu"
      aria-haspopup="dialog"
      aria-expanded={requested}
      onPointerEnter={() => void loadSheet()}
      onFocus={() => void loadSheet()}
      onTouchStart={() => void loadSheet()}
      onClick={() => setRequested(true)}
    >
      <Menu aria-hidden="true" />
    </Button>
  );

  if (!requested) return trigger;
  return (
    <Suspense fallback={trigger}>
      <PublicMobileNavSheet primary={primary} secondary={secondary} defaultOpen />
    </Suspense>
  );
}
