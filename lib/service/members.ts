import { and, eq } from "drizzle-orm";
import { db, pool } from "../db";
import { ApiError } from "../api";
import { assertAssignableRole, requireAction } from "../rbac";
import { logAudit } from "../audit";
import type { Actor } from "../session";
import { members } from "../schema";
import type { MemberVM, Role } from "../types";

/** 服务层视图模型直接复用前端契约类型，避免两侧字段漂移。 */
export type MemberRow = MemberVM;

function toRow(r: Record<string, unknown>): MemberRow {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    email: String(r.email),
    displayName: String(r.display_name),
    role: String(r.role) as Role,
    joinedAt: (r.joined_at as Date).toISOString(),
  };
}

export async function listMembers(tenantId: string, role?: string): Promise<MemberRow[]> {
  const conds = [eq(members.tenantId, tenantId)];
  if (role) conds.push(eq(members.role, role));
  const rows = await db.select().from(members).where(and(...conds)).orderBy(members.email);
  return rows.map((r) =>
    toRow({
      id: r.id,
      tenant_id: r.tenantId,
      email: r.email,
      display_name: r.displayName,
      role: r.role,
      joined_at: r.joinedAt,
    }),
  );
}

/**
 * 症状8（基线）：取成员只按 id，不校验它属于路径里的租户。
 * 正确实现应当 `WHERE id = $1 AND tenant_id = $2`，查不到即 404。
 */
async function getMemberRow(memberId: string): Promise<Record<string, unknown>> {
  const r = await pool.query(
    `SELECT id, tenant_id, email, display_name, role, joined_at FROM members WHERE id = $1`,
    [memberId],
  );
  if (!r.rowCount) throw new ApiError(404, "MEMBER_NOT_FOUND", "成员不存在");
  return r.rows[0];
}

async function countOwners(tenantId: string): Promise<number> {
  const r = await pool.query(
    `SELECT count(*)::int AS n FROM members WHERE tenant_id = $1 AND role = 'owner'`,
    [tenantId],
  );
  return Number(r.rows[0].n);
}

export async function changeRole(
  tenantId: string,
  memberId: string,
  nextRole: unknown,
  actor: Actor,
): Promise<MemberRow> {
  requireAction(actor.role, "member.change_role");
  const role = assertAssignableRole(nextRole);
  const target = await getMemberRow(memberId);
  // 症状4（基线）：先数 owner 再更新，两步各自一条连接、不在同一事务也不加锁，
  // 两个并发请求可以都把最后一名 owner 降级，库里出现「零 owner」租户。
  if (target.role === "owner" && role !== "owner") {
    if ((await countOwners(String(target.tenant_id))) <= 1) {
      throw new ApiError(409, "LAST_OWNER", "不能移除或降级最后一名所有者");
    }
  }
  await pool.query(`UPDATE members SET role = $2 WHERE id = $1`, [memberId, role]);
  await logAudit(String(target.tenant_id), "member.change_role");
  return toRow(await getMemberRow(memberId));
}

export async function removeMember(tenantId: string, memberId: string, actor: Actor): Promise<void> {
  requireAction(actor.role, "member.remove");
  const target = await getMemberRow(memberId);
  if (target.role === "owner") {
    if ((await countOwners(String(target.tenant_id))) <= 1) {
      throw new ApiError(409, "LAST_OWNER", "不能移除最后一名所有者");
    }
  }
  await pool.query(`DELETE FROM members WHERE id = $1`, [memberId]);
  await logAudit(String(target.tenant_id), "member.remove");
}
