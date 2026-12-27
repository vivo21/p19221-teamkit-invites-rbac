// 前端用例夹具：不依赖 jsdom 没有的 fetch/Response，也不连数据库。
// 组件只认 res.ok / res.status / res.json()，所以这里给一个最小可桩对象。
import type { ActorVM, InvitationVM, MemberVM, Role } from "@/lib/types";

export interface FetchCall {
  method: string;
  url: string;
  body?: unknown;
}

export interface Route {
  method: string;
  match: RegExp;
  reply: (url: string, body: unknown) => { status: number; json: unknown };
}

export function installFetch(routes: Route[]): FetchCall[] {
  const calls: FetchCall[] = [];
  const fake = async (input: unknown, init: Record<string, unknown> = {}) => {
    const url = typeof input === "string" ? input : String((input as { url?: string })?.url ?? "");
    const method = String(init.method ?? "GET").toUpperCase();
    let body: unknown;
    try {
      body = init.body ? JSON.parse(String(init.body)) : undefined;
    } catch {
      body = init.body;
    }
    calls.push({ method, url, body });
    const route = routes.find((r) => r.method === method && r.match.test(url));
    const out = route ? route.reply(url, body) : { status: 500, json: { error: "NO_STUB" } };
    const text = JSON.stringify(out.json);
    return {
      ok: out.status >= 200 && out.status < 300,
      status: out.status,
      json: async () => JSON.parse(text),
      text: async () => text,
    };
  };
  // vitest 的 jsdom 环境里 globalThis.fetch 可能不存在，直接覆盖即可。
  (globalThis as Record<string, unknown>).fetch = fake;
  return calls;
}

export function stubClipboard(): { writes: string[] } {
  const writes: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (t: string) => void writes.push(t) },
  });
  return { writes };
}

export function member(id: string, email: string, role: Role): MemberVM {
  return { id, tenantId: "acme", email, displayName: `显示名 ${id}`, role, joinedAt: "2026-12-01T00:00:00.000Z" };
}

export function invitation(id: string, email: string, over: Partial<InvitationVM> = {}): InvitationVM {
  return {
    id,
    tenantId: "acme",
    email,
    role: "member",
    status: "pending",
    createdAt: "2026-12-20T00:00:00.000Z",
    expiresAt: "2026-12-27T00:00:00.000Z",
    acceptedAt: null,
    effective: "pending",
    ...over,
  };
}

export function actor(role: Role): ActorVM {
  return { memberId: `mem_actor_${role}`, tenantId: "acme", email: `${role}@acme.mailed.example`, role };
}
