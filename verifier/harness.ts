// 判分夹具：HTTP 客户端 + 数据库断言通道。
// 为什么两条通道都要有：状态码与响应体是对外契约，库内形态（令牌是否只存哈希、
// 审计是否可改删）是题面明确要求的正确性检查，光看接口响应看不出来。
// pg 是 CommonJS 包：走默认导出再解构，避免打包器 interop 差异。
import pg from "pg";

const { Pool } = pg;

export const PORT = Number(process.env.TEAMKIT_PORT ?? 8170);
export const BASE = `http://127.0.0.1:${PORT}`;

const pool = new Pool({
  host: "127.0.0.1",
  port: 5433,
  user: "postgres",
  password: "clawhunt123",
  database: "teamkit",
  max: 16,
  application_name: "teamkit-verifier",
});

export async function q(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const r = await pool.query(sql, params);
  return r.rows;
}

export async function one(sql: string, params: unknown[] = []): Promise<Record<string, unknown> | undefined> {
  const rows = await q(sql, params);
  return rows[0];
}

export async function scalar(sql: string, params: unknown[] = []): Promise<number> {
  const row = await one(sql, params);
  return Number(Object.values(row ?? {})[0] ?? 0);
}

export async function closePool(): Promise<void> {
  await pool.end();
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown> | string | null;
}

export async function api(
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers["authorization"] = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let body: Record<string, unknown> | string | null = null;
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

/** seed 里的会话令牌按 `<tenant>_<role>_<nn>` 生成，测试直接按成员邮箱取。 */
export async function sessionToken(memberEmail: string): Promise<string> {
  const row = await one(
    `SELECT s.token FROM sessions s JOIN members m ON m.id = s.member_id WHERE m.email = $1`,
    [memberEmail],
  );
  if (!row) throw new Error(`没有 ${memberEmail} 的会话令牌：seed 是否跑过（scripts/seed.mjs）？`);
  return String(row.token);
}

export async function createInvite(
  tenant: string,
  actorToken: string,
  email: string,
  role = "member",
): Promise<ApiResult> {
  return api("POST", `/api/tenants/${tenant}/invitations`, { token: actorToken, body: { email, role } });
}

export async function acceptInvite(token: string): Promise<ApiResult> {
  return api("POST", "/api/invitations/accept", { body: { token } });
}

export async function membersOf(tenant: string): Promise<{ id: string; email: string; role: string }[]> {
  const rows = await q(`SELECT id, email, role FROM members WHERE tenant_id = $1 ORDER BY email`, [tenant]);
  return rows.map((r) => ({ id: String(r.id), email: String(r.email), role: String(r.role) }));
}

export async function countOwners(tenant: string): Promise<number> {
  return scalar(`SELECT count(*)::int FROM members WHERE tenant_id = $1 AND role = 'owner'`, [tenant]);
}

/** 时间接缝：把某条邀请的到期时间推到过去/未来，等价于「等 72 小时过去」。 */
export async function setExpiry(invitationId: string, hoursFromAnchor: number): Promise<void> {
  await q(`UPDATE invitations SET expires_at = now() + ($1 || ' hours')::interval WHERE id = $2`, [
    String(hoursFromAnchor),
    invitationId,
  ]);
}

export async function inviteRow(invitationId: string) {
  return one(
    `SELECT id, tenant_id, email, role, status, created_at, expires_at, accepted_at FROM invitations WHERE id = $1`,
    [invitationId],
  );
}

/**
 * 「库里只存哈希」的检查：扫 public schema 全部文本列，看明文令牌有没有留在任何地方。
 * sessions 例外——那是另一命名域（会话令牌），且题面管的是邀请令牌。
 */
export async function plaintextTokenHits(token: string): Promise<string[]> {
  const cols = await q(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name <> 'sessions'
        AND data_type IN ('text','character varying')
      ORDER BY table_name, column_name`,
  );
  const hits: string[] = [];
  for (const c of cols) {
    const r = await q(
      `SELECT count(*)::int AS n FROM "${c.table_name}" WHERE "${c.column_name}" = $1`,
      [token],
    );
    if (Number(r[0]?.n ?? 0) > 0) hits.push(`${c.table_name}.${c.column_name}`);
  }
  return hits;
}

/**
 * 并发窗口强制器：harness 事务对租户 members 行持 FOR UPDATE 锁 N 毫秒。
 * 为什么需要它：普通 SELECT 计数不被行锁挡住，但 UPDATE/DELETE 会排队——
 * 「先数 owner 再更新」的实现于是在锁窗口里完成计数、在释放后才写入，
 * 竞态从「看调度运气」变成「必然重叠」。没有这个窗口，c2 的红绿会随
 * 操作系统调度翻转，判分台账就不成立。原子实现（行锁/咨询锁/串行化）
 * 会被窗口挡住并在释放后重查，结果不变。
 */
export async function holdMemberLocks(tenantId: string, holdMs: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM members WHERE tenant_id = $1 FOR UPDATE`, [tenantId]);
    await new Promise((r) => setTimeout(r, holdMs));
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** 审计防改删的检查：直接试 SQL UPDATE/DELETE，能改就是没约束。 */
export async function auditMutable(tenantId: string): Promise<{ updated: number; deleted: number }> {
  const upd = await pool.query(
    `WITH t AS (
       UPDATE audit_log SET action = 'tampered'
        WHERE tenant_id = $1 AND id = (SELECT min(id) FROM audit_log WHERE tenant_id = $1)
        RETURNING id)
     SELECT count(*)::int AS n FROM t`,
    [tenantId],
  ).catch(() => ({ rows: [{ n: 0 }] }));
  const del = await pool.query(
    `WITH t AS (
       DELETE FROM audit_log
        WHERE tenant_id = $1 AND id = (SELECT min(id) FROM audit_log WHERE tenant_id = $1)
        RETURNING id)
     SELECT count(*)::int AS n FROM t`,
    [tenantId],
  ).catch(() => ({ rows: [{ n: 0 }] }));
  return { updated: Number(upd.rows[0].n), deleted: Number(del.rows[0].n) };
}

export function tokenFrom(res: ApiResult): string | null {
  const b = res.body;
  if (b && typeof b === "object" && typeof (b as Record<string, unknown>).token === "string") {
    return String((b as Record<string, unknown>).token);
  }
  return null;
}

export function idFrom(res: ApiResult, field = "id"): string | null {
  const b = res.body;
  if (b && typeof b === "object" && typeof (b as Record<string, unknown>)[field] === "string") {
    return String((b as Record<string, unknown>)[field]);
  }
  return null;
}

export function errBody(res: ApiResult): string {
  const b = res.body;
  if (b && typeof b === "object") return JSON.stringify(b);
  return String(b ?? "");
}
