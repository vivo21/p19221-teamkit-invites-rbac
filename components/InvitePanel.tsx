"use client";

import { useState } from "react";
import type { InvitationVM, Role } from "@/lib/types";
import { can } from "@/lib/rbac";
import { EmptyState } from "./EmptyState";

/** effective → 展示文案。文案是契约（f4 断言「已过期」），改词必须连测试一起改。 */
const EFFECTIVE_LABEL: Record<string, string> = {
  pending: "待接受",
  expired: "已过期",
  revoked: "已撤销",
  accepted: "已接受",
};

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
  // 前端可见性与服务端矩阵一致：owner 与 admin 都能邀请（f7）。
  // 隐藏只是体验，真正的门在 lib/rbac.requireAction——两边都必须有。
  const mayInvite = actorRole === "owner" || actorRole === "admin";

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
            {/* 展示的是服务端算出的 effective（「此刻实际算什么」）：
                过期未撤销的行显示「已过期」，且不再提供撤销入口（f4）。 */}
            <span>{inv.email}</span>
            <span data-testid={`invitation-status-${inv.id}`}>{EFFECTIVE_LABEL[inv.effective] ?? inv.effective}</span>
            {inv.effective === "pending" && mayInvite ? (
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
