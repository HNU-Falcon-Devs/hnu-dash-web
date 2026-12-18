import { describe, expect, it } from "vitest";
import { parseEventChoices, parseInvitation, parseInvitationList, parseIssue, validInvitationInput } from "./contract";

const org = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const event = "33333333-3333-4333-8333-333333333333";
const item = {
  invitation_id: id, organization_id: org, role: "staff", event_ids: [event],
  issued_at: "2026-12-19T00:00:00+00:00", expires_at: "2027-01-02T00:00:00+00:00",
  email: "test@hnu.edu.ph", status: "pending", failure: null,
};

describe("Staff invitation contracts", () => {
  it("validates exact institutional recipient and distinct eligible identifiers", () => {
    expect(validInvitationInput(" TEST@HNU.EDU.PH ", [event])).toBe(true);
    expect(validInvitationInput("test@gmail.com", [])).toBe(false);
    expect(validInvitationInput("test@hnu.edu.ph", [event, event])).toBe(false);
    expect(validInvitationInput("test@hnu.edu.ph", ["not-an-event"])).toBe(false);
  });

  it("parses a Backend-issued pending invitation only within its own organization", () => {
    expect(parseInvitation(item, org)).toMatchObject({ invitationId: id, status: "pending", email: "test@hnu.edu.ph" });
    expect(parseIssue(item, org)).toMatchObject({ status: "pending", invitation: { invitationId: id } });
    expect(parseInvitation(item, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")).toBeNull();
    expect(parseInvitation({ ...item, role: "leader" }, org)).toBeNull();
    expect(parseInvitation({ ...item, event_ids: [event, event] }, org)).toBeNull();
    expect(parseInvitation({ ...item, email: "outsider@gmail.com" }, org)).toBeNull();
  });

  it("never accepts a terminal result as a newly issued invitation", () => {
    const terminal = { ...item, email: null, status: "activated" };
    expect(parseInvitation(terminal, org)).toMatchObject({ email: null, status: "activated" });
    expect(parseIssue(terminal, org)).toEqual({ status: "unknown" });
    expect(parseIssue({ status: "request_not_replayable" }, org)).toEqual({ status: "request_not_replayable" });
    expect(parseIssue({ status: "pending_conflict" }, org)).toEqual({ status: "pending_conflict" });
    expect(parseIssue({ status: "rate_limited", retry_after_seconds: 11 }, org))
      .toEqual({ status: "rate_limited", retryAfter: 11 });
  });

  it("rejects entire malformed scoped lists and noneligible event choices", () => {
    expect(parseInvitationList([item], org)).toHaveLength(1);
    expect(parseInvitationList([item, { ...item, organization_id: id }], org)).toBeNull();
    expect(parseEventChoices([{ id: event, organization_id: org, title: "Synthetic", state: "DRAFT" }], org))
      .toEqual([{ id: event, title: "Synthetic", state: "DRAFT" }]);
    expect(parseEventChoices([{ id: event, organization_id: org, title: "Synthetic", state: "FINALIZED" }], org)).toBeNull();
  });
});
