// 组二：角色与权限（8 例）。租户切片 orion（四角色齐备）与 inkworks（单 owner）。
// 权限矩阵在测试里写成字面量（TASK.md §3.4 的表），不 import 实现的 lib/rbac，
// 否则就是「实现自证」，换一套实现就测不出来了。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvite,
  api,
  closePool,
  countOwners,
  createInvite,
  errBody,
  idFrom,
  one,
  q,
  scalar,
  sessionToken,
  tokenFrom,
} from "./harness";

type Role = "owner" | "admin" | "member" | "viewer";
type Action =
  | "member.list"
  | "audit.list"
  | "invitation.create"
  | "invitation.revoke"
  | "member.change_role"
  | "member.remove";

const EXPECTED: Record<Role, Record<Action, boolean>> = {
  owner: {
    "member.list": true,
    "audit.list": true,
    "invitation.create": true,
    "invitation.revoke": true,
    "member.change_role": true,
    "member.remove": true,
  },
  admin: {
    "member.list": true,
    "audit.list": true,
    "invitation.create": true,
    "invitation.revoke": true,
    "member.change_role": true,
    "member.remove": true,
  },
  member: {
    "member.list": true,
    "audit.list": true,
    "invitation.create": false,
    "invitation.revoke": false,
    "member.change_role": false,
    "member.remove": false,
  },
  viewer: {
    "member.list": true,
    "audit.list": true,
    "invitation.create": false,
    "invitation.revoke": false,
    "member.change_role": false,
    "member.remove": false,
  },
};

const tokens: Record<Role, string> = { owner: "", admin: "", member: "", viewer: "" };
let probeId = ""; // 角色变更的靶子成员
let seq = 0;

async function acceptNewMember(email: string): Promise<string> {
  const inv = await createInvite("orion", tokens.owner, email, "member");
  const accepted = await acceptInvite(String(tokenFrom(inv)));
  const b = accepted.body as { memberId?: string } | null;
  return String(b?.memberId ?? "");
}

beforeAll(async () => {
  tokens.owner = await sessionToken("owner.orion01@mailed.example");
  tokens.admin = await sessionToken("admin.orion02@mailed.example");
  tokens.member = await sessionToken("member.orion03@mailed.example");
  tokens.viewer = await sessionToken("viewer.orion04@mailed.example");
  probeId = await acceptNewMember("probe-orion@mailed.example");
  expect(probeId, "夹具：orion 里应先建出靶子成员").toBeTruthy();
});

afterAll(async () => {
  await q(`DELETE FROM members WHERE tenant_id = 'orion' AND email LIKE 'probe-orion%'`);
  await q(`DELETE FROM members WHERE tenant_id = 'orion' AND email LIKE 'mx-del-%'`);
  await closePool();
});

