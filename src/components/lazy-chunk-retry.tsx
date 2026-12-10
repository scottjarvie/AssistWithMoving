"use client";

import { Component, type ComponentType, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";

// Local recovery for next/dynamic chunks. React.lazy (and next/dynamic on top
// of it) caches a rejected load, so retrying needs a fresh loader: callers pass
// a factory that makes a new literal `dynamic(() => import("..."))` component,
// and attempt N > 0 gets its own instance. The bundler drops failed chunks from
// its cache, so the fresh import really requests the chunk again.

export function createDynamicAttempts<Props extends object>(
  factory: () => ComponentType<Props>,
) {
  const attempts = new Map<number, ComponentType<Props>>();
  return function componentForAttempt(attempt: number) {
    let component = attempts.get(attempt);
    if (!component) {
      component = factory();
      attempts.set(attempt, component);
    }
    return component;
  };
}

// Warm a chunk on hover or focus. A failed warm-up is ignored: the real load
// on open surfaces its own error and retry.
export function preloadChunk(load: () => Promise<unknown>) {
  try {
    void load().catch(() => undefined);
  } catch {
    // A loader that throws synchronously is treated like a failed preload.
  }
}

type LazyChunkBoundaryProps = {
  label: string;
  children: (attempt: number) => ReactNode;
};

type LazyChunkBoundaryState = { attempt: number; failed: boolean };

export class LazyChunkBoundary extends Component<
  LazyChunkBoundaryProps,
  LazyChunkBoundaryState
> {
  state: LazyChunkBoundaryState = { attempt: 0, failed: false };

  static getDerivedStateFromError(): Partial<LazyChunkBoundaryState> {
    return { failed: true };
  }

  retry = () => {
    this.setState(({ attempt }) => ({ attempt: attempt + 1, failed: false }));
  };

  render() {
    if (this.state.failed) {
      return (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm"
        >
          <span>
            Couldn&apos;t load {this.props.label}. Check your connection and
            try again.
          </span>
          <Button type="button" size="sm" variant="outline" onClick={this.retry}>
            <RotateCcw aria-hidden="true" />
            Try again
          </Button>
        </div>
      );
    }
    return this.props.children(this.state.attempt);
  }
}

export function LazyChunkFallback({
  label,
  className,
}: {
  label: string;
  className: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`animate-pulse rounded-md bg-muted ${className}`}
    >
      <span className="sr-only">Loading {label}</span>
    </div>
  );
}
