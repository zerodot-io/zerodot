// SPDX-License-Identifier: AGPL-3.0-only
import { and, asc, desc, eq, gt } from "drizzle-orm";
import type { Db } from "./client";
import { invitation, member, organization, user } from "./schema";

/** Slug prefix of the project that signup makes. */
export const PERSONAL_SLUG_PREFIX = "personal-";

export async function listProjectMembers(db: Db, organizationId: string) {
  return db
    .select({
      id: member.id,
      userId: member.userId,
      name: user.name,
      email: user.email,
      role: member.role,
      createdAt: member.createdAt,
    })
    .from(member)
    .innerJoin(user, eq(member.userId, user.id))
    .where(eq(member.organizationId, organizationId))
    .orderBy(asc(member.createdAt));
}

/** Invitations that nobody has accepted, declined, or cancelled, and that are not expired. */
export async function listPendingInvitations(db: Db, organizationId: string) {
  return db
    .select({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt,
    })
    .from(invitation)
    .where(
      and(
        eq(invitation.organizationId, organizationId),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(invitation.createdAt));
}

export async function findOrganization(db: Db, organizationId: string) {
  const [row] = await db
    .select({ id: organization.id, name: organization.name, slug: organization.slug })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .limit(1);
  return row ?? null;
}

/** One invitation with its project. Any status. Null when the id is unknown. */
export async function findInvitation(db: Db, invitationId: string) {
  const [row] = await db
    .select({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      organizationId: organization.id,
      projectName: organization.name,
      projectSlug: organization.slug,
    })
    .from(invitation)
    .innerJoin(organization, eq(invitation.organizationId, organization.id))
    .where(eq(invitation.id, invitationId))
    .limit(1);
  return row ?? null;
}
