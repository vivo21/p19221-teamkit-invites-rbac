import { pool } from "./db";
import { ApiError } from "./api";
import type { Action, Role } from "./rbac";

/**
 * 参考解 B 的服务端权限门：判定不读代码常量，查 role_permissions 策略表
 * （迁移 002 装载，与 TASK §3.4 矩阵同源）。改某角色的授权＝数据变更，
 * 不必发版；库里也能直接「SELECT * FROM role_permissions」盘点授权面。
 * 缓存 30s：每请求路径上的读；权限变更最迟 30s 生效，是可写进运维手册的语义。
 */
let cache: { at: number; rows: Set<string> } | null = null;
const CACHE_MS = 30_000;

async function policyRows(): Promise<Set<string>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.rows;
  const r = await pool.query(`SELECT role, action FROM role_permissions`);
  const set = new Set<string>(r.rows.map((row) => `${row.role}\u0000${row.action}`));
  cache = { at: Date.now(), rows: set };
  return set;
}

export async function requireAction(actorRole: Role, action: Action): Promise<void> {
  const rows = await policyRows();
  if (!rows.has(`${actorRole}\u0000${action}`)) {
    throw new ApiError(403, "FORBIDDEN", `角色 ${actorRole} 无权执行 ${action}`);
  }
}
