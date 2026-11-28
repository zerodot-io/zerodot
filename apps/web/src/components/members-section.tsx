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

const ROLES: { value: Role; label: string }[] = [
  { value: "owner", label: "Owner" },
  { value: "admin", label: "Admin" },
  { value: "member", label: "Member" },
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
      items={roles}
      disabled={disabled}
      onValueChange={(next) => next && onChange(next as Role)}
    >
      <SelectTrigger id={id} aria-label={label} className="w-28">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {roles.map((r) => (
          <SelectItem key={r.value} value={r.value}>
            {r.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const roleLabel = (role: string) => ROLES.find((r) => r.value === role)?.label ?? role;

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
      setMessage(error instanceof Error ? error.message : "Something went wrong");
    }
  }

  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(inviteLink(id));
      setMessage("Link copied");
    } catch {
      setMessage("Could not copy. Select the link and copy it.");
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
    }, "New link made. The old link does not work now.");
  }

  async function leave() {
    if (!window.confirm("Leave this project? You lose access to its data.")) return;
    setMessage(null);
    try {
      await leaveProjectFn({ data: { projectSlug } });
      await navigate({ to: "/" });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not leave");
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-semibold">Members</h2>
      <ul className="flex flex-col divide-y">
        {data.members.map((m) => {
          const self = m.userId === data.userId;
          // An admin cannot change an owner. Only an owner can.
          const canChange = data.canManage && !self && (data.isOwner || m.role !== "owner");
          return (
            <li key={m.id} className="flex flex-wrap items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {m.name}
                  {self && <span className="font-normal text-muted-foreground"> (you)</span>}
                </div>
                <div className="truncate text-sm text-muted-foreground">{m.email}</div>
              </div>
              <RoleSelect
                value={m.role as Role}
                canGrantOwner={data.isOwner}
                label={`Role of ${m.name}`}
                disabled={!canChange}
                onChange={(next) =>
                  void run(() =>
                    setMemberRoleFn({ data: { projectSlug, memberId: m.id, role: next } }),
                  )
                }
              />
              {canChange && (
                <Button
                  variant="outline"
                  onClick={() => {
                    if (!window.confirm(`Remove ${m.name} from this project?`)) return;
                    void run(() => removeMemberFn({ data: { projectSlug, memberId: m.id } }));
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
              <FieldLabel htmlFor="invite-email">Invite by email</FieldLabel>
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
              <FieldLabel htmlFor="invite-role">Role</FieldLabel>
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
                aria-label="Invite link"
                value={link}
                onFocus={(e) => e.target.select()}
              />
              <Button
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(link).then(
                    () => setMessage("Link copied"),
                    () => setMessage("Could not copy. Select the link and copy it."),
                  );
                }}
              >
                Copy
              </Button>
            </div>
          )}

          {data.invitations.length > 0 && (
            <>
              <h3 className="font-medium">Pending invites</h3>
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
        <p className="text-muted-foreground">Only an owner or an admin can invite people.</p>
      )}
      {message && (
        <p role="status" className="text-muted-foreground">
          {message}
        </p>
      )}
    </section>
  );
}
