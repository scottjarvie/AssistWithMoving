"use client";

import Link from "next/link";

import { BrandHeader } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";

export default function MarketingError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="grid min-h-screen grid-rows-[auto_1fr] px-4 sm:px-6 lg:px-8">
      <BrandHeader className="mx-auto w-full max-w-7xl py-4" />
      <div className="max-w-md place-self-center pb-20 text-center">
        <p className="font-mono text-sm text-destructive">
          {error.digest ?? "page-error"}
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">
          This page hit a snag.
        </h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Retry once, or head back to the home page.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button onClick={reset}>Retry</Button>
          <Button asChild variant="outline">
            <Link href="/">Go home</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
