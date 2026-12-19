import { beforeEach, describe, expect, it, vi } from "vitest";
import { cancelStaffInvitation, issueStaffInvitation, listInvitableEvents, listStaffInvitations } from "./actions";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
const org = "11111111-1111-4111-8111-111111111111";
const invitation = "22222222-2222-4222-8222-222222222222";
const request = "33333333-3333-4333-8333-333333333333";
const event = "44444444-4444-4444-8444-444444444444";
const actor = "55555555-5555-4555-8555-555555555555";
const pending = {
  invitation_id: invitation, organization_id: org, role: "staff", event_ids: [event],
  issued_at: "2026-12-19T00:00:00Z", expires_at: "2027-01-02T00:00:00Z",
  status: "pending", email: "officer@hnu.edu.ph", failure: null,
};
const rpc = vi.fn();
const limit = vi.fn();
const order = vi.fn(() => ({ limit }));
const inFilter = vi.fn(() => ({ order }));
const eq = vi.fn(() => ({ in: inFilter }));
const select = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({ select }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(sameVerifiedSession).mockResolvedValue(true);
  vi.mocked(getVerifiedSession).mockResolvedValue({
    status: "authenticated", actor, email: "admin@hnu.edu.ph", client: { rpc, from },
  } as unknown as VerifiedSession);
  rpc.mockResolvedValue({ data: pending, error: null });
  limit.mockResolvedValue({ data: [{ id: event, organization_id: org, title: "Synthetic", state: "DRAFT" }], error: null });
});

describe("Staff invitation server actions", () => {
  const input = { organizationId: org, requestId: request, email: " OFFICER@HNU.EDU.PH ", eventIds: [event] };
  it("issues the exact immutable UUID and chosen events via caller-scoped RPC", async () => {
    const result = await issueStaffInvitation(input);
    expect(result).toMatchObject({ status: "pending", invitation: { invitationId: invitation } });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("issue_staff_invitation", {
      p_organization_id: org, p_request_id: request, p_email: "officer@hnu.edu.ph", p_event_ids: [event],
    });
    expect(from).not.toHaveBeenCalled();
  });
  it("keeps terminal replay unconfirmed and never infers prior success", async () => {
    rpc.mockResolvedValue({ data: { status: "request_not_replayable" }, error: null });
    expect(await issueStaffInvitation(input)).toEqual({ status: "request_not_replayable" });
    expect(rpc).toHaveBeenCalledOnce();
  });
  it("rejects invalid targets and never sends them to the Backend", async () => {
    expect(await issueStaffInvitation({ ...input, email: "bad@example.com" })).toEqual({ status: "invalid_input" });
    expect(await issueStaffInvitation({ ...input, eventIds: [event, event] })).toEqual({ status: "invalid_input" });
    expect(await issueStaffInvitation({ ...input, email: "admin@hnu.edu.ph" })).toEqual({ status: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("returns unknown for ambiguous outcome and changed session", async () => {
    rpc.mockRejectedValueOnce(new Error("transport"));
    expect(await issueStaffInvitation(input)).toEqual({ status: "unknown" });
    vi.mocked(sameVerifiedSession).mockResolvedValue(false);
    expect(await issueStaffInvitation(input)).toEqual({ status: "unknown" });
  });
  it("reads only an authorized organization's bounded invitation page", async () => {
    rpc.mockResolvedValue({ data: [pending], error: null });
    expect(await listStaffInvitations(org, 2)).toMatchObject({ status: "ok", items: [{ invitationId: invitation }] });
    expect(rpc).toHaveBeenCalledWith("list_staff_invitations", { p_organization_id: org, p_limit: 50, p_offset: 100 });
    expect(await listStaffInvitations(org, -1)).toEqual({ status: "unavailable" });
  });
  it("cancels by exact original invitation identifier, without reissuing", async () => {
    rpc.mockResolvedValue({ data: { ...pending, status: "cancelled", email: null }, error: null });
    expect(await cancelStaffInvitation(org, invitation)).toMatchObject({ status: "ok", invitation: { status: "cancelled" } });
    expect(rpc).toHaveBeenCalledWith("cancel_staff_invitation", { p_organization_id: org, p_invitation_id: invitation });
  });
  it("shows only visible draft/open event choices and relies on Backend to enforce eligibility", async () => {
    expect(await listInvitableEvents(org)).toEqual({ status: "ok", items: [{ id: event, title: "Synthetic", state: "DRAFT" }] });
    expect(from).toHaveBeenCalledWith("events");
    expect(limit).toHaveBeenCalledWith(100);
  });
  it("denies signed-out actions without contacting the database", async () => {
    vi.mocked(getVerifiedSession).mockResolvedValue({ status: "signed-out" });
    expect(await issueStaffInvitation(input)).toEqual({ status: "unknown" });
    expect(await listStaffInvitations(org)).toEqual({ status: "unavailable" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
