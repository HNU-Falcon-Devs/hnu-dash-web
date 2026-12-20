import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";
import SchedulePage from "./page";

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const org = "00000000-0000-4000-8000-000000000011";
const actor = "00000000-0000-4000-8000-000000000012";
const email = "synthetic@hnu.edu.ph";

async function show(role: "leader" | "staff" | null, manage: boolean, token?: string) {
  const rpc = vi.fn(async (name: string) => {
    if (name === "my_account_identity") return { data: {
      user_id: actor, verified_email: email, platform_admin: false,
      student: { student_id: "00001", full_name: "Synthetic Student", year_level: 2, program_code: "BSIT" },
      organization_roles: role ? [{ organization_id: org, role }] : [],
    }};
    if (name === "can_manage_org") return { data: manage };
    if (name === "list_review_events_v1" && token) return {
      data: { organization_id: org, authority_token: token, items: [] },
    };
    if (name === "list_organization_event_summaries_v1") return { data: [] };
    return { error: { code: "42501" } };
  });
  const from = () => ({ select: () => ({ in: async () => ({ data: [{ id: org, name: "Synthetic Org" }] }) }) });
  vi.mocked(getVerifiedSession).mockResolvedValue({ status: "authenticated", email, actor, client: { rpc, from } } as unknown as VerifiedSession);
  render(<Providers>{await SchedulePage({ params: Promise.resolve({id: org}) })}</Providers>);
  return rpc;
}

describe("organization workspace", () => {
  beforeEach(() => { vi.mocked(sameVerifiedSession).mockResolvedValue(true); });

  it("keeps Head navigation independent from event management permission", async () => {
    await show("leader", false);
    expect(screen.getByRole("link", {name:"Reviews"})).toHaveAttribute("href", "/organizations/" + org + "/reviews");
    expect(screen.queryByText("Manage events")).toBeNull();
    expect(screen.getByText("No events in this organization.")).toBeVisible();
  });

  it("offers the authorized management route", async () => {
    await show("leader", true);
    expect(screen.getByRole("link", {name:"Manage events"})).toHaveAttribute("href", "/organizations/" + org + "/events");
  });

  it.each([[undefined, false], ["head:1", false], ["delegate:1:2", true]] as const)(
    "requires positive scoped delegation for Staff (%s)", async (token, visible) => {
      await show("staff", false, token);
      expect(!!screen.queryByText("Reviews")).toBe(visible);
      expect(screen.queryByText("Manage events")).toBeNull();
    });

  it("does not request an unaffiliated schedule or treat it as empty", async () => {
    const rpc = await show(null, false);
    expect(rpc.mock.calls.map(([name]) => name)).not.toContain("list_organization_event_summaries_v1");
    expect(screen.getByRole("alert")).toHaveTextContent("Schedule unavailable");
    expect(screen.queryByText("People")).toBeNull();
  });

  it("withholds the workspace after an account switch", async () => {
    vi.mocked(sameVerifiedSession).mockResolvedValue(false);
    await show("leader", true);
    expect(screen.getByRole("alert")).toHaveTextContent("Account scope changed");
    expect(screen.queryByText("Synthetic Org")).toBeNull();
  });
});
