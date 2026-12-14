/**
 * An inline text link whose tap target is still 44px: a centred ::after hit
 * area grows the target without growing the line.
 */
export const INLINE_LINK =
  "relative inline-flex min-h-11 min-w-11 items-center font-medium text-foreground underline underline-offset-4 hover:text-primary after:absolute after:left-1/2 after:top-1/2 after:h-11 after:w-full after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']";
