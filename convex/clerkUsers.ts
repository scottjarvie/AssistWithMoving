import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { appRoleForEmail } from "./lib/admin";
import { recordAuditEvent } from "./lib/audit";
import {
  clerkSubjectDigest,
  DELETED_SUBJECT_PREFIX,
  ensureDeletionRecorded,
  forgetClerkSubject,
  isClerkSubjectDeleted,
  recordVerifiedEmails,
  startProPassErasure,
  verifiedEmailsSyncedAt,
} from "./lib/proPassAccess";
import { normalizeProPassEmail } from "./lib/usageLimits/proPasses";
import { claimPendingHouseholdInvitationsForUser } from "./lib/householdInvitations";
import { claimPendingMoveParticipantsForUser } from "./lib/moveParticipantClaim";

export const upsertFromWebhook = internalMutation({
  args: {
    clerkUserId: v.string(),
    email: v.optional(v.string()),
    /** Clerk's full list of positively verified addresses, when the payload carries it. */
    verifiedEmails: v.optional(v.array(v.string())),
    name: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    sourceUpdatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    // Clerk deleted this person. A late or replayed create/update must not bring the account,
    // its email or its Pro back.
    if (await isClerkSubjectDeleted(ctx, args.clerkUserId)) return null;
    const now = Date.now();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", args.clerkUserId))
      .unique();

    // Admin by configured email needs Clerk's positive verification of that address in a snapshot
    // that is applied (not older than one already applied); an existing admin role is kept.
    const primary = normalizeProPassEmail(args.email);
    const primaryVerified = primary !== null
      && (args.verifiedEmails ?? []).some((email) => normalizeProPassEmail(email) === primary);

    if (existing) {
      // A deleted account stays deleted: a Clerk update never reactivates or refills it. One deleted
      // before tombstones existed is recognized and gets its tombstone and erasure now.
      if (existing.status === "disabled" && (await ensureDeletionRecorded(ctx, existing, args.clerkUserId))) return null;
      // A user snapshot older than one already applied changes nothing: not the profile, not the
      // verified addresses and not the admin role.
      const syncedAt = await verifiedEmailsSyncedAt(ctx, existing._id);
      if (args.verifiedEmails && args.sourceUpdatedAt !== undefined && syncedAt !== null && args.sourceUpdatedAt < syncedAt) {
        return existing._id;
      }
      // Activate first, then apply the addresses: confirming them reconciles the account's passes,
      // which only an active account can hold (a reactivated account merges a pass given while it
      // was off with the one already bound to it).
      await ctx.db.patch(existing._id, {
        email: args.email,
        name: args.name,
        imageUrl: args.imageUrl,
        status: "active",
        updatedAt: args.sourceUpdatedAt ?? now,
      });
      const applied = args.verifiedEmails
        ? await recordVerifiedEmails(ctx, existing._id, args.verifiedEmails, "clerk_webhook", { replace: true, sourceUpdatedAt: args.sourceUpdatedAt })
        : false;
      const appRole = appRoleForEmail(applied && primaryVerified ? args.email : undefined, existing.appRole);
      if (appRole !== existing.appRole) await ctx.db.patch(existing._id, { appRole });

      await recordAuditEvent(ctx, {
        actorType: "webhook",
        category: "auth",
        action: "clerk_user.updated",
        objectTable: "users",
        objectId: existing._id,
      });

      await claimPendingHouseholdInvitationsForUser(ctx, {
        userId: existing._id,
        email: args.email,
        actorType: "webhook",
      });
      await claimPendingMoveParticipantsForUser(ctx, {
        userId: existing._id,
        email: args.email,
        actorType: "webhook",
      });

      return existing._id;
    }

    const userId = await ctx.db.insert("users", {
      clerkUserId: args.clerkUserId,
      email: args.email,
      name: args.name,
      imageUrl: args.imageUrl,
      appRole: appRoleForEmail(undefined),
      status: "active",
      createdAt: now,
      updatedAt: args.sourceUpdatedAt ?? now,
      lastSeenAt: now,
    });

    await recordAuditEvent(ctx, {
      actorType: "webhook",
      category: "auth",
      action: "clerk_user.created",
      objectTable: "users",
      objectId: userId,
    });
    if (args.verifiedEmails) {
      const applied = await recordVerifiedEmails(ctx, userId, args.verifiedEmails, "clerk_webhook", { replace: true, sourceUpdatedAt: args.sourceUpdatedAt });
      if (applied && primaryVerified) await ctx.db.patch(userId, { appRole: appRoleForEmail(args.email) });
    }

    await claimPendingHouseholdInvitationsForUser(ctx, {
      userId,
      email: args.email,
      actorType: "webhook",
    });
    await claimPendingMoveParticipantsForUser(ctx, {
      userId,
      email: args.email,
      actorType: "webhook",
    });

    return userId;
  },
});

