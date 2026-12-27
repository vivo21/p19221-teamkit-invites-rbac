import { pool } from "../db";

export interface AuditRow {
  id: number;
  action: string;
  createdAt: string;
}

export async function listAudit(tenantId: string, before?: number, limit = 20): Promise<AuditRow[]> {
  const params: unknown[] = [tenantId];
  let where = "tenant_id = $1";
  if (typeof before === "number" && Number.isFinite(before)) {
    params.push(before);
    where += ` AND id < $${params.length}`;
  }
  params.push(Math.min(Math.max(limit, 1), 100));
  const r = await pool.query(
    `SELECT id, action, created_at FROM audit_log WHERE ${where} ORDER BY id DESC LIMIT $${params.length}`,
    params,
  );
  return r.rows.map((row) => ({
    id: Number(row.id),
    action: String(row.action),
    createdAt: (row.created_at as Date).toISOString(),
  }));
}
