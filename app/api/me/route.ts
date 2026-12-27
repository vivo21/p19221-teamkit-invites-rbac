import { resolveActor } from "@/lib/session";
import { ok } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const actor = await resolveActor(req);
  if (!actor) return ok({ actor: null }, 401);
  return ok({ actor });
}
