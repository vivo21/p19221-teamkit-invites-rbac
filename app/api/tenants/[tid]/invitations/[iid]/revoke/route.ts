import { requireActor, assertTenantScope } from "@/lib/session";
import { revokeInvitation } from "@/lib/service/invitations";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ tid: string; iid: string }> }) {
  try {
    const { tid, iid } = await ctx.params;
    const actor = await requireActor(req);
    assertTenantScope(actor, tid);
    await revokeInvitation(tid, iid, actor);
    return ok({ revoked: iid });
  } catch (e) {
    return toResponse(e);
  }
}
