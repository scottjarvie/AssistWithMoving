import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "recover interrupted AI reviews",
  { minutes: 5 },
  internal.aiJobs.recoverInterrupted,
  {},
);

// Recover captures stranded mid-upload. A tab that reloads/closes/loses network
// while a queue photo is uploading leaves the entry stuck mediaUploadState
// "uploading" with no client job to finish it — which makes it permanently
// un-claimable by the user's AI agent. This sweep ages those out (to "complete"
// if the photos actually landed, else "failed", which is claimable) so a lost
// upload never strands the capture. Runs often + cheaply (bounded index scan).
crons.interval(
  "age out stuck-uploading queue captures",
  { minutes: 10 },
  internal.ingestionQueue.ageOutStuckUploadingEntries,
  {},
);

crons.interval(
  "release or expire canonical Queue handoffs",
  { minutes: 5 },
  internal.queue.maintainLeasesAndExpiry,
  {},
);

crons.interval("expire upload reservations", { minutes: 5 }, internal.usageLimits.expireReservations, {});

crons.interval("dry run abandoned upload objects", { minutes: 30 }, internal.photos.cleanupExpiredInternal, {});

crons.interval("recover generated object intents", { minutes: 30 }, internal.storageDeletion.recoverGenerated, {});

crons.interval("expire temporary data exports", { hours: 1 }, internal.exportCleanup.expireArtifacts, {});

crons.interval("process retained photo deletions (dry run until enabled)", { minutes: 30 }, internal.storageDeletion.sweep, {});
crons.interval("process abandoned sessions (dry run until enabled)", { minutes: 30 }, internal.storageDeletion.sweepSessions, {});

crons.interval("delete expired API rate-limit windows", { hours: 1 }, internal.observability.cleanupExpiredRateLimitWindows, {});

crons.weekly("read-only storage reconciliation", { dayOfWeek: "sunday", hourUTC: 4, minuteUTC: 0 }, internal.usageRecount.start, { dryRun: true });

crons.daily("refresh admin dashboard totals", { hourUTC: 0, minuteUTC: 10 }, internal.adminDaily.snapshot, {});

// Talk While You Walk: release frames still staged after seven days. Kept
// frames are ordinary move photos and are never reached by this sweep.
crons.daily("expire unpicked walkthrough staging", { hourUTC: 3, minuteUTC: 20 }, internal.walkthroughs.sweepExpiredStaging, {});
crons.daily("clear unclaimed walkthrough uploads", { hourUTC: 3, minuteUTC: 40 }, internal.walkthroughs.sweepOrphanUploads, {});

export default crons;
