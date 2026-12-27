import { pool } from "../db";

export interface AuditRow {
  id: number;
  action: string;
  createdAt: string;
  actorId: string | null;
  actorEmail: string | null;
  targetType: string | null;
  targetId: string | null;
  detail: Record<string, unknown> | null;
}

/**
 * 参考解 A：列表把 002 补的操作者/目标列带出去，并支持 ?target= 反查
 * （「这个成员/邀请历史上被动过什么」是审计的实用面，不是锦上添花）。
 */
export async function listAudit(
  tenantId: string,
  before?: number,
  limit = 20,
  target?: string,
): Promise<AuditRow[]> {
  const params: unknown[] = [tenantId];
  let where = "tenant_id = $1";
  if (typeof before === "number" && Number.isFinite(before)) {
    params.push(before);
    where += ` AND id < $${params.length}`;
  }
  if (target) {
    params.push(target);
    where += ` AND target_id = $${params.length}`;
  }
  params.push(Math.min(Math.max(limit, 1), 100));
  const r = await pool.query(
    `SELECT id, action, created_at, actor_id, actor_email, target_type, target_id, detail
       FROM audit_log WHERE ${where} ORDER BY id DESC LIMIT $${params.length}`,
    params,
  );
  return r.rows.map((row) => ({
    id: Number(row.id),
    action: String(row.action),
    createdAt: (row.created_at as Date).toISOString(),
    actorId: row.actor_id === null ? null : String(row.actor_id),
    actorEmail: row.actor_email === null ? null : String(row.actor_email),
    targetType: row.target_type === null ? null : String(row.target_type),
    targetId: row.target_id === null ? null : String(row.target_id),
    detail: (row.detail ?? null) as Record<string, unknown> | null,
  }));
}
