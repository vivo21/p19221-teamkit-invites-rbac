import { requireActor, assertTenantScope } from "@/lib/session";
import { createInvitation, listInvitations } from "@/lib/service/invitations";
import { readJson, ok, toResponse } from "@/lib/api";
import { parseInvite } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ tid: string }> }) {
  try {
    const { tid } = await ctx.params;
    const actor = await requireActor(req);
    assertTenantScope(actor, tid);
    return ok({ invitations: await listInvitations(tid) });
  } catch (e) {
    return toResponse(e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ tid: string }> }) {
  try {
    const { tid } = await ctx.params;
    const actor = await requireActor(req);
    assertTenantScope(actor, tid);
    const body = parseInvite(await readJson(req));
    const created = await createInvitation(tid, body, actor);
    // 续期不产生新邀请，语义上是 200；只有新建才 201（i2 契约）。
    return ok(created, created.renewed ? 200 : 201);
  } catch (e) {
    return toResponse(e);
  }
}
