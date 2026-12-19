// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/env", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/supabase/env")>(), isSupabaseConfigured: vi.fn(),
}));

const exchangeCodeForSession = vi.fn();
const getUser = vi.fn();
const rpc = vi.fn();
const signOut = vi.fn();
const onboarding = vi.fn();
const abortSignal = vi.fn();
const user = { id: "00000000-0000-4000-8000-000000000001", email: "synthetic@hnu.edu.ph" };
const exchange = { data: { user, session: { user } }, error: null };

function request(query: string) {
  return new Request(`http://localhost:3000/auth/callback${query}`);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(isSupabaseConfigured).mockReturnValue(true);
  vi.mocked(createClient).mockResolvedValue({
    auth: { exchangeCodeForSession, getUser, signOut }, rpc,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic-public-key");
  exchangeCodeForSession.mockResolvedValue(exchange);
  getUser.mockResolvedValue({ data: { user }, error: null });
  onboarding.mockResolvedValue({ data: { status: "linked" }, error: null });
  abortSignal.mockImplementation(() => onboarding());
  rpc.mockImplementation((name: string) => name === "onboard_student_identity"
    ? { abortSignal } : name === "activate_staff_invitations"
    ? { abortSignal: () => Promise.resolve({ data: { status: "ok", activated: 0, failed: 0, expired: 0, more: false }, error: null }) }
    : Promise.resolve({ data: true, error: null }));
  signOut.mockResolvedValue({ error: null });
});

afterEach(() => vi.unstubAllEnvs());

describe("OAuth callback", () => {
  it("exchanges a PKCE code and redirects a verified user home", async () => {
    const response = await GET(request("?code=test-code"));
    expect(exchangeCodeForSession).toHaveBeenCalledWith("test-code");
    expect(rpc).toHaveBeenCalledWith("hnu_verified_user");
    expect(rpc.mock.calls).toEqual([["hnu_verified_user"], ["hnu_verified_user"], ["activate_staff_invitations", {}], ["hnu_verified_user"], ["onboard_student_identity"], ["hnu_verified_user"]]);
    expect(abortSignal).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(createClient).toHaveBeenCalledOnce();
    expect(getUser).toHaveBeenCalledTimes(4);
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("rejects unauthorized users and signs out their session", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    const response = await GET(request("?code=test-code"));
    expect(signOut).toHaveBeenCalledOnce();
    expect(rpc).not.toHaveBeenCalledWith("onboard_student_identity");
    expect(response.headers.get("location")).toContain("error=access_denied");
  });

  it("never exchanges a missing or provider-rejected code", async () => {
    expect((await GET(request(""))).headers.get("location")).toContain("error=missing_code");
    expect((await GET(request("?error=access_denied"))).headers.get("location")).toContain("error=oauth_failed");
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not accept failed exchanges or inaccessible Backend checks", async () => {
    exchangeCodeForSession.mockResolvedValueOnce({ error: { message: "failed" } });
    expect((await GET(request("?code=bad"))).headers.get("location")).toContain("error=oauth_failed");
    rpc.mockResolvedValue({ data: null, error: { message: "database unavailable" } });
    expect((await GET(request("?code=test-code"))).headers.get("location")).toContain("error=auth_unavailable");
    expect(rpc).not.toHaveBeenCalledWith("onboard_student_identity");
  });
  it.each([
    { data: { status: "not_linked" }, error: null },
    { data: null, error: { message: "private detail" } },
    { data: { status: "linked", student_id: "foreign" }, error: null },
  ])("keeps verified sign-in successful for unconfirmed or untrusted link outcomes", async outcome => {
    onboarding.mockResolvedValueOnce(outcome);
    const response = await GET(request("?code=test-code&student_id=foreign&next=https://evil.example"));
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(rpc.mock.calls.filter(([name]) => name === "onboard_student_identity")).toEqual([["onboard_student_identity"]]);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("keeps verified login successful after a thrown onboarding transport failure", async () => {
    onboarding.mockRejectedValueOnce(new Error("private"));
    const response = await GET(request("?code=test-code"));
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
    expect(getUser).toHaveBeenCalledTimes(4);
    expect(onboarding).toHaveBeenCalledOnce();
  });

  it.each([
    null,
    { ...user, id: "00000000-0000-4000-8000-000000000002" },
    { ...user, email: "changed@hnu.edu.ph" },
  ])("never links an absent or substituted exchanged account", async replacement => {
    getUser.mockResolvedValueOnce({ data: { user: replacement }, error: null });
    const response = await GET(request("?code=test-code"));
    expect(response.headers.get("location")).toContain("/login?error=");
    expect(rpc).not.toHaveBeenCalledWith("onboard_student_identity");
  });

  it("does not link when exchange has no session or code exchange throws", async () => {
    exchangeCodeForSession.mockResolvedValueOnce({ data: { user, session: null }, error: null });
    expect((await GET(request("?code=test-code"))).headers.get("location")).toContain("error=auth_unavailable");
    exchangeCodeForSession.mockRejectedValueOnce(new Error("private"));
    expect((await GET(request("?code=test-code"))).headers.get("location")).toContain("error=auth_unavailable");
    expect(rpc).not.toHaveBeenCalledWith("onboard_student_identity");
  });

  it("rejects account change or revoked verification before dispatch", async () => {
    getUser.mockResolvedValueOnce({ data: { user }, error: null })
      .mockResolvedValueOnce({ data: { user: { ...user, id: "foreign" } }, error: null });
    expect((await GET(request("?code=test-code"))).headers.get("location")).toContain("error=auth_unavailable");
    rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: false, error: null });
    expect((await GET(request("?code=test-code"))).headers.get("location")).toContain("error=auth_unavailable");
    expect(rpc).not.toHaveBeenCalledWith("onboard_student_identity");
  });

  it("does not publish a successful callback after the session changes during onboarding", async () => {
    getUser.mockResolvedValueOnce({ data: { user }, error: null })
      .mockResolvedValueOnce({ data: { user }, error: null })
      .mockResolvedValueOnce({ data: { user }, error: null })
      .mockResolvedValueOnce({ data: { user: { ...user, email: "changed@hnu.edu.ph" } }, error: null });
    const response = await GET(request("?code=test-code"));
    expect(response.headers.get("location")).toContain("error=auth_unavailable");
    expect(onboarding).toHaveBeenCalledOnce();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each(["http://remote.example", "http://localhost.evil.example", "https://user:secret@example.com", "not a url"])(
    "skips identity mutation on unsafe configured transport", async url => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
      expect((await GET(request("?code=test-code"))).headers.get("location")).toBe("http://localhost:3000/");
      expect(rpc).not.toHaveBeenCalledWith("onboard_student_identity");
    });

  it.each(["http://localhost:54321", "http://127.0.0.1:54321", "http://[::1]:54321"])(
    "permits the existing synthetic loopback environment", async url => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
      expect((await GET(request("?code=test-code"))).headers.get("location")).toBe("http://localhost:3000/");
      expect(onboarding).toHaveBeenCalledOnce();
    });

  it("does not link when configuration is absent", async () => {
    vi.mocked(isSupabaseConfigured).mockReturnValue(false);
    expect((await GET(request("?code=test-code"))).headers.get("location")).toContain("error=auth_unavailable");
    expect(createClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});
