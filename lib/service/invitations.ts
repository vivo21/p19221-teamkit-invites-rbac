import { pool, withTransaction } from "../db";
import { ApiError, newId } from "../api";
import { logAudit } from "../audit";
import { INVITE_TTL_HOURS, now } from "../clock";
import { hashToken, newToken } from "../tokens";
import { sendInviteEmail } from "../mail";
import { requireAction } from "../policy";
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

/** effective=「此刻这条邀请实际算什么」；服务端出口统一计算，前端不做推断。 */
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
 * 参考解 B 的重邀语义：不先 SELECT 再 UPDATE，而是一条 upsert 直接踩 001
 * 就存在的部分唯一索引 (tenant_id,email) WHERE status='pending'：
 * 冲突即续期，GREATEST 保证「续期严格更晚」，令牌不换（i2）。
 * 新建路径在同事务里复查配额，越线即回滚——「先插后查」把配额判定与写入
 * 压进同一个原子单元，与 A 解的 SELECT…FOR UPDATE 是不同锁型、同一契约。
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
  await requireAction(actor.role, "invitation.create");
  return withTransaction(async (c) => {
    const token = newToken();
    const id = newId("inv");
    const expiresAt = new Date(now().getTime() + INVITE_TTL_HOURS * 3600_000);
    const up = await c.query(
      `INSERT INTO invitations (id, tenant_id, email, role, token_hash, status, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7)
       ON CONFLICT (tenant_id, email) WHERE status = 'pending'
       DO UPDATE SET
         expires_at = GREATEST(excluded.expires_at, invitations.expires_at + interval '60 seconds'),
         role = excluded.role
       RETURNING id, (xmax = 0) AS inserted, expires_at`,
      [id, tenantId, body.email, body.role, hashToken(token), actor.memberId, expiresAt],
    );
    const row = up.rows[0];
    const inserted = Boolean(row.inserted);
    const storedExpiresAt = new Date(row.expires_at as unknown as string);

    if (inserted) {
      const active = await c.query(
        `SELECT count(*)::int AS n FROM invitations
          WHERE tenant_id = $1 AND status = 'pending' AND expires_at > $2`,
        [tenantId, now()],
      );
      if (Number(active.rows[0].n) > MAX_ACTIVE_INVITES) {
        throw new ApiError(409, "INVITE_QUOTA", `单租户最多 ${MAX_ACTIVE_INVITES} 条有效邀请`);
      }
      sendInviteEmail(body.email, `/join?token=${token}`);
    }
    await logAudit(c, tenantId, inserted ? "invitation.create" : "invitation.renew", {
      actorId: actor.memberId,
      actorEmail: actor.email,
      targetType: "invitation",
      targetId: String(row.id),
    });
    return {
      id: String(row.id),
      // 令牌只在「新建」时回显一次；续期沿用旧令牌，库里没有明文可回显。
      token: inserted ? token : null,
      email: body.email,
      role: body.role,
      expiresAt: storedExpiresAt.toISOString(),
      renewed: !inserted,
    };
  });
}

/**
 * 接受＝条件 UPDATE 认领：单语句原子把 pending 抢成 accepted，
 * 并发接受只有一个人赢（c1）。席位占用用咨询锁而非表行锁：
 * pg_advisory_xact_lock 按租户串行化「接受」，不锁 tenants 的任何行——
 * 与 A 解锁型刻意不同，效果必须一致（c3/c4）。
 * 业务写与审计同事务：审计炸掉整体回滚（c5）。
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
      const exists = await c.query(`SELECT id, status FROM invitations WHERE token_hash = $1`, [h]);
      if (!exists.rowCount) throw new ApiError(410, "INVITE_INVALID", "邀请链接无效或已被使用");
      const st = String(exists.rows[0].status);
      if (st === "pending") throw new ApiError(410, "INVITE_EXPIRED", "邀请已超过 72 小时有效期");
      throw new ApiError(410, "INVITE_NOT_PENDING", "邀请已被撤销或已被使用");
    }
    const inv = claimed.rows[0];
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('teamkit_seats'), hashtext($1))`, [
      inv.tenant_id,
    ]);
    const tenant = await c.query(`SELECT seat_limit FROM tenants WHERE id = $1`, [inv.tenant_id]);
    if (!tenant.rowCount) throw new ApiError(404, "TENANT_NOT_FOUND", "租户不存在");
    const used = await c.query(`SELECT count(*)::int AS n FROM members WHERE tenant_id = $1`, [
      inv.tenant_id,
    ]);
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
  await requireAction(actor.role, "invitation.revoke");
  await withTransaction(async (c) => {
    // 条件 UPDATE 即撤销的原子形态；tenant_id 进 WHERE，
    // 跨租户的 id 探测同样 404（p8）。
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
