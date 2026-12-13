import { useMemo, useSyncExternalStore, type ComponentProps } from "react";

/**
 * `next/navigation` and `next/link` for tests, backed by jsdom's own address:
 * a list whose page and filters live in the URL then behaves as it does in a
 * browser. Use with `vi.mock("next/navigation", …)` and `vi.mock("next/link", …)`.
 */
const CHANGED = "test:navigated";

for (const method of ["pushState", "replaceState"] as const) {
  if (typeof window === "undefined") break;
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args) => {
    original(...args);
    window.dispatchEvent(new Event(CHANGED));
  };
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("popstate", onChange);
  };
}

export function useSearchParams() {
  const search = useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => "",
  );
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function usePathname() {
  return useSyncExternalStore(
    subscribe,
    () => window.location.pathname,
    () => "/",
  );
}

export function LiveLink({
  href,
  onClick,
  prefetch: _prefetch,
  scroll: _scroll,
  ...props
}: ComponentProps<"a"> & { prefetch?: unknown; scroll?: unknown }) {
  void _prefetch;
  void _scroll;
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (href) window.history.pushState(null, "", href);
      }}
    />
  );
}
