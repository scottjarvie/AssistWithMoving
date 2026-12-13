"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Menu } from "lucide-react";

import { usePublicSessionVerified } from "@/components/public-account";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

export type NavItem = { href: string; label: string };

/**
 * The phone menu itself. `public-nav.tsx` renders an identical trigger first
 * and loads this module (and Radix Dialog) only when the person reaches for it.
 */
export default function PublicMobileNavSheet({
  primary,
  secondary,
  defaultOpen = false,
}: {
  primary: readonly NavItem[];
  secondary: readonly NavItem[];
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const verified = usePublicSessionVerified();

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="outline"
          size="icon-touch"
          aria-label="Open navigation menu"
          aria-expanded={open}
        >
          <Menu aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="data-[side=right]:w-72">
        <SheetHeader>
          <SheetTitle>Menu</SheetTitle>
          <SheetDescription className="sr-only">Browse Assist With Moving and manage sign-in</SheetDescription>
        </SheetHeader>
        <nav aria-label="Public navigation" className="flex flex-col gap-1 px-4">
          {primary.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center rounded-md px-2 py-2 text-sm font-medium text-foreground hover:bg-muted"
            >
              {item.label}
            </Link>
          ))}
          <Separator className="my-2" />
          {secondary.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center rounded-md px-2 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-2 px-4 pb-4">
          {verified ? (
            <Button asChild size="touch">
              <Link href="/app" prefetch={false} onClick={() => setOpen(false)}>
                Open workspace
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          ) : (
            <>
              <Button asChild size="touch">
                <Link href="/sign-in" prefetch={false} onClick={() => setOpen(false)}>
                  Sign in
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
              <Button asChild variant="outline" size="touch">
                <Link href="/sign-up" prefetch={false} onClick={() => setOpen(false)}>
                  Create account
                </Link>
              </Button>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
