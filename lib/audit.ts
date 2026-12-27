import type { PoolClient } from "pg";

export interface AuditFields {
  actorId?: string | null;
  actorEmail?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  detail?: Record<string, unknown> | null;
}

/**
 * 参考解 A：审计必须走「和业务写同一个事务」的 client——
 * 业务回滚时审计不能留下，审计失败时业务必须整体失败（c5 的判定点）。
 * 基线用独立连接写审计，正是把这条因果链剪断了。
 */
export async function logAudit(
  client: PoolClient,
  tenantId: string,
  action: string,
  fields: AuditFields = {},
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (tenant_id, action, actor_id, actor_email, target_type, target_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      tenantId,
      action,
      fields.actorId ?? null,
      fields.actorEmail ?? null,
      fields.targetType ?? null,
      fields.targetId ?? null,
      fields.detail === undefined || fields.detail === null ? null : JSON.stringify(fields.detail),
    ],
  );
}
