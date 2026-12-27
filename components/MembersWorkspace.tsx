"use client";

import { useCallback, useState } from "react";
import type { ActorVM, InvitationVM, MemberVM, Role } from "@/lib/types";
import { MembersTable } from "./MembersTable";
import { InvitePanel } from "./InvitePanel";
import { Toast } from "./Toast";

// 与服务端 lib/validation.ts 的 emailSchema 同一规则：前后端只有一把尺子。
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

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
    setPendingRole((p) => ({ ...p, [memberId]: role }));
    const res = await fetch(`/api/tenants/${tenantId}/members/${memberId}/role`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role }),
      credentials: "include",
    });
    if (!res.ok) {
      // 失败：回滚到服务端真相 + 给出可见原因（f6）。静默刷表格
      // 会让用户以为「改成功了又被退回」，把服务端 409 当成 UI 故障。
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      setRoleError(body?.message ?? "角色变更失败");
      setPendingRole({});
      await refreshMembers(filterRole);
      return;
    }
    setRoleError(null);
    setPendingRole({});
    await refreshMembers(filterRole);
  }

  async function onInvite(email: string, role: Role) {
    // 客户端先校验（正则与服务端 validation.ts 同源）：非法邮箱不发请求（f2）。
    if (!EMAIL_RE.test(email)) {
      setInviteError("邮箱格式不合法");
      return;
    }
    const res = await fetch(`/api/tenants/${tenantId}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, role }),
      credentials: "include",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      setInviteError(body?.message ?? "邀请发送失败");
      return;
    }
    setInviteError(null);
    const body = (await res.json()) as { token?: string | null };
    if (body.token) setLastLink(`/join?token=${body.token}`);
    await refreshInvitations();
  }

  function onCopy(link: string) {
    // 剪贴板写入本身没有反馈，必须给可见确认（f3）。
    void navigator.clipboard?.writeText(link);
    setToast("链接已复制");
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
