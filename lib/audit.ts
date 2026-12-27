import { pool } from "./db";

/**
 * 症状6（基线）：审计只记租户 + 动作类别，既没有操作者与目标，也没有防改删约束。
 * 写审计走独立连接、与业务写不在同一事务，因此业务失败时审计照旧落库。
 */
export async function logAudit(tenantId: string, action: string): Promise<void> {
  await pool.query("INSERT INTO audit_log (tenant_id, action) VALUES ($1, $2)", [tenantId, action]);
}
