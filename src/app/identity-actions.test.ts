import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onboardIdentity } from "./identity-actions";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";
import { revalidatePath } from "next/cache";

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const actor = "00000000-0000-4000-8000-000000000001";
const rpc = vi.fn();
function form() { const f = new FormData(); f.set("confirm_identity", "yes"); return f; }
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic-public-key");
  vi.mocked(getVerifiedSession).mockResolvedValue({ status: "authenticated", actor, email: "synthetic@hnu.edu.ph", client: { rpc } } as unknown as VerifiedSession);
  vi.mocked(sameVerifiedSession).mockResolvedValue(true);
  rpc.mockResolvedValue({ data: { status: "linked" }, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("caller-only onboarding recovery", () => {
  it("links only the current caller and refreshes the authoritative projection", async () => {
    const f = form();
    f.set("student_id", "foreign");
    expect(await onboardIdentity(actor, "idle", f)).toBe("checked");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("onboard_student_identity");
    expect(revalidatePath).toHaveBeenCalledWith("/");
  });
  it("returns a generic unlinked state and permits a deliberate retry", async () => {
    rpc.mockResolvedValueOnce({ data: { status: "not_linked" }, error: null });
    expect(await onboardIdentity(actor, "idle", form())).toBe("not_linked");
    expect(await onboardIdentity(actor, "not_linked", form())).toBe("checked");
  });
  it("rejects stale actor, missing confirmation, denied or changed session", async () => {
    expect(await onboardIdentity("foreign", "idle", form())).toBe("unavailable");
    expect(await onboardIdentity(actor, "idle", new FormData())).toBe("unavailable");
    vi.mocked(sameVerifiedSession).mockResolvedValueOnce(false);
    expect(await onboardIdentity(actor, "idle", form())).toBe("unavailable");
    vi.mocked(getVerifiedSession).mockResolvedValueOnce({ status: "denied" });
    expect(await onboardIdentity(actor, "idle", form())).toBe("unavailable");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("rejects a recovery attempt on unsafe transport", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://remote.example");
    expect(await onboardIdentity(actor, "idle", form())).toBe("unavailable");
    expect(rpc).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it("does not claim success after session change, RPC failure or malformed response", async () => {
    vi.mocked(sameVerifiedSession).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await onboardIdentity(actor, "idle", form())).toBe("unavailable");
    rpc.mockResolvedValueOnce({ data: { status: "linked", student_id: "foreign" }, error: null });
    expect(await onboardIdentity(actor, "idle", form())).toBe("unavailable");
    rpc.mockRejectedValueOnce(new Error("private"));
    expect(await onboardIdentity(actor, "idle", form())).toBe("unavailable");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
