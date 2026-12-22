import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";
import OrganizationDetailsPage from "./page";

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => { throw new Error(`Redirect to ${to}`); }),
  notFound: vi.fn(() => { throw new Error("Not found"); }),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const ACTOR = "44444444-4444-4444-8444-444444444444";
const orgMaybeSingle = vi.fn();
const orgEq = vi.fn(() => ({ maybeSingle: orgMaybeSingle }));
const orgSelect = vi.fn(() => ({ eq: orgEq }));
const memberOrder = vi.fn();
const memberEq = vi.fn(() => ({ order: memberOrder }));
const memberSelect = vi.fn(() => ({ eq: memberEq }));
const from = vi.fn((name: string) => name === "organizations"
  ? { select: orgSelect } : { select: memberSelect });
const rpc = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getVerifiedSession).mockResolvedValue({ status: "authenticated", actor: ACTOR, email: "staff@hnu.edu.ph", client: { from, rpc } } as unknown as VerifiedSession);
  vi.mocked(sameVerifiedSession).mockResolvedValue(true);
  orgMaybeSingle.mockResolvedValue({
    data: { id: ORG, name: "College Organization", slug: "college-org", active: true },
    error: null,
  });
  memberOrder.mockResolvedValue({
    data: [{ organization_id: ORG, user_id: USER, role: "leader", active: false, revision: "1" }],
    error: null,
  });
  rpc.mockResolvedValue({ data: false, error: null });
});

async function renderPage(id = ORG) {
  render(<Providers>{await OrganizationDetailsPage({ params: Promise.resolve({ id }) })}</Providers>);
}

describe("organization details and RLS-scoped members", () => {
  it("loads a visible organization and RLS-scoped memberships, with no user lookup", async () => {
    await renderPage();
    expect(from).toHaveBeenCalledWith("organizations");
    expect(orgSelect).toHaveBeenCalledWith("id,name,slug,active");
    expect(orgEq).toHaveBeenCalledWith("id", ORG);
    expect(from).toHaveBeenCalledWith("organization_memberships");
    expect(memberSelect).toHaveBeenCalledWith("organization_id,user_id,role,active,revision::text");
    expect(memberEq).toHaveBeenCalledWith("organization_id", ORG);
    expect(memberOrder).toHaveBeenCalledWith("user_id", { ascending: true });
    expect(rpc).toHaveBeenCalledWith("is_platform_admin");

    expect(screen.getByRole("heading", { name: "College Organization" })).toBeInTheDocument();
    expect(screen.getByText("college-org")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View organization events" })).toHaveAttribute("href", `/organizations/${ORG}/events`);
    const list = screen.getByRole("list", { name: "Organization memberships" });
    expect(within(list).getByText(USER)).toBeInTheDocument();
    expect(within(list).getByText("Head")).toBeInTheDocument();
    expect(within(list).getByText("Inactive")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Assign organization member" })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: `Edit membership ${USER}` })).not.toBeInTheDocument();
  });

  it("shows assignment and scoped editing forms to platform administrators", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    await renderPage();
    const assignForm = screen.getByRole("form", { name: "Assign organization member" });
    expect(within(assignForm).getByRole("textbox", { name: "HNU email address" })).toBeRequired();
    expect(within(assignForm).getByText(/Backend verifies eligibility/)).toBeInTheDocument();
    expect(within(assignForm).getByRole("button", { name: "Review assignment" })).toBeInTheDocument();
    const editForm = screen.getByRole("form", { name: `Edit membership ${USER}` });
    expect(within(editForm).getByRole("button", { name: "Review changes" })).toBeInTheDocument();
    expect(within(editForm).getByLabelText("Role")).toHaveValue("leader");
    expect(within(editForm).getByLabelText("Status")).toHaveValue("false");
  });

  it("shows empty RLS-visible memberships without test fixtures", async () => {
    memberOrder.mockResolvedValue({ data: [], error: null });
    await renderPage();
    expect(screen.getByText("No memberships are visible to your account.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Organization memberships" })).not.toBeInTheDocument();
  });

  it("hides admin controls if role RPC fails, while preserving member listing", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "backend down" } });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not verify administrator permissions");
    expect(screen.queryByRole("form", { name: "Assign organization member" })).not.toBeInTheDocument();
    expect(screen.getByText(USER)).toBeInTheDocument();
  });

  it("shows a fetch error instead of an empty list when membership read fails", async () => {
    memberOrder.mockResolvedValue({ data: null, error: { message: "not allowed" } });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load memberships");
    expect(screen.queryByText("No memberships are visible to your account.")).not.toBeInTheDocument();
  });

  it("returns 404 for a missing or RLS-hidden organization", async () => {
    orgMaybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(OrganizationDetailsPage({ params: Promise.resolve({ id: ORG }) })).rejects.toThrow("Not found");
    expect(memberSelect).not.toHaveBeenCalled();
  });

  it("returns 404 for malformed organization IDs without a database request", async () => {
    await expect(OrganizationDetailsPage({ params: Promise.resolve({ id: "not-a-uuid" }) })).rejects.toThrow("Not found");
    expect(from).not.toHaveBeenCalled();
  });

  it("shows a safe error if the organization query fails", async () => {
    orgMaybeSingle.mockResolvedValue({ data: null, error: { message: "internal DB error" } });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load organization details");
    expect(screen.queryByText("internal DB error")).not.toBeInTheDocument();
    expect(memberSelect).not.toHaveBeenCalled();
  });

  it("redirects signed-out and denied users before any Supabase membership query", async () => {
    vi.mocked(getVerifiedSession).mockResolvedValueOnce({ status: "signed-out" });
    await expect(OrganizationDetailsPage({ params: Promise.resolve({ id: ORG }) })).rejects.toThrow("Redirect to /login");
    vi.mocked(getVerifiedSession).mockResolvedValueOnce({ status: "denied" });
    await expect(OrganizationDetailsPage({ params: Promise.resolve({ id: ORG }) })).rejects.toThrow("Redirect to /login?error=access_denied");
    expect(from).not.toHaveBeenCalled();
  });

  it("fails closed when HNU identity verification is unavailable", async () => {
    vi.mocked(getVerifiedSession).mockResolvedValue({ status: "error" });
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Organization details are unavailable");
    expect(from).not.toHaveBeenCalled();
  });
});

