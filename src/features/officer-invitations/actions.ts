"use server";

import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { normalizedEmail } from "@/app/organizations/[id]/membership-contract";
import { isUuid } from "@/app/organizations/[id]/validation";
import {
  parseEventChoices, parseInvitation, parseInvitationList, parseIssue, validInvitationInput,
  type EventChoice, type Invitation, type IssueResult,
} from "./contract";

export type IssueInput = { organizationId: string; requestId: string; email: string; eventIds: string[] };
export type InvitationListResult = { status: "ok"; items: Invitation[] } | { status: "unavailable" };
export type EventListResult = { status: "ok"; items: EventChoice[] } | { status: "unavailable" };
export type CancelResult = { status: "ok"; invitation: Invitation } | { status: "unknown" };

export async function listStaffInvitations(organizationId: string, page = 0): Promise<InvitationListResult> {
  if (!isUuid(organizationId) || !Number.isSafeInteger(page) || page < 0 || page > 100) return { status: "unavailable" };
  const session = await getVerifiedSession();
  if (session.status !== "authenticated") return { status: "unavailable" };
  try {
    const result = await session.client.rpc("list_staff_invitations", {
      p_organization_id: organizationId, p_limit: 50, p_offset: page * 50,
    });
    const items = result.error ? null : parseInvitationList(result.data, organizationId);
    return items !== null && await sameVerifiedSession(session) ? { status: "ok", items } : { status: "unavailable" };
  } catch { return { status: "unavailable" }; }
}

export async function listInvitableEvents(organizationId: string): Promise<EventListResult> {
  if (!isUuid(organizationId)) return { status: "unavailable" };
  const session = await getVerifiedSession();
  if (session.status !== "authenticated") return { status: "unavailable" };
  try {
    // RLS limits visibility; Backend independently checks event eligibility on issuance and activation.
    const result = await session.client.from("events")
      .select("id,organization_id,title,state")
      .eq("organization_id", organizationId).in("state", ["DRAFT", "OPEN"])
      .order("starts_at", { ascending: true }).limit(100);
    const items = result.error ? null : parseEventChoices(result.data, organizationId);
    return items !== null && await sameVerifiedSession(session) ? { status: "ok", items } : { status: "unavailable" };
  } catch { return { status: "unavailable" }; }
}

export async function issueStaffInvitation(input: IssueInput): Promise<IssueResult> {
  if (!input || !isUuid(input.organizationId) || !isUuid(input.requestId) ||
    !Array.isArray(input.eventIds) || !validInvitationInput(input.email, input.eventIds)) {
    return { status: "invalid_input" };
  }
  const session = await getVerifiedSession();
  if (session.status !== "authenticated") return { status: "unknown" };
  const normalized = normalizedEmail(input.email);
  if (!normalized || normalized === normalizedEmail(session.email)) return { status: "invalid_input" };
  try {
    // Request ID and exact event selection are caller intent; never replace on ambiguous delivery.
    const result = await session.client.rpc("issue_staff_invitation", {
      p_organization_id: input.organizationId, p_request_id: input.requestId,
      p_email: normalized, p_event_ids: input.eventIds,
    });
    if (result.error || !await sameVerifiedSession(session)) return { status: "unknown" };
    return parseIssue(result.data, input.organizationId);
  } catch { return { status: "unknown" }; }
}

export async function cancelStaffInvitation(organizationId: string, invitationId: string): Promise<CancelResult> {
  if (!isUuid(organizationId) || !isUuid(invitationId)) return { status: "unknown" };
  const session = await getVerifiedSession();
  if (session.status !== "authenticated") return { status: "unknown" };
  try {
    const result = await session.client.rpc("cancel_staff_invitation", {
      p_organization_id: organizationId, p_invitation_id: invitationId,
    });
    const invitation = result.error ? null : parseInvitation(result.data, organizationId);
    if (!invitation || invitation.invitationId !== invitationId || !await sameVerifiedSession(session)) return { status: "unknown" };
    return { status: "ok", invitation };
  } catch { return { status: "unknown" }; }
}
