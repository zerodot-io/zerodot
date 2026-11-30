// SPDX-License-Identifier: AGPL-3.0-only

import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  Button,
  Field,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@zerodot/ui";
import { type FormEvent, useState } from "react";
import { m, msg } from "../lib/i18n";
import {
  cancelInvitationFn,
  inviteMemberFn,
  leaveProjectFn,
  removeMemberFn,
  setMemberRoleFn,
} from "../server/members-fns";

type Role = "owner" | "admin" | "member";

export type MembersData = {
  userId: string;
  canManage: boolean;
  isOwner: boolean;
  members: { id: string; userId: string; name: string; email: string; role: string }[];
  invitations: { id: string; email: string; role: string; expiresAt: string }[];
};

const ROLES: { value: Role; labelKey: string }[] = [
  { value: "owner", labelKey: "member_owner" },
  { value: "admin", labelKey: "member_admin" },
  { value: "member", labelKey: "member_member" },
];

const inviteLink = (id: string) => `${window.location.origin}/invite/${id}`;

function RoleSelect({
  id,
  value,
  onChange,
  canGrantOwner,
  label,
  disabled,
}: {
  id?: string;
  value: Role;
  onChange: (role: Role) => void;
  canGrantOwner: boolean;
  label?: string;
  disabled?: boolean;
}) {
  // A row keeps its own role in the list, so a disabled select can still show it.
  const roles = ROLES.filter((r) => r.value !== "owner" || canGrantOwner || r.value === value);
  return (
    <Select
      value={value}
      items={roles.map((r) => ({ value: r.value, label: msg(r.labelKey) }))}
      disabled={disabled}
      onValueChange={(next) => next && onChange(next as Role)}
    >
      <SelectTrigger id={id} aria-label={label} className="w-28">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {roles.map((r) => (
          <SelectItem key={r.value} value={r.value}>
            {msg(r.labelKey)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const roleLabel = (role: string) => msg(ROLES.find((r) => r.value === role)?.labelKey ?? role);

export function MembersSection({ projectSlug, data }: { projectSlug: string; data: MembersData }) {
  const router = useRouter();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [message, setMessage] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function run(action: () => Promise<unknown>, done?: string) {
    setMessage(null);
    try {
      await action();
      await router.invalidate();
      if (done) setMessage(done);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.common_error_generic());
    }
  }

  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(inviteLink(id));
      setMessage(m.member_link_copied());
    } catch {
      setMessage(m.member_could_not_copy());
    }
  }

  async function onInvite(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setLink(null);
    await run(async () => {
      const result = await inviteMemberFn({ data: { projectSlug, email, role } });
      setLink(inviteLink(result.id));
      setEmail("");
    });
    setPending(false);
  }

  /** A new invite cancels the old one. It has a new link and a new expiry date. */
  async function resend(inviteEmail: string, inviteRole: string) {
    setLink(null);
    await run(async () => {
      const result = await inviteMemberFn({
        data: { projectSlug, email: inviteEmail, role: inviteRole as Role },
      });
      setLink(inviteLink(result.id));
    }, m.member_new_link_made());
  }

  async function leave() {
    if (!window.confirm(m.member_leave_confirm())) return;
    setMessage(null);
    try {
      await leaveProjectFn({ data: { projectSlug } });
      await navigate({ to: "/" });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : m.member_could_not_leave());
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-semibold">{m.member_members()}</h2>
      <ul className="flex flex-col divide-y">
        {data.members.map((member) => {
          const self = member.userId === data.userId;
          // An admin cannot change an owner. Only an owner can.
          const canChange = data.canManage && !self && (data.isOwner || member.role !== "owner");
          return (
            <li key={member.id} className="flex flex-wrap items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {member.name}
                  {self && <span className="font-normal text-muted-foreground"> (you)</span>}
                </div>
                <div className="truncate text-sm text-muted-foreground">{member.email}</div>
              </div>
              <RoleSelect
                value={member.role as Role}
                canGrantOwner={data.isOwner}
                label={m.member_role_of({ name: member.name })}
                disabled={!canChange}
                onChange={(next) =>
                  void run(() =>
                    setMemberRoleFn({ data: { projectSlug, memberId: member.id, role: next } }),
                  )
                }
              />
              {canChange && (
                <Button
                  variant="outline"
                  onClick={() => {
                    if (!window.confirm(m.member_remove_confirm({ name: member.name }))) return;
                    void run(() => removeMemberFn({ data: { projectSlug, memberId: member.id } }));
                  }}
                >
                  Remove
                </Button>
              )}
              {self && (
                <Button variant="outline" onClick={() => void leave()}>
                  Leave
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      {data.canManage ? (
        <>
          <form onSubmit={onInvite} className="flex flex-wrap items-end gap-3">
            <Field className="min-w-56 flex-1">
              <FieldLabel htmlFor="invite-email">{m.member_invite_by_email()}</FieldLabel>
              <Input
                id="invite-email"
                type="email"
                required
                autoComplete="off"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="invite-role">{m.member_role()}</FieldLabel>
              <RoleSelect
                id="invite-role"
                value={role}
                canGrantOwner={data.isOwner}
                onChange={setRole}
              />
            </Field>
            <Button type="submit" disabled={pending}>
              Make invite link
            </Button>
          </form>
          <p className="max-w-prose text-pretty text-sm text-muted-foreground">
            The app does not send email. Copy the link and send it to the person. The link works for
            7 days. The person must sign in with this email address.
          </p>
          {link && (
            <div className="flex items-center gap-3">
              <Input
                readOnly
                aria-label={m.member_invite_link()}
                value={link}
                onFocus={(e) => e.target.select()}
              />
              <Button
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(link).then(
                    () => setMessage(m.member_link_copied()),
                    () => setMessage(m.member_could_not_copy()),
                  );
                }}
              >
                Copy
              </Button>
            </div>
          )}

          {data.invitations.length > 0 && (
            <>
              <h3 className="font-medium">{m.member_pending_invites()}</h3>
              <ul className="flex flex-col divide-y">
                {data.invitations.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{i.email}</div>
                      <div className="text-sm text-muted-foreground">
                        {roleLabel(i.role)} · expires {new Date(i.expiresAt).toLocaleDateString()}
                      </div>
                    </div>
                    <Button variant="outline" onClick={() => void copy(i.id)}>
                      Copy link
                    </Button>
                    <Button variant="outline" onClick={() => void resend(i.email, i.role)}>
                      Resend
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() =>
                        void run(() =>
                          cancelInvitationFn({ data: { projectSlug, invitationId: i.id } }),
                        )
                      }
                    >
                      Cancel
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <p className="text-muted-foreground">{m.member_only_owner_admin_invite()}</p>
      )}
      {message && (
        <p role="status" className="text-muted-foreground">
          {message}
        </p>
      )}
    </section>
  );
}