export const disableFromWebhook = internalMutation({
  args: {
    clerkUserId: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", args.clerkUserId))
      .unique();
    const alreadyDeleted = await isClerkSubjectDeleted(ctx, args.clerkUserId);

    if (!existing) {
      // Clerk can delete someone Moving never saw. Remember it anyway (as a digest, never the raw
      // id) so a late user.created or user.updated cannot create them.
      if (!alreadyDeleted) {
        await ctx.db.insert("accountDeletionTombstones", {
          subjectDigest: await clerkSubjectDigest(args.clerkUserId),
          source: "clerk",
          deletedAt: Date.now(),
        });
      }
      return null;
    }

    // The deletion commits first: the tombstone and an erasure job (passes, notes, revoke reasons,
    // receipt links and every verified address) that runs afterwards in small steps.
    if (!alreadyDeleted) await startProPassErasure(ctx, existing, { source: "clerk", clerkUserId: args.clerkUserId });

    await forgetClerkSubject(ctx, existing._id, args.clerkUserId);
    await ctx.db.patch(existing._id, {
      email: undefined,
      name: "Deleted user",
      imageUrl: undefined,
      status: "disabled",
      updatedAt: Date.now(),
    });

    await recordAuditEvent(ctx, {
      actorType: "webhook",
      category: "auth",
      action: "clerk_user.disabled",
      objectTable: "users",
      objectId: existing._id,
    });

    return existing._id;
  },
});

export const upsertOrganizationFromWebhook = internalMutation({
  args: {
    clerkOrganizationId: v.string(),
    name: v.string(),
    slug: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    sourceUpdatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("clerkOrganizations")
      .withIndex("by_clerk_organization_id", (q) =>
        q.eq("clerkOrganizationId", args.clerkOrganizationId)
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        name: args.name,
        slug: args.slug,
        imageUrl: args.imageUrl,
        status: "active",
        updatedAt: now,
        sourceUpdatedAt: args.sourceUpdatedAt,
      });

      await recordAuditEvent(ctx, {
        actorType: "webhook",
        category: "auth",
        action: "clerk_organization.updated",
        objectTable: "clerkOrganizations",
        objectId: existing._id,
        metadata: {
          clerkOrganizationId: args.clerkOrganizationId,
          name: args.name,
        },
      });

      return existing._id;
    }

    const organizationId = await ctx.db.insert("clerkOrganizations", {
      clerkOrganizationId: args.clerkOrganizationId,
      name: args.name,
      slug: args.slug,
      imageUrl: args.imageUrl,
      status: "active",
      createdAt: now,
      updatedAt: now,
      sourceUpdatedAt: args.sourceUpdatedAt,
    });

    await recordAuditEvent(ctx, {
      actorType: "webhook",
      category: "auth",
      action: "clerk_organization.created",
      objectTable: "clerkOrganizations",
      objectId: organizationId,
      metadata: {
        clerkOrganizationId: args.clerkOrganizationId,
        name: args.name,
      },
    });

    return organizationId;
  },
});

export const disableOrganizationFromWebhook = internalMutation({
  args: {
    clerkOrganizationId: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("clerkOrganizations")
      .withIndex("by_clerk_organization_id", (q) =>
        q.eq("clerkOrganizationId", args.clerkOrganizationId)
      )
      .unique();

    if (!existing) {
      return null;
    }

    await ctx.db.patch(existing._id, {
      status: "deleted",
      updatedAt: now,
    });

    const activeMemberships = await ctx.db
      .query("clerkOrganizationMemberships")
      .withIndex("by_org_status", (q) =>
        q.eq("clerkOrganizationId", args.clerkOrganizationId).eq("status", "active")
      )
      .collect();

    await Promise.all(
      activeMemberships.map((membership) =>
        ctx.db.patch(membership._id, {
          status: "disabled",
          updatedAt: now,
        })
      )
    );

    await recordAuditEvent(ctx, {
      actorType: "webhook",
      category: "auth",
      action: "clerk_organization.deleted",
      objectTable: "clerkOrganizations",
      objectId: existing._id,
      metadata: {
        clerkOrganizationId: args.clerkOrganizationId,
        disabledMemberships: activeMemberships.length,
      },
    });

    return existing._id;
  },
});