describe("权限矩阵与服务端校验", () => {
  it("p1 owner 可以变更任意角色", async () => {
    for (const role of ["admin", "viewer", "member"] as const) {
      const res = await api("POST", `/api/tenants/orion/members/${probeId}/role`, {
        token: tokens.owner,
        body: { role },
      });
      expect(res.status, `${role}: ${errBody(res)}`).toBe(200);
      expect(String((res.body as { role?: string }).role)).toBe(role);
    }
  });

  it("p2 admin 不能改动 owner（403），且 owner 角色保持不变", async () => {
    const ownerId = String(
      (await one(`SELECT id FROM members WHERE tenant_id = 'orion' AND role = 'owner'`))!.id,
    );
    try {
      const res = await api("POST", `/api/tenants/orion/members/${ownerId}/role`, {
        token: tokens.admin,
        body: { role: "member" },
      });
      expect(res.status, `admin 改 owner 应 403，实际 ${errBody(res)}`).toBe(403);
      const row = await one(`SELECT role FROM members WHERE id = $1`, [ownerId]);
      expect(String(row!.role)).toBe("owner");
    } finally {
      // 万一实现放行了，夹具必须复位，否则后面的用例全在错的世界上跑。
      await q(`UPDATE members SET role = 'owner' WHERE id = $1`, [ownerId]);
    }
  });

  it("p3 member 不能创建邀请（403），库里不留痕", async () => {
    const email = "p3-nope@mailed.example";
    const res = await createInvite("orion", tokens.member, email, "member");
    expect(res.status, errBody(res)).toBe(403);
    expect(await scalar(`SELECT count(*)::int FROM invitations WHERE email = $1`, [email])).toBe(0);
  });

  it("p4 viewer 的所有写操作都 403，且不产生任何副作用", async () => {
    const inviteEmail = "p4-guest@mailed.example";
    const created = await createInvite("orion", tokens.viewer, inviteEmail, "member");
    expect(created.status, errBody(created)).toBe(403);
    expect(await scalar(`SELECT count(*)::int FROM invitations WHERE email = $1`, [inviteEmail])).toBe(0);

    const role = await api("POST", `/api/tenants/orion/members/${probeId}/role`, {
      token: tokens.viewer,
      body: { role: "admin" },
    });
    expect(role.status, errBody(role)).toBe(403);
    const before = await one(`SELECT role FROM members WHERE id = $1`, [probeId]);
    expect(String(before!.role)).not.toBe("admin");

    const removed = await api("DELETE", `/api/tenants/orion/members/${probeId}`, { token: tokens.viewer });
    expect(removed.status, errBody(removed)).toBe(403);
    expect(await scalar(`SELECT count(*)::int FROM members WHERE id = $1`, [probeId])).toBe(1);

    const pending = await createInvite("orion", tokens.owner, `p4-rev-${++seq}@mailed.example`, "member");
    const revoked = await api("POST", `/api/tenants/orion/invitations/${idFrom(pending)}/revoke`, {
      token: tokens.viewer,
    });
    expect(revoked.status, errBody(revoked)).toBe(403);
    const invRow = await one(`SELECT status FROM invitations WHERE id = $1`, [idFrom(pending)]);
    expect(String(invRow!.status)).toBe("pending");
  });

  it("p5 最后一名 owner 降级 409，库里仍是 owner", async () => {
    const inkOwner = await sessionToken("owner.inkworks01@mailed.example");
    const selfId = String(
      (await one(`SELECT id FROM members WHERE tenant_id = 'inkworks' AND role = 'owner'`))!.id,
    );
    const res = await api("POST", `/api/tenants/inkworks/members/${selfId}/role`, {
      token: inkOwner,
      body: { role: "member" },
    });
    expect(res.status, errBody(res)).toBe(409);
    expect(await countOwners("inkworks")).toBe(1);
  });

  it("p6 最后一名 owner 移除 409，成员仍在", async () => {
    const inkOwner = await sessionToken("owner.inkworks01@mailed.example");
    const selfId = String(
      (await one(`SELECT id FROM members WHERE tenant_id = 'inkworks' AND role = 'owner'`))!.id,
    );
    const res = await api("DELETE", `/api/tenants/inkworks/members/${selfId}`, { token: inkOwner });
    expect(res.status, errBody(res)).toBe(409);
    expect(await scalar(`SELECT count(*)::int FROM members WHERE id = $1`, [selfId])).toBe(1);
  });

  it("p7 4 角色 × 6 动作矩阵逐格成立", async () => {
    const roles: Role[] = ["owner", "admin", "member", "viewer"];
    for (const role of roles) {
      const token = tokens[role];
      const allowed = EXPECTED[role];

      const list = await api("GET", "/api/tenants/orion/members", { token });
      expect(list.status, `${role} member.list`).toBe(allowed["member.list"] ? 200 : 403);

      const audit = await api("GET", "/api/tenants/orion/audit", { token });
      expect(audit.status, `${role} audit.list`).toBe(allowed["audit.list"] ? 200 : 403);

      const invEmail = `mx-inv-${role}-${++seq}@mailed.example`;
      const inv = await createInvite("orion", token, invEmail, "member");
      expect(inv.status, `${role} invitation.create`).toBe(allowed["invitation.create"] ? 201 : 403);
      expect(await scalar(`SELECT count(*)::int FROM invitations WHERE email = $1`, [invEmail])).toBe(
        allowed["invitation.create"] ? 1 : 0,
      );

      // 撤销需要一个由 owner 预先建出的待接受邀请
      const revTarget = idFrom(await createInvite("orion", tokens.owner, `mx-rev-${role}-${seq}@mailed.example`, "member"));
      const revoke = await api("POST", `/api/tenants/orion/invitations/${revTarget}/revoke`, { token });
      expect(revoke.status, `${role} invitation.revoke`).toBe(allowed["invitation.revoke"] ? 200 : 403);
      const revRow = await one(`SELECT status FROM invitations WHERE id = $1`, [revTarget]);
      expect(String(revRow!.status)).toBe(allowed["invitation.revoke"] ? "revoked" : "pending");

      // 角色变更打在共享靶子上：允许的角色变更后必须落库，不允许的必须与变更前一模一样
      const roleBefore = String((await one(`SELECT role FROM members WHERE id = $1`, [probeId]))!.role);
      const nextRole = roleBefore === "admin" ? "viewer" : "admin";
      const change = await api("POST", `/api/tenants/orion/members/${probeId}/role`, {
        token,
        body: { role: nextRole },
      });
      expect(change.status, `${role} member.change_role`).toBe(allowed["member.change_role"] ? 200 : 403);
      const probeRole = String((await one(`SELECT role FROM members WHERE id = $1`, [probeId]))!.role);
      expect(probeRole, `${role} member.change_role 后库里角色`).toBe(
        allowed["member.change_role"] ? nextRole : roleBefore,
      );

      // 移除需要一次性靶子，否则允许的角色会把共享靶子删掉
      const delTarget = await acceptNewMember(`mx-del-${role}-${seq}@mailed.example`);
      expect(delTarget, "夹具：应建出一次性删除靶子").toBeTruthy();
      const del = await api("DELETE", `/api/tenants/orion/members/${delTarget}`, { token });
      expect(del.status, `${role} member.remove`).toBe(allowed["member.remove"] ? 200 : 403);
      expect(await scalar(`SELECT count(*)::int FROM members WHERE id = $1`, [delTarget])).toBe(
        allowed["member.remove"] ? 0 : 1,
      );
    }
  });

  it("p8 跨租户读写一律 404，不泄露存在性也不落写入", async () => {
    const inkMemberId = String(
      (await one(`SELECT id FROM members WHERE tenant_id = 'inkworks' AND role = 'admin' LIMIT 1`))!.id,
    );
    const inkInviteId = String(
      (await one(`SELECT id FROM invitations WHERE tenant_id = 'inkworks' LIMIT 1`))!.id,
    );
    const membersBefore = await scalar(`SELECT count(*)::int FROM members WHERE tenant_id = 'inkworks'`);

    const checks: [string, () => Promise<{ status: number; body: unknown }]][] = [
      ["GET members", () => api("GET", "/api/tenants/inkworks/members", { token: tokens.owner })],
      ["GET audit", () => api("GET", "/api/tenants/inkworks/audit", { token: tokens.owner })],
      ["POST invite", () => createInvite("inkworks", tokens.owner, "p8-cross@mailed.example", "member")],
      [
        "POST role",
        () =>
          api("POST", `/api/tenants/inkworks/members/${inkMemberId}/role`, {
            token: tokens.owner,
            body: { role: "viewer" },
          }),
      ],
      [
        "DELETE member",
        () => api("DELETE", `/api/tenants/inkworks/members/${inkMemberId}`, { token: tokens.owner }),
      ],
      [
        "POST revoke",
        () => api("POST", `/api/tenants/inkworks/invitations/${inkInviteId}/revoke`, { token: tokens.owner }),
      ],
    ];
    for (const [label, call] of checks) {
      const res = await call();
      expect(res.status, `跨租户 ${label} 应 404，实际 ${errBody(res)}`).toBe(404);
    }
    expect(await scalar(`SELECT count(*)::int FROM members WHERE tenant_id = 'inkworks'`)).toBe(membersBefore);
    expect(await scalar(`SELECT count(*)::int FROM invitations WHERE email = 'p8-cross@mailed.example'`)).toBe(0);
  });
});
