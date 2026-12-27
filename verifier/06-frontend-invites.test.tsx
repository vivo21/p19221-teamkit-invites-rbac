// 组六：前端邀请面板（4 例，jsdom）。
// 「非管理员隐藏邀请按钮」是权限矩阵的前端半边；服务端那半由组二负责，两边都要有。
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MembersWorkspace } from "@/components/MembersWorkspace";
import { actor, installFetch, invitation, member, stubClipboard, type Route } from "./ui-fixture";

const OK: Route[] = [{ method: "GET", match: /\/api\//, reply: () => ({ status: 200, json: { members: [], invitations: [] } }) }];

afterEach(() => {
  cleanup();
  delete (globalThis as Record<string, unknown>).fetch;
});

describe("邀请面板交互", () => {
  it("f2 邮箱不合法就地报错，且不发请求", async () => {
    const calls = installFetch([
      ...OK,
      { method: "POST", match: /\/api\/tenants\/acme\/invitations/, reply: () => ({ status: 201, json: { id: "i1", token: "t".repeat(40) } }) },
    ]);
    render(
      <MembersWorkspace
        tenantId="acme"
        actor={actor("owner")}
        initialMembers={[member("m1", "owner.a@acme.mailed.example", "owner")]}
        initialInvitations={[]}
      />,
    );
    fireEvent.click(screen.getByTestId("invite-open"));
    fireEvent.change(screen.getByTestId("invite-email"), { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByTestId("invite-submit"));

    await waitFor(() => expect(screen.queryByTestId("invite-error")).not.toBeNull(), { timeout: 800 });
    expect(calls.filter((c) => c.method === "POST").length, "非法邮箱不该打服务端").toBe(0);
  });

  it("f3 复制邀请链接给出「已复制」提示并写入剪贴板", async () => {
    installFetch(OK);
    const clip = stubClipboard();
    render(
      <MembersWorkspace
        tenantId="acme"
        actor={actor("owner")}
        initialMembers={[]}
        initialInvitations={[]}
      />,
    );
    // 先建一条邀请拿到链接，再点复制
    fireEvent.click(screen.getByTestId("invite-open"));
    fireEvent.change(screen.getByTestId("invite-email"), { target: { value: "guest.a@mail.example" } });
    (globalThis as Record<string, unknown>).fetch = async () => ({
      ok: true,
      status: 201,
      json: async () => ({ id: "i7", token: "tki_abcdefghijklmnopqrstuvwxyz1234" }),
      text: async () => "",
    });
    fireEvent.click(screen.getByTestId("invite-submit"));
    // 提交是异步链路（fetch→setState→渲染），findBy 给 act 之外的微任务留出口；
    // 同步 getBy 会把「慢一拍的正确实现」误判成没实现。
    const token = await screen.findByTestId("invite-token", {}, { timeout: 1500 });
    expect(String(token.textContent)).toContain("tki_abcdefghijklmnopqrstuvwxyz1234");

    fireEvent.click(screen.getByTestId("copy-link"));
    expect(clip.writes.length).toBeGreaterThan(0);
    const toast = screen.queryByTestId("copy-link-toast");
    expect(toast, "点完复制必须给出可见确认（copy-link-toast）").not.toBeNull();
    expect(String(toast!.textContent)).toContain("已复制");
  });

  it("f4 过期的待接受邀请置灰且不能撤销", () => {
    installFetch(OK);
    const expired = invitation("i9", "guest.x@mail.example", { status: "pending", effective: "expired" });
    render(
      <MembersWorkspace tenantId="acme" actor={actor("owner")} initialMembers={[]} initialInvitations={[expired]} />,
    );
    expect(screen.getByTestId("invitation-row-i9").getAttribute("data-effective")).toBe("expired");
    expect(screen.getByTestId("invitation-status-i9").textContent).toContain("已过期");
    expect(screen.queryByTestId("revoke-invite-i9"), "过期邀请不该还能撤销").toBeNull();
  });

  it("f7 邀请按钮只对 owner 与 admin 可见", () => {
    installFetch(OK);
    for (const role of ["owner", "admin", "member", "viewer"] as const) {
      render(
        <MembersWorkspace tenantId="acme" actor={actor(role)} initialMembers={[]} initialInvitations={[]} />,
      );
      const visible = Boolean(screen.queryByTestId("invite-open"));
      expect(visible, `${role} 的邀请按钮可见性`).toBe(role === "owner" || role === "admin");
      cleanup();
    }
  });
});
