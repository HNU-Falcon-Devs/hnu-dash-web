import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadHomeIdentity, parseIdentity } from "./account-identity";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "./auth";

vi.mock("./auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
const actor = "00000000-0000-4000-8000-000000000001";
const orgA = "00000000-0000-4000-8000-000000000002";
const orgB = "00000000-0000-4000-8000-000000000003";
const foreign = "00000000-0000-4000-8000-000000000004";
const email = "synthetic@hnu.edu.ph";
const projection = { user_id: actor, verified_email: email, student: null, platform_admin: true,
  organization_roles: [{ organization_id: orgA, role: "leader" }, { organization_id: orgB, role: "staff" }] };
const rpc = vi.fn(), from = vi.fn(), select = vi.fn(), inFilter = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getVerifiedSession).mockResolvedValue({ status: "authenticated", actor, email, client: { rpc, from } } as unknown as VerifiedSession);
  vi.mocked(sameVerifiedSession).mockResolvedValue(true);
  rpc.mockResolvedValue({ data: projection, error: null });
  from.mockReturnValue({ select }); select.mockReturnValue({ in: inFilter });
  inFilter.mockResolvedValue({ data: [{ id: orgA, name: "Synthetic A" }, { id: orgB, name: "Synthetic B" }, { id: foreign, name: "Foreign data" }], error: null });
});
describe("A1a own identity projection", () => {
  it("uses caller-only RPC and resolves only projected organization names", async () => {
    const result = await loadHomeIdentity();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("my_account_identity");
    expect(from).toHaveBeenCalledExactlyOnceWith("organizations");
    expect(inFilter).toHaveBeenCalledWith("id", [orgA, orgB]);
    expect(result).toEqual({ status: "authenticated", email, identity: {
      actor, student: null, platformAdmin: true,
      affiliations: [{ organization_id: orgA, role: "leader", name: "Synthetic A" }, { organization_id: orgB, role: "staff", name: "Synthetic B" }]
    } });
    expect(JSON.stringify(result)).not.toContain("Foreign data");
  });

  it("loads the linked projection after sign-in and never writes on Home reads or refresh", async () => {
    const linked = { ...projection, student: { student_id: "00001", full_name: "Synthetic Student", program_code: "BSIT", year_level: 2 } };
    rpc.mockResolvedValue({ data: linked, error: null });
    expect(await loadHomeIdentity()).toMatchObject({ status: "authenticated", identity: { student: linked.student } });
    expect(await loadHomeIdentity()).toMatchObject({ status: "authenticated", identity: { student: linked.student } });
    expect(rpc.mock.calls).toEqual([["my_account_identity"], ["my_account_identity"]]);
  });

  it("accepts a linked student's exact own projection", () => {
    const linked = { ...projection, student: { student_id: "00001", full_name: "Synthetic Student", program_code: "BSIT", year_level: 2 } };
    expect(parseIdentity(linked, actor, email)).toEqual(linked);
  });

  it.each([
    { ...projection, user_id: foreign },
    { ...projection, verified_email: "foreign@hnu.edu.ph" },
    { ...projection, verified_email: null },
    { ...projection, platform_admin: "true" },
    { ...projection, organization_roles: [{ organization_id: orgA, role: "admin" }] },
    { ...projection, organization_roles: [projection.organization_roles[0], projection.organization_roles[0]] },
    { ...projection, student: { student_id: "00001", full_name: "Private", program_code: "BSIT", year_level: 9 } },
  ])("fails closed on contradictory or malformed projection", async data => {
    rpc.mockResolvedValue({ data, error: null });
    expect(await loadHomeIdentity()).toEqual({ status: "authenticated", email, identity: null });
    expect(from).not.toHaveBeenCalled();
  });

  it("retains verified roles if scoped names cannot be loaded", async () => {
    inFilter.mockRejectedValue(new Error("private"));
    const result = await loadHomeIdentity();
    expect(result).toMatchObject({ status: "authenticated", identity: { platformAdmin: true, affiliations: [{ name: null }, { name: null }] } });
  });

  it("does not publish any projection after session change", async () => {
    vi.mocked(sameVerifiedSession).mockResolvedValue(false);
    expect(await loadHomeIdentity()).toEqual({ status: "error" });
  });

  it("distinguishes RPC errors and denied sessions", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "private" } });
    expect(await loadHomeIdentity()).toEqual({ status: "authenticated", email, identity: null });
    vi.mocked(getVerifiedSession).mockResolvedValue({ status: "denied" });
    rpc.mockClear();
    expect(await loadHomeIdentity()).toEqual({ status: "denied" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

it("withholds the schedule and account when the session changes during discovery", async () => {
  rpc.mockResolvedValueOnce({data: projection}).mockResolvedValue({data: []});
  vi.mocked(sameVerifiedSession).mockResolvedValue(false);
  expect(await loadHomeIdentity(true)).toEqual({status: "error"});
  expect(rpc).toHaveBeenCalledTimes(3);
});
