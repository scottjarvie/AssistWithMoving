export const releaseCategories = ["created", "fixed", "upgraded"] as const;
export const impactTiers = ["major", "meaningful", "supporting"] as const;

export type ReleaseCategory = (typeof releaseCategories)[number];
export type ImpactTier = (typeof impactTiers)[number];

export type ReleaseItem = {
  id: string;
  category: ReleaseCategory;
  impactTier: ImpactTier;
  impactRank: number;
  short: string;
  long: {
    what: string;
    why: string;
    where?: string;
  };
  sourceRefs: string[];
  audiences?: Array<"public" | "signed-in" | "admin" | "agent">;
};

export type ReleaseEntry = {
  version: string;
  releasedAt: string;
  timezone: string;
  title: string;
  summary: string;
  items: ReleaseItem[];
  backfillNote?: string;
};

export type PublicReleaseItem = Omit<ReleaseItem, "sourceRefs" | "audiences">;
export type PublicReleaseEntry = Omit<ReleaseEntry, "items"> & {
  items: PublicReleaseItem[];
};

export function toPublicReleaseEntry(entry: ReleaseEntry): PublicReleaseEntry {
  return {
    version: entry.version,
    releasedAt: entry.releasedAt,
    timezone: entry.timezone,
    title: entry.title,
    summary: entry.summary,
    ...(entry.backfillNote ? { backfillNote: entry.backfillNote } : {}),
    items: entry.items.map(
      ({ id, category, impactTier, impactRank, short, long }) => ({
        id,
        category,
        impactTier,
        impactRank,
        short,
        long,
      }),
    ),
  };
}

const impactTierOrder: Record<ImpactTier, number> = {
  major: 0,
  meaningful: 1,
  supporting: 2,
};

export function getReleaseItems(
  entry: Pick<ReleaseEntry, "items"> | Pick<PublicReleaseEntry, "items">,
  category: ReleaseCategory,
) {
  return entry.items
    .filter((item) => item.category === category)
    .toSorted(
      (left, right) =>
        impactTierOrder[left.impactTier] -
          impactTierOrder[right.impactTier] ||
        left.impactRank - right.impactRank ||
        left.id.localeCompare(right.id),
    );
}

const RELEASE_TIMEZONE = "America/Phoenix";

/** The date alone: all a closed release shows (Law 44). */
export function formatReleaseDate(
  releasedAt: string,
  timezone = RELEASE_TIMEZONE,
) {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: timezone,
  }).format(new Date(releasedAt));
}

/** The clock time, shown once a release is opened. */
export function formatReleaseTime(
  releasedAt: string,
  timezone = RELEASE_TIMEZONE,
) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
    timeZoneName: "short",
  }).format(new Date(releasedAt));
}
