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

/**
 * 参考解 B：这份矩阵只给浏览器侧决定按钮可见性（components 会 import 它，
 * 所以本模块绝不能 import pg——服务端权威判定在 lib/policy.ts，查库）。
 * 它与 role_permissions 表同源（TASK §3.4）；两边漂移由 p7 矩阵用例抓到。
 */
const MATRIX: Record<Role, readonly Action[]> = {
  owner: ACTIONS,
  admin: ["member.list", "audit.list", "invitation.create", "invitation.revoke", "member.change_role", "member.remove"],
  member: ["member.list", "audit.list"],
  viewer: ["member.list", "audit.list"],
};

export function can(role: Role, action: Action): boolean {
  return MATRIX[role].includes(action);
}

/** 角色升级/降级的字面量校验：邀请不得授予 owner。 */
export function assertAssignableRole(value: unknown): Role {
  if (typeof value !== "string" || !ROLES.includes(value as Role)) {
    throw new ApiError(422, "BAD_ROLE", "role 必须是 owner/admin/member/viewer 之一");
  }
  return value as Role;
}
