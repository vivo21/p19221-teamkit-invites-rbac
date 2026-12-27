/** 前后端共用的视图模型：客户端组件只依赖这里，不引入服务端模块。 */
export type Role = "owner" | "admin" | "member" | "viewer";

export interface MemberVM {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: Role;
  joinedAt: string;
}

export interface InvitationVM {
  id: string;
  tenantId: string;
  email: string;
  role: Role;
  status: "pending" | "accepted" | "revoked";
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  effective: "pending" | "expired" | "revoked" | "accepted";
}

export interface ActorVM {
  memberId: string;
  tenantId: string;
  email: string;
  role: Role;
}

export interface AuditVM {
  id: number;
  action: string;
  createdAt: string;
  actorEmail?: string | null;
  targetId?: string | null;
  targetType?: string | null;
  detail?: Record<string, unknown> | null;
}
