import { beforeEach, describe, expect, it, vi } from "vitest";
import { cancelStaffInvitation, issueStaffInvitation, listInvitableEvents, listStaffInvitations } from "./actions";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
const org = "11111111-1111-4111-8111-111111111111";
const invitation = "22222222-2222-4222-8222-222222222222";
const request = "33333333-3333-4333-8333-333333333333";
const event = "44444444-4444-4444-8444-444444444444";
const a2Event = "66666666-6666-4666-8666-666666666666";
const v1Event = "77777777-7777-4777-8777-777777777777";
const closedEvent = "88888888-8888-4888-8888-888888888888";
const actor = "55555555-5555-4555-8555-555555555555";
const emptyManagedList = { policy_version: 2, organization_id: org, creation_enabled: true, items: [], total: 0 };
const emptyA2List = { policy_version: 2, obligation_version: 2, organization_id: org, creation_enabled: true, items: [], total: 0 };
const a2DraftItem = {
  policy_version: 2, obligation_version: 2, event_id: a2Event, organization_id: org,
  title: "Synthetic A2 Draft", starts_at: "2026-12-20T01:00:00Z", ends_at: "2026-12-20T05:00:00Z",
  state: "DRAFT", roster_frozen_at: null, opened_at: null, closed_at: null, sync_deadline: null,
  audience: { regular: { mode: "disabled", pairs: [] }, officer: { mode: "all_eligible", pairs: [] } },
};
const v1OpenItem = {
  policy_version: 2, event_id: v1Event, organization_id: org,
  title: "Synthetic Policy-2 Open", starts_at: "2026-12-21T01:00:00Z", ends_at: "2026-12-21T05:00:00Z",
  state: "OPEN", target_year_levels: [1, 2], roster_frozen_at: "2026-12-20T00:00:00Z",
  opened_at: "2026-12-21T01:00:00Z", closed_at: null, sync_deadline: null,
};
const a2FinalizedItem = {
  ...a2DraftItem, event_id: closedEvent, title: "Synthetic Finalized",
  starts_at: "2026-12-19T01:00:00Z", ends_at: "2026-12-19T05:00:00Z", state: "FINALIZED",
  roster_frozen_at: "2026-12-19T00:00:00Z",
  opened_at: "2026-12-19T01:00:00Z", closed_at: "2026-12-19T05:00:00Z", sync_deadline: "2026-12-19T06:00:00Z",
};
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
    rpc.mockImplementation(async (name: string) => {
      if (name === "list_managed_events_obligations_v2") return { data: emptyA2List, error: null };
      if (name === "list_managed_events_v2") return { data: emptyManagedList, error: null };
      return { data: pending, error: null };
    });
    expect(await listInvitableEvents(org)).toEqual({ status: "ok", items: [{ id: event, title: "Synthetic", state: "DRAFT" }] });
    expect(from).toHaveBeenCalledWith("events");
    expect(limit).toHaveBeenCalledWith(100);
  });
  it("includes authorized Policy-2 A2 and historical draft/open events while excluding finalized events", async () => {
    limit.mockResolvedValueOnce({ data: [], error: null });
    rpc.mockImplementation(async (name: string) => {
      if (name === "list_managed_events_obligations_v2") {
        return { data: { ...emptyA2List, items: [a2DraftItem, a2FinalizedItem], total: 2 }, error: null };
      }
      if (name === "list_managed_events_v2") {
        return { data: { ...emptyManagedList, items: [v1OpenItem], total: 1 }, error: null };
      }
      return { data: pending, error: null };
    });
    expect(await listInvitableEvents(org)).toEqual({
      status: "ok",
      items: [
        { id: a2Event, title: "Synthetic A2 Draft", state: "DRAFT" },
        { id: v1Event, title: "Synthetic Policy-2 Open", state: "OPEN" },
      ],
    });
  });
  it("fails closed to unavailable when a managed Policy-2 event read errors", async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === "list_managed_events_obligations_v2") return { data: null, error: { message: "denied" } };
      if (name === "list_managed_events_v2") return { data: emptyManagedList, error: null };
      return { data: pending, error: null };
    });
    expect(await listInvitableEvents(org)).toEqual({ status: "unavailable" });
  });
  it("denies signed-out actions without contacting the database", async () => {
    vi.mocked(getVerifiedSession).mockResolvedValue({ status: "signed-out" });
    expect(await issueStaffInvitation(input)).toEqual({ status: "unknown" });
    expect(await listStaffInvitations(org)).toEqual({ status: "unavailable" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
