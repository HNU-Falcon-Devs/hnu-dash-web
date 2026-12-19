import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InvitationManager } from "./manager";
import { cancelStaffInvitation, issueStaffInvitation, listInvitableEvents, listStaffInvitations } from "./actions";

vi.mock("./actions", () => ({
  cancelStaffInvitation: vi.fn(), issueStaffInvitation: vi.fn(),
  listInvitableEvents: vi.fn(), listStaffInvitations: vi.fn(),
}));

const org = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const event = "33333333-3333-4333-8333-333333333333";
const request = "44444444-4444-4444-8444-444444444444";
const pending = {
  invitationId: id, organizationId: org, role: "staff" as const, eventIds: [event],
  issuedAt: "2026-12-19T00:00:00Z", expiresAt: "2027-01-02T00:00:00Z",
  status: "pending" as const, email: "officer@hnu.edu.ph", failure: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("crypto", { randomUUID: () => request });
  vi.mocked(listInvitableEvents).mockResolvedValue({
    status: "ok", items: [{ id: event, title: "3rd General Assembly", state: "DRAFT" }],
  });
  vi.mocked(listStaffInvitations).mockResolvedValue({ status: "ok", items: [] });
});

function fillAndReview() {
  render(<InvitationManager organizationId={org} organizationName="Synthetic Organization" />);
  fireEvent.change(screen.getByRole("textbox", { name: "HNU email address" }), { target: { value: " OFFICER@HNU.EDU.PH " } });
  fireEvent.click(screen.getByRole("button", { name: "Review invitation" }));
}

