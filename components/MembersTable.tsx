"use client";

import type { MemberVM, Role } from "@/lib/types";
import { can } from "@/lib/rbac";
import { EmptyState } from "./EmptyState";

const ROLE_OPTIONS: Role[] = ["owner", "admin", "member", "viewer"];

interface Props {
  actorRole: Role | null;
  members: MemberVM[];
  ownerCount: number;
  filterRole: string;
  onFilterChange: (role: string) => void;
  onChangeRole: (memberId: string, role: Role) => void;
  onRemove: (memberId: string) => void;
  pendingRole: Record<string, string>;
  roleError: string | null;
}

export function MembersTable({
  actorRole,
  members,
  ownerCount,
  filterRole,
  onFilterChange,
  onChangeRole,
  onRemove,
  pendingRole,
  roleError,
}: Props) {
  const mayChangeRole = actorRole ? can(actorRole, "member.change_role") : false;
  const mayRemove = actorRole ? can(actorRole, "member.remove") : false;
  return (
    <section className="members">
      <label htmlFor="role-filter">角色筛选</label>
      <select
        id="role-filter"
        data-testid="role-filter"
        value={filterRole}
        onChange={(e) => onFilterChange(e.target.value)}
      >
        <option value="">全部</option>
        {ROLE_OPTIONS.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </select>
      {roleError ? <p data-testid="role-change-error">{roleError}</p> : null}
      <table data-testid="members-table">
        <thead>
          <tr>
            <th>成员</th>
            <th>邮箱</th>
            <th>角色</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => {
            const isLastOwner = m.role === "owner" && ownerCount <= 1;
            const value = pendingRole[m.id] ?? m.role;
            return (
              <tr key={m.id} data-testid={`member-row-${m.email}`}>
                <td>{m.displayName}</td>
                <td>{m.email}</td>
                <td>
                  {mayChangeRole ? (
                    <select
                      id={`role-select-${m.id}`}
                      data-testid={`role-select-${m.id}`}
                      value={value}
                      // 只剩一名 owner 时不给降级入口（f5）：服务端有 409 兜底，
                      // 但把注定失败的操作摆在那里是 UI 的失职。
                      disabled={isLastOwner}
                      onChange={(e) => onChangeRole(m.id, e.target.value as Role)}
                    >
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span data-testid={`role-static-${m.id}`}>{m.role}</span>
                  )}
                </td>
                <td>
                  {mayRemove ? (
                    <button
                      type="button"
                      data-testid={`remove-member-${m.id}`}
                      onClick={() => onRemove(m.id)}
                    >
                      移除
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {members.length === 0 ? <EmptyState testid="members-empty" text="该团队还没有成员" /> : null}
    </section>
  );
}
