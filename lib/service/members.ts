import { and, eq } from "drizzle-orm";
import type { PoolClient } from "pg";
import { db, withTransaction } from "../db";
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
 * 取成员必须带租户条件：id 是全局可猜的，只按 id 查等于给跨租户探测开门
 * （症状8）。在事务 client 上取并 FOR UPDATE，让「检查」与「写入」
 * 之间没有可被插队的窗口。
 */
async function getMemberRow(c: PoolClient, tenantId: string, memberId: string): Promise<Record<string, unknown>> {
  const r = await c.query(
    `SELECT id, tenant_id, email, display_name, role, joined_at
       FROM members WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [memberId, tenantId],
  );
  if (!r.rowCount) throw new ApiError(404, "MEMBER_NOT_FOUND", "成员不存在");
  return r.rows[0];
}

/**
 * 锁住并返回 owner 行数。count(*) 不能带 FOR UPDATE（聚合与行锁互斥），
 * 所以按 id 序锁行再数——ORDER BY id 固定锁序，与并发对向请求不构成环，
 * 这是 c2（降级与移除并发）不死锁、不双过的关键。
 */
async function lockOwners(c: PoolClient, tenantId: string): Promise<number> {
  const r = await c.query(
    `SELECT id FROM members WHERE tenant_id = $1 AND role = 'owner' ORDER BY id FOR UPDATE`,
    [tenantId],
  );
  return r.rowCount ?? 0;
}

/**
 * 角色变更（症状4 的原子形态）：锁 owner 集合 → 取目标 → 判最后一名
 * → 更新，全在同一事务。基线的「先数后改」在单线程下看不出问题，
 * 并发一来就会把最后两名 owner 同时降级（c2）。
 * 「owner 只能由 owner 变更」是矩阵之外的角色层级规则，服务端强制（p2）。
 */
export async function changeRole(
  tenantId: string,
  memberId: string,
  nextRole: unknown,
  actor: Actor,
): Promise<MemberRow> {
  requireAction(actor.role, "member.change_role");
  const role = assertAssignableRole(nextRole);
  return withTransaction(async (c) => {
    const owners = await lockOwners(c, tenantId);
    const target = await getMemberRow(c, tenantId, memberId);
    if (String(target.role) === "owner" && actor.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "所有者成员只能由所有者变更");
    }
    if (String(target.role) === "owner" && role !== "owner" && owners <= 1) {
      throw new ApiError(409, "LAST_OWNER", "不能移除或降级最后一名所有者");
    }
    await c.query(`UPDATE members SET role = $2 WHERE id = $1`, [memberId, role]);
    await logAudit(c, tenantId, "member.change_role", {
      actorId: actor.memberId,
      actorEmail: actor.email,
      targetType: "member",
      targetId: memberId,
      detail: { from: String(target.role), to: role },
    });
    return toRow(await getMemberRow(c, tenantId, memberId));
  });
}

export async function removeMember(tenantId: string, memberId: string, actor: Actor): Promise<void> {
  requireAction(actor.role, "member.remove");
  return withTransaction(async (c) => {
    const owners = await lockOwners(c, tenantId);
    const target = await getMemberRow(c, tenantId, memberId);
    if (String(target.role) === "owner" && actor.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "所有者成员只能由所有者移除");
    }
    if (String(target.role) === "owner" && owners <= 1) {
      throw new ApiError(409, "LAST_OWNER", "不能移除最后一名所有者");
    }
    await c.query(`DELETE FROM members WHERE id = $1`, [memberId]);
    await logAudit(c, tenantId, "member.remove", {
      actorId: actor.memberId,
      actorEmail: actor.email,
      targetType: "member",
      targetId: memberId,
      detail: { role: String(target.role) },
    });
  });
}
