import Link from "next/link";

import { cn } from "@/lib/utils";

// The site's app-icon artwork (Nov 2026), served as one local file so every
// header that shows the wordmark uses the same mark.
export const BRAND_MARK_SRC = "/brand/site-mark-2026-11.svg";

// Where the name shortens to "Moving". It is never dropped (Law 38): a header
// always shows the icon and a name together.
const shortNames = {
  phone: { full: "hidden sm:inline", short: "sm:hidden" },
  narrow: { full: "hidden min-[375px]:inline", short: "min-[375px]:hidden" },
} as const;

/** `shorten`: `phone` in the crowded workspace bar, `narrow` in public headers. */
export function BrandMark({
  className,
  shorten,
}: {
  className?: string;
  shorten?: keyof typeof shortNames;
}) {
  const name = shorten ? shortNames[shorten] : null;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={BRAND_MARK_SRC}
        alt=""
        width={36}
        height={36}
        className="size-9 shrink-0 rounded-lg border border-border"
      />
      <span className="whitespace-nowrap text-base font-semibold tracking-tight">
        <span className={name?.full}>Assist With Moving</span>
        {name ? <span className={name.short}>Moving</span> : null}
      </span>
    </div>
  );
}

/** The brand alone, top-left, for pages outside the public and workspace chrome. */
export function BrandHeader({ className }: { className?: string }) {
  return (
    <header className={cn("flex", className)}>
      <Link
        href="/"
        prefetch={false}
        aria-label="Assist With Moving home"
        className="inline-flex min-h-11 items-center rounded-md"
      >
        <BrandMark />
      </Link>
    </header>
  );
}