describe("delegated organization controls", () => {
  const own = { organization_id: ORG, user_id: ACTOR, role: "leader", active: true, revision: "7" };
  const staff = { organization_id: ORG, user_id: USER, role: "staff", active: false, revision: "2" };
  it("shows Head-only Staff controls; never edits own or another Head membership", async () => {
    const other = "55555555-5555-4555-8555-555555555555";
    memberOrder.mockResolvedValue({ data: [own, staff, {...own,user_id:other}], error: null });
    await renderPage();
    expect(screen.getByRole("heading",{name:"Assign officer"})).toBeInTheDocument();
    expect(screen.queryByLabelText("Role")).not.toBeInTheDocument();
    expect(screen.getByRole("form",{name:"Edit membership "+USER})).toBeInTheDocument();
    expect(screen.queryByRole("form",{name:"Edit membership "+ACTOR})).not.toBeInTheDocument();
    expect(screen.queryByRole("form",{name:"Edit membership "+other})).not.toBeInTheDocument();
  });
  it.each([{...own,active:false},{...own,role:"staff"},{...own,revision:7},{...own,organization_id:USER}])(
    "does not infer Head authority from an invalid or foreign row", async row => {
      memberOrder.mockResolvedValue({data:[row,staff],error:null});
      await renderPage();
      expect(screen.queryByRole("form",{name:"Assign organization member"})).not.toBeInTheDocument();
      expect(screen.queryByRole("form",{name:"Edit membership "+USER})).not.toBeInTheDocument();
    });
  it("denies Head controls in inactive organization", async () => {
    orgMaybeSingle.mockResolvedValue({data:{id:ORG,name:"College Organization",slug:"college-org",active:false},error:null});
    memberOrder.mockResolvedValue({data:[own,staff],error:null});
    await renderPage();
    expect(screen.queryByRole("form",{name:"Assign organization member"})).not.toBeInTheDocument();
  });
  it("does not publish scoped data after verified account changes", async () => {
    memberOrder.mockResolvedValue({data:[own,staff],error:null});
    vi.mocked(sameVerifiedSession).mockResolvedValue(false);
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Organization details are unavailable");
    expect(screen.queryByText(USER)).not.toBeInTheDocument();
    expect(screen.queryByRole("form",{name:"Assign organization member"})).not.toBeInTheDocument();
  });
  it("requests only organization-scoped population summary for Head and never institutional catalog", async () => {
    vi.mocked(getVerifiedSession).mockResolvedValue({
      status: "authenticated",
      actor: ACTOR,
      email: "staff@hnu.edu.ph",
      client: {
        from,
        rpc,
        auth: { getUser: async () => ({ data: { user: { id: ACTOR, email: "staff@hnu.edu.ph" } }, error: null }) },
      },
    } as unknown as VerifiedSession);
    memberOrder.mockResolvedValue({ data: [own, staff], error: null });
    rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === "is_platform_admin") return { data: false, error: null };
      if (name === "hnu_verified_user") return { data: true, error: null };
      if (name === "get_organization_population_v2") {
        return { data: { obligation_version: 2, organization_id: ORG, pairs: [{ program_code: "BSIT", year_level: 1 }] }, error: null };
      }
      if (name === "get_student_population_summary_v1" && args?.p_organization_id === ORG) {
        return { data: { organization_id: ORG, active_student_count: 14, total_pairs: 1, pairs: [{ program_code: "BSIT", year_level: 1, active_student_count: 14 }] }, error: null };
      }
      return { data: null, error: null };
    });
    await renderPage();
    expect(rpc).toHaveBeenCalledWith("get_student_population_summary_v1", { p_organization_id: ORG, p_limit: 200, p_offset: 0 });
    expect(rpc).not.toHaveBeenCalledWith("get_student_population_summary_v1", expect.objectContaining({ p_organization_id: null }));
    expect(screen.getByText(/14 active students · 1 group/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Replace organization population" })).not.toBeInTheDocument();
  });
});

it("preserves canonical UUID lookup for mixed-case organization URLs", async () => {
  const canonical = "abcdefab-1111-4111-8111-111111111111";
  orgMaybeSingle.mockResolvedValue({data:{id:canonical,name:"College Organization",slug:"college-org",active:true},error:null});
  memberOrder.mockResolvedValue({data:[],error:null});
  rpc.mockResolvedValue({data:true,error:null});
  await renderPage(canonical.toUpperCase());
  expect(orgEq).toHaveBeenCalledWith("id",canonical);
  expect(memberEq).toHaveBeenCalledWith("organization_id",canonical);
  expect(screen.getByRole("form",{name:"Assign organization member"})).toBeInTheDocument();
});
