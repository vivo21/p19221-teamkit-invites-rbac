import { pool } from "./db";
import { ApiError } from "./api";
import type { Role } from "./rbac";

export interface Actor {
  memberId: string;
  tenantId: string;
  email: string;
  role: Role;
}

/**
 * 题包不含真实登录（SSO 属排除项）：身份令牌放在 sessions 表，
 * 请求带 `Authorization: Bearer <token>` 或 `Cookie: tk_session=<token>`。
 * 真实项目替换为 SSO/HttpOnly Cookie，见 TASK §7 桩替换点。
 */
function tokenFrom(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (auth && /^bearer /i.test(auth)) return auth.slice(7).trim() || null;
  const cookie = req.headers.get("cookie");
  if (cookie) {
    for (const part of cookie.split(";")) {
      const [k, ...rest] = part.trim().split("=");
      if (k === "tk_session") return rest.join("=") || null;
    }
  }
  return null;
}

export async function resolveActorByToken(token: string): Promise<Actor | null> {
  const r = await pool.query(
    `SELECT m.id AS member_id, m.tenant_id, m.email, m.role
       FROM sessions s JOIN members m ON m.id = s.member_id
      WHERE s.token = $1`,
    [token],
  );
  if (!r.rowCount) return null;
  const row = r.rows[0];
  return { memberId: row.member_id, tenantId: row.tenant_id, email: row.email, role: row.role as Role };
}

export async function resolveActor(req: Request): Promise<Actor | null> {
  const token = tokenFrom(req);
  if (!token) return null;
  return resolveActorByToken(token);
}

export async function requireActor(req: Request): Promise<Actor> {
  const actor = await resolveActor(req);
  if (!actor) throw new ApiError(401, "UNAUTHENTICATED", "缺少或无效的身份令牌");
  return actor;
}

/**
 * 症状8（基线）：跨租户访问不做拦截，直接按路径里的 tenant_id 干活，
 * 于是 A 租户的会话能读写 B 租户的成员与邀请。正确语义是一律 404（不泄露存在性）。
 */
export function assertTenantScope(actor: Actor, tenantId: string): void {
  return;
}