export const upsertOrganizationMembershipFromWebhook = internalMutation({
  args: {
    clerkOrganizationMembershipId: v.string(),
    clerkOrganizationId: v.string(),
    clerkUserId: v.string(),
    rawRole: v.string(),
    sourceUpdatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    // A deleted Clerk user's id is never written again, even by a late membership event.
    if (await isClerkSubjectDeleted(ctx, args.clerkUserId)) return null;
    const now = Date.now();
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", args.clerkUserId))
      .unique();
    if (user && user.status === "disabled" && (await ensureDeletionRecorded(ctx, user, args.clerkUserId))) return null;
    const existing = await ctx.db
      .query("clerkOrganizationMemberships")
      .withIndex("by_clerk_membership_id", (q) =>
        q.eq("clerkOrganizationMembershipId", args.clerkOrganizationMembershipId)
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        clerkOrganizationId: args.clerkOrganizationId,
        clerkUserId: args.clerkUserId,
        userId: user?._id,
        rawRole: args.rawRole,
        status: "active",
        updatedAt: now,
        sourceUpdatedAt: args.sourceUpdatedAt,
      });

      await recordAuditEvent(ctx, {
        actorType: "webhook",
        category: "auth",
        action: "clerk_organization_membership.updated",
        objectTable: "clerkOrganizationMemberships",
        objectId: existing._id,
        metadata: {
          clerkOrganizationId: args.clerkOrganizationId,
          clerkUserId: args.clerkUserId,
          rawRole: args.rawRole,
        },
      });

      return existing._id;
    }

    const membershipId = await ctx.db.insert("clerkOrganizationMemberships", {
      clerkOrganizationMembershipId: args.clerkOrganizationMembershipId,
      clerkOrganizationId: args.clerkOrganizationId,
      clerkUserId: args.clerkUserId,
      userId: user?._id,
      rawRole: args.rawRole,
      status: "active",
      createdAt: now,
      updatedAt: now,
      sourceUpdatedAt: args.sourceUpdatedAt,
    });

    await recordAuditEvent(ctx, {
      actorType: "webhook",
      category: "auth",
      action: "clerk_organization_membership.created",
      objectTable: "clerkOrganizationMemberships",
      objectId: membershipId,
      metadata: {
        clerkOrganizationId: args.clerkOrganizationId,
        clerkUserId: args.clerkUserId,
        rawRole: args.rawRole,
      },
    });

    return membershipId;
  },
});

export const disableOrganizationMembershipFromWebhook = internalMutation({
  args: {
    clerkOrganizationMembershipId: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("clerkOrganizationMemberships")
      .withIndex("by_clerk_membership_id", (q) =>
        q.eq("clerkOrganizationMembershipId", args.clerkOrganizationMembershipId)
      )
      .unique();

    if (!existing) {
      return null;
    }

    await ctx.db.patch(existing._id, {
      status: "disabled",
      updatedAt: Date.now(),
    });

    // A late deletion for an erased (or being erased) person keeps a bare receipt: erasure removed
    // the identifying metadata from this membership's receipts, and a new one must not bring it back.
    const erased = existing.clerkUserId.startsWith(DELETED_SUBJECT_PREFIX)
      || (await isClerkSubjectDeleted(ctx, existing.clerkUserId));
    await recordAuditEvent(ctx, {
      actorType: "webhook",
      category: "auth",
      action: "clerk_organization_membership.disabled",
      objectTable: "clerkOrganizationMemberships",
      objectId: existing._id,
      ...(erased ? {} : {
        metadata: {
          clerkOrganizationId: existing.clerkOrganizationId,
          clerkUserId: existing.clerkUserId,
        },
      }),
    });

    return existing._id;
  },
});
