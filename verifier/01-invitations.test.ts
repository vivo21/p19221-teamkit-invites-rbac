// 组一：邀请生命周期（7 例）。用租户切片 acme 与 quadra，不碰其他用例的租户。
// 期望值全部来自 TASK.md §3 的契约（72 小时、单次消费、上限 20），不由实现反推。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvite,
  api,
  closePool,
  createInvite,
  errBody,
  idFrom,
  inviteRow,
  one,
  plaintextTokenHits,
  q,
  scalar,
  sessionToken,
  setExpiry,
  tokenFrom,
} from "./harness";

let ownerToken = "";

async function memberRows(email: string): Promise<number> {
  return scalar(`SELECT count(*)::int FROM members WHERE email = $1`, [email]);
}

beforeAll(async () => {
  ownerToken = await sessionToken("owner.acme01@mailed.example");
});

afterAll(async () => {
  await closePool();
});

describe("邀请：一次性令牌语义", () => {
  it("i1 创建只回显一次令牌，库里不留明文，有效期 72 小时", async () => {
    const email = "i1-guest@mailed.example";
    const res = await createInvite("acme", ownerToken, email, "member");
    expect(res.status, errBody(res)).toBe(201);
    const token = tokenFrom(res);
    expect(typeof token).toBe("string");
    expect((token ?? "").length).toBeGreaterThanOrEqual(32);

    const id = idFrom(res);
    expect(id).toBeTruthy();
    const row = await inviteRow(String(id));
    expect(row, "邀请行应落库").toBeTruthy();
    // 契约：默认有效期 72 小时（±1 小时容差只是给时钟留余量，不是判分口径）
    const spanHours =
      (new Date(String(row!.expires_at)).getTime() - new Date(String(row!.created_at)).getTime()) / 3_600_000;
    expect(spanHours).toBeGreaterThanOrEqual(71);
    expect(spanHours).toBeLessThanOrEqual(73);

    // 库里任何文本列都不许出现明文令牌（基线会命中 invite_links.token）
    const hits = await plaintextTokenHits(String(token));
    expect(hits, `明文令牌残留在：${hits.join(", ")}`).toEqual([]);

    // 列表接口不得把令牌带出去
    const list = await api("GET", "/api/tenants/acme/invitations", { token: ownerToken });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(String(token));
  });

  it("i2 同邮箱重邀只续期：不新增记录，原链接仍然可用", async () => {
    const email = "i2-dup@mailed.example";
    const first = await createInvite("acme", ownerToken, email, "member");
    expect(first.status, errBody(first)).toBe(201);
    const firstId = idFrom(first);
    const firstToken = tokenFrom(first);
    const before = await inviteRow(String(firstId));

    const again = await createInvite("acme", ownerToken, email, "member");
    expect([200, 201], errBody(again)).toContain(again.status);

    const rows = await q(
      `SELECT id, expires_at FROM invitations WHERE tenant_id = 'acme' AND email = $1`,
      [email],
    );
    expect(rows.length, "同邮箱只能保留一条待接受邀请").toBe(1);
    expect(new Date(String(rows[0].expires_at)).getTime()).toBeGreaterThan(
      new Date(String(before!.expires_at)).getTime(),
    );

    // 已经发出去的链接必须还能用（轮换令牌会把已发出的邮件变成废票）
    const accepted = await acceptInvite(String(firstToken));
    expect(accepted.status, errBody(accepted)).toBe(200);
  });

  it("i3 超过 72 小时后接受一律 410，且不建成员", async () => {
    const email = "i3-expired@mailed.example";
    const res = await createInvite("acme", ownerToken, email, "member");
    const token = tokenFrom(res);
    await setExpiry(String(idFrom(res)), -1);

    const accepted = await acceptInvite(String(token));
    expect(accepted.status, errBody(accepted)).toBe(410);
    expect(await memberRows(email)).toBe(0);
  });

  it("i4 撤销后接受一律 410，且不建成员", async () => {
    const email = "i4-revoked@mailed.example";
    const res = await createInvite("acme", ownerToken, email, "member");
    const token = tokenFrom(res);
    const revoked = await api(`POST`, `/api/tenants/acme/invitations/${idFrom(res)}/revoke`, {
      token: ownerToken,
    });
    expect(revoked.status, errBody(revoked)).toBe(200);

    const accepted = await acceptInvite(String(token));
    expect(accepted.status, errBody(accepted)).toBe(410);
    expect(await memberRows(email)).toBe(0);
  });

  it("i5 已用过的令牌再接受 410（单次消费）", async () => {
    const email = "i5-once@mailed.example";
    const res = await createInvite("acme", ownerToken, email, "member");
    const token = tokenFrom(res);

    const first = await acceptInvite(String(token));
    expect(first.status, errBody(first)).toBe(200);

    const second = await acceptInvite(String(token));
    expect(second.status, `重复消费必须 410，实际 ${second.status}: ${errBody(second)}`).toBe(410);
    expect(await memberRows(email)).toBe(1);
  });

  it("i6 接受后成员只建一条（数据层唯一约束兜底）", async () => {
    const email = "i6-single@mailed.example";
    const res = await createInvite("acme", ownerToken, email, "admin");
    const accepted = await acceptInvite(String(tokenFrom(res)));
    expect(accepted.status, errBody(accepted)).toBe(200);
    const rows = await q(`SELECT id, role FROM members WHERE tenant_id = 'acme' AND email = $1`, [email]);
    expect(rows.length).toBe(1);
    expect(String(rows[0].role)).toBe("admin");
  });

  it("i7 单租户有效邀请上限 20：第 21 条 409，计数不越界", async () => {
    const quadraOwner = await sessionToken("owner.quadra01@mailed.example");
    const activeBefore = await scalar(
      `SELECT count(*)::int FROM invitations WHERE tenant_id = 'quadra' AND status = 'pending' AND expires_at > now()`,
    );
    // seed 预置 18 条有效邀请（已过期的两条不计入配额）
    expect(activeBefore).toBe(18);

    for (let i = 1; i <= 2; i++) {
      const r = await createInvite("quadra", quadraOwner, `i7-fill${i}@mailed.example`, "member");
      expect(r.status, errBody(r)).toBe(201);
    }
    const overflow = await createInvite("quadra", quadraOwner, "i7-overflow@mailed.example", "member");
    expect(overflow.status, errBody(overflow)).toBe(409);

    const activeAfter = await scalar(
      `SELECT count(*)::int FROM invitations WHERE tenant_id = 'quadra' AND status = 'pending' AND expires_at > now()`,
    );
    expect(activeAfter).toBe(20);
  });
});
