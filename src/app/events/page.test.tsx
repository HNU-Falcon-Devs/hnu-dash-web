import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import type { createClient } from "@/lib/supabase/server";
import EventsPage from "./page";

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession:vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => { throw new Error(`Redirect to ${url}`); }),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

const actor="00000000-0000-4000-8000-000000000001";
const org="00000000-0000-4000-8000-000000000002";
const other="00000000-0000-4000-8000-000000000003";
const revoked="00000000-0000-4000-8000-000000000004";
const order = vi.fn();
const select = vi.fn(() => ({ order }));
const from = vi.fn(() => ({ select }));
const rpc=vi.fn();
const identity={user_id:actor,verified_email:"staff@hnu.edu.ph",student:null,
  organization_roles:[{organization_id:org,role:"leader"},{organization_id:other,role:"staff"}],platform_admin:false};
const organizations=[{id:org,name:"COECS",slug:"coecs"},{id:other,name:"Other",slug:"other"}];
beforeEach(() => {
  // Preserve the shared jsdom matchMedia implementation; reset only this suite's mocks.
  vi.clearAllMocks();
  for (const mock of [from,select,order,rpc,vi.mocked(getVerifiedSession),vi.mocked(sameVerifiedSession)]) mock.mockReset();
  select.mockImplementation(()=>({order}));from.mockImplementation(()=>({select}));
  vi.mocked(getVerifiedSession).mockResolvedValue({ status: "authenticated", actor,email: "staff@hnu.edu.ph",client:{from,rpc} as unknown as Awaited<ReturnType<typeof createClient>> });
  vi.mocked(sameVerifiedSession).mockResolvedValue(true);
  order.mockResolvedValue({ data: organizations, error: null });
  rpc.mockResolvedValue({data:identity,error:null});
});

async function show() { render(<Providers>{await EventsPage()}</Providers>); }

describe("events organization picker", () => {
  it("lists only RLS-visible organizations with exact context links and independent roles", async () => {
    await show();
    expect(from).toHaveBeenCalledWith("organizations");
    expect(select).toHaveBeenCalledWith("id,name,slug");
    expect(order).toHaveBeenCalledWith("name", { ascending: true });
    expect(rpc).toHaveBeenCalledWith("my_account_identity");
    expect(rpc).toHaveBeenCalledWith("list_organization_event_summaries_v1", {p_organization_id:org,p_limit:100,p_offset:0});
    expect(screen.getByRole("link", { name: "COECS" })).toHaveAttribute("href", "/organizations/"+org+"/events");
    expect(screen.getByRole("link", { name: "Other" })).toHaveAttribute("href", "/organizations/"+other+"/events");
    const rows=within(screen.getByRole("list",{name:"Event organizations"})).getAllByRole("listitem");
    expect(within(rows[0]).getByText("Organization Head")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Officer (Staff)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    expect(screen.getByRole("navigation", { name: "Primary navigation" }).querySelector('[aria-current="page"]')).toHaveAttribute("href", "/events");
  });

  it("preserves admin and unlinked roles but never adds organizations from stale or absent directory rows",async()=>{
    rpc.mockResolvedValue({data:{...identity,platform_admin:true,organization_roles:[...identity.organization_roles,{organization_id:revoked,role:"leader"}]},error:null});
    order.mockResolvedValue({data:[organizations[1]],error:null});
    await show();
    expect(screen.getByText("Officer (Staff) · Platform administrator")).toBeInTheDocument();
    expect(screen.queryByRole("link",{name:"COECS"})).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem").filter(row=>row.closest('[aria-label="Event organizations"]'))).toHaveLength(1);
  });

  it("does not reuse a role absent from the fresh projection",async()=>{
    rpc.mockResolvedValue({data:{...identity,organization_roles:[]},error:null});
    await show();
    expect(screen.queryByText("Organization Head")).not.toBeInTheDocument();
    expect(screen.getAllByText("No active affiliation shown")).toHaveLength(2);
  });

  it("retains existing RLS-scoped navigation if identity projection is unavailable",async()=>{
    rpc.mockResolvedValue({data:null,error:{code:"42501"}});
    await show();
    expect(screen.getByText(/Account affiliations unavailable/)).toBeInTheDocument();
    expect(screen.getByRole("link",{name:"COECS"})).toBeInTheDocument();
    expect(screen.queryByText("Organization Head")).not.toBeInTheDocument();
  });

  it("withholds the whole scoped directory after a changed session",async()=>{
    vi.mocked(sameVerifiedSession).mockResolvedValue(false);
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent("Account scope changed");
    expect(screen.queryByRole("link",{name:"COECS"})).not.toBeInTheDocument();
  });

  it("shows the real empty state", async () => {
    order.mockResolvedValueOnce({ data: [], error: null });
    await show();
    expect(screen.getByText(/^No organizations are available to your account/)).toBeInTheDocument();
  });

  it("distinguishes an organization read failure from an empty directory",async()=>{
    order.mockResolvedValue({data:null,error:{code:"42501"}});
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load organizations");
    expect(screen.queryByText(/^No organizations are available to your account/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link",{name:"COECS"})).not.toBeInTheDocument();
  });

  it("redirects unverified sessions and fails closed on errors", async () => {
    vi.mocked(getVerifiedSession).mockResolvedValueOnce({ status: "signed-out" });
    await expect(EventsPage()).rejects.toThrow("Redirect to /login");
    vi.mocked(getVerifiedSession).mockResolvedValueOnce({ status: "denied" });
    await expect(EventsPage()).rejects.toThrow("Redirect to /login?error=access_denied");
    vi.mocked(getVerifiedSession).mockResolvedValue({ status: "error" });
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent("Events are unavailable");
    expect(from).not.toHaveBeenCalled();
  });
});
