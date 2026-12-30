import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";
import type { Summary } from "@/lib/event-summaries";
import Home from "@/app/page";
import SchedulePage from "./page";

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const org = "00000000-0000-4000-8000-000000000011";
const actor = "00000000-0000-4000-8000-000000000012";
const email = "synthetic@hnu.edu.ph";

function setup(role: "leader" | "staff" | null, manage: boolean, token?: string, events: Summary[] = []) {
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
    if (name === "list_organization_event_summaries_v1") return { data: events };
    return { error: { code: "42501" } };
  });
  const from = () => ({ select: () => ({ in: async () => ({ data: [{ id: org, name: "Synthetic Org" }] }) }) });
  vi.mocked(getVerifiedSession).mockResolvedValue({ status: "authenticated", email, actor, client: { rpc, from } } as unknown as VerifiedSession);
  return rpc;
}

async function show(role: "leader" | "staff" | null, manage: boolean, token?: string, events: Summary[] = []) {
  const rpc = setup(role, manage, token, events);
  render(<Providers>{await SchedulePage({ params: Promise.resolve({id: org}) })}</Providers>);
  return rpc;
}

const events: Summary[] = [
  { event_id: "00000000-0000-4000-8000-000000000021", organization_id: org, title: "Ordinary past event",
    starts_at: "2030-05-01T00:00:00Z", ends_at: "2030-05-01T01:00:00Z", state: "OPEN", policy_version: 2, assigned: false },
  { event_id: "00000000-0000-4000-8000-000000000022", organization_id: org, title: "Upcoming open event",
    starts_at: "2030-06-20T00:00:00Z", ends_at: "2030-06-20T01:00:00Z", state: "OPEN", policy_version: 2, assigned: false },
  { event_id: "00000000-0000-4000-8000-000000000023", organization_id: org, title: "Future finalized event",
    starts_at: "2030-07-01T00:00:00Z", ends_at: "2030-07-01T01:00:00Z", state: "FINALIZED", policy_version: 2, assigned: false },
  { event_id: "00000000-0000-4000-8000-000000000024", organization_id: org, title: "Future locked event",
    starts_at: "2030-08-01T00:00:00Z", ends_at: "2030-08-01T01:00:00Z", state: "LOCKED", policy_version: 2, assigned: false },
];

describe("organization workspace", () => {
  beforeEach(() => { vi.mocked(sameVerifiedSession).mockResolvedValue(true); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("groups events by timestamps while preserving their lifecycle labels", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2030-06-15T00:00:00Z"));
    await show("leader", false, undefined, events);
    const main = within(screen.getByRole("main"));
    const headings = ["June 2030", "July 2030", "August 2030", "Past events"];
    expect(main.getAllByRole("heading", { level: 2 }).map(h => h.textContent).filter(h => headings.includes(h ?? ""))).toEqual(headings);

    const july = main.getByRole("heading", { name: "July 2030" }).closest("section")!;
    expect(within(july).getByText("Future finalized event")).toBeVisible();
    expect(within(july).getByText("Finalized")).toBeVisible();

    const august = main.getByRole("heading", { name: "August 2030" }).closest("section")!;
    expect(within(august).getByText("Future locked event")).toBeVisible();
    expect(within(august).getByText("Locked")).toBeVisible();

    const past = main.getByRole("heading", { name: "Past events" }).closest("section")!;
    expect(within(past).getAllByRole("listitem")).toHaveLength(1);
    expect(within(past).getByText("Ordinary past event")).toBeVisible();
    expect(within(past).getByText("Open")).toBeVisible();
  });

  it("preserves the Home event anchor and its focusable schedule target", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2030-06-15T00:00:00Z"));
    setup("leader", false, undefined, events);
    const home = render(<Providers>{await Home()}</Providers>);
    const link = screen.getByRole("link", { name: /Upcoming open event/ });
    const href = link.getAttribute("href")!;
    expect(href).toBe("/organizations/" + org + "/schedule#event-" + events[1].event_id);
    expect(screen.queryByText("Future finalized event")).toBeNull();
    expect(screen.queryByText("Future locked event")).toBeNull();
    home.unmount();

    const target = new URL(href, "https://example.test");
    render(<Providers>{await SchedulePage({ params: Promise.resolve({ id: target.pathname.split("/")[2] }) })}</Providers>);
    const row = document.getElementById(target.hash.slice(1));
    expect(row).toHaveTextContent("Upcoming open event");
    expect(row).toHaveAttribute("tabindex", "-1");
  });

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

  it("shows assigned-to-scan badge and mobile guidance only for assigned events on the org schedule", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2030-06-15T00:00:00Z"));
    const withAssigned = [
      { ...events[1], assigned: true },
      { ...events[2], assigned: false },
    ];
    await show("staff", false, undefined, withAssigned);
    const assignedRow = document.getElementById("event-" + withAssigned[0].event_id)!;
    expect(within(assignedRow).getByText("Assigned to scan")).toBeVisible();
    expect(within(assignedRow).getByText(/HNU DASH Mobile app/)).toBeVisible();
    const unassignedRow = document.getElementById("event-" + withAssigned[1].event_id)!;
    expect(within(unassignedRow).queryByText("Assigned to scan")).toBeNull();
  });
});
