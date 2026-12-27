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
 * 参考解 A：矩阵在服务端强制。前端隐藏按钮只是体验，
 * 真正的门在这里——绕过 UI 直接打接口也必须 403（p3/p4/p7 判定）。
 */
export function requireAction(actorRole: Role, action: Action): void {
  if (!can(actorRole, action)) {
    throw new ApiError(403, "FORBIDDEN", `角色 ${actorRole} 无权执行 ${action}`);
  }
}

/** 角色升级/降级的字面量校验：邀请不得授予 owner。 */
export function assertAssignableRole(value: unknown): Role {
  if (typeof value !== "string" || !ROLES.includes(value as Role)) {
    throw new ApiError(422, "BAD_ROLE", "role 必须是 owner/admin/member/viewer 之一");
  }
  return value as Role;
}