describe("Head Staff invitation management", () => {
  it("requires confirmation and retains exact recipient and event selection", async () => {
    fillAndReview();
    expect(issueStaffInvitation).not.toHaveBeenCalled();
    expect(screen.getByText("officer@hnu.edu.ph")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm invitation" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I confirm this recipient/));
    vi.mocked(issueStaffInvitation).mockResolvedValue({ status: "pending", invitation: pending });
    fireEvent.click(screen.getByRole("button", { name: "Confirm invitation" }));
    await screen.findByText(/Invitation recorded/);
    expect(issueStaffInvitation).toHaveBeenCalledExactlyOnceWith({
      organizationId: org, requestId: request, email: "officer@hnu.edu.ph", eventIds: [],
    });
  });
  it("retries an ambiguous request without minting another UUID", async () => {
    fillAndReview();
    fireEvent.click(screen.getByLabelText(/I confirm this recipient/));
    vi.mocked(issueStaffInvitation).mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ status: "request_not_replayable" });
    fireEvent.click(screen.getByRole("button", { name: "Confirm invitation" }));
    await screen.findByText(/submission outcome could not be confirmed/i);
    fireEvent.click(screen.getByRole("button", { name: "Retry exact request" }));
    await screen.findByText(/no longer replayable/i);
    expect(issueStaffInvitation).toHaveBeenCalledTimes(2);
    expect(vi.mocked(issueStaffInvitation).mock.calls[0][0]).toEqual(vi.mocked(issueStaffInvitation).mock.calls[1][0]);
    expect(screen.getByRole("button", { name: "Start a new invitation" })).toBeDisabled();
  });
  it("requires a separate cancellation confirmation", async () => {
    vi.mocked(listStaffInvitations).mockResolvedValue({ status: "ok", items: [pending] });
    vi.mocked(cancelStaffInvitation).mockResolvedValue({ status: "ok", invitation: { ...pending, status: "cancelled", email: null } });
    render(<InvitationManager organizationId={org} organizationName="Synthetic Organization" />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel invitation" }));
    expect(cancelStaffInvitation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    await waitFor(() => expect(cancelStaffInvitation).toHaveBeenCalledWith(org, id));
  });

  it("retains the unconfirmed cancellation ID after failed history and reconciles exact cancelled record", async () => {
    vi.mocked(listStaffInvitations).mockResolvedValue({ status: "ok", items: [pending] });
    vi.mocked(cancelStaffInvitation).mockResolvedValue({ status: "unknown" });
    render(<InvitationManager organizationId={org} organizationName="Synthetic Organization" />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel invitation" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    await screen.findByText(/Cancellation is not yet confirmed for invitation/);
    await screen.findByText(/Cancellation remains unconfirmed/); // Settle cancellation-triggered history refresh.

    vi.mocked(listStaffInvitations).mockResolvedValueOnce({ status: "unavailable" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText(/Invitation history unavailable/);
    expect(screen.getByText(/Cancellation is not yet confirmed for invitation/).textContent).toContain(id);
    expect(screen.queryByText(/Cancellation confirmed from invitation history/)).not.toBeInTheDocument();

    vi.mocked(listStaffInvitations).mockResolvedValueOnce({
      status: "ok", items: [{ ...pending, status: "cancelled", email: null }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("Cancellation confirmed from invitation history.");
    expect(screen.queryByText(/Cancellation is not yet confirmed/)).not.toBeInTheDocument();
  });

  it("distinguishes activation winning the cancellation race from successful revocation", async () => {
    vi.mocked(listStaffInvitations).mockResolvedValue({ status: "ok", items: [pending] });
    vi.mocked(cancelStaffInvitation).mockResolvedValue({ status: "unknown" });
    render(<InvitationManager organizationId={org} organizationName="Synthetic Organization" />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel invitation" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    await screen.findByText(/Cancellation is not yet confirmed/);
    await screen.findByText(/Cancellation remains unconfirmed/); // Do not race the first automatic refresh.
    vi.mocked(listStaffInvitations).mockResolvedValueOnce({
      status: "ok", items: [{ ...pending, status: "activated", email: null }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText(/Invitation activated before cancellation/);
    expect(screen.queryByText(/Cancellation is not yet confirmed/)).not.toBeInTheDocument();
    expect(screen.getByText(/Existing Staff access remains/)).toBeInTheDocument();
  });

  it("serializes ambiguous cancellation A, preserves its ID across pagination, then permits B after exact terminal reconciliation", async () => {
    const invitationB = {
      ...pending, invitationId: "55555555-5555-4555-8555-555555555555",
      email: "second@hnu.edu.ph",
    };
    vi.mocked(listStaffInvitations).mockResolvedValue({ status: "ok", items: [pending, invitationB] });
    vi.mocked(cancelStaffInvitation).mockResolvedValue({ status: "unknown" });
    render(<InvitationManager organizationId={org} organizationName="Synthetic Organization" />);

    const cancelButtons = await screen.findAllByRole("button", { name: "Cancel invitation" });
    fireEvent.click(cancelButtons[0]);
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    await waitFor(() => expect(cancelStaffInvitation).toHaveBeenCalledExactlyOnceWith(org, id));
    await screen.findByText(/Cancellation remains unconfirmed/);
    expect(screen.getByText(/Cancellation is not yet confirmed for invitation/).textContent).toContain(id);

    // A's request has finished. B is still visible, but must not be actionable.
    const remainingCancelButtons = screen.getAllByRole("button", { name: "Cancel invitation" });
    expect(remainingCancelButtons.every(button => (button as HTMLButtonElement).disabled)).toBe(true);
    fireEvent.click(remainingCancelButtons[1]);
    expect(screen.queryByRole("button", { name: "Confirm cancellation" })).not.toBeInTheDocument();
    expect(cancelStaffInvitation).toHaveBeenCalledTimes(1);

    // An authorized page with no matching A record must not release its guard.
    vi.mocked(listStaffInvitations).mockResolvedValueOnce({ status: "ok", items: [invitationB] });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText(/Cancellation remains unconfirmed/);
    expect(screen.getByText(/Cancellation is not yet confirmed for invitation/).textContent).toContain(id);
    expect(screen.getByRole("button", { name: "Cancel invitation" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel invitation" }));
    expect(cancelStaffInvitation).toHaveBeenCalledTimes(1);

    // Exact authorized terminal A is the only release condition.
    vi.mocked(listStaffInvitations).mockResolvedValueOnce({
      status: "ok", items: [{ ...pending, status: "cancelled", email: null }, invitationB],
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("Cancellation confirmed from invitation history.");
    expect(screen.queryByText(/Cancellation is not yet confirmed for invitation/)).not.toBeInTheDocument();

    const buttonB = screen.getByRole("button", { name: "Cancel invitation" });
    expect(buttonB).toBeEnabled();
    fireEvent.click(buttonB);
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    await waitFor(() => expect(cancelStaffInvitation).toHaveBeenNthCalledWith(2, org, invitationB.invitationId));
  });

  it("discards in-flight invitation history after account/tenure key switch", async () => {
    let resolveFirst!: (value: Awaited<ReturnType<typeof listStaffInvitations>>) => void;
    const first = new Promise<Awaited<ReturnType<typeof listStaffInvitations>>>(resolve => { resolveFirst = resolve; });
    vi.mocked(listStaffInvitations).mockReturnValueOnce(first).mockResolvedValue({ status: "ok", items: [] });
    const { rerender } = render(<InvitationManager key="actor-a:head:1" organizationId={org} organizationName="Synthetic Organization" />);
    rerender(<InvitationManager key="actor-b:head:2" organizationId={org} organizationName="Synthetic Organization" />);
    await screen.findByText("No invitations on this page.");
    await act(async () => { resolveFirst({ status: "ok", items: [pending] }); });
    expect(screen.queryByText("officer@hnu.edu.ph")).not.toBeInTheDocument();
  });

  it("discards in-flight cancellation after account/tenure key switch", async () => {
    let resolveCancel!: (value: Awaited<ReturnType<typeof cancelStaffInvitation>>) => void;
    const first = new Promise<Awaited<ReturnType<typeof cancelStaffInvitation>>>(resolve => { resolveCancel = resolve; });
    vi.mocked(listStaffInvitations).mockResolvedValue({ status: "ok", items: [pending] });
    vi.mocked(cancelStaffInvitation).mockReturnValueOnce(first);
    const { rerender } = render(<InvitationManager key="actor-a:head:1" organizationId={org} organizationName="Synthetic Organization" />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel invitation" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    rerender(<InvitationManager key="actor-b:head:2" organizationId={org} organizationName="Synthetic Organization" />);
    await act(async () => { resolveCancel({ status: "unknown" }); });
    expect(screen.queryByText(/Cancellation outcome unconfirmed/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cancellation is not yet confirmed/)).not.toBeInTheDocument();
  });
});
