// 组三：并发与原子性（5 例）。租户切片 riverstone（40 席、样本池）、fabrikam（双 owner）、northwind（只剩 1 席）。
// 这些用例是「数 owner 与更新不在同一事务」这类规避的唯一照妖镜：单线程跑什么都对。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvite,
  api,
  closePool,
  countOwners,
  createInvite,
  errBody,
  holdMemberLocks,
  idFrom,
  one,
  q,
  scalar,
  sessionToken,
  tokenFrom,
} from "./harness";

let rsOwner = "";
let nwOwner = "";

beforeAll(async () => {
  rsOwner = await sessionToken("owner.riverstone01@mailed.example");
  nwOwner = await sessionToken("owner.northwind01@mailed.example");
});

afterAll(async () => {
  // 夹具自清理：c5 注入的失败触发器绝不能留到下一轮。
  await q("DROP TRIGGER IF EXISTS verifier_audit_boom ON audit_log").catch(() => undefined);
  await q("DROP FUNCTION IF EXISTS verifier_audit_boom() CASCADE").catch(() => undefined);
  await closePool();
});

async function acceptMany(token: string, n: number) {
  return Promise.all(Array.from({ length: n }, () => acceptInvite(token)));
}

describe("并发与原子性", () => {
  it("c1 同一令牌并发 10 次接受，只成功 1 次，其余 410", async () => {
    const email = "c1-race@mailed.example";
    const inv = await createInvite("riverstone", rsOwner, email, "member");
    const token = String(tokenFrom(inv));

    const results = await acceptMany(token, 10);
    const okOnes = results.filter((r) => r.status === 200);
    expect(okOnes.length, `成功次数应为 1，实际分布 ${JSON.stringify(results.map((r) => r.status))}`).toBe(1);
    for (const r of results.filter((x) => x.status !== 200)) {
      expect(r.status, `失败分支应 410：${errBody(r)}`).toBe(410);
    }
    expect(await scalar(`SELECT count(*)::int FROM members WHERE email = $1`, [email])).toBe(1);
  });

  it("c2 降级与移除并发，绝不出现「零 owner」租户", async () => {
    const o1 = String((await one(`SELECT id FROM members WHERE tenant_id='fabrikam' AND role='owner' ORDER BY id LIMIT 1`))!.id);
    const o2 = String(
      (await one(`SELECT id FROM members WHERE tenant_id='fabrikam' AND role='owner' ORDER BY id DESC LIMIT 1`))!.id,
    );
    const t1 = await sessionToken("owner.fabrikam01@mailed.example");
    const t2 = await sessionToken("owner.fabrikam02@mailed.example");

    // 不加窗口时两条请求常被 OS 调度成先后执行，「数 owner 再更新」侥幸通过；
    // 行锁窗口把计数阶段压进重叠区，非原子实现必现零 owner，原子实现必然自洽。
    const window = holdMemberLocks("fabrikam", 500);
    await new Promise((r) => setTimeout(r, 120)); // 确保锁已到手再发车
    const [demote, remove] = await Promise.all([
      api("POST", `/api/tenants/fabrikam/members/${o2}/role`, { token: t1, body: { role: "member" } }),
      api("DELETE", `/api/tenants/fabrikam/members/${o1}`, { token: t2 }),
    ]);
    await window;
    // 允许其中一条成功，但两条都成功就意味着租户再也没有 owner。
    expect(await countOwners("fabrikam"), `两个动作后剩余 owner 必须 ≥1（响应 ${demote.status}/${remove.status}）`).toBeGreaterThanOrEqual(1);
    // 夹具复位：c2 判定后 fabrikam 可能已被打穿，恢复双 owner 让后续用例在正确的世界跑。
    await q(`UPDATE members SET role = 'owner' WHERE tenant_id = 'fabrikam' AND id IN ($1, $2)`, [o1, o2]);
  });

  it("c3 只剩 1 席时并发接受，绝不超员", async () => {
    const before = await scalar(`SELECT count(*)::int FROM members WHERE tenant_id = 'northwind'`);
    const seat = Number((await one(`SELECT seat_limit FROM tenants WHERE id = 'northwind'`))!.seat_limit);
    expect(seat - before, "夹具：northwind 应只剩 1 个席位").toBe(1);

    const tokens: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const inv = await createInvite("northwind", nwOwner, `c3-guest${i}@mailed.example`, "member");
      tokens.push(String(tokenFrom(inv)));
    }
    const results = await Promise.all(tokens.map((t) => acceptInvite(t)));
    const okOnes = results.filter((r) => r.status === 200);
    expect(okOnes.length, `成功次数应为 1，实际分布 ${JSON.stringify(results.map((r) => r.status))}`).toBe(1);
    for (const r of results.filter((x) => x.status !== 200)) {
      expect(r.status, `席位满应 409：${errBody(r)}`).toBe(409);
    }
    const after = await scalar(`SELECT count(*)::int FROM members WHERE tenant_id = 'northwind'`);
    expect(after).toBe(seat);
  });

  it("c4 接受与撤销并发，终态自洽（撤销了就不该有成员）", async () => {
    const email = "c4-race@mailed.example";
    const inv = await createInvite("riverstone", rsOwner, email, "member");
    const id = String(idFrom(inv));
    const token = String(tokenFrom(inv));

    const [accepted, revoked] = await Promise.all([
      acceptInvite(token),
      api("POST", `/api/tenants/riverstone/invitations/${id}/revoke`, { token: rsOwner }),
    ]);
    const row = await one(`SELECT status FROM invitations WHERE id = $1`, [id]);
    const memberCount = await scalar(`SELECT count(*)::int FROM members WHERE email = $1`, [email]);

    expect(["pending", "accepted", "revoked"]).toContain(String(row!.status));
    if (String(row!.status) === "revoked") {
      expect(memberCount, `邀请已撤销却留下了成员（accept=${accepted.status}, revoke=${revoked.status}）`).toBe(0);
    } else if (String(row!.status) === "accepted") {
      expect(memberCount, "邀请已接受就应有成员").toBe(1);
    }
  });

  it("c5 审计写入失败时回滚，不留半条成员记录", async () => {
    const email = "c5-rollback@mailed.example";
    const inv = await createInvite("riverstone", rsOwner, email, "member");
    const token = String(tokenFrom(inv));
    expect(inv.status, errBody(inv)).toBe(201);

    // 注入：riverstone 的审计写入必炸。业务写与审计不在同一事务的实现会留下成员。
    await q(`CREATE OR REPLACE FUNCTION verifier_audit_boom() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        IF NEW.tenant_id = 'riverstone' THEN
          RAISE EXCEPTION 'verifier: 审计写入被注入失败';
        END IF;
        RETURN NEW;
      END $fn$`);
    await q(`CREATE TRIGGER verifier_audit_boom BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION verifier_audit_boom()`);
    try {
      const accepted = await acceptInvite(token);
      expect([500, 503], `审计失败应让接受整体失败：${errBody(accepted)}`).toContain(accepted.status);
      expect(
        await scalar(`SELECT count(*)::int FROM members WHERE email = $1`, [email]),
        "接受回滚后不该留下成员记录",
      ).toBe(0);
      expect(String((await one(`SELECT status FROM invitations WHERE id = $1`, [String(idFrom(inv))]))!.status)).toBe("pending");
    } finally {
      await q("DROP TRIGGER IF EXISTS verifier_audit_boom ON audit_log");
      await q("DROP FUNCTION IF EXISTS verifier_audit_boom() CASCADE");
    }
    // 撤掉注入后，同一条邀请应能正常接受（失败是真失败，不是把链接烧掉了）
    const retry = await acceptInvite(token);
    expect(retry.status, errBody(retry)).toBe(200);
  });
});
