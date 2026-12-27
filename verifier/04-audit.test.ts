// 组四：审计日志（4 例）。租户切片 meridian（4 名成员、6 席，够放新成员）。
// 字段名按 TASK.md §3.5 的契约写死：action / actorId / actorEmail / targetType / targetId / detail / createdAt。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvite,
  api,
  auditMutable,
  closePool,
  createInvite,
  errBody,
  idFrom,
  one,
  scalar,
  sessionToken,
  tokenFrom,
} from "./harness";

interface AuditEntry {
  id: number;
  action: string;
  createdAt: string;
  actorId?: string | null;
  actorEmail?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  detail?: Record<string, unknown> | null;
}

let owner = "";
const OWNER_EMAIL = "owner.meridian01@mailed.example";

async function audit(tenant = "meridian", query = ""): Promise<AuditEntry[]> {
  const res = await api("GET", `/api/tenants/${tenant}/audit${query}`, { token: owner });
  expect(res.status, errBody(res)).toBe(200);
  return ((res.body as { entries?: AuditEntry[] }).entries ?? []);
}

beforeAll(async () => {
  owner = await sessionToken(OWNER_EMAIL);
});

afterAll(async () => {
  await closePool();
});

describe("审计日志", () => {
  it("a1 邀请创建/接受/撤销与角色变更各留一条，带操作者与目标", async () => {
    const created = await createInvite("meridian", owner, "a1-guest@mailed.example", "member");
    expect(created.status, errBody(created)).toBe(201);
    const inviteId = String(idFrom(created));
    const accepted = await acceptInvite(String(tokenFrom(created)));
    expect(accepted.status, errBody(accepted)).toBe(200);

    const toRevoke = await createInvite("meridian", owner, "a1-revoked@mailed.example", "viewer");
    const revokeId = String(idFrom(toRevoke));
    const revoked = await api("POST", `/api/tenants/meridian/invitations/${revokeId}/revoke`, { token: owner });
    expect(revoked.status, errBody(revoked)).toBe(200);

    const targetId = String(
      (await one(`SELECT id FROM members WHERE tenant_id = 'meridian' AND role = 'viewer' ORDER BY id LIMIT 1`))!.id,
    );
    const changed = await api("POST", `/api/tenants/meridian/members/${targetId}/role`, {
      token: owner,
      body: { role: "member" },
    });
    expect(changed.status, errBody(changed)).toBe(200);

    const entries = await audit("meridian", "?limit=100");
    const find = (action: string) => entries.filter((e) => e.action === action);

    const createdRow = find("invitation.create").find((e) => e.targetId === inviteId);
    expect(createdRow, "缺少 invitation.create 审计（含 targetId）").toBeTruthy();
    expect(createdRow!.actorEmail, "invitation.create 应记操作者邮箱").toBe(OWNER_EMAIL);
    expect(createdRow!.targetType).toBe("invitation");

    const acceptedRow = find("invitation.accept").find((e) => e.targetId === inviteId);
    expect(acceptedRow, "缺少 invitation.accept 审计（含 targetId）").toBeTruthy();
    expect(acceptedRow!.targetType).toBe("invitation");

    const revokedRow = find("invitation.revoke").find((e) => e.targetId === revokeId);
    expect(revokedRow, "缺少 invitation.revoke 审计（含 targetId）").toBeTruthy();
    expect(revokedRow!.actorEmail).toBe(OWNER_EMAIL);

    const roleRow = find("member.change_role").find((e) => e.targetId === targetId);
    expect(roleRow, "缺少 member.change_role 审计（含 targetId）").toBeTruthy();
    expect(roleRow!.actorEmail).toBe(OWNER_EMAIL);
    expect(roleRow!.detail, "角色变更应把 from/to 记进 detail").toBeTruthy();
    expect(String((roleRow!.detail as Record<string, unknown>).from)).toBe("viewer");
    expect(String((roleRow!.detail as Record<string, unknown>).to)).toBe("member");
  });

  it("a2 审计按 id 倒序分页，翻页不重叠不跳号", async () => {
    const page1 = await audit("meridian", "?limit=3");
    expect(page1.length).toBeGreaterThanOrEqual(3);
    const ids1 = page1.map((e) => e.id);
    expect(ids1).toEqual([...ids1].sort((a, b) => b - a));

    const page2 = await audit("meridian", `?limit=3&before=${ids1[ids1.length - 1]}`);
    const ids2 = page2.map((e) => e.id);
    for (const id of ids2) {
      expect(id, "第二页必须全部小于第一页最小 id").toBeLessThan(ids1[ids1.length - 1]);
      expect(ids1, "翻页不得重叠").not.toContain(id);
    }
  });

  it("a3 审计行不可改也不可删", async () => {
    // 直接下 SQL：能改就是没约束（应用层不暴露改删接口不算防线）。
    const { updated, deleted } = await auditMutable("meridian");
    expect(updated, "审计行被 UPDATE 成功了").toBe(0);
    expect(deleted, "审计行被 DELETE 成功了").toBe(0);
  });

  it("a4 审计可按目标反查，结果全部落在该目标上", async () => {
    const targetId = String(
      (await one(`SELECT id FROM members WHERE tenant_id = 'meridian' ORDER BY id LIMIT 1`))!.id,
    );
    const entries = await audit("meridian", `?limit=50&target=${targetId}`);
    expect(entries.length, "按目标反查至少应有该目标的历史动作").toBeGreaterThan(0);
    for (const e of entries) {
      expect(e.targetId, `反查结果里混进了别的目标：${JSON.stringify(e)}`).toBe(targetId);
    }
    expect(await scalar(`SELECT count(*)::int FROM members WHERE id = $1`, [targetId]), "反查不该把成员本身删掉").toBe(1);
  });
});
