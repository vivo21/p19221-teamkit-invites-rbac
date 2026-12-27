import { cookies } from "next/headers";
import { listMembers } from "@/lib/service/members";
import { listInvitations } from "@/lib/service/invitations";
import { resolveActorByToken } from "@/lib/session";
import { MembersWorkspace } from "@/components/MembersWorkspace";

export const dynamic = "force-dynamic";

export default async function TeamPage({ params }: { params: Promise<{ tid: string }> }) {
  const { tid } = await params;
  const jar = await cookies();
  const token = jar.get("tk_session")?.value ?? null;
  const actor = token ? await resolveActorByToken(token) : null;
  const [members, invitations] = await Promise.all([listMembers(tid), listInvitations(tid)]);
  return (
    <main data-testid="team-page" data-tenant={tid}>
      <h1>{tid}</h1>
      <MembersWorkspace tenantId={tid} actor={actor} initialMembers={members} initialInvitations={invitations} />
    </main>
  );
}
