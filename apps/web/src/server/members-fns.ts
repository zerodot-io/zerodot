// SPDX-License-Identifier: AGPL-3.0-only

import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { projectFor } from "./settings-fns";

const slugInput = z.object({ projectSlug: z.string().min(1) });
const roleInput = z.enum(["owner", "admin", "member"]);

/** Project, the member who calls, and the member operations. Any member passes. */
const membersFor = createServerOnlyFn(async (slug: string) => {
  const ctx = await projectFor(slug);
  const { getServices } = await import("@zerodot/server/services.server");
  const { createMembersOps } = await import("@zerodot/server/members.server");
  const { getRequestHeaders } = await import("@tanstack/react-start/server");
  const { auth, db } = await getServices();
  return {
    ops: createMembersOps({ auth, db }),
    headers: getRequestHeaders(),
    organizationId: ctx.project.organizationId,
    actor: { userId: ctx.user.id, role: ctx.project.role },
  };
});

export const listMembersFn = createServerFn({ method: "GET" })
  .validator(slugInput)
  .handler(async ({ data }) => {
    const { ops, organizationId, actor } = await membersFor(data.projectSlug);
    const { canManageMembers, isOwner } = await import("@zerodot/server/members.server");
    const overview = await ops.overview(organizationId);
    const admin = canManageMembers(actor.role);
    return {
      userId: actor.userId,
      canManage: admin,
      isOwner: isOwner(actor.role),
      members: overview.members.map((m) => ({
        id: m.id,
        userId: m.userId,
        name: m.name,
        email: m.email,
        role: m.role,
      })),
      // Invite ids are secrets. Only an owner or an admin sees them.
      invitations: admin
        ? overview.invitations.map((i) => ({
            id: i.id,
            email: i.email,
            role: i.role ?? "member",
            expiresAt: i.expiresAt.toISOString(),
          }))
        : [],
    };
  });

export const inviteMemberFn = createServerFn({ method: "POST" })
  .validator(slugInput.extend({ email: z.string().trim().email().max(254), role: roleInput }))
  .handler(async ({ data }) => {
    const { ops, headers, organizationId, actor } = await membersFor(data.projectSlug);
    return ops.invite(headers, actor, organizationId, { email: data.email, role: data.role });
  });

export const cancelInvitationFn = createServerFn({ method: "POST" })
  .validator(slugInput.extend({ invitationId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const { ops, headers, organizationId, actor } = await membersFor(data.projectSlug);
    await ops.cancelInvitation(headers, actor, organizationId, data.invitationId);
    return { ok: true as const };
  });

export const setMemberRoleFn = createServerFn({ method: "POST" })
  .validator(slugInput.extend({ memberId: z.string().min(1), role: roleInput }))
  .handler(async ({ data }) => {
    const { ops, headers, organizationId, actor } = await membersFor(data.projectSlug);
    await ops.setRole(headers, actor, organizationId, data.memberId, data.role);
    return { ok: true as const };
  });

export const removeMemberFn = createServerFn({ method: "POST" })
  .validator(slugInput.extend({ memberId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const { ops, headers, organizationId, actor } = await membersFor(data.projectSlug);
    await ops.remove(headers, actor, organizationId, data.memberId);
    return { ok: true as const };
  });

export const leaveProjectFn = createServerFn({ method: "POST" })
  .validator(slugInput)
  .handler(async ({ data }) => {
    const { ops, headers, organizationId, actor } = await membersFor(data.projectSlug);
    await ops.leave(headers, actor, organizationId);
    return { ok: true as const };
  });

// ---- The accept page. The caller can be signed out. ----

/** What the invite page shows. The id is the secret in the link. */
export const getInviteFn = createServerFn({ method: "GET" })
  .validator(z.object({ invitationId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const { requireSession } = await import("./session.server");
    const { inviteView } = await import("@zerodot/server/members.server");
    const { session, db } = await requireSession();
    const view = await inviteView(db, data.invitationId, session?.user.email ?? null);
    return { ...view, viewerEmail: session?.user.email ?? null };
  });

const inviteAction = createServerOnlyFn(async (invitationId: string) => {
  const { getRequestHeaders } = await import("@tanstack/react-start/server");
  const { getServices } = await import("@zerodot/server/services.server");
  const { findInvitation } = await import("@zerodot/db");
  const { auth, db } = await getServices();
  const headers = getRequestHeaders();
  const session = await auth.api.getSession({ headers });
  if (!session) throw new Error("Sign in to answer this invitation");
  const row = await findInvitation(db, invitationId);
  if (!row) throw new Error("This invitation does not exist");
  return { auth, headers, row };
});

/** better-auth checks the status, the expiry, and that the email is the one that was invited. */
export const acceptInviteFn = createServerFn({ method: "POST" })
  .validator(z.object({ invitationId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const { auth, headers, row } = await inviteAction(data.invitationId);
    await auth.api.acceptInvitation({ headers, body: { invitationId: data.invitationId } });
    await auth.api.setActiveOrganization({ headers, body: { organizationId: row.organizationId } });
    return { slug: row.projectSlug };
  });

export const declineInviteFn = createServerFn({ method: "POST" })
  .validator(z.object({ invitationId: z.string().min(1) }))
  .handler(async ({ data }) => {
    const { auth, headers } = await inviteAction(data.invitationId);
    await auth.api.rejectInvitation({ headers, body: { invitationId: data.invitationId } });
    return { ok: true as const };
  });
