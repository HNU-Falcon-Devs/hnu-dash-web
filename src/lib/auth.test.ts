import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAuthState, getVerifiedSession, sameVerifiedSession } from "./auth";
import { isSupabaseConfigured } from "./supabase/env";
import { createClient } from "./supabase/server";

vi.mock("./supabase/env", () => ({ isSupabaseConfigured: vi.fn() }));
vi.mock("./supabase/server", () => ({ createClient: vi.fn() }));

const getUser = vi.fn();
const rpc = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(isSupabaseConfigured).mockReturnValue(true);
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser }, rpc,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  getUser.mockResolvedValue({
    data: { user: { id: "00000000-0000-4000-8000-000000000001", email: "student@hnu.edu.ph" } }, error: null,
  });
  rpc.mockResolvedValue({ data: true, error: null });
});

describe("server authentication gate", () => {
  it("reports missing public configuration without contacting Auth", async () => {
    vi.mocked(isSupabaseConfigured).mockReturnValue(false);
    expect(await getAuthState()).toEqual({ status: "unconfigured" });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("redirects unauthenticated users instead of authorizing a cached session", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect(await getAuthState()).toEqual({ status: "signed-out" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("requires the Backend's verified-HNU function", async () => {
    expect(await getAuthState()).toEqual({
      status: "authenticated", email: "student@hnu.edu.ph",
    });
    expect(rpc).toHaveBeenCalledWith("hnu_verified_user");
  });

  it("rejects an unverified identity even when Supabase has a user session", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await getAuthState()).toEqual({ status: "denied" });
  });

  it("fails closed when authorization cannot be checked", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "unavailable" } });
    expect(await getAuthState()).toEqual({ status: "error" });
  });
});

describe("verified session fence", () => {
  it("rechecks identity and Backend verification on the original client", async () => {
    const session = await getVerifiedSession();
    if (session.status !== "authenticated") throw new Error("Expected verified fixture");
    expect(await sameVerifiedSession(session)).toBe(true);
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(getUser).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).not.toHaveBeenCalledWith("activate_staff_invitations", {});
  });

  it("does not activate on unrelated verified requests or session-state reads", async () => {
    await getAuthState();
    await getVerifiedSession();
    expect(rpc.mock.calls).toEqual([["hnu_verified_user"], ["hnu_verified_user"]]);
  });

  it.each([
    null,
    { id: "00000000-0000-4000-8000-000000000002", email: "student@hnu.edu.ph" },
    { id: "00000000-0000-4000-8000-000000000001", email: "changed@hnu.edu.ph" },
  ])("rejects absent or changed caller before a scoped RPC", async user => {
    const session = await getVerifiedSession();
    if (session.status !== "authenticated") throw new Error("Expected verified fixture");
    rpc.mockClear();
    getUser.mockResolvedValue({ data: { user }, error: null });
    expect(await sameVerifiedSession(session)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("denies a formerly verified caller after Backend verification fails", async () => {
    const session = await getVerifiedSession();
    if (session.status !== "authenticated") throw new Error("Expected verified fixture");
    rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await sameVerifiedSession(session)).toBe(false);
    rpc.mockRejectedValueOnce(new Error("unavailable"));
    expect(await sameVerifiedSession(session)).toBe(false);
  });
});
