import { requireActor, assertTenantScope } from "@/lib/session";
import { listAudit } from "@/lib/service/audit";
import { ok, toResponse } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ tid: string }> }) {
  try {
    const { tid } = await ctx.params;
    const actor = await requireActor(req);
    assertTenantScope(actor, tid);
    const q = new URL(req.url).searchParams;
    const beforeRaw = q.get("before");
    const limitRaw = q.get("limit");
    return ok({
      entries: await listAudit(
        tid,
        beforeRaw === null ? undefined : Number(beforeRaw),
        limitRaw === null ? 20 : Number(limitRaw),
        q.get("target") ?? undefined,
      ),
    });
  } catch (e) {
    return toResponse(e);
  }
}
