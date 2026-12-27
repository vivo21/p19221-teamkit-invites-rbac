import { requireActor, assertTenantScope } from "@/lib/session";
import { listMembers } from "@/lib/service/members";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ tid: string }> }) {
  try {
    const { tid } = await ctx.params;
    const actor = await requireActor(req);
    assertTenantScope(actor, tid);
    // 列表对四个角色都可见（TASK §3.4），界面按 can() 决定谁能进这个页面；
    // 服务端到这里只需要「已登录 + 租户范围」两道门。
    const role = new URL(req.url).searchParams.get("role") ?? undefined;
    return ok({ members: await listMembers(tid, role) });
  } catch (e) {
    return toResponse(e);
  }
}
