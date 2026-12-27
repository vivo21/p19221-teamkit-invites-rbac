import { requireActor, assertTenantScope } from "@/lib/session";
import { changeRole } from "@/lib/service/members";
import { readJson, ok, toResponse } from "@/lib/api";
import { parseRole } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ tid: string; mid: string }> }) {
  try {
    const { tid, mid } = await ctx.params;
    const actor = await requireActor(req);
    assertTenantScope(actor, tid);
    const { role } = parseRole(await readJson(req));
    return ok(await changeRole(tid, mid, role, actor));
  } catch (e) {
    return toResponse(e);
  }
}
