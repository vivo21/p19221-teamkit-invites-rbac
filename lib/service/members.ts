import { and, eq } from "drizzle-orm";
import type { PoolClient } from "pg";
import { db, withTransaction } from "../db";
import { ApiError } from "../api";
import { assertAssignableRole } from "../rbac";
import { requireAction } from "../policy";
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
 * 取成员必须带租户条件：只按 id 查等于给跨租户探测开门（症状8）。
 * 参考解 B 在这里不做 FOR UPDATE——owner 集合的互斥靠下面的咨询锁，
 * 读到的就是「本事务拿到咨询锁之后」的最新状态（READ COMMITTED 下
 * 每条语句一个新快照，锁后再读必然看到并发者的已提交结果）。
 */
async function getMemberRow(c: PoolClient, tenantId: string, memberId: string): Promise<Record<string, unknown>> {
  const r = await c.query(
    `SELECT id, tenant_id, email, display_name, role, joined_at
       FROM members WHERE id = $1 AND tenant_id = $2`,
    [memberId, tenantId],
  );
  if (!r.rowCount) throw new ApiError(404, "MEMBER_NOT_FOUND", "成员不存在");
  return r.rows[0];
}

/**
 * 参考解 B 的互斥手段：租户级咨询锁（transaction-scoped advisory lock）。
 * 与 A 解的「ORDER BY id FOR UPDATE 锁住 owner 行集」刻意不同——
 * 不锁任何一行，读快照也不被行锁挡住，因此 c2 里 harness 用行锁制造的重叠窗口
 * 对 B 无效；互斥发生在「进入判定之前」：同一租户的改角色/移除全部串行，
 * 计数必然是上一个事务提交后的计数。锁随事务自动释放，不会漏放。
 * 锁序约定：owners → seats（见 removeMember），任何路径不得反序，避免成环。
 */
async function lockOwnerScope(c: PoolClient, tenantId: string): Promise<void> {
  await c.query(`SELECT pg_advisory_xact_lock(hashtext('teamkit_owners'), hashtext($1))`, [tenantId]);
}

async function countOwners(c: PoolClient, tenantId: string): Promise<number> {
  const r = await c.query(`SELECT count(*)::int AS n FROM members WHERE tenant_id = $1 AND role = 'owner'`, [
    tenantId,
  ]);
  return Number(r.rows[0].n);
}

/**
 * 角色变更（症状4 的原子形态）：先拿租户咨询锁，再数 owner、再更新——
 * 「数」与「改」之间不再有可被插队的窗口（c2）。
 * 「owner 只能由 owner 变更」是权限矩阵之外的角色层级规则，必须服务端强制：
 * 矩阵只说 admin 有 member.change_role，不说明他能不能碰 owner（p2）。
 */
export async function changeRole(
  tenantId: string,
  memberId: string,
  nextRole: unknown,
  actor: Actor,
): Promise<MemberRow> {
  await requireAction(actor.role, "member.change_role");
  const role = assertAssignableRole(nextRole);
  return withTransaction(async (c) => {
    await lockOwnerScope(c, tenantId);
    const target = await getMemberRow(c, tenantId, memberId);
    if (String(target.role) === "owner" && actor.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "所有者成员只能由所有者变更");
    }
    if (String(target.role) === "owner" && role !== "owner" && (await countOwners(c, tenantId)) <= 1) {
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
  await requireAction(actor.role, "member.remove");
  return withTransaction(async (c) => {
    await lockOwnerScope(c, tenantId);
    // 移除会释放席位，因此同样进 seats 咨询锁：与接受邀请共用一把锁，
    // 「数席位」与「插入成员」不会被并发移除插队。锁序 owners→seats 固定。
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('teamkit_seats'), hashtext($1))`, [tenantId]);
    const target = await getMemberRow(c, tenantId, memberId);
    if (String(target.role) === "owner" && actor.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "所有者成员只能由所有者移除");
    }
    if (String(target.role) === "owner" && (await countOwners(c, tenantId)) <= 1) {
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
