"use client";

import { useState } from "react";
import type { InvitationVM, Role } from "@/lib/types";
import { can } from "@/lib/rbac";
import { EmptyState } from "./EmptyState";

interface Props {
  actorRole: Role | null;
  invitations: InvitationVM[];
  onInvite: (email: string, role: Role) => Promise<void>;
  onRevoke: (invitationId: string) => void;
  onCopy: (link: string) => void;
  lastLink: string | null;
  inviteError: string | null;
}

export function InvitePanel({
  actorRole,
  invitations,
  onInvite,
  onRevoke,
  onCopy,
  lastLink,
  inviteError,
}: Props) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  // 症状3（基线）：这里只把按钮对 viewer 藏起来，member 依然看得到、点得动，
  // 而服务端根本不校验（见 lib/rbac.requireAction），所以越权写请求会成功。
  const mayInvite = actorRole === "owner";

  async function submit() {
    await onInvite(email, role);
  }

  return (
    <section className="invites">
      {mayInvite ? (
        <button type="button" data-testid="invite-open" onClick={() => setOpen(true)}>
          邀请成员
        </button>
      ) : null}
      {lastLink ? (
        <div className="invite-link">
          <code data-testid="invite-token">{lastLink}</code>
          <button type="button" data-testid="copy-link" onClick={() => onCopy(lastLink)}>
            复制链接
          </button>
        </div>
      ) : null}
      <ul data-testid="invitation-list">
        {invitations.map((inv) => (
          <li key={inv.id} data-testid={`invitation-row-${inv.id}`} data-effective={inv.effective}>
            {/* 症状2（基线）：展示只看原始 status，不看服务端算出的 effective，
                所以「过期但未撤销」的邀请在前端仍是可点的 pending。 */}
            <span>{inv.email}</span>
            <span data-testid={`invitation-status-${inv.id}`}>{inv.status}</span>
            {inv.status === "pending" && mayInvite ? (
              <button type="button" data-testid={`revoke-invite-${inv.id}`} onClick={() => onRevoke(inv.id)}>
                撤销
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {invitations.length === 0 ? <EmptyState testid="invites-empty" text="暂无邀请" /> : null}
      {open ? (
        <div data-testid="invite-modal" className="modal">
          <label htmlFor="invite-email">邮箱</label>
          <input
            id="invite-email"
            data-testid="invite-email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <label htmlFor="invite-role">角色</label>
          <select id="invite-role" data-testid="invite-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="admin">admin</option>
            <option value="member">member</option>
            <option value="viewer">viewer</option>
          </select>
          {inviteError ? <p data-testid="invite-error">{inviteError}</p> : null}
          <button type="button" data-testid="invite-submit" onClick={submit}>
            发送邀请
          </button>
        </div>
      ) : null}
    </section>
  );
}
