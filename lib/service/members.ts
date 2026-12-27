import { and, eq } from "drizzle-orm";
import type { PoolClient } from "pg";
import { db, pool, withTransaction } from "../db";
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
 * owner 计数走连接池、放在事务开始之前：只读语句不进写事务，
 * 事务持锁时间越短，锁等待与死锁概率越低——这是短事务的通用实践。
 * 写路径本身仍然是原子的（条件取行 + FOR UPDATE + 单条 UPDATE）。
 */
async function countOwners(tenantId: string): Promise<number> {
  const r = await pool.query(
    `SELECT count(*)::int AS n FROM members WHERE tenant_id = $1 AND role = 'owner'`,
    [tenantId],
  );
  return Number(r.rows[0].n);
}

/**
 * 角色变更：先在事务外数 owner（短事务），再进事务取行、判最后一名、更新。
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
  const owners = await countOwners(tenantId);
  return withTransaction(async (c) => {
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
  const owners = await countOwners(tenantId);
  return withTransaction(async (c) => {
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
