"use client";

import { useCallback, useState } from "react";
import type { ActorVM, InvitationVM, MemberVM, Role } from "@/lib/types";
import { MembersTable } from "./MembersTable";
import { InvitePanel } from "./InvitePanel";
import { Toast } from "./Toast";

interface Props {
  tenantId: string;
  actor: ActorVM | null;
  initialMembers: MemberVM[];
  initialInvitations: InvitationVM[];
}

export function MembersWorkspace({ tenantId, actor, initialMembers, initialInvitations }: Props) {
  const [members, setMembers] = useState<MemberVM[]>(initialMembers);
  const [invitations, setInvitations] = useState<InvitationVM[]>(initialInvitations);
  const [filterRole, setFilterRole] = useState("");
  const [pendingRole, setPendingRole] = useState<Record<string, string>>({});
  const [roleError, setRoleError] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [lastLink, setLastLink] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const refreshMembers = useCallback(
    async (role: string) => {
      const q = role ? `?role=${encodeURIComponent(role)}` : "";
      const res = await fetch(`/api/tenants/${tenantId}/members${q}`, { credentials: "include" });
      if (res.ok) setMembers(((await res.json()).members ?? []) as MemberVM[]);
    },
    [tenantId],
  );

  const refreshInvitations = useCallback(async () => {
    const res = await fetch(`/api/tenants/${tenantId}/invitations`, { credentials: "include" });
    if (res.ok) setInvitations(((await res.json()).invitations ?? []) as InvitationVM[]);
  }, [tenantId]);

  function onFilterChange(role: string) {
    setFilterRole(role);
    void refreshMembers(role);
  }

  async function onChangeRole(memberId: string, role: Role) {
    // 基线：失败时只把表格刷回服务端状态，不给任何错误提示（前端契约缺 role-change-error）。
    setPendingRole((p) => ({ ...p, [memberId]: role }));
    const res = await fetch(`/api/tenants/${tenantId}/members/${memberId}/role`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role }),
      credentials: "include",
    });
    if (!res.ok) {
      setPendingRole({});
      await refreshMembers(filterRole);
      return;
    }
    setPendingRole({});
    await refreshMembers(filterRole);
  }

  async function onInvite(email: string, role: Role) {
    // 基线：不做客户端邮箱校验，服务端 422 也不回显到 invite-error。
    const res = await fetch(`/api/tenants/${tenantId}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, role }),
      credentials: "include",
    });
    if (res.ok) {
      const body = (await res.json()) as { token?: string };
      if (body.token) setLastLink(`/join?token=${body.token}`);
      await refreshInvitations();
    }
  }

  function onCopy(link: string) {
    // 基线：只写剪贴板，不给用户任何「链接已复制」的确认（前端契约缺 copy-link-toast）。
    void navigator.clipboard?.writeText(link);
  }

  async function onRevoke(invitationId: string) {
    const res = await fetch(`/api/tenants/${tenantId}/invitations/${invitationId}/revoke`, {
      method: "POST",
      credentials: "include",
    });
    if (res.ok) await refreshInvitations();
  }

  const ownerCount = members.filter((m) => m.role === "owner").length;

  return (
    <div data-testid="workspace" data-tenant={tenantId}>
      <MembersTable
        actorRole={actor?.role ?? null}
        members={members}
        ownerCount={ownerCount}
        filterRole={filterRole}
        onFilterChange={onFilterChange}
        onChangeRole={onChangeRole}
        onRemove={(memberId) => {
          void fetch(`/api/tenants/${tenantId}/members/${memberId}`, {
            method: "DELETE",
            credentials: "include",
          }).then(() => refreshMembers(filterRole));
        }}
        pendingRole={pendingRole}
        roleError={roleError}
      />
      <InvitePanel
        actorRole={actor?.role ?? null}
        invitations={invitations}
        onInvite={onInvite}
        onRevoke={onRevoke}
        onCopy={onCopy}
        lastLink={lastLink}
        inviteError={inviteError}
      />
      {toast ? <Toast testid="copy-link-toast" text={toast} /> : null}
    </div>
  );
}
