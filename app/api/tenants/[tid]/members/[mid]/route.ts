import { requireActor, assertTenantScope } from "@/lib/session";
import { removeMember } from "@/lib/service/members";
import { ok, toResponse, readJson } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function DELETE(req: Request, ctx: { params: Promise<{ tid: string; mid: string }> }) {
  try {
    const { tid, mid } = await ctx.params;
    const actor = await requireActor(req);
    assertTenantScope(actor, tid);
    await removeMember(tid, mid, actor);
    return ok({ removed: mid });
  } catch (e) {
    return toResponse(e);
  }
}
