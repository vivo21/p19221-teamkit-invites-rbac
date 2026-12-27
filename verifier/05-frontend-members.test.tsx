// 组五：前端成员表（4 例，jsdom）。不连库、不打 HTTP，fetch 全桩，
// 断言的是 TASK.md §3.7 的 testid 与文案契约——文案就是规格。
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MembersWorkspace } from "@/components/MembersWorkspace";
import { actor, installFetch, member, type Route } from "./ui-fixture";

afterEach(() => {
  cleanup();
  delete (globalThis as Record<string, unknown>).fetch;
});

describe("成员表交互", () => {
  it("f1 按角色筛选：请求带 role 参数，表格只留该角色", async () => {
    const all = [
      member("m1", "owner.a@acme.mailed.example", "owner"),
      member("m2", "admin.b@acme.mailed.example", "admin"),
      member("m3", "viewer.c@acme.mailed.example", "viewer"),
    ];
    const routes: Route[] = [
      {
        method: "GET",
        match: /\/api\/tenants\/acme\/members/,
        reply: (url) => {
          const role = new URL(`http://h${url}`).searchParams.get("role");
          return { status: 200, json: { members: role ? all.filter((m) => m.role === role) : all } };
        },
      },
    ];
    const calls = installFetch(routes);
    render(
      <MembersWorkspace tenantId="acme" actor={actor("owner")} initialMembers={all} initialInvitations={[]} />,
    );

    fireEvent.change(screen.getByTestId("role-filter"), { target: { value: "admin" } });
    await waitFor(() =>
      expect(calls.some((c) => c.method === "GET" && c.url.includes("role=admin"))).toBe(true),
    );
    await waitFor(() => expect(screen.queryByTestId("member-row-admin.b@acme.mailed.example")).not.toBeNull());
    expect(screen.queryByTestId("member-row-owner.a@acme.mailed.example")).toBeNull();
    expect(screen.queryByTestId("member-row-viewer.c@acme.mailed.example")).toBeNull();
  });

  it("f5 最后一名 owner 的降级控件必须禁用", () => {
    const owners = [member("m1", "owner.a@acme.mailed.example", "owner")];
    installFetch([{ method: "GET", match: /\/api\//, reply: () => ({ status: 200, json: { members: owners } }) }]);
    render(
      <MembersWorkspace tenantId="acme" actor={actor("owner")} initialMembers={owners} initialInvitations={[]} />,
    );
    const select = screen.getByTestId("role-select-m1") as HTMLSelectElement;
    expect(select.disabled, "只剩一名 owner 时不该给降级入口").toBe(true);
  });

  it("f6 角色变更：成功就地更新，失败回滚并给出错误文案", async () => {
    let currentRole = "member";
    let boom = false;
    const routes: Route[] = [
      {
        method: "GET",
        match: /\/api\/tenants\/acme\/members/,
        reply: () => ({
          status: 200,
          json: { members: [member("m1", "target.a@acme.mailed.example", currentRole as never)] },
        }),
      },
      {
        method: "POST",
        match: /\/api\/tenants\/acme\/members\/m1\/role/,
        reply: (_url, body) => {
          if (boom) {
            return { status: 409, json: { error: "LAST_OWNER", message: "不能移除或降级最后一名所有者" } };
          }
          currentRole = String((body as { role: string }).role);
          return { status: 200, json: { id: "m1", role: currentRole } };
        },
      },
    ];
    installFetch(routes);
    render(
      <MembersWorkspace
        tenantId="acme"
        actor={actor("admin")}
        initialMembers={[member("m1", "target.a@acme.mailed.example", "member")]}
        initialInvitations={[]}
      />,
    );

    const select = () => screen.getByTestId("role-select-m1") as HTMLSelectElement;
    fireEvent.change(select(), { target: { value: "admin" } });
    await waitFor(() => expect(select().value).toBe("admin"));

    boom = true;
    currentRole = "admin"; // 服务端已把角色定在 admin，这次降级会被拒
    fireEvent.change(select(), { target: { value: "viewer" } });
    await waitFor(() => expect(screen.queryByTestId("role-change-error")).not.toBeNull());
    expect(screen.getByTestId("role-change-error").textContent).toContain("不能移除或降级最后一名所有者");
    expect(select().value, "失败后控件必须回到变更前的角色").toBe("admin");
  });

  it("f8 空团队给出空态文案", () => {
    installFetch([{ method: "GET", match: /\/api\//, reply: () => ({ status: 200, json: { members: [] } }) }]);
    render(<MembersWorkspace tenantId="acme" actor={actor("owner")} initialMembers={[]} initialInvitations={[]} />);
    expect(screen.getByTestId("members-empty").textContent).toBe("该团队还没有成员");
  });
});
