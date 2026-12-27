import { requireActor, assertTenantScope } from "@/lib/session";
import { listMembers } from "@/lib/service/members";
import { requireAction } from "@/lib/policy";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ tid: string }> }) {
  try {
    const { tid } = await ctx.params;
    const actor = await requireActor(req);
    assertTenantScope(actor, tid);
    await requireAction(actor.role, "member.list");
    const role = new URL(req.url).searchParams.get("role") ?? undefined;
    return ok({ members: await listMembers(tid, role) });
  } catch (e) {
    return toResponse(e);
  }
}
