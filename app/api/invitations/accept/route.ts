import { acceptInvitation } from "@/lib/service/invitations";
import { readJson, ok, toResponse } from "@/lib/api";
import { parseAccept } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** 接受邀请不需要登录：令牌本身即凭据，所以它必须是单次有效的一次性凭据。 */
export async function POST(req: Request) {
  try {
    const { token } = parseAccept(await readJson(req));
    return ok(await acceptInvitation(token));
  } catch (e) {
    return toResponse(e);
  }
}
