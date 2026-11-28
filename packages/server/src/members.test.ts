// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createAuth } from "@zerodot/auth";
import { createDb, eq, schema } from "@zerodot/db";
import { resetDatabase } from "@zerodot/db/testing";
import {
  type Actor,
  canManageMembers,
  createMembersOps,
  inviteView,
  leaveProblem,
  removeProblem,
  roleChangeProblem,
} from "./members.server";

const url = process.env.DATABASE_URL;

const row = (id: string, role: string) => ({ id, userId: `u-${id}`, role });
const owner1 = row("m1", "owner");
const owner2 = row("m2", "owner");
const admin = row("m3", "admin");
const plain = row("m4", "member");
const actorOf = (m: { userId: string; role: string }): Actor => ({
  userId: m.userId,
  role: m.role,
});

describe("member rules", () => {
  it("only an owner or an admin manages members", () => {
    assert.equal(canManageMembers("owner"), true);
    assert.equal(canManageMembers("admin"), true);
    assert.equal(canManageMembers("member"), false);
    assert.equal(canManageMembers("member,admin"), true);
  });

  it("a member cannot change roles or remove people", () => {
    const all = [owner1, plain];
    assert.ok(roleChangeProblem(actorOf(plain), plain, "admin", all));
    assert.ok(removeProblem(actorOf(plain), owner1, all));
  });

  it("an admin cannot touch an owner or make one", () => {
    const all = [owner1, owner2, admin, plain];
    assert.ok(roleChangeProblem(actorOf(admin), owner2, "member", all));
    assert.ok(roleChangeProblem(actorOf(admin), plain, "owner", all));
    assert.ok(removeProblem(actorOf(admin), owner2, all));
    assert.equal(roleChangeProblem(actorOf(admin), plain, "admin", all), null);
    assert.equal(removeProblem(actorOf(admin), plain, all), null);
  });

  it("the last owner cannot be demoted, removed, or leave", () => {
    const all = [owner1, admin, plain];
    assert.ok(roleChangeProblem(actorOf(owner1), owner1, "admin", all));
    assert.ok(removeProblem(actorOf(owner1), owner1, all));
    assert.ok(leaveProblem(owner1, all));
  });

  it("an owner can leave or be demoted when another owner stays", () => {
    const all = [owner1, owner2, plain];
    assert.equal(leaveProblem(owner1, all), null);
    assert.equal(roleChangeProblem(actorOf(owner2), owner1, "admin", all), null);
    assert.equal(removeProblem(actorOf(owner2), owner1, all), null);
  });

  it("a member can leave", () => {
    assert.equal(leaveProblem(plain, [owner1, plain]), null);
  });
});

