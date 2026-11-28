// SPDX-License-Identifier: AGPL-3.0-only
import type { Auth } from "@zerodot/auth";
import {
  type Db,
  findInvitation,
  findOrganization,
  listPendingInvitations,
  listProjectMembers,
} from "@zerodot/db";

export const PROJECT_ROLES = ["owner", "admin", "member"] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export function isProjectRole(value: string): value is ProjectRole {
  return (PROJECT_ROLES as readonly string[]).includes(value);
}

/**
 * Who can do what. The better-auth organization plugin checks the same rules on its own routes.
 * These helpers check them again, so a call from a server function never depends on the client.
 * - Owner and admin: invite, cancel an invite, change a role, remove a member.
 * - Only an owner: grant the owner role, or change or remove an owner.
 * - The last owner cannot be removed, made a lower role, or leave.
 */
export type Actor = { userId: string; role: string };

function rolesOf(role: string): string[] {
  return role
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
}

export function canManageMembers(role: string): boolean {
  const roles = rolesOf(role);
  return roles.includes("owner") || roles.includes("admin");
}

export function isOwner(role: string): boolean {
  return rolesOf(role).includes("owner");
}

type MemberRow = { id: string; userId: string; role: string };

function ownerCount(members: MemberRow[]): number {
  return members.filter((m) => isOwner(m.role)).length;
}

/** Returns the reason an actor cannot change the role of a member, or null when they can. */
export function roleChangeProblem(
  actor: Actor,
  target: MemberRow,
  newRole: ProjectRole,
  members: MemberRow[],
): string | null {
  if (!canManageMembers(actor.role)) return "Only an owner or an admin can change roles";
  if (isOwner(target.role) && !isOwner(actor.role)) return "Only an owner can change an owner";
  if (newRole === "owner" && !isOwner(actor.role)) return "Only an owner can make an owner";
  if (isOwner(target.role) && newRole !== "owner" && ownerCount(members) <= 1) {
    return "A project must have an owner";
  }
  return null;
}

export function leaveProblem(self: MemberRow, members: MemberRow[]): string | null {
  if (isOwner(self.role) && ownerCount(members) <= 1) {
    return "The last owner cannot leave. Make another member an owner first.";
  }
  return null;
}

/** Returns the reason an actor cannot remove a member, or null when they can. */
export function removeProblem(
  actor: Actor,
  target: MemberRow,
  members: MemberRow[],
): string | null {
  if (target.userId === actor.userId) return leaveProblem(target, members);
  if (!canManageMembers(actor.role)) return "Only an owner or an admin can remove a member";
  if (isOwner(target.role) && !isOwner(actor.role)) return "Only an owner can remove an owner";
  if (isOwner(target.role) && ownerCount(members) <= 1) return "A project must have an owner";
  return null;
}

export type InviteState =
  | "valid"
  | "signed-out"
  | "wrong-email"
  | "expired"
  | "cancelled"
  | "declined"
  | "used"
  | "not-found";

/** State of an invitation for the page that opens the link. `viewerEmail` is null when signed out. */
export async function inviteView(db: Db, invitationId: string, viewerEmail: string | null) {
  const row = await findInvitation(db, invitationId);
  if (!row) return { state: "not-found" as const };
  let state: InviteState;
  if (row.status === "accepted") state = "used";
  else if (row.status === "canceled") state = "cancelled";
  else if (row.status === "rejected") state = "declined";
  else if (row.status !== "pending" || row.expiresAt.getTime() < Date.now()) state = "expired";
  else if (viewerEmail === null) state = "signed-out";
  else if (viewerEmail.toLowerCase() !== row.email.toLowerCase()) state = "wrong-email";
  else state = "valid";
  return {
    state,
    projectName: row.projectName,
    // Only the invited person gets the slug. It is not needed before the accept.
    projectSlug: state === "valid" ? row.projectSlug : null,
    role: row.role,
    // A different account does not see the invited address.
    email: state === "wrong-email" ? null : row.email,
  };
}

type Deps = { auth: Auth; db: Db };

export function createMembersOps({ auth, db }: Deps) {
  async function organizationOf(organizationId: string) {
    const org = await findOrganization(db, organizationId);
    if (!org) throw new Error("Not found");
    return org;
  }

  return {
    async overview(organizationId: string) {
      await organizationOf(organizationId);
      const [members, invitations] = await Promise.all([
        listProjectMembers(db, organizationId),
        listPendingInvitations(db, organizationId),
      ]);
      return { members, invitations };
    },

    async invite(
      headers: Headers,
      actor: Actor,
      organizationId: string,
      input: { email: string; role: ProjectRole },
    ) {
      await organizationOf(organizationId);
      if (!canManageMembers(actor.role)) throw new Error("Only an owner or an admin can invite");
      if (input.role === "owner" && !isOwner(actor.role)) {
        throw new Error("Only an owner can invite an owner");
      }
      // An open invitation for the same address is cancelled. The new one has a new link and expiry.
      const invitation = await auth.api.createInvitation({
        headers,
        body: { email: input.email, role: input.role, organizationId },
      });
      return { id: invitation.id };
    },

    async cancelInvitation(headers: Headers, actor: Actor, organizationId: string, id: string) {
      if (!canManageMembers(actor.role)) {
        throw new Error("Only an owner or an admin can cancel an invitation");
      }
      const row = await findInvitation(db, id);
      // An invitation of another project looks like a missing one.
      if (!row || row.organizationId !== organizationId) throw new Error("Not found");
      await auth.api.cancelInvitation({ headers, body: { invitationId: id } });
    },

    async setRole(
      headers: Headers,
      actor: Actor,
      organizationId: string,
      memberId: string,
      role: ProjectRole,
    ) {
      const members = await listProjectMembers(db, organizationId);
      const target = members.find((m) => m.id === memberId);
      if (!target) throw new Error("Not found");
      const problem = roleChangeProblem(actor, target, role, members);
      if (problem) throw new Error(problem);
      await auth.api.updateMemberRole({ headers, body: { memberId, role, organizationId } });
    },

    async remove(headers: Headers, actor: Actor, organizationId: string, memberId: string) {
      const members = await listProjectMembers(db, organizationId);
      const target = members.find((m) => m.id === memberId);
      if (!target) throw new Error("Not found");
      const problem = removeProblem(actor, target, members);
      if (problem) throw new Error(problem);
      // A plain member has no delete right, so a member who removes themselves leaves.
      if (target.userId === actor.userId) {
        await auth.api.leaveOrganization({ headers, body: { organizationId } });
        return;
      }
      await auth.api.removeMember({ headers, body: { memberIdOrEmail: memberId, organizationId } });
    },

    async leave(headers: Headers, actor: Actor, organizationId: string) {
      const members = await listProjectMembers(db, organizationId);
      const self = members.find((m) => m.userId === actor.userId);
      if (!self) throw new Error("Not found");
      const problem = leaveProblem(self, members);
      if (problem) throw new Error(problem);
      await auth.api.leaveOrganization({ headers, body: { organizationId } });
    },
  };
}

export type MembersOps = ReturnType<typeof createMembersOps>;
