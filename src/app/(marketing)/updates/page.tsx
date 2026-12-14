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
        <div className="mx-auto w-full max-w-6xl px-4 py-3 sm:px-6 sm:py-7 lg:px-8 lg:py-12">
          <h1 className="manifest-title">
            What&apos;s <em>New</em>
          </h1>
          <div className="mt-1 sm:mt-4">
            <Badge variant="secondary">
              Current version{" "}
              <span className="font-mono">v{appVersion}</span>
            </Badge>
          </div>
        </div>
      </section>

      <section aria-label="Assist With Moving release history">
        <div className="mx-auto w-full max-w-6xl px-4 py-2 sm:px-6 sm:py-5 lg:px-8 lg:py-8">
          <UpdatesReleaseList entries={publicReleaseEntries} />
        </div>
      </section>
      <PublicFooter />
    </main>
  );
}
