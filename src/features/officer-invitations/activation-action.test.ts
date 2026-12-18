import { beforeEach, describe, expect, it, vi } from "vitest";
import { refreshStaffInvitations } from "./activation-action";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { activatePendingStaff } from "@/lib/staff-invitation-activation";

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
vi.mock("@/lib/staff-invitation-activation", () => ({ activatePendingStaff: vi.fn() }));
const actor = "00000000-0000-4000-8000-000000000001";
const client = {} as never;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getVerifiedSession).mockResolvedValue({ status: "authenticated", actor, email: "test@hnu.edu.ph", client });
  vi.mocked(sameVerifiedSession).mockResolvedValue(true);
  vi.mocked(activatePendingStaff).mockResolvedValue("completed");
});

describe("explicit restored-session invitation retry", () => {
  it("runs a single caller-scoped activation only on explicit action", async () => {
    expect(await refreshStaffInvitations(actor)).toBe("refreshed");
    expect(activatePendingStaff).toHaveBeenCalledExactlyOnceWith(client, actor, "test@hnu.edu.ph");
    expect(sameVerifiedSession).toHaveBeenCalledOnce();
  });
  it("does not activate a different account or unauthenticated caller", async () => {
    expect(await refreshStaffInvitations("00000000-0000-4000-8000-000000000002")).toBe("retry");
    vi.mocked(getVerifiedSession).mockResolvedValue({ status: "signed-out" });
    expect(await refreshStaffInvitations(actor)).toBe("retry");
    expect(activatePendingStaff).not.toHaveBeenCalled();
  });
  it("does not claim completion after activation or session revalidation fails", async () => {
    vi.mocked(activatePendingStaff).mockResolvedValue("retry");
    expect(await refreshStaffInvitations(actor)).toBe("retry");
    vi.mocked(activatePendingStaff).mockResolvedValue("completed");
    vi.mocked(sameVerifiedSession).mockResolvedValue(false);
    expect(await refreshStaffInvitations(actor)).toBe("retry");
  });
});
