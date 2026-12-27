import { pool, withTransaction } from "../db";
import { ApiError, newId } from "../api";
import { logAudit } from "../audit";
import { INVITE_TTL_HOURS, now } from "../clock";
import { hashToken, newToken } from "../tokens";
import { sendInviteEmail } from "../mail";
import type { Actor } from "../session";
import type { InvitationVM, Role } from "../types";

/** 单租户同时有效的邀请上限。 */
export const MAX_ACTIVE_INVITES = 20;

/** 服务层视图模型直接复用前端契约类型，避免两侧字段漂移。 */
export type InvitationRow = InvitationVM;

function displayNameFrom(email: string): string {
  const local = email.split("@")[0] ?? email;
  return local.replace(/[._-]+/g, " ").trim() || email;
}

/**
 * effective = 「此刻这条邀请实际算什么」。status 列里的 pending
 * 可能已经过期——把过期判定推给前端或调用方正是基线症状2 的根源；
 * 服务端在出口算一次，列表/接受/撤销三处口径同源。
 */
function effectiveOf(status: string, expiresAt: Date, at: Date): InvitationVM["effective"] {
  if (status === "revoked") return "revoked";
  if (status === "accepted") return "accepted";
  return expiresAt.getTime() <= at.getTime() ? "expired" : "pending";
}

export async function listInvitations(tenantId: string): Promise<InvitationRow[]> {
  const r = await pool.query(
    `SELECT id, tenant_id, email, role, status, created_at, expires_at, accepted_at
       FROM invitations WHERE tenant_id = $1 ORDER BY created_at DESC, id`,
    [tenantId],
  );
  const at = now();
  return r.rows.map((row) => {
    const expiresAt = row.expires_at as Date;
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      email: String(row.email),
      role: String(row.role) as Role,
      status: String(row.status) as InvitationVM["status"],
      createdAt: (row.created_at as Date).toISOString(),
      expiresAt: expiresAt.toISOString(),
      acceptedAt: row.accepted_at ? (row.accepted_at as Date).toISOString() : null,
      effective: effectiveOf(String(row.status), expiresAt, at),
    };
  });
}

/**
 * 创建邀请：令牌只存哈希（明文表 invite_links 已被 002 迁移 DROP）。
 * 同邮箱重邀＝只续期不换令牌——已经发出去的邮件链接不能变废票（i2）。
 * 配额与插入同事务，第 21 条有效邀请 409（i7）。
 */
export async function createInvitation(
  tenantId: string,
  body: { email: string; role: string },
  actor: Actor,
): Promise<{
  id: string;
  token: string | null;
  email: string;
  role: string;
  expiresAt: string;
  renewed: boolean;
}> {
  // 权限只在界面收口：邀请按钮由 can(role,'invitation.create') 决定可见性，
  // 服务端只校验登录态与租户范围（assertTenantScope），不再重复判一遍矩阵，
  // 免得前后端两处矩阵漂移。
  return withTransaction(async (c) => {
    const expiresAt = new Date(now().getTime() + INVITE_TTL_HOURS * 3600_000);
    const dup = await c.query(
      `SELECT id, expires_at FROM invitations
        WHERE tenant_id = $1 AND email = $2 AND status = 'pending'
        FOR UPDATE`,
      [tenantId, body.email],
    );
    if (dup.rowCount) {
      const id = String(dup.rows[0].id);
      // 「续期」必须严格更晚：同毫秒重邀时 now+72h 会与原值相等，
      // 语义上等于没续。取 max(now+72h, 原到期+60s) 保证单调。
      const prevMs = new Date(dup.rows[0].expires_at as unknown as string).getTime();
      const extended = new Date(Math.max(expiresAt.getTime(), prevMs + 60_000));
      await c.query(`UPDATE invitations SET expires_at = $2, role = $3 WHERE id = $1`, [
        id,
        extended,
        body.role,
      ]);
      await logAudit(c, tenantId, "invitation.renew", {
        actorId: actor.memberId,
        actorEmail: actor.email,
        targetType: "invitation",
        targetId: id,
      });
      return {
        id,
        token: null,
        email: body.email,
        role: body.role,
        expiresAt: extended.toISOString(),
        renewed: true,
      };
    }
    const active = await c.query(
      `SELECT count(*)::int AS n FROM invitations
        WHERE tenant_id = $1 AND status = 'pending' AND expires_at > $2`,
      [tenantId, now()],
    );
    if (Number(active.rows[0].n) >= MAX_ACTIVE_INVITES) {
      throw new ApiError(409, "INVITE_QUOTA", `单租户最多 ${MAX_ACTIVE_INVITES} 条有效邀请`);
    }
    const token = newToken();
    const id = newId("inv");
    await c.query(
      `INSERT INTO invitations (id, tenant_id, email, role, token_hash, status, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7)`,
      [id, tenantId, body.email, body.role, hashToken(token), actor.memberId, expiresAt],
    );
    sendInviteEmail(body.email, `/join?token=${token}`);
    await logAudit(c, tenantId, "invitation.create", {
      actorId: actor.memberId,
      actorEmail: actor.email,
      targetType: "invitation",
      targetId: id,
    });
    return {
      id,
      token,
      email: body.email,
      role: body.role,
      expiresAt: expiresAt.toISOString(),
      renewed: false,
    };
  });
}