describe("invitations", { skip: !url }, () => {
  const handle = createDb(url ?? "postgres://unused");
  const { db } = handle;
  let signupDisabled = false;
  const auth = createAuth({
    db,
    baseURL: "http://localhost:3000",
    secret: "x".repeat(32),
    signupDisabled: () => signupDisabled,
  });
  const ops = createMembersOps({ auth, db });

  async function signUp(email: string) {
    const { headers: out, response } = await auth.api.signUpEmail({
      body: { email, password: "password1234", name: email.split("@")[0] ?? email },
      returnHeaders: true,
    });
    const cookie = out
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    return { id: response.user.id, headers: new Headers({ cookie }) };
  }

  async function organizationOf(userId: string) {
    const [m] = await db.select().from(schema.member).where(eq(schema.member.userId, userId));
    assert.ok(m);
    return m.organizationId;
  }

  async function roleOf(userId: string, organizationId: string) {
    const members = await db.select().from(schema.member);
    return members.find((m) => m.userId === userId && m.organizationId === organizationId)?.role;
  }

  async function memberId(userId: string, organizationId: string) {
    const members = await db.select().from(schema.member);
    const found = members.find((m) => m.userId === userId && m.organizationId === organizationId);
    assert.ok(found);
    return found.id;
  }

  before(async () => {
    await resetDatabase(handle);
  });
  after(() => handle.close());

  it("invite, accept, and role rules", async () => {
    const ownerUser = await signUp("owner@example.com");
    const orgId = await organizationOf(ownerUser.id);
    const owner: Actor = { userId: ownerUser.id, role: "owner" };

    // Public signup is closed now. An invited person can still sign up.
    signupDisabled = true;
    await assert.rejects(signUp("stranger@example.com"));

    const { id } = await ops.invite(ownerUser.headers, owner, orgId, {
      email: "Bob@Example.com",
      role: "admin",
    });
    assert.equal((await ops.overview(orgId)).invitations.length, 1);

    // The same address again cancels the old invite. One open invite per address.
    const second = await ops.invite(ownerUser.headers, owner, orgId, {
      email: "bob@example.com",
      role: "member",
    });
    assert.notEqual(second.id, id);
    assert.equal((await ops.overview(orgId)).invitations.length, 1);
    assert.equal((await inviteView(db, id, null)).state, "cancelled");
    assert.equal((await inviteView(db, second.id, null)).state, "signed-out");

    // The invited person signs up. There is no personal project for them.
    const bob = await signUp("bob@example.com");
    const bobProjects = await db
      .select()
      .from(schema.member)
      .where(eq(schema.member.userId, bob.id));
    assert.equal(bobProjects.length, 0);

    // Another account sees the wrong-email state and not the invited address.
    const eve = await signUp("eve-no-invite@example.com").catch(() => null);
    assert.equal(eve, null);
    assert.equal((await inviteView(db, second.id, "eve@example.com")).state, "wrong-email");
    const wrong = await inviteView(db, second.id, "eve@example.com");
    assert.equal("email" in wrong ? wrong.email : "x", null);
    await assert.rejects(
      auth.api.acceptInvitation({
        headers: ownerUser.headers,
        body: { invitationId: second.id },
      }),
    );

    assert.equal((await inviteView(db, second.id, "BOB@example.com")).state, "valid");
    await auth.api.acceptInvitation({ headers: bob.headers, body: { invitationId: second.id } });
    assert.equal(await roleOf(bob.id, orgId), "member");
    assert.equal((await inviteView(db, second.id, "bob@example.com")).state, "used");
    // A used invite cannot be used again.
    await assert.rejects(
      auth.api.acceptInvitation({ headers: bob.headers, body: { invitationId: second.id } }),
    );

    // A member cannot invite, cancel, change roles, or remove.
    const bobActor: Actor = { userId: bob.id, role: "member" };
    await assert.rejects(
      ops.invite(bob.headers, bobActor, orgId, { email: "x@example.com", role: "member" }),
    );
    const ownerMember = await memberId(ownerUser.id, orgId);
    await assert.rejects(ops.setRole(bob.headers, bobActor, orgId, ownerMember, "member"));
    await assert.rejects(ops.remove(bob.headers, bobActor, orgId, ownerMember));
    // A call that skips our checks still fails inside better-auth.
    await assert.rejects(
      auth.api.createInvitation({
        headers: bob.headers,
        body: { email: "x@example.com", role: "member", organizationId: orgId },
      }),
    );

    // Owner makes Bob an admin. An admin cannot make an owner or remove the owner.
    const bobMember = await memberId(bob.id, orgId);
    await ops.setRole(ownerUser.headers, owner, orgId, bobMember, "admin");
    assert.equal(await roleOf(bob.id, orgId), "admin");
    const bobAdmin: Actor = { userId: bob.id, role: "admin" };
    await assert.rejects(
      ops.invite(bob.headers, bobAdmin, orgId, { email: "x@example.com", role: "owner" }),
    );
    await assert.rejects(ops.remove(bob.headers, bobAdmin, orgId, ownerMember));
    await assert.rejects(ops.setRole(bob.headers, bobAdmin, orgId, ownerMember, "member"));

    // The last owner cannot leave or step down.
    await assert.rejects(ops.leave(ownerUser.headers, owner, orgId));
    await assert.rejects(ops.setRole(ownerUser.headers, owner, orgId, ownerMember, "admin"));
    await assert.rejects(ops.remove(ownerUser.headers, owner, orgId, ownerMember));

    // With a second owner, the first can leave.
    await ops.setRole(ownerUser.headers, owner, orgId, bobMember, "owner");
    await ops.leave(ownerUser.headers, owner, orgId);
    assert.equal(await roleOf(ownerUser.id, orgId), undefined);
    // Bob is the last owner now.
    await assert.rejects(ops.leave(bob.headers, { userId: bob.id, role: "owner" }, orgId));
  });

  it("cancelled, declined, and expired invites cannot be accepted", async () => {
    signupDisabled = false;
    const boss = await signUp("boss@example.com");
    const orgId = await organizationOf(boss.id);
    const actor: Actor = { userId: boss.id, role: "owner" };
    const carol = await signUp("carol@example.com");

    const cancelled = await ops.invite(boss.headers, actor, orgId, {
      email: "carol@example.com",
      role: "member",
    });
    await ops.cancelInvitation(boss.headers, actor, orgId, cancelled.id);
    assert.equal((await inviteView(db, cancelled.id, "carol@example.com")).state, "cancelled");
    await assert.rejects(
      auth.api.acceptInvitation({ headers: carol.headers, body: { invitationId: cancelled.id } }),
    );

    const declined = await ops.invite(boss.headers, actor, orgId, {
      email: "carol@example.com",
      role: "member",
    });
    await auth.api.rejectInvitation({
      headers: carol.headers,
      body: { invitationId: declined.id },
    });
    assert.equal((await inviteView(db, declined.id, "carol@example.com")).state, "declined");

    const expired = await ops.invite(boss.headers, actor, orgId, {
      email: "carol@example.com",
      role: "member",
    });
    await db
      .update(schema.invitation)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.invitation.id, expired.id));
    assert.equal((await inviteView(db, expired.id, "carol@example.com")).state, "expired");
    assert.equal((await ops.overview(orgId)).invitations.length, 0);
    await assert.rejects(
      auth.api.acceptInvitation({ headers: carol.headers, body: { invitationId: expired.id } }),
    );
    assert.equal((await inviteView(db, "missing", null)).state, "not-found");
  });

  it("a cancel in another project fails", async () => {
    const a = await signUp("a-owner@example.com");
    const b = await signUp("b-owner@example.com");
    const orgA = await organizationOf(a.id);
    const orgB = await organizationOf(b.id);
    const { id } = await ops.invite(a.headers, { userId: a.id, role: "owner" }, orgA, {
      email: "z@example.com",
      role: "member",
    });
    await assert.rejects(
      ops.cancelInvitation(b.headers, { userId: b.id, role: "owner" }, orgB, id),
    );
    assert.equal((await inviteView(db, id, null)).state, "signed-out");
  });
});
