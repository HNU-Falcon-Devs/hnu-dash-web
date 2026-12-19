import { describe, expect, it, vi } from "vitest";
import { activatePendingStaff } from "./staff-invitation-activation";

const actor = "00000000-0000-4000-8000-000000000001";
const email = "synthetic@hnu.edu.ph";
const ok = (more: boolean) => ({ status: "ok", activated: 0, failed: 0, expired: 0, more });

function fixture(values: unknown[]) {
  const abortSignal = vi.fn();
  for (const value of values) abortSignal.mockResolvedValueOnce({ data: value, error: null });
  const rpc = vi.fn(() => ({ abortSignal }));
  const getUser = vi.fn().mockResolvedValue({ data: { user: { id: actor, email } }, error: null });
  const client = { rpc, auth: { getUser } } as unknown as Parameters<typeof activatePendingStaff>[0];
  return { client, rpc, abortSignal, getUser };
}

describe("verified Staff invitation startup", () => {
  it("calls the canonical empty-payload RPC and stops on completion", async () => {
    const x = fixture([ok(false)]);
    expect(await activatePendingStaff(x.client, actor, email)).toBe("completed");
    expect(x.rpc).toHaveBeenCalledExactlyOnceWith("activate_staff_invitations", {});
    expect(x.getUser).not.toHaveBeenCalled();
    expect(x.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  });
  it("checks the exact account before continuing a second batch", async () => {
    const x = fixture([ok(true), ok(false)]);
    await activatePendingStaff(x.client, actor, email);
    expect(x.rpc).toHaveBeenCalledTimes(2);
    expect(x.getUser).toHaveBeenCalledOnce();
  });
  it("stops without continuing after an account change", async () => {
    const x = fixture([ok(true), ok(false)]);
    x.getUser.mockResolvedValue({ data: { user: { id: actor, email: "other@hnu.edu.ph" } }, error: null });
    await activatePendingStaff(x.client, actor, email);
    expect(x.rpc).toHaveBeenCalledOnce();
  });
  it("treats malformed, failed or pre-migration activation as nonfatal", async () => {
    for (const value of [null, { status: "ok", more: true }, { status: "other" }]) {
      const x = fixture([value]);
      await expect(activatePendingStaff(x.client, actor, email)).resolves.toBe("retry");
      expect(x.rpc).toHaveBeenCalledOnce();
    }
    const x = fixture([]);
    x.abortSignal.mockRejectedValueOnce(new Error("network"));
    await expect(activatePendingStaff(x.client, actor, email)).resolves.toBe("retry");
  });
  it("retries busy with a bounded attempt count", async () => {
    const x = fixture([{ status: "busy" }, ok(false)]);
    expect(await activatePendingStaff(x.client, actor, email)).toBe("completed");
    expect(x.rpc).toHaveBeenCalledTimes(2);
    expect(x.getUser).toHaveBeenCalledOnce();
  });
});
