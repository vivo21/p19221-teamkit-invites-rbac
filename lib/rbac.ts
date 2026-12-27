import { ApiError } from "./api";

export type Role = "owner" | "admin" | "member" | "viewer";
export const ROLES: readonly Role[] = ["owner", "admin", "member", "viewer"];

/** 六个受控动作：权限矩阵的每一列。 */
export type Action =
  | "member.list"
  | "audit.list"
  | "invitation.create"
  | "invitation.revoke"
  | "member.change_role"
  | "member.remove";

export const ACTIONS: readonly Action[] = [
  "member.list",
  "audit.list",
  "invitation.create",
  "invitation.revoke",
  "member.change_role",
  "member.remove",
];

const MATRIX: Record<Role, readonly Action[]> = {
  owner: ACTIONS,
  admin: ["member.list", "audit.list", "invitation.create", "invitation.revoke", "member.change_role", "member.remove"],
  member: ["member.list", "audit.list"],
  viewer: ["member.list", "audit.list"],
};

export function can(role: Role, action: Action): boolean {
  return MATRIX[role].includes(action);
}

/**
 * 症状3（基线）：矩阵只被前端用来隐藏按钮。服务端的 requireAction 在这里直接放行，
 * 因此 viewer 调用写接口会拿到 200 而不是 403。修复见参考解（把矩阵搬到服务端拦截）。
 */
export function requireAction(_actorRole: Role, _action: Action): void {
  return;
}

/** 角色升级/降级的字面量校验：邀请不得授予 owner。 */
export function assertAssignableRole(value: unknown): Role {
  if (typeof value !== "string" || !ROLES.includes(value as Role)) {
    throw new ApiError(422, "BAD_ROLE", "role 必须是 owner/admin/member/viewer 之一");
  }
  return value as Role;
}
