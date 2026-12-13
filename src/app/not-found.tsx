import Link from "next/link";

import { BrandHeader } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="grid min-h-screen grid-rows-[auto_1fr] px-4 sm:px-6 lg:px-8">
      <BrandHeader className="mx-auto w-full max-w-7xl py-4" />
      <div className="max-w-md place-self-center pb-20 text-center">
        <p className="font-mono text-sm text-muted-foreground">404</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">
          Manifest route not found
        </h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          The product is being built in phases. This route is not available yet.
        </p>
        <Button asChild size="touch" className="mt-6">
          <Link href="/">Return home</Link>
        </Button>
      </div>
    </main>
  );
}
