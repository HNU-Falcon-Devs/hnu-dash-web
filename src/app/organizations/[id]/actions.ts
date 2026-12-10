"use server";

import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import {
  assignmentOutcome, parsePreparation, updateOutcome, validAssignment, validIntent, validUpdate, normalizedEmail,
  type AssignmentInput, type Intent, type UpdateInput, type PrepareResult,
  type Outcome, type AssignmentStatus, type UpdateStatus, type Authority,
} from "./membership-contract";

type Session = Extract<Awaited<ReturnType<typeof getVerifiedSession>>, { status: "authenticated" }>;

// UI/dispatch preflight only. Backend RPCs independently enforce every authority.
async function currentAuthority(session: Session, org: string, authority: Authority) {
  if (session.actor !== authority.actorId) return false;
  const { client } = session;
  const organizationId = org.toLowerCase();
  const admin = await client.rpc("is_platform_admin");
  if (admin.error || typeof admin.data !== "boolean") return false;
  if (authority.mode === "admin") return admin.data === true && await sameVerifiedSession(session);
  // An admin uses only the existing admin workflow, never switches a Head intent to v1.
  if (admin.data) return false;
  const [organization, membership] = await Promise.all([
    client.from("organizations").select("id,active").eq("id", organizationId).maybeSingle(),
    client.from("organization_memberships").select("organization_id,user_id,role,active,revision::text")
      .eq("organization_id", organizationId).eq("user_id", session.actor).maybeSingle(),
  ]);
  return !organization.error && organization.data?.id === organizationId && organization.data.active === true &&
    !membership.error && membership.data?.organization_id === organizationId && membership.data.user_id === session.actor &&
    membership.data.role === "leader" && membership.data.active === true &&
    membership.data.revision === authority.headRevision && await sameVerifiedSession(session);
}

async function authorized(input: AssignmentInput | UpdateInput): Promise<Session | null> {
  const session = await getVerifiedSession();
  if (session.status !== "authenticated" || !await currentAuthority(session, input.organizationId, input.authority)) return null;
  if (input.authority.mode === "head" && "email" in input && normalizedEmail(input.email) === normalizedEmail(session.email)) return null;
  return session;
}

export async function prepareMembership(input: AssignmentInput): Promise<PrepareResult> {
  if (!validAssignment(input)) return { status: "invalid_input" };
  try {
    const session = await authorized(input);
    if (!session) return { status: "unavailable" };
    const args = { p_organization_id: input.organizationId, p_email: input.email };
    const { data, error } = input.authority.mode === "head"
      ? await session.client.rpc("prepare_head_staff_assignment", args)
      : await session.client.rpc("prepare_org_member_assignment", { ...args, p_role: input.role });
    return error || !await currentAuthority(session, input.organizationId, input.authority)
      ? { status: "unavailable" } : parsePreparation(data, input);
  } catch { return { status: "unavailable" }; }
}

export async function assignMembership(intent: Intent): Promise<Outcome<AssignmentStatus>> {
  if (!validIntent(intent)) return { status: "unknown" };
  try {
    const session = await authorized(intent);
    if (!session) return { status: "unknown" };
    const args = { p_organization_id: intent.organizationId, p_email: intent.email,
      p_request_id: intent.requestId, p_intent_token: intent.token };
    const { data, error } = intent.authority.mode === "head"
      ? await session.client.rpc("assign_head_staff", args)
      : await session.client.rpc("assign_verified_org_member", { ...args, p_role: intent.role });
    return error || !await currentAuthority(session, intent.organizationId, intent.authority)
      ? { status: "unknown" } : assignmentOutcome(data, intent);
  } catch { return { status: "unknown" }; }
}

export async function updateMembership(input: UpdateInput): Promise<Outcome<UpdateStatus>> {
  if (!validUpdate(input)) return { status: "unknown" };
  try {
    const session = await authorized(input);
    if (!session) return { status: "unknown" };
    const args = { p_organization_id: input.organizationId, p_user_id: input.userId,
      p_active: input.active, p_expected_revision: input.revision };
    const { data, error } = input.authority.mode === "head"
      ? await session.client.rpc("update_head_staff", args)
      : await session.client.rpc("update_org_member", { ...args, p_role: input.role });
    return error || !await currentAuthority(session, input.organizationId, input.authority)
      ? { status: "unknown" } : updateOutcome(data, input);
  } catch { return { status: "unknown" }; }
}
