"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

import {
  formatReleaseDate,
  formatReleaseTime,
  getReleaseItems,
  releaseCategories,
  type PublicReleaseEntry,
  type ReleaseCategory,
} from "@/lib/release-note-contract";
import { cn } from "@/lib/utils";

const sectionLabels: Record<ReleaseCategory, string> = {
  created: "Created",
  fixed: "Fixed",
  upgraded: "Upgraded",
};

const categoryMarks: Record<ReleaseCategory, string> = {
  created: "+",
  fixed: "✓",
  upgraded: "↑",
};

type ReadingMode = "quick" | "long";

function releaseId(entry: PublicReleaseEntry) {
  return `release-${entry.version.replaceAll(".", "-")}-${entry.releasedAt.slice(0, 10)}`;
}

export function UpdatesReleaseList({
  entries,
}: {
  entries: PublicReleaseEntry[];
}) {
  const [readingMode, setReadingMode] = useState<ReadingMode>("quick");
  const [expandedCategories, setExpandedCategories] = useState<
    Record<string, boolean>
  >({});
  // Law 22 (Taste Lab round 2): each release is its headline and date; the
  // body opens on "Read more". The newest release starts open, and a shared
  // #release link opens its own release.
  const [openReleases, setOpenReleases] = useState<Record<string, boolean>>(
    () => (entries[0] ? { [releaseId(entries[0])]: true } : {}),
  );

  useEffect(() => {
    const reveal = () => {
      let id: string;
      try {
        id = decodeURIComponent(window.location.hash.slice(1));
      } catch {
        return;
      }
      if (!id.startsWith("release-")) return;
      if (!entries.some((entry) => releaseId(entry) === id)) return;
      setOpenReleases((current) => ({ ...current, [id]: true }));
      window.requestAnimationFrame(() =>
        document.getElementById(id)?.scrollIntoView({ block: "start" }),
      );
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, [entries]);

  return (
    <>
      <div
        aria-label="Release note reading depth"
        className="mb-2 inline-flex min-h-11 flex-wrap items-center gap-1 rounded-md border border-border bg-card p-1"
        role="group"
      >
        <button
          aria-pressed={readingMode === "quick"}
          className="min-h-11 rounded-sm px-4 text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          onClick={() => setReadingMode("quick")}
          type="button"
        >
          Quick read
        </button>
        <button
          aria-pressed={readingMode === "long"}
          className="min-h-11 rounded-sm px-4 text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          onClick={() => setReadingMode("long")}
          type="button"
        >
          Learn the changes
        </button>
      </div>

      <p className="mb-3 max-w-3xl text-sm leading-6 text-muted-foreground">
        {readingMode === "quick"
          ? "Quick read shows one outcome sentence per change."
          : "Learn the changes adds what changed, why it matters, and where to find it."}
      </p>

      <div className="divide-y divide-border border-t border-border">
        {entries.map((entry) => {
          const entryId = releaseId(entry);
          const releaseOpen = openReleases[entryId] ?? false;
          const bodyId = `${entryId}-body`;

          return (
            <article
              // A closed release ends right after its 44px "Read more" row.
              className={cn("min-w-0 scroll-mt-6 pt-4", releaseOpen ? "pb-5" : "pb-1")}
              id={entryId}
              key={`${entry.version}-${entry.releasedAt}`}
            >
              <div
                className="flex min-w-0 flex-col gap-1"
              >
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <a
                    className="relative font-mono text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring after:absolute after:left-1/2 after:top-1/2 after:h-11 after:w-full after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']"
                    href={`#${entryId}`}
                  >
                    v{entry.version}
                  </a>
                  <time
                    className="shrink-0 font-mono text-sm text-muted-foreground"
                    dateTime={entry.releasedAt}
                  >
                    {formatReleaseDate(entry.releasedAt, entry.timezone)}
                  </time>
                </div>
                <h2 className="break-words text-xl font-semibold tracking-normal sm:text-2xl">
                  {entry.title}
                </h2>
                <button
                  type="button"
                  aria-expanded={releaseOpen}
                  aria-controls={bodyId}
                  aria-label={`${releaseOpen ? "Show less" : "Read more"} about v${entry.version}`}
                  onClick={() =>
                    setOpenReleases((current) => ({
                      ...current,
                      [entryId]: !releaseOpen,
                    }))
                  }
                  className="group inline-flex min-h-11 w-fit items-center gap-2 rounded-sm text-sm font-semibold text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex size-7 items-center justify-center rounded-full border border-primary/40 bg-primary/10"
                  >
                    <ChevronDown className="size-4 transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none" />
                  </span>
                  {releaseOpen ? "Show less" : "Read more"}
                </button>
              </div>

              <div id={bodyId} hidden={!releaseOpen}>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
                  {entry.summary}
                </p>
                <p className="mt-2 text-xs text-muted-foreground">
                  Released at {formatReleaseTime(entry.releasedAt, entry.timezone)}
                </p>
                {entry.backfillNote ? (
                  <p className="mt-3 max-w-3xl rounded-md bg-muted/50 px-3 py-2 text-xs leading-5 text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      Backfilled:
                    </span>{" "}
                    {entry.backfillNote}
                  </p>
                ) : null}

                <div
                  className="mt-5 grid min-w-0 gap-6 lg:grid-cols-3"
                  data-release-categories=""
                >
                  {releaseCategories.map((category) => {
                    const items = getReleaseItems(entry, category);
                    const categoryKey = `${entryId}-${category}`;
                    const expanded = expandedCategories[categoryKey] ?? false;
                    const listId = `${categoryKey}-list`;

                    return (
                      <section
                        aria-labelledby={`${categoryKey}-heading`}
                        className="min-w-0"
                        key={category}
                      >
                        <h3
                          aria-label={`${sectionLabels[category]} ${items.length}`}
                          className="flex min-h-7 items-center gap-2 text-sm font-semibold text-foreground"
                          id={`${categoryKey}-heading`}
                        >
                          <span
                            aria-hidden="true"
                            className="inline-flex size-6 items-center justify-center rounded-full bg-primary/10 font-mono text-xs text-primary"
                          >
                            {categoryMarks[category]}
                          </span>
                          {sectionLabels[category]}
                          <span className="font-mono text-xs font-normal text-muted-foreground">
                            {items.length}
                          </span>
                        </h3>

                        <ul className="mt-3 space-y-3" id={listId}>
                          {items.map((item, index) => (
                            <li
                              className="min-w-0 border-l-2 border-border pl-3"
                              hidden={!expanded && index >= 3}
                              key={item.id}
                            >
                              <p className="break-words text-sm font-medium leading-6 text-foreground">
                                {item.short}
                              </p>
                              <div
                                className="mt-2 max-w-prose space-y-2 text-sm leading-6 text-muted-foreground"
                                hidden={readingMode !== "long"}
                              >
                                <p>
                                  <span className="font-semibold text-foreground">
                                    What:
                                  </span>{" "}
                                  {item.long.what}
                                </p>
                                <p>
                                  <span className="font-semibold text-foreground">
                                    Why:
                                  </span>{" "}
                                  {item.long.why}
                                </p>
                                {item.long.where ? (
                                  <p>
                                    <span className="font-semibold text-foreground">
                                      Where:
                                    </span>{" "}
                                    {item.long.where}
                                  </p>
                                ) : null}
                              </div>
                            </li>
                          ))}
                        </ul>

                        {items.length > 3 ? (
                          <button
                            aria-label={
                              expanded
                                ? `Show only top 3 ${sectionLabels[category]} changes in v${entry.version}`
                                : `Show all ${items.length} ${sectionLabels[category]} changes in v${entry.version}`
                            }
                            aria-controls={listId}
                            aria-expanded={expanded}
                            className="mt-4 min-h-11 rounded-sm px-1 text-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                            onClick={() =>
                              setExpandedCategories((current) => ({
                                ...current,
                                [categoryKey]: !expanded,
                              }))
                            }
                            type="button"
                          >
                            {expanded
                              ? "Show only top 3"
                              : `Show all ${items.length}`}
                            <span className="sr-only">
                              {" "}
                              {sectionLabels[category]} changes in v
                              {entry.version}
                            </span>
                          </button>
                        ) : null}
                      </section>
                    );
                  })}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
