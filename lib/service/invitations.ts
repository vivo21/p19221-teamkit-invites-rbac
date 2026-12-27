import { pool } from "../db";
import { ApiError, newId } from "../api";
import { logAudit } from "../audit";
import { INVITE_TTL_HOURS, now } from "../clock";
import { hashToken, newToken } from "../tokens";
import { sendInviteEmail } from "../mail";
import { requireAction } from "../rbac";
import type { Actor } from "../session";
import type { InvitationVM, Role } from "../types";

/** 单租户同时有效的邀请上限（题面要求，基线没实现）。 */
export const MAX_ACTIVE_INVITES = 20;

/** 服务层视图模型直接复用前端契约类型，避免两侧字段漂移。 */
export type InvitationRow = InvitationVM;

function displayNameFrom(email: string): string {
  const local = email.split("@")[0] ?? email;
  return local.replace(/[._-]+/g, " ").trim() || email;
}

export async function listInvitations(tenantId: string): Promise<InvitationRow[]> {
  const r = await pool.query(
    `SELECT id, tenant_id, email, role, status, created_at, expires_at, accepted_at
       FROM invitations WHERE tenant_id = $1 ORDER BY created_at DESC, id`,
    [tenantId],
  );
  // 症状2（基线）：列表不判过期，expires_at 只当普通字段带回去，
  // 所以「过期但未接受」的邀请在前端仍是 pending、撤销按钮也照旧可点。
  return r.rows.map((row) => {
    const expiresAt = row.expires_at as Date;
    const effective = String(row.status);
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      email: String(row.email),
      role: String(row.role) as Role,
      status: String(row.status) as InvitationVM["status"],
      createdAt: (row.created_at as Date).toISOString(),
      expiresAt: expiresAt.toISOString(),
      acceptedAt: row.accepted_at ? (row.accepted_at as Date).toISOString() : null,
      effective: effective as InvitationVM["effective"],
    };
  });
}

export async function createInvitation(
  tenantId: string,
  body: { email: string; role: string },
  actor: Actor,
): Promise<{ id: string; token: string; email: string; role: string; expiresAt: string }> {
  requireAction(actor.role, "invitation.create");
  const token = newToken();
  const id = newId("inv");
  const expiresAt = new Date(now().getTime() + INVITE_TTL_HOURS * 3600_000);
  // 症状2（基线）：不查同邮箱是否已有待接受邀请，重复邀请直接再插一条；
  // 因为 001 里有「同租户同邮箱 pending 唯一」的部分索引，第二次请求会撞约束变成 500，
  // 而不是题目要的「只更新有效期」。
  // 症状7（基线）：也不检查活跃邀请上限 MAX_ACTIVE_INVITES。
  await pool.query(
    `INSERT INTO invitations (id, tenant_id, email, role, token_hash, status, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7)`,
    [id, tenantId, body.email, body.role, hashToken(token), actor.memberId, expiresAt],
  );
  // 症状1（基线）：明文令牌另存 legacy 表，接受时按明文反查——库里因此留着明文。
  await pool.query(`INSERT INTO invite_links (invitation_id, token) VALUES ($1, $2)`, [id, token]);
  sendInviteEmail(body.email, `/join?token=${token}`);
  await logAudit(tenantId, "invitation.create");
  return { id, token, email: body.email, role: body.role, expiresAt: expiresAt.toISOString() };
}

export async function acceptInvitation(token: string): Promise<{
  memberId: string;
  tenantId: string;
  email: string;
  role: string;
}> {
  // 症状1（基线）：按明文令牌反查 legacy 表。
  const link = await pool.query(
    `SELECT i.id, i.tenant_id, i.email, i.role, i.status, i.expires_at
       FROM invite_links l JOIN invitations i ON i.id = l.invitation_id
      WHERE l.token = $1`,
    [token],
  );
  if (!link.rowCount) throw new ApiError(410, "INVITE_INVALID", "邀请链接无效");
  const inv = link.rows[0];
  // 症状2（基线）：不看 status 与 expires_at —— 已撤销、已过期、已用过的链接都能再接受。
  // 症状5（基线）：席位是「先查后插」，两个并发接受可以同时看到剩 1 席，结果超员。
  const tenant = await pool.query(`SELECT seat_limit FROM tenants WHERE id = $1`, [inv.tenant_id]);
  if (!tenant.rowCount) throw new ApiError(404, "TENANT_NOT_FOUND", "租户不存在");
  const used = await pool.query(
    `SELECT count(*)::int AS n FROM members WHERE tenant_id = $1`,
    [inv.tenant_id],
  );
  if (Number(used.rows[0].n) >= Number(tenant.rows[0].seat_limit)) {
    throw new ApiError(409, "SEATS_FULL", "席位已满");
  }
  const memberId = newId("mem");
  const inserted = await pool.query(
    `INSERT INTO members (id, tenant_id, email, display_name, role)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, email) DO NOTHING
     RETURNING id`,
    [memberId, inv.tenant_id, inv.email, displayNameFrom(inv.email), inv.role],
  );
  const finalId = inserted.rowCount
    ? String(inserted.rows[0].id)
    : String(
        (
          await pool.query(`SELECT id FROM members WHERE tenant_id = $1 AND email = $2`, [
            inv.tenant_id,
            inv.email,
          ])
        ).rows[0].id,
      );
  // 症状1（基线）：只记 accepted_at，不把 status 置为 accepted，链接因此可以被无限次重复使用。
  await pool.query(`UPDATE invitations SET accepted_at = now() WHERE id = $1`, [inv.id]);
  await logAudit(String(inv.tenant_id), "invitation.accept");
  return {
    memberId: finalId,
    tenantId: String(inv.tenant_id),
    email: String(inv.email),
    role: String(inv.role),
  };
}

export async function revokeInvitation(tenantId: string, invitationId: string, actor: Actor): Promise<void> {
  requireAction(actor.role, "invitation.revoke");
  // 症状8（基线）：不校验这条邀请属于路径里的租户。
  const r = await pool.query(
    `UPDATE invitations SET status = 'revoked' WHERE id = $1 AND status = 'pending' RETURNING id`,
    [invitationId],
  );
  if (!r.rowCount) throw new ApiError(404, "INVITATION_NOT_FOUND", "邀请不存在或已不可撤销");
  await logAudit(tenantId, "invitation.revoke");
}