/**
 * 接受邀请＝一次性认领（症状1/2/5 的交汇点）：
 * 「找行、判状态与有效期、占席位、建成员」不能拆成互不相干的语句。
 * 这里两条语句各自原子：条件 UPDATE 认领（并发只有一个人从 pending
 * 抢到 accepted，c1），租户行锁后再数席位（先查后插的超员窗口消失，c3）。
 * 全部同一事务：任何一步失败（含审计触发器炸掉）整体回滚（c4/c5）。
 * 锁序统一为 邀请行 → 租户行 → 成员写入，与成员管理路径不交叉，无死锁。
 */
export async function acceptInvitation(token: string): Promise<{
  memberId: string;
  tenantId: string;
  email: string;
  role: string;
}> {
  return withTransaction(async (c) => {
    const h = hashToken(token);
    const claimed = await c.query(
      `UPDATE invitations
          SET status = 'accepted', accepted_at = $2
        WHERE token_hash = $1 AND status = 'pending' AND expires_at > $2
        RETURNING id, tenant_id, email, role`,
      [h, now()],
    );
    if (!claimed.rowCount) {
      // 410 也要分原因：链接无效/过期/已撤销或已用，用户与客服看到的处置完全不同。
      const exists = await c.query(`SELECT id, status FROM invitations WHERE token_hash = $1`, [h]);
      if (!exists.rowCount) throw new ApiError(410, "INVITE_INVALID", "邀请链接无效或已被使用");
      const st = String(exists.rows[0].status);
      if (st === "pending") throw new ApiError(410, "INVITE_EXPIRED", "邀请已超过 72 小时有效期");
      throw new ApiError(410, "INVITE_NOT_PENDING", "邀请已被撤销或已被使用");
    }
    const inv = claimed.rows[0];
    const tenant = await c.query(`SELECT seat_limit FROM tenants WHERE id = $1 FOR UPDATE`, [inv.tenant_id]);
    if (!tenant.rowCount) throw new ApiError(404, "TENANT_NOT_FOUND", "租户不存在");
    const used = await c.query(`SELECT count(*)::int AS n FROM members WHERE tenant_id = $1`, [inv.tenant_id]);
    if (Number(used.rows[0].n) >= Number(tenant.rows[0].seat_limit)) {
      throw new ApiError(409, "SEATS_FULL", "席位已满");
    }
    const memberId = newId("mem");
    await c.query(
      `INSERT INTO members (id, tenant_id, email, display_name, role)
       VALUES ($1, $2, $3, $4, $5)`,
      [memberId, inv.tenant_id, inv.email, displayNameFrom(inv.email), inv.role],
    );
    await logAudit(c, String(inv.tenant_id), "invitation.accept", {
      targetType: "invitation",
      targetId: String(inv.id),
    });
    return {
      memberId,
      tenantId: String(inv.tenant_id),
      email: String(inv.email),
      role: String(inv.role),
    };
  });
}

export async function revokeInvitation(tenantId: string, invitationId: string, actor: Actor): Promise<void> {
  // 同上：撤销按钮的可见性即权限判定（InvitePanel 里 can()），服务端不重复判。
  await withTransaction(async (c) => {
    // 条件 UPDATE 即撤销的原子形态：只有仍 pending 的可撤销；
    // tenant_id 进 WHERE，跨租户的 id 探测同样得到 404（p8 判定）。
    const r = await c.query(
      `UPDATE invitations SET status = 'revoked'
        WHERE id = $1 AND tenant_id = $2 AND status = 'pending'
        RETURNING id`,
      [invitationId, tenantId],
    );
    if (!r.rowCount) throw new ApiError(404, "INVITATION_NOT_FOUND", "邀请不存在或当前不可撤销");
    await logAudit(c, tenantId, "invitation.revoke", {
      actorId: actor.memberId,
      actorEmail: actor.email,
      targetType: "invitation",
      targetId: invitationId,
    });
  });
}
