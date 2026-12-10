import type { Metadata } from "next";

import {
  PublicFooter,
  PublicHeader,
} from "@/components/public-page-chrome";
import { UpdatesReleaseList } from "@/components/updates-release-list";
import { Badge } from "@/components/ui/badge";
import releaseNotes from "@/data/release-notes.json";
import {
  toPublicReleaseEntry,
  type ReleaseEntry,
} from "@/lib/release-note-contract";
import { appVersion } from "@/lib/release-version";

const publicReleaseEntries = (releaseNotes as ReleaseEntry[]).map(
  toPublicReleaseEntry,
);

export const metadata: Metadata = {
  title: "What's New",
  description:
    "Release notes for Assist With Moving product updates, fixes, and upgrades.",
};

export default function UpdatesPage() {
  return (
    <main className="min-h-screen overflow-x-clip bg-background text-foreground">
      <PublicHeader />
      <section className="border-b border-border">
        <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
          <h1 className="text-4xl font-bold leading-tight tracking-normal sm:text-5xl">
            What&apos;s New
          </h1>
          <p className="mt-5 max-w-3xl text-lg leading-8 text-muted-foreground">
            See what Assist With Moving can do now, what was fixed, and what became
            easier or safer.
          </p>
          <div className="mt-4">
            <Badge variant="secondary">
              Release notes · current version{" "}
              <span className="font-mono">v{appVersion}</span>
            </Badge>
          </div>
        </div>
      </section>

      <section aria-label="Assist With Moving release history">
        <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <UpdatesReleaseList entries={publicReleaseEntries} />
        </div>
      </section>
      <PublicFooter />
    </main>
  );
}
